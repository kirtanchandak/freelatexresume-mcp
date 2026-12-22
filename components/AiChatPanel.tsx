"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { applyEdits, type ChatMode, type EditOperation } from "@/lib/aiHelpers";
import { getProvider, getProviderName } from "@/lib/aiProviders";
import { useApiKeys } from "./ApiKeysContext";

interface Message {
  role: "user" | "assistant";
  content: string;
  status?: "thinking" | "streaming" | "pending_approval" | "applying" | "compiling" | "done" | "dismissed" | "error";
  activity?: string;
  editsApplied?: number;
  pendingEdits?: EditOperation[];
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
  latexSource: string;
  onLatexChange: (newLatex: string) => void;
  onCompile: () => void | Promise<void>;
  onCreateFile: (name: string, content: string) => void;
  onClose: () => void;
}

type Tab = "chat" | "tailor";
type TailorStage = "input" | "drafting" | "drafted" | "generating" | "ready" | "created";

function toolActivity(event: ToolEvent): string {
  const label = event.name === "create_resume_file" ? "Creating tailored resume" : "Editing resume";
  if (event.status === "started") return `${label}...`;
  if (event.status === "error") return `${label} failed, retrying: ${event.error ?? ""}`;
  return `${label} done`;
}

function Spinner({ color }: { color: string }) {
  return <div className={`h-3 w-3 animate-spin rounded-full border-2 border-zinc-600 ${color}`} />;
}

