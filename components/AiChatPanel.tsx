"use client";

import { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import Markdown from "react-markdown";
import type { ChatMode, EditOperation, ResumeSelection } from "@/lib/aiHelpers";
import { getProviderName } from "@/lib/aiProviders";
import { useApiKeys } from "./ApiKeysContext";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  fileId?: string;
  status?: "waiting" | "streaming" | "pending_approval" | "compiling" | "done" | "reverting" | "reverted" | "dismissed" | "error" | "stopped";
  activity?: string;
  applied?: AppliedEdit;
  proposal?: EditProposal;
  applyError?: string;
}

export interface AppliedEdit {
  fileId: string;
  filename: string;
  before: string;
  after: string;
}

export interface EditProposal {
  fileId: string;
  filename: string;
  source: string;
  edits: EditOperation[];
}

export interface SelectionContext {
  fileId: string;
  source: string;
  range: ResumeSelection;
}

interface ProposedFile {
  filename: string;
  content: string;
}

interface AiProposal {
  edits: EditOperation[];
  newFile: ProposedFile | null;
}

interface ToolEvent {
  name: string;
  status: "started" | "done" | "error";
  error?: string;
}

interface AiChatPanelProps {
  isOpen: boolean;
  latexSource: string;
  fileId: string;
  filename: string;
  selection: SelectionContext | null;
  onClearSelection: () => void;
  onApply: (proposal: EditProposal) => Promise<AppliedEdit>;
  onUndo: (edit: AppliedEdit) => Promise<void>;
  onCreateFile: (name: string, content: string) => void;
  onClose: () => void;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
}

type Tab = "chat" | "tailor";
type TailorStage = "input" | "drafting" | "drafted" | "generating" | "ready" | "created";

function toolActivity(event: ToolEvent): string {
  const label = event.name === "create_resume_file" ? "Drafting a new file" : "Staging resume changes";
  if (event.status === "started") return `${label}...`;
  if (event.status === "error") return event.error || "The tool could not stage this change.";
  return "Change staged";
}

