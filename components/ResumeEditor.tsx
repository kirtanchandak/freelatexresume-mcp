"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { redo, undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import type { EditorView } from "@codemirror/view";
import { applyEdits, type ResumeSelection } from "@/lib/aiHelpers";
import AiChatPanel, { type AppliedEdit, type ChatMessage, type EditProposal, type SelectionContext } from "./AiChatPanel";
import PdfPreview, { type PdfRevision } from "./PdfPreview";
import { resumeTitle } from "./ResumeLibrary";
import type { ResumeFile } from "./useResumeLibrary";

const LatexEditor = dynamic(() => import("./LatexEditor"), { ssr: false });

async function compileSource(source: string): Promise<Blob> {
  const response = await fetch("/api/compile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ latex: source }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.details || error.error || "Compilation failed.");
  }
  return response.blob();
}

interface Props {
  resume: ResumeFile;
  saveState: "saved" | "saving" | "unsaved";
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onBack: () => void;
  onChange: (id: string, content: string) => void;
  onCreateVersion: (name: string, content: string) => void;
  account: React.ReactNode;
}

export default function ResumeEditor({ resume, saveState, messages, setMessages, onBack, onChange, onCreateVersion, account }: Props) {
  const [pane, setPane] = useState<"preview" | "source">("preview");
  const [chatOpen, setChatOpen] = useState(true);
  const [selection, setSelection] = useState<ResumeSelection | null>(null);
  const [chatSelection, setChatSelection] = useState<SelectionContext | null>(null);
  const [pdf, setPdf] = useState<{ displayed: PdfRevision | null; pending: PdfRevision | null }>({ displayed: null, pending: null });
  const [isCompiling, setIsCompiling] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const requestId = useRef(0);
  const current = useRef<ResumeFile | null>(resume);
  const editorView = useRef<EditorView | null>(null);

  useLayoutEffect(() => {
    current.current = resume;
    return () => { current.current = null; };
  }, [resume]);

  const publishPdf = (id: number, blob: Blob) => {
    setPdf(previous => ({ ...previous, pending: { id, blob } }));
  };

  const previewReady = useCallback((id: number) => {
    setPdf(previous => previous.pending?.id === id
      ? { displayed: previous.pending, pending: null }
      : previous);
  }, []);

  const compileFile = useCallback(async (source: string) => {
    const id = ++requestId.current;
    setIsCompiling(true);
    setCompileError(null);
    try {
      const blob = await compileSource(source);
      if (requestId.current === id && current.current?.content === source) publishPdf(id, blob);
    } catch (error) {
      if (requestId.current === id && current.current?.content === source) {
        setCompileError(error instanceof Error ? error.message : "Compilation failed.");
      }
    } finally {
      if (requestId.current === id && current.current) setIsCompiling(false);
    }
  }, []);

  const recompile = useCallback(() => {
    if (current.current) void compileFile(current.current.content);
  }, [compileFile]);

  useEffect(() => {
    recompile();
  }, [recompile]);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        recompile();
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [recompile]);

  const changeSource = useCallback((content: string, fromHistory: boolean) => {
    if (!current.current) return;
    const file = current.current;
    current.current = { ...file, content };
    onChange(file.id, content);
    if (fromHistory) void compileFile(content);
  }, [compileFile, onChange]);

  const replaceSource = useCallback(async (fileId: string, before: string, after: string, restoring = false) => {
    const assertCurrent = () => {
      if (current.current?.id !== fileId || current.current.content !== before) {
        throw new Error("The source changed. Request a new edit for the current version.");
      }
    };
    assertCurrent();
    let blob: Blob | undefined;
    let compileFailure: string | null = null;
    try {
      blob = await compileSource(after);
    } catch (error) {
      if (!restoring) throw error;
      compileFailure = error instanceof Error ? error.message : "Compilation failed.";
    }
    assertCurrent();
    ++requestId.current;
    changeSource(after, false);
    setChatSelection(context => context?.source === before ? null : context);
    setIsCompiling(false);
    setCompileError(compileFailure);
    if (blob) publishPdf(requestId.current, blob);
  }, [changeSource]);

  const applyProposal = useCallback(async (proposal: EditProposal): Promise<AppliedEdit> => {
    const after = applyEdits(proposal.source, proposal.edits);
    if (after === null || after === proposal.source) throw new Error("There is no change to apply.");
    await replaceSource(proposal.fileId, proposal.source, after);
    return { fileId: proposal.fileId, filename: proposal.filename, before: proposal.source, after };
  }, [replaceSource]);

  const undoProposal = useCallback((edit: AppliedEdit) =>
    replaceSource(edit.fileId, edit.after, edit.before, true), [replaceSource]);

  const exportPdf = () => {
    const blob = (pdf.pending ?? pdf.displayed)?.blob;
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const download = document.createElement("a");
    download.href = url;
    download.download = `${resumeTitle(resume.name)}.pdf`;
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const askAboutSelection = () => {
    if (!selection) return;
    setChatSelection({ fileId: resume.id, source: resume.content, range: selection });
    setChatOpen(true);
  };

  const status = { saved: "Saved", saving: "Saving…", unsaved: "Unsaved changes" }[saveState];

  return (
    <main className="studio-editor">
      <header className="studio-docbar">
        <div className="studio-doc-id">
          <button className="studio-back" onClick={onBack} aria-label="Back to resumes" title="Back to resumes">← <span>Resumes</span></button>
          <h1 title={resumeTitle(resume.name)}>{resumeTitle(resume.name)}</h1>
          <span className="studio-saved" role="status" title={status}><span>{status}</span></span>
        </div>
        <div className="studio-view-controls">
          <div className="studio-segment" aria-label="Editor view">
            <button aria-pressed={pane === "preview"} onClick={() => setPane("preview")}>PDF preview</button>
            <button aria-pressed={pane === "source"} onClick={() => setPane("source")}>LaTeX source</button>
          </div>
          <button className="studio-icon-button studio-recompile" onClick={recompile} disabled={isCompiling}
            aria-label={isCompiling ? "Compiling PDF" : "Recompile"} title="Recompile (⌘/Ctrl + Enter)">
            <svg className={isCompiling ? "studio-rotate" : undefined} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 11a8 8 0 0 0-14-4L3 10m0-5v5h5m-4 3a8 8 0 0 0 14 4l3-3m0 5v-5h-5" />
            </svg>
          </button>
        </div>
        <div className="studio-doc-actions">
          <button className="studio-button compact" aria-pressed={chatOpen} onClick={() => setChatOpen(open => !open)}>Assistant</button>
          <button className="studio-button primary compact" disabled={!pdf.displayed && !pdf.pending} onClick={exportPdf}>Export PDF</button>
          <div className="studio-editor-account">{account}</div>
        </div>
      </header>
      <div className={`studio-editor-layout${chatOpen ? " with-assistant" : ""}`}>
        <section className="studio-work" aria-label="Resume workspace">
          <div className="studio-preview" hidden={pane !== "preview"}>
            <PdfPreview displayed={pdf.displayed} pending={pdf.pending} isLoading={isCompiling} error={compileError} onReady={previewReady} />
          </div>
          <div className="studio-source" hidden={pane !== "source"}>
            <div className="studio-sourcebar">
              <button onClick={() => { if (editorView.current) undo(editorView.current); }}>Undo</button>
              <button onClick={() => { if (editorView.current) redo(editorView.current); }}>Redo</button>
              <button onClick={() => { if (editorView.current) openSearchPanel(editorView.current); }}>Find</button>
              {selection && <button className="studio-button primary compact ml-auto" onClick={askAboutSelection}>Ask AI</button>}
            </div>
            <div className="studio-code">
              <LatexEditor value={resume.content} onChange={changeSource} onSelection={setSelection} viewRef={editorView} />
            </div>
          </div>
        </section>
        <aside className="studio-assistant" aria-label="Resume assistant" hidden={!chatOpen}>
          <AiChatPanel
            isOpen={chatOpen}
            latexSource={resume.content}
            fileId={resume.id}
            filename={resume.name}
            selection={chatSelection}
            onClearSelection={() => setChatSelection(null)}
            onApply={applyProposal}
            onUndo={undoProposal}
            onCreateFile={onCreateVersion}
            onClose={() => setChatOpen(false)}
            messages={messages}
            setMessages={setMessages}
          />
        </aside>
      </div>
    </main>
  );
}