export default function AiChatPanel({
  latexSource,
  onLatexChange,
  onCompile,
  onCreateFile,
  onClose,
}: AiChatPanelProps) {
  const { savedKeys, loaded: keysLoaded, keysInBrowser, getBrowserKey, openSettings } = useApiKeys();

  const [tab, setTab] = useState<Tab>("chat");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [preferredProvider, setPreferredProvider] = useState<string | null>(null);
  const [modelByProvider, setModelByProvider] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const [jobDescription, setJobDescription] = useState("");
  const [draftBullets, setDraftBullets] = useState("");
  const [tailorStage, setTailorStage] = useState<TailorStage>("input");
  const [tailorSummary, setTailorSummary] = useState("");
  const [tailorActivity, setTailorActivity] = useState<string | null>(null);
  const [pendingTailorFile, setPendingTailorFile] = useState<ProposedFile | null>(null);
  const [tailorError, setTailorError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onCompileRef = useRef(onCompile);
  useEffect(() => { onCompileRef.current = onCompile; }, [onCompile]);

  const hasKeys = savedKeys.length > 0;
  const activeProvider = savedKeys.some((k) => k.provider === preferredProvider)
    ? preferredProvider!
    : savedKeys[0]?.provider ?? "";
  const activeModel = modelByProvider[activeProvider] ?? getProvider(activeProvider)?.models[0] ?? "";
  const setActiveModel = (model: string) =>
    setModelByProvider((prev) => ({ ...prev, [activeProvider]: model }));

  // Auto-scroll
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Focus input
  useEffect(() => {
    inputRef.current?.focus();
  }, [hasKeys, tab]);

  /** Streams one agent run. Resolves with the final text and whatever the tools staged. */
  const sendToAi = useCallback(async (
    request: {
      mode: ChatMode;
      messages: { role: "user" | "assistant"; content: string }[];
      jobDescription?: string;
      bullets?: string;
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

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6);
        if (data === "[DONE]") continue;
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
    return { text, proposal };
  }, [keysInBrowser, getBrowserKey, activeProvider, activeModel, latexSource]);

  const finishRequest = () => {
    setIsStreaming(false);
    abortRef.current = null;
  };

  const handleSend = useCallback(async () => {
    if (!input.trim() || isStreaming) return;

    const userMessage: Message = { role: "user", content: input.trim() };
    const newMessages = [...messages, userMessage];
    const assistantIdx = newMessages.length;
    setMessages([...newMessages, { role: "assistant", content: "", status: "thinking" }]);
    setInput("");
    setIsStreaming(true);
    setError(null);

    const updateAssistant = (patch: Partial<Message>) => {
      setMessages(prev => {
        const updated = [...prev];
        updated[assistantIdx] = { ...updated[assistantIdx], ...patch };
        return updated;
      });
    };

    try {
      const { text, proposal } = await sendToAi(
        {
          mode: "chat",
          messages: newMessages
            .filter(m => m.content.trim() && m.status !== "error")
            .map(m => ({ role: m.role, content: m.content })),
        },
        {
          onText: (t) => updateAssistant({ content: t, status: "streaming" }),
          onTool: (event) => updateAssistant({ activity: toolActivity(event) }),
        }
      );

      const edits = proposal?.edits ?? [];
      updateAssistant(
        edits.length > 0
          ? { content: text || "Proposed changes ready.", status: "pending_approval", pendingEdits: edits, activity: undefined }
          : { content: text, status: "done", activity: undefined }
      );
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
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
  }, [input, isStreaming, messages, sendToAi]);

  const handleStop = () => {
    abortRef.current?.abort();
    finishRequest();
    setTailorStage(stage => (stage === "drafting" ? "input" : stage === "generating" ? "drafted" : stage));
    setTailorActivity(null);
  };

  const handleApprove = useCallback(async (msgIdx: number) => {
    const msg = messages[msgIdx];
    if (!msg?.pendingEdits) return;

    setMessages(prev => {
      const updated = [...prev];
      updated[msgIdx] = { ...updated[msgIdx], status: "applying" };
      return updated;
    });

    const { result, applied, failed } = applyEdits(latexSource, msg.pendingEdits);

    if (applied === 0) {
      setMessages(prev => {
        const updated = [...prev];
        updated[msgIdx] = {
          role: "assistant",
          content: "Couldn't match these edits to the current source. The resume changed since this suggestion was made.",
          status: "error",
        };
        return updated;
      });
      return;
    }

    onLatexChange(result);
    let statusMsg = msg.content || "Changes applied.";
    if (failed > 0) statusMsg += `\n\n${failed} edit(s) no longer matched the source and were skipped.`;
    setMessages(prev => {
      const updated = [...prev];
      updated[msgIdx] = { role: "assistant", content: statusMsg, status: "compiling", editsApplied: applied };
      return updated;
    });

    // Let the editor commit the new source before compiling it.
    await new Promise(r => setTimeout(r, 300));
    await onCompileRef.current();

    setMessages(prev => {
      const updated = [...prev];
      updated[msgIdx] = { ...updated[msgIdx], status: "done" };
      return updated;
    });
  }, [messages, latexSource, onLatexChange]);

  const handleDismiss = useCallback((msgIdx: number) => {
    setMessages(prev => {
      const updated = [...prev];
      updated[msgIdx] = {
        ...updated[msgIdx],
        content: (updated[msgIdx].content || "") + "\n\nChanges dismissed.",
        status: "dismissed",
        pendingEdits: undefined,
      };
      return updated;
    });
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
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

  if (!hasKeys) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-zinc-700 px-3 py-2">
          <span className="text-xs font-semibold text-zinc-300">AI</span>
          <button onClick={onClose} className="text-xs text-zinc-500 hover:text-zinc-300">Close</button>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          {keysLoaded && (
            <>
              <p className="text-xs text-zinc-400">
                Add your own API key to use AI chat and resume tailoring. No account needed.
              </p>
              <button
                onClick={openSettings}
                className="rounded-md bg-green-600 px-3 py-2 text-xs font-semibold text-white hover:bg-green-500 transition-colors"
              >
                Add an API key
              </button>
              <p className="text-[10px] text-zinc-600">You can manage keys anytime under Settings in the profile menu.</p>
            </>
          )}
        </div>
      </div>
    );
  }

  const modelSuggestions = getProvider(activeProvider)?.models ?? [];

  // Main chat view
  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-700 px-3 py-2">
        <div className="flex items-center gap-2">
          <svg className="h-3.5 w-3.5 text-green-400" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
          </svg>
          <span className="text-xs font-semibold text-zinc-300">AI</span>
        </div>
        <div className="flex items-center gap-1">
          {/* Provider selector */}
          <select
            value={activeProvider}
            onChange={(e) => setPreferredProvider(e.target.value)}
            className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400 focus:outline-none max-w-[80px]"
          >
            {savedKeys.map((k) => (
              <option key={k.provider} value={k.provider}>{getProviderName(k.provider)}</option>
            ))}
          </select>
          {/* Model: pick a suggestion or type any model id */}
          <input
            list="ai-model-options"
            value={activeModel}
            onChange={(e) => setActiveModel(e.target.value)}
            placeholder="model id"
            title="Model ID"
            className="w-[100px] rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400 placeholder:text-zinc-600 focus:outline-none"
          />
          <datalist id="ai-model-options">
            {modelSuggestions.map((m) => <option key={m} value={m} />)}
          </datalist>
          <button
            onClick={openSettings}
            title="Manage API keys (Settings)"
            className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-700 hover:text-zinc-300"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M12.22 2h-.44a2 2 0 00-2 2v.18a2 2 0 01-1 1.73l-.43.25a2 2 0 01-2 0l-.15-.08a2 2 0 00-2.73.73l-.22.38a2 2 0 00.73 2.73l.15.1a2 2 0 011 1.72v.51a2 2 0 01-1 1.74l-.15.09a2 2 0 00-.73 2.73l.22.38a2 2 0 002.73.73l.15-.08a2 2 0 012 0l.43.25a2 2 0 011 1.73V20a2 2 0 002 2h.44a2 2 0 002-2v-.18a2 2 0 011-1.73l.43-.25a2 2 0 012 0l.15.08a2 2 0 002.73-.73l.22-.39a2 2 0 00-.73-2.73l-.15-.08a2 2 0 01-1-1.74v-.5a2 2 0 011-1.74l.15-.09a2 2 0 00.73-2.73l-.22-.38a2 2 0 00-2.73-.73l-.15.08a2 2 0 01-2 0l-.43-.25a2 2 0 01-1-1.73V4a2 2 0 00-2-2z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
          <button
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-700 hover:text-zinc-300"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {/* Section tabs */}
      <div className="flex border-b border-zinc-700 px-2">
        {([["chat", "Chat"], ["tailor", "Tailor for Job"]] as const).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-3 py-1.5 text-[11px] font-medium border-b-2 -mb-px transition-colors ${
              tab === id ? "border-green-400 text-zinc-200" : "border-transparent text-zinc-500 hover:text-zinc-300"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "chat" ? (
        <>
          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {messages.length === 0 && !isStreaming && (
              <div className="flex flex-col items-center justify-center h-full gap-2 text-center">
                <svg className="h-8 w-8 text-zinc-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
                  <path d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z" />
                </svg>
                <p className="text-xs text-zinc-500">Ask AI to edit your resume</p>
                <p className="text-[10px] text-zinc-600">Try: &quot;Change my email to ...&quot;</p>
              </div>
            )}
            {messages.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[90%] rounded-lg px-3 py-2 text-xs leading-relaxed ${
                    msg.role === "user"
                      ? "bg-green-600/20 text-green-100"
                      : "bg-zinc-800 text-zinc-300"
                  }`}
                >
                  {/* Status indicator for assistant messages */}
                  {msg.role === "assistant" && msg.status && ["thinking", "streaming", "applying", "compiling"].includes(msg.status) && (
                    <div className="flex items-center gap-2 mb-2 pb-2 border-b border-zinc-700/50">
                      {msg.status === "thinking" && (
                        <><Spinner color="border-t-purple-400" /><span className="text-[10px] text-purple-400 font-medium">Thinking...</span></>
                      )}
                      {msg.status === "streaming" && (
                        <><Spinner color="border-t-blue-400" /><span className="text-[10px] text-blue-400 font-medium">Generating response...</span></>
                      )}
                      {msg.status === "applying" && (
                        <><Spinner color="border-t-yellow-400" /><span className="text-[10px] text-yellow-400 font-medium">Applying edits...</span></>
                      )}
                      {msg.status === "compiling" && (
                        <><Spinner color="border-t-green-400" /><span className="text-[10px] text-green-400 font-medium">Recompiling PDF...</span></>
                      )}
                    </div>
                  )}
                  {msg.activity && (
                    <p className="mb-1.5 text-[10px] text-zinc-500 break-words">{msg.activity}</p>
                  )}

                  {/* Content */}
                  {msg.content ? (
                    <pre className="whitespace-pre-wrap font-sans break-words">{msg.content}</pre>
                  ) : msg.status === "thinking" ? (
                    <div className="flex gap-1 py-1">
                      <div className="h-1.5 w-1.5 rounded-full bg-purple-500 animate-bounce" style={{ animationDelay: "0ms" }} />
                      <div className="h-1.5 w-1.5 rounded-full bg-purple-500 animate-bounce" style={{ animationDelay: "150ms" }} />
                      <div className="h-1.5 w-1.5 rounded-full bg-purple-500 animate-bounce" style={{ animationDelay: "300ms" }} />
                    </div>
                  ) : null}

                  {/* Done badge */}
                  {msg.role === "assistant" && msg.status === "done" && msg.editsApplied && (
                    <div className="mt-2 flex items-center gap-1.5 pt-2 border-t border-zinc-700/50">
                      <svg className="h-3 w-3 text-green-400" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
                      </svg>
                      <span className="text-[10px] text-green-400">{msg.editsApplied} edit(s) applied &amp; compiled</span>
                    </div>
                  )}

                  {/* Approval buttons */}
                  {msg.role === "assistant" && msg.status === "pending_approval" && (
                    <div className="mt-3 pt-2 border-t border-zinc-700/50">
                      <p className="mb-2 text-[10px] text-zinc-500">{msg.pendingEdits?.length} edit(s) ready to apply</p>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleApprove(i)}
                          className="flex-1 rounded bg-green-600 px-2 py-1.5 text-[10px] font-medium text-white hover:bg-green-500 transition-colors"
                        >
                          Apply Changes
                        </button>
                        <button
                          onClick={() => handleDismiss(i)}
                          className="flex-1 rounded bg-zinc-700 px-2 py-1.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-600 transition-colors"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>

          {/* Error */}
          {error && (
            <div className="mx-3 mb-2 rounded-md border border-red-800 bg-red-900/20 px-3 py-1.5">
              <p className="text-xs text-red-400">{error}</p>
            </div>
          )}

          {/* Input */}
          <div className="border-t border-zinc-700 p-3">
            <div className="flex gap-2">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask AI to edit your resume..."
                rows={2}
                className="flex-1 resize-none rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-green-500 focus:outline-none"
                disabled={isStreaming}
              />
              {isStreaming ? (
                <button
                  onClick={handleStop}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-red-600 text-white hover:bg-red-500 transition-colors self-end"
                >
                  <svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="6" y="6" width="12" height="12" rx="1" />
                  </svg>
                </button>
              ) : (
                <button
                  onClick={handleSend}
                  disabled={!input.trim()}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-green-600 text-white hover:bg-green-500 disabled:opacity-30 transition-colors self-end"
                >
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
                  </svg>
                </button>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* Step 1: job description */}
          <div>
            <label className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">1. Job description</label>
            <textarea
              value={jobDescription}
              onChange={(e) => setJobDescription(e.target.value)}
              placeholder="Paste the job description here..."
              rows={6}
              disabled={isStreaming}
              className="mt-1 w-full resize-y rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-green-500 focus:outline-none disabled:opacity-60"
            />
            <button
              onClick={handleDraftBullets}
              disabled={!jobDescription.trim() || isStreaming}
              className="mt-1.5 w-full rounded-md bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-500 disabled:opacity-50 transition-colors"
            >
              {tailorStage === "drafting" ? "Drafting..." : draftBullets ? "Redraft Tailored Points" : "Draft Tailored Points"}
            </button>
          </div>

          {/* Step 2: review drafted bullets */}
          {(tailorStage !== "input" || draftBullets) && (
            <div>
              <label className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                2. Review &amp; edit the drafted points
              </label>
              {tailorStage === "drafting" && (
                <div className="mt-1 flex items-center gap-2"><Spinner color="border-t-blue-400" /><span className="text-[10px] text-blue-400">Drafting bullet points...</span></div>
              )}
              <textarea
                value={draftBullets}
                onChange={(e) => setDraftBullets(e.target.value)}
                rows={10}
                disabled={isStreaming}
                className="mt-1 w-full resize-y rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs leading-relaxed text-zinc-200 focus:border-green-500 focus:outline-none disabled:opacity-60"
              />
              <button
                onClick={handleGenerateTailored}
                disabled={!draftBullets.trim() || isStreaming}
                className="mt-1.5 w-full rounded-md bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-500 disabled:opacity-50 transition-colors"
              >
                {tailorStage === "generating" ? "Generating..." : "Generate Tailored Resume"}
              </button>
            </div>
          )}

          {/* Step 3: generating / proposal */}
          {tailorStage === "generating" && (
            <div className="rounded-lg bg-zinc-800 px-3 py-2 text-xs text-zinc-300">
              <div className="flex items-center gap-2"><Spinner color="border-t-green-400" /><span className="text-[10px] text-green-400">Writing the tailored resume...</span></div>
              {tailorActivity && <p className="mt-1.5 text-[10px] text-zinc-500 break-words">{tailorActivity}</p>}
              {tailorSummary && <pre className="mt-1.5 whitespace-pre-wrap font-sans break-words">{tailorSummary}</pre>}
            </div>
          )}

          {tailorStage === "ready" && pendingTailorFile && (
            <div className="rounded-lg bg-zinc-800 px-3 py-2 text-xs text-zinc-300">
              <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">3. New file</p>
              <p className="mt-1 font-mono text-green-300">{pendingTailorFile.filename}</p>
              {tailorSummary && <pre className="mt-1.5 whitespace-pre-wrap font-sans break-words">{tailorSummary}</pre>}
              <div className="mt-3 flex items-center gap-2 pt-2 border-t border-zinc-700/50">
                <button
                  onClick={handleCreateTailoredFile}
                  className="flex-1 rounded bg-green-600 px-2 py-1.5 text-[10px] font-medium text-white hover:bg-green-500 transition-colors"
                >
                  Create File
                </button>
                <button
                  onClick={() => { setPendingTailorFile(null); setTailorStage("drafted"); }}
                  className="flex-1 rounded bg-zinc-700 px-2 py-1.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-600 transition-colors"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {tailorStage === "created" && pendingTailorFile && (
            <div className="rounded-lg border border-green-700/40 bg-green-900/10 px-3 py-2 text-xs text-zinc-300">
              <p className="text-green-400">Created {pendingTailorFile.filename} and opened it in the editor.</p>
              <button onClick={handleResetTailor} className="mt-2 text-[10px] text-zinc-400 underline hover:text-zinc-200">
                Tailor for another job
              </button>
            </div>
          )}

          {tailorError && (
            <div className="rounded-md border border-red-800 bg-red-900/20 px-3 py-1.5">
              <p className="text-xs text-red-400">{tailorError}</p>
            </div>
          )}

          {isStreaming && (
            <button
              onClick={handleStop}
              className="w-full rounded-md border border-red-800 px-3 py-1.5 text-xs text-red-400 hover:bg-red-900/20 transition-colors"
            >
              Stop
            </button>
          )}
        </div>
      )}
    </div>
  );
}