function Spinner({ color }: { color: string }) {
  return <span aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 motion-safe:animate-spin rounded-full border-2 studio-border ${color}`} />;
}

const undoCommand = /^(?:please\s+)?(?:undo|revert)(?:\s+(?:that|(?:the |your |my )?(?:last |previous )?(?:edit|change|changes|edits)))?[.!]?$/i;

function AssistantText({ text }: { text: string }) {
  return (
    <div className="break-words [&_a]:underline [&_code]:rounded [&_code]:bg-black/25 [&_code]:px-1 [&_li+li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-2 [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-black/25 [&_pre]:p-2 [&_strong]:font-semibold  [&_ul]:list-disc [&_ul]:pl-5 [&>*+*]:mt-2">
      <Markdown skipHtml disallowedElements={["img"]}>{text}</Markdown>
    </div>
  );
}

export default function AiChatPanel({
  isOpen,
  latexSource,
  fileId,
  filename,
  selection,
  onClearSelection,
  onApply,
  onUndo,
  onCreateFile,
  onClose,
  messages,
  setMessages,
}: AiChatPanelProps) {
  const { savedKeys, loaded: keysLoaded, keysInBrowser, getBrowserKey, openSettings, preferences, activeMethod: method, activeProvider, activeModel } = useApiKeys();

  const [tab, setTab] = useState<Tab>("chat");
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<{
    selection: SelectionContext | null;
    instruction?: string;
    replacement?: string;
    status?: string;
    manualPrompt?: string;
  }>({ selection: null });
  const handoffFields = handoff.selection === selection ? handoff : { selection };
  const replacement = handoffFields.replacement ?? "";
  const updateHandoff = (fields: Partial<typeof handoff>) =>
    setHandoff(previous => ({ ...(previous.selection === selection ? previous : { selection }), ...fields }));

  const [jobDescription, setJobDescription] = useState("");
  const [draftBullets, setDraftBullets] = useState("");
  const [tailorStage, setTailorStage] = useState<TailorStage>("input");
  const [tailorSummary, setTailorSummary] = useState("");
  const [tailorActivity, setTailorActivity] = useState<string | null>(null);
  const [pendingTailorFile, setPendingTailorFile] = useState<ProposedFile | null>(null);
  const [tailorError, setTailorError] = useState<string | null>(null);

  const messagesRef = useRef<HTMLDivElement>(null);
  const followMessages = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const changingResume = useRef(false);
  const validSelection = selection?.fileId === fileId && selection.source === latexSource ? selection.range : undefined;
  const selectedText = validSelection ? latexSource.slice(validSelection.from, validSelection.to) : "";

  const hasKeys = savedKeys.length > 0;
  useEffect(() => () => abortRef.current?.abort(), []);

  useLayoutEffect(() => {
    const list = messagesRef.current;
    if (isOpen && list && followMessages.current) list.scrollTop = list.scrollHeight;
  }, [messages, isOpen, tab, method]);

  useEffect(() => {
    if (isOpen) inputRef.current?.focus({ preventScroll: true });
  }, [isOpen, hasKeys, method, tab]);

  /** Streams one agent run. Resolves with the final text and whatever the tools staged. */
  const sendToAi = useCallback(async (
    request: {
      mode: ChatMode;
      messages: { role: "user" | "assistant"; content: string }[];
      jobDescription?: string;
      bullets?: string;
      selection?: ResumeSelection;
    },
    handlers: { onText?: (text: string) => void; onTool?: (event: ToolEvent) => void } = {}
  ): Promise<{ text: string; proposal: AiProposal | null }> => {
    const controller = new AbortController();
    abortRef.current = controller;

    const browserKey = getBrowserKey(activeProvider);
    if (keysInBrowser && !browserKey) throw new Error(`No API key saved for ${getProviderName(activeProvider)}.`);

    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...request,
        latexSource,
        provider: activeProvider,
        model: activeModel.trim(),
        ...(browserKey ? { apiKey: browserKey.api_key, baseUrl: browserKey.base_url ?? undefined } : {}),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || "Chat request failed");
    }
    const reader = res.body?.getReader();
    if (!reader) throw new Error("No response body");

    const decoder = new TextDecoder();
    let text = "";
    let buffer = "";
    let proposal: AiProposal | null = null;
    let streamError: string | null = null;
    let finished = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6);
        if (data === "[DONE]") {
          finished = true;
          continue;
        }
        try {
          const parsed = JSON.parse(data);
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            text += delta;
            handlers.onText?.(text);
          } else if (parsed.type === "tool") {
            handlers.onTool?.(parsed as ToolEvent);
          } else if (parsed.type === "proposal") {
            proposal = { edits: parsed.edits ?? [], newFile: parsed.newFile ?? null };
          } else if (parsed.type === "error") {
            streamError = parsed.error;
          }
        } catch {
          // skip
        }
      }
    }

    if (streamError) throw new Error(streamError);
    if (!finished) throw new Error("The response was interrupted. Try sending your request again.");
    return { text, proposal };
  }, [keysInBrowser, getBrowserKey, activeProvider, activeModel, latexSource]);

  const finishRequest = () => {
    setIsStreaming(false);
    abortRef.current = null;
  };

  const latestApplied = messages.findLastIndex(message =>
    message.status === "done" && message.applied?.fileId === fileId && message.applied.after === latexSource
  );
  const isCheckingEdit = messages.some(message => message.status === "compiling" || message.status === "reverting");
  const canSend = input.trim() && fileId && (!selection || validSelection || undoCommand.test(input.trim())) && !isCheckingEdit;

  const handleUndo = useCallback(async () => {
    const edit = messages[latestApplied]?.applied;
    if (changingResume.current) return;
    if (!edit) {
      setError("There’s no AI edit to undo in the current version of this file.");
      return;
    }
    changingResume.current = true;
    setError(null);
    const update = (patch: Partial<ChatMessage>) =>
      setMessages(previous => previous.map((message, index) => index === latestApplied ? { ...message, ...patch } : message));
    update({ status: "reverting", applyError: undefined });
    try {
      await onUndo(edit);
      update({ status: "reverted", applied: undefined });
    } catch (err) {
      update({ status: "done", applyError: err instanceof Error ? err.message : "Could not undo the edit." });
    } finally {
      changingResume.current = false;
    }
  }, [latestApplied, messages, onUndo, setMessages]);

  const handleSend = useCallback(async (prompt = input) => {
    const content = prompt.trim();
    if (!content || abortRef.current || changingResume.current || !fileId) return;
    if (undoCommand.test(content)) {
      setInput("");
      await handleUndo();
      return;
    }
    if (selection && !validSelection) return;

    const userMessage: ChatMessage = { role: "user", content, fileId };
    const newMessages = [...messages, userMessage];
    const assistantIdx = newMessages.length;
    followMessages.current = true;
    setMessages([...newMessages, { role: "assistant", content: "", status: "waiting", fileId }]);
    setInput("");
    setIsStreaming(true);
    setError(null);

    const updateAssistant = (patch: Partial<ChatMessage>) => {
      setMessages(prev => {
        const updated = [...prev];
        updated[assistantIdx] = { ...updated[assistantIdx], ...patch };
        return updated;
      });
    };

    let toolFailed = false;
    try {
      const { text, proposal } = await sendToAi(
        {
          mode: "chat",
          selection: validSelection,
          messages: newMessages
            .filter(m => m.fileId === fileId && m.content.trim() && m.status !== "error" && m.status !== "stopped")
            .map(m => ({ role: m.role, content: m.content })),
        },
        {
          onText: (t) => updateAssistant({ content: t, status: "streaming" }),
          onTool: (event) => {
            toolFailed ||= event.status === "error";
            updateAssistant({ activity: event.status === "started" ? "Preparing changes…" : undefined });
          },
        }
      );

      const edits = proposal?.edits ?? [];
      updateAssistant(
        edits.length > 0
          ? {
              content: text || "Proposed changes ready.",
              status: "pending_approval",
              proposal: { fileId, filename, source: latexSource, edits },
              activity: undefined,
            }
          : {
              content: toolFailed ? "I couldn’t stage that edit. Select the text you want to change and try again."
                : text || "The model returned an empty response. Try again or change the model.",
              status: "done",
              activity: undefined,
            }
      );
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        updateAssistant({ status: "stopped", activity: undefined });
        return;
      }
      const msg = err instanceof Error ? err.message : "Failed to get response";
      setError(msg);
      setMessages(prev => {
        const current = prev[assistantIdx];
        if (current && !current.content) return prev.slice(0, assistantIdx);
        const updated = [...prev];
        updated[assistantIdx] = { ...current, status: "error", activity: undefined };
        return updated;
      });
    } finally {
      finishRequest();
    }
  }, [input, fileId, filename, handleUndo, latexSource, messages, selection, sendToAi, setMessages, validSelection]);

  const handleStop = () => {
    abortRef.current?.abort();
    setTailorStage(stage => (stage === "drafting" ? "input" : stage === "generating" ? "drafted" : stage));
    setTailorActivity(null);
  };

  const handleApprove = useCallback(async (msgIdx: number) => {
    const proposal = messages[msgIdx]?.proposal;
    if (!proposal || changingResume.current) return;
    changingResume.current = true;
    const update = (patch: Partial<ChatMessage>) =>
      setMessages(previous => previous.map((message, index) => index === msgIdx ? { ...message, ...patch } : message));
    update({ status: "compiling", applyError: undefined });
    try {
      const applied = await onApply(proposal);
      update({ status: "done", applied });
    } catch (err) {
      update({ status: "pending_approval", applyError: err instanceof Error ? err.message : "Could not apply changes." });
    } finally {
      changingResume.current = false;
    }
  }, [messages, onApply, setMessages]);

  const handleDismiss = useCallback((msgIdx: number) => {
    setMessages(prev => {
      const updated = [...prev];
      updated[msgIdx] = {
        ...updated[msgIdx],
        status: "dismissed",
        proposal: undefined,
      };
      return updated;
    });
  }, [setMessages]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleDraftBullets = useCallback(async () => {
    if (!jobDescription.trim() || isStreaming) return;
    setIsStreaming(true);
    setTailorError(null);
    setTailorStage("drafting");
    setDraftBullets("");
    setPendingTailorFile(null);
    setTailorSummary("");
    try {
      const { text } = await sendToAi(
        {
          mode: "tailor-draft",
          messages: [{ role: "user", content: "Draft tailored bullet points for this job." }],
          jobDescription,
        },
        { onText: setDraftBullets }
      );
      if (!text.trim()) throw new Error("The model returned no draft. Try again or pick another model.");
      setDraftBullets(text.trim());
      setTailorStage("drafted");
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setTailorError(err instanceof Error ? err.message : "Failed to draft bullet points");
      setTailorStage("input");
    } finally {
      finishRequest();
    }
  }, [jobDescription, isStreaming, sendToAi]);

  const handleGenerateTailored = useCallback(async () => {
    if (!draftBullets.trim() || isStreaming) return;
    setIsStreaming(true);
    setTailorError(null);
    setTailorStage("generating");
    setTailorSummary("");
    setTailorActivity(null);
    try {
      const { text, proposal } = await sendToAi(
        {
          mode: "tailor-generate",
          messages: [{ role: "user", content: "Create the tailored resume file now." }],
          jobDescription,
          bullets: draftBullets,
        },
        { onText: setTailorSummary, onTool: (event) => setTailorActivity(toolActivity(event)) }
      );
      if (!proposal?.newFile) {
        throw new Error("The model didn't create a file. Try again, or pick a model that supports tool calling.");
      }
      setTailorSummary(text.trim());
      setPendingTailorFile(proposal.newFile);
      setTailorStage("ready");
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setTailorError(err instanceof Error ? err.message : "Failed to generate the tailored resume");
      setTailorStage("drafted");
    } finally {
      setTailorActivity(null);
      finishRequest();
    }
  }, [draftBullets, isStreaming, jobDescription, sendToAi]);

  const handleCreateTailoredFile = () => {
    if (!pendingTailorFile) return;
    onCreateFile(pendingTailorFile.filename, pendingTailorFile.content);
    setTailorStage("created");
  };

  const handleResetTailor = () => {
    setJobDescription("");
    setDraftBullets("");
    setTailorSummary("");
    setPendingTailorFile(null);
    setTailorError(null);
    setTailorStage("input");
  };

  const copySubscriptionPrompt = async () => {
    const instruction = handoffFields.instruction?.trim() || "Improve this bullet for clarity and impact.";
    const prompt = [
      "Rewrite the selected text from my LaTeX resume according to my request.",
      "Preserve the facts and any LaTeX commands in the selection. Return only the replacement LaTeX in one code block, ready to paste back.",
      `Request: ${instruction}`,
      "Selected LaTeX:",
      selectedText,
    ].join("\n\n");
    try {
      await navigator.clipboard.writeText(prompt);
      updateHandoff({ status: `Prompt copied. Paste it into ${preferences.subscription}.`, manualPrompt: "" });
    } catch {
      updateHandoff({ status: "Clipboard access failed. Select and copy the prompt below.", manualPrompt: prompt });
    }
  };

  const reviewReplacement = () => {
    if (!validSelection) return;
    const fenced = replacement.trim().match(/^```(?:latex|tex)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i);
    const replace = fenced?.[1] ?? replacement;
    if (!replace.trim() || replace === selectedText) {
      updateHandoff({ status: "Paste a rewritten version of the selected text." });
      return;
    }
    followMessages.current = true;
    setMessages(previous => [...previous, {
      role: "assistant",
      content: "Review the rewrite from your AI chat.",
      status: "pending_approval",
      proposal: {
        fileId,
        filename,
        source: latexSource,
        edits: [{ from: validSelection.from, find: selectedText, replace }],
      },
    }]);
    onClearSelection();
  };

  const providerLabel = method === "api" ? getProviderName(activeProvider) : `${preferences.subscription} handoff`;
  return (
    <div className="studio-chat flex h-full min-h-0 flex-col">
      <header className="studio-chat-header">
        <div>
          <h2>Assistant</h2>
          <p>{filename.replace(/\.tex$/i, "")}{providerLabel ? ` · ${providerLabel}` : ""}</p>
        </div>
        <button aria-label="Close assistant" onClick={onClose} className="studio-icon-button">×</button>
      </header>
      {selection && (
        <div className="flex items-start gap-2 border-b studio-border px-3 py-2 text-xs">
          <div className="min-w-0 flex-1">
            <p className="font-medium studio-ink">{validSelection ? `Selection in ${filename}` : "Selection changed. Select the text again."}</p>
            {validSelection && <p className="truncate studio-muted" title={selectedText}>{selectedText}</p>}
          </div>
          <button aria-label="Remove selection" onClick={onClearSelection} className="studio-muted studio-soft-hover">✕</button>
        </div>
      )}
      {method === "api" && !hasKeys ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm studio-ink">
          <p>{keysLoaded ? "Connect a provider to chat and edit inside FreeLaTeX." : "Loading providers…"}</p>
          {keysLoaded && <button onClick={openSettings} className="rounded studio-action px-3 py-2 font-semibold studio-action-label">Add an API key</button>}
        </div>
      ) : (
      <>
      {method === "api" && <div className="flex border-b studio-border px-2">
        {([["chat", "Chat"], ["tailor", "Tailor to a job"]] as const).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-3 py-1.5 text-[11px] font-medium border-b-2 -mb-px transition-colors ${
              tab === id ? "studio-selected-line studio-ink" : "border-transparent studio-muted studio-soft-hover"
            }`}
          >
            {label}
          </button>
        ))}
      </div>}

      {tab === "chat" || method === "subscription" ? (
        <>
          {/* Messages */}
          <div
            ref={messagesRef}
            onScroll={event => {
              const list = event.currentTarget;
              followMessages.current = list.scrollHeight - list.clientHeight - list.scrollTop < 64;
            }}
            className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
          >
            {method === "api" && messages.length === 0 && !isStreaming && (
              <div className="flex flex-col items-center justify-center h-full gap-2 text-center">
                <svg className="h-8 w-8 text-zinc-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
                  <path d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z" />
                </svg>
                <p className="text-sm studio-ink">What would you like to improve?</p>
                {validSelection && (
                  <button onClick={() => void handleSend("Improve this bullet for clarity and impact.")} className="rounded studio-tint px-3 py-1.5 text-xs studio-action-label">
                    Improve this bullet
                  </button>
                )}
              </div>
            )}
            {messages.map((msg, i) => {
              const progress = msg.status === "reverting" ? "Restoring original…"
                : msg.activity || (msg.status === "waiting" ? "Waiting for a reply…" : null);
              return (
              <div key={i} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`min-w-0 ${msg.role === "assistant" ? "w-full" : "max-w-[88%]"} rounded-xl px-3.5 py-3 text-sm leading-relaxed ${
                    msg.role === "user"
                      ? "studio-tint studio-ink"
                      : "border studio-border studio-card-fill studio-ink"
                  }`}
                >
                  {msg.content && (msg.role === "assistant"
                    ? <AssistantText text={msg.content} />
                    : <p className="whitespace-pre-wrap break-words">{msg.content}</p>)}
                  {progress && (
                    <p role="status" className={`flex items-center gap-2 text-xs studio-muted ${msg.content ? "mt-2" : ""}`}>
                      <Spinner color="studio-spinner" />{progress}
                    </p>
                  )}
                  {msg.status === "stopped" && <p className="text-xs studio-muted">Response stopped</p>}
                  {msg.status === "dismissed" && <p className="mt-2 text-xs studio-muted">Changes dismissed</p>}
                  {msg.status === "reverted" && <p role="status" className="mt-2 text-xs studio-accent">Original restored</p>}

                  {msg.status === "done" && msg.applied && (
                    <div className="mt-3 flex items-center justify-between gap-2 border-t studio-border pt-2 text-xs">
                      <span className="studio-accent">Applied to {msg.applied.filename}</span>
                      {i === latestApplied && (
                        <button onClick={() => void handleUndo()} disabled={isCheckingEdit || isStreaming}
                          className="rounded-md px-2 py-1 font-medium studio-ink studio-soft-hover disabled:opacity-50">
                          Undo
                        </button>
                      )}
                    </div>
                  )}

                  {msg.proposal && (
                    <div className="mt-3 pt-2 border-t studio-border">
                      <details open={msg.proposal.edits.length <= 3 ? true : undefined} className="text-xs">
                        <summary className="mb-2 cursor-pointer select-none font-medium studio-ink">
                          {msg.proposal.edits.length} {msg.proposal.edits.length === 1 ? "change" : "changes"} in {msg.proposal.filename}
                        </summary>
                      {msg.proposal.edits.map((edit, index) => (
                        <div key={index} className="mb-2 space-y-1 whitespace-pre-wrap break-words">
                          <del className="block rounded studio-diff-before p-2 studio-ink"><span className="sr-only">Before </span>{edit.find}</del>
                          <ins className="block rounded studio-tint p-2 studio-ink no-underline"><span className="sr-only">After </span>{edit.replace || "Remove selected text"}</ins>
                        </div>
                      ))}
                      </details>
                      {msg.status === "compiling" && <p role="status" className="flex min-h-8 items-center gap-2 text-xs studio-muted"><Spinner color="studio-spinner" />Checking the PDF…</p>}
                      {msg.status === "pending_approval" && (
                      <>
                      {msg.proposal.fileId !== fileId
                        ? <p className="mb-2 studio-accent">Open {msg.proposal.filename} to apply this change.</p>
                        : msg.proposal.source !== latexSource && <p className="mb-2 studio-accent">The file changed. Request a new rewrite.</p>}
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleApprove(i)}
                          disabled={isCheckingEdit || isStreaming || msg.proposal.fileId !== fileId || msg.proposal.source !== latexSource}
                          className="flex-1 rounded studio-action px-2 py-1.5 text-xs font-medium studio-action-label studio-action-hover disabled:opacity-50"
                        >
                          Check &amp; apply
                        </button>
                        <button
                          onClick={() => handleDismiss(i)}
                          className="flex-1 rounded studio-tint px-2 py-1.5 text-[10px] font-medium studio-ink studio-soft-hover transition-colors"
                        >
                          Dismiss
                        </button>
                      </div>
                      </>
                      )}
                    </div>
                  )}
                  {msg.applyError && <p role="alert" className="mt-2 whitespace-pre-wrap break-words text-xs studio-danger">{msg.applyError}</p>}
                </div>
              </div>
              );
            })}
          </div>

          {/* Error */}
          {method === "api" && error && (
            <div className="mx-3 mb-2 rounded-md border studio-border studio-tint px-3 py-1.5">
              <p className="text-xs studio-danger">{error}</p>
            </div>
          )}

          {/* Input */}
          {method === "api" ? <div className="border-t studio-border p-3">
            <div className="flex gap-2">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask AI to edit your resume..."
                aria-label="Message"
                rows={2}
                className="min-w-0 flex-1 resize-none rounded-lg border studio-border studio-card-fill px-3 py-2 text-sm studio-ink studio-placeholder studio-focus focus:outline-none"
                disabled={isStreaming}
              />
              {isStreaming ? (
                <button
                  onClick={handleStop}
                  aria-label="Stop response"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg studio-tint studio-action-label studio-soft-hover transition-colors self-end"
                >
                  <svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="6" y="6" width="12" height="12" rx="1" />
                  </svg>
                </button>
              ) : (
                <button
                  onClick={() => void handleSend()}
                  aria-label="Send message"
                  disabled={!canSend}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md studio-action studio-action-label studio-action-hover disabled:opacity-30 transition-colors self-end"
                >
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
                  </svg>
                </button>
              )}
            </div>
          </div> : (
            <div className="max-h-[55%] space-y-3 overflow-y-auto border-t studio-border p-3 text-xs studio-ink">
              {!validSelection && <p>In <strong>LaTeX source</strong>, select the text to rewrite and click <strong>Ask AI</strong>.</p>}
              {validSelection && (
                <>
                  <label className="block">Request
                    <input value={handoffFields.instruction ?? ""} onChange={event => updateHandoff({ instruction: event.target.value, manualPrompt: "", status: "" })}
                      placeholder="Improve this bullet for clarity and impact"
                      className="mt-1 w-full rounded border studio-border studio-card-fill p-2 studio-ink" />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <button onClick={() => void copySubscriptionPrompt()} className="rounded studio-tint px-2 py-1.5 studio-action-label studio-soft-hover">Copy prompt</button>
                    <a href={preferences.subscription === "Claude" ? "https://claude.ai/new" : "https://chatgpt.com/"} target="_blank" rel="noreferrer" className="underline">Open {preferences.subscription}</a>
                  </div>
                  {handoffFields.status && <p role="status">{handoffFields.status}</p>}
                  {handoffFields.manualPrompt && <textarea aria-label="Prompt to copy" readOnly value={handoffFields.manualPrompt} rows={4} className="w-full rounded border studio-border studio-card-fill p-2" />}
                  <label className="block">Paste the rewrite
                    <textarea value={replacement} onChange={event => updateHandoff({ replacement: event.target.value })} rows={3}
                      className="mt-1 w-full rounded border studio-border studio-card-fill p-2 studio-ink" />
                  </label>
                  <button onClick={reviewReplacement} disabled={!replacement.trim()} className="rounded studio-action px-3 py-1.5 font-medium studio-action-label disabled:opacity-50">
                    Review change
                  </button>
                </>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* Step 1: job description */}
          <div>
            <label className="text-[10px] font-medium uppercase tracking-wider studio-muted">1. Job description</label>
            <textarea
              value={jobDescription}
              onChange={(e) => setJobDescription(e.target.value)}
              placeholder="Paste the job description here..."
              rows={6}
              disabled={isStreaming}
              className="mt-1 w-full resize-y rounded-md border studio-border studio-card-fill px-3 py-2 text-xs studio-ink studio-placeholder studio-focus focus:outline-none disabled:opacity-60"
            />
            <button
              onClick={handleDraftBullets}
              disabled={!jobDescription.trim() || isStreaming}
              className="mt-1.5 w-full rounded-md studio-action px-3 py-1.5 text-xs font-semibold studio-action-label studio-action-hover disabled:opacity-50 transition-colors"
            >
              {tailorStage === "drafting" ? "Drafting..." : draftBullets ? "Redraft Tailored Points" : "Draft Tailored Points"}
            </button>
          </div>

          {/* Step 2: review drafted bullets */}
          {(tailorStage !== "input" || draftBullets) && (
            <div>
              <label className="text-[10px] font-medium uppercase tracking-wider studio-muted">
                2. Review &amp; edit the drafted points
              </label>
              {tailorStage === "drafting" && (
                <div className="mt-1 flex items-center gap-2"><Spinner color="studio-spinner" /><span className="text-[10px] studio-accent">Drafting bullet points...</span></div>
              )}
              <textarea
                value={draftBullets}
                onChange={(e) => setDraftBullets(e.target.value)}
                rows={10}
                disabled={isStreaming}
                className="mt-1 w-full resize-y rounded-md border studio-border studio-card-fill px-3 py-2 text-xs leading-relaxed studio-ink studio-focus focus:outline-none disabled:opacity-60"
              />
              <button
                onClick={handleGenerateTailored}
                disabled={!draftBullets.trim() || isStreaming}
                className="mt-1.5 w-full rounded-md studio-action px-3 py-1.5 text-xs font-semibold studio-action-label studio-action-hover disabled:opacity-50 transition-colors"
              >
                {tailorStage === "generating" ? "Generating..." : "Generate Tailored Resume"}
              </button>
            </div>
          )}

          {/* Step 3: generating / proposal */}
          {tailorStage === "generating" && (
            <div className="rounded-lg studio-card-fill px-3 py-2 text-xs studio-ink">
              <div className="flex items-center gap-2"><Spinner color="studio-spinner" /><span className="text-[10px] studio-accent">Writing the tailored resume...</span></div>
              {tailorActivity && <p className="mt-1.5 text-[10px] studio-muted break-words">{tailorActivity}</p>}
              {tailorSummary && <pre className="mt-1.5 whitespace-pre-wrap font-sans break-words">{tailorSummary}</pre>}
            </div>
          )}

          {tailorStage === "ready" && pendingTailorFile && (
            <div className="rounded-lg studio-card-fill px-3 py-2 text-xs studio-ink">
              <p className="text-[10px] font-medium uppercase tracking-wider studio-muted">3. New file</p>
              <p className="mt-1 font-mono text-green-300">{pendingTailorFile.filename}</p>
              {tailorSummary && <pre className="mt-1.5 whitespace-pre-wrap font-sans break-words">{tailorSummary}</pre>}
              <div className="mt-3 flex items-center gap-2 pt-2 border-t studio-border">
                <button
                  onClick={handleCreateTailoredFile}
                  className="flex-1 rounded studio-action px-2 py-1.5 text-[10px] font-medium studio-action-label studio-action-hover transition-colors"
                >
                  Create File
                </button>
                <button
                  onClick={() => { setPendingTailorFile(null); setTailorStage("drafted"); }}
                  className="flex-1 rounded studio-tint px-2 py-1.5 text-[10px] font-medium studio-ink studio-soft-hover transition-colors"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {tailorStage === "created" && pendingTailorFile && (
            <div className="rounded-lg border border-green-700/40 bg-green-900/10 px-3 py-2 text-xs studio-ink">
              <p className="studio-accent">Created {pendingTailorFile.filename} and opened it in the editor.</p>
              <button onClick={handleResetTailor} className="mt-2 text-[10px] studio-muted underline hover:text-zinc-200">
                Tailor for another job
              </button>
            </div>
          )}

          {tailorError && (
            <div className="rounded-md border studio-border studio-tint px-3 py-1.5">
              <p className="text-xs studio-danger">{tailorError}</p>
            </div>
          )}

          {isStreaming && (
            <button
              onClick={handleStop}
              className="w-full rounded-md border studio-border px-3 py-1.5 text-xs studio-danger studio-soft-hover transition-colors"
            >
              Stop
            </button>
          )}
        </div>
      )}
      </>
      )}
    </div>
  );
}
