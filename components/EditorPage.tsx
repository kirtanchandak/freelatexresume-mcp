"use client";

import { useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import { defaultLatexTemplate } from "@/lib/defaultTemplate";
import { ApiKeysProvider } from "./ApiKeysContext";
import AuthButton from "./AuthButton";
import ResumeEditor from "./ResumeEditor";
import ResumeLibrary, { resumeTitle } from "./ResumeLibrary";
import StudioSettings from "./StudioSettings";
import StudioProfile from "./StudioProfile";
import { useResumeLibrary, type ResumeFile } from "./useResumeLibrary";
import type { ChatMessage } from "./AiChatPanel";

const emptyChat: ChatMessage[] = [];

function uniqueName(files: ResumeFile[], name: string) {
  const base = resumeTitle(name.trim()).trim().replace(/[\/\\]/g, "-") || "Untitled resume";
  const names = new Set(files.map(file => file.name.toLowerCase()));
  let filename = `${base}.tex`;
  for (let number = 2; names.has(filename.toLowerCase()); number++) filename = `${base} ${number}.tex`;
  return filename;
}

function goTo(url: string) {
  if (url !== window.location.pathname + window.location.search) {
    window.history.pushState(null, "", url);
    window.scrollTo(0, 0);
  }
}

const openSettings = () => goTo("/?view=settings");
const openProfile = () => goTo("/?view=profile");
const openResume = (id: string) => goTo(`/?resume=${encodeURIComponent(id)}`);

export default function EditorPage() {
  const params = useSearchParams();
  const view = params.get("view");
  const resumeId = params.get("resume");
  const { user, supabase, owner, files, loadError, changeFiles, retryLoad, isFileSystem, saveState } = useResumeLibrary();
  const [chats, setChats] = useState<Record<string, ChatMessage[]>>({});
  const resume = files?.find(file => file.id === resumeId);
  const chatKey = `${owner}:${resumeId}`;

  const changeChat = useCallback((action: React.SetStateAction<ChatMessage[]>) => {
    setChats(previous => ({
      ...previous,
      [chatKey]: typeof action === "function" ? action(previous[chatKey] ?? emptyChat) : action,
    }));
  }, [chatKey]);

  const createResume = (name: string, content = defaultLatexTemplate, open = true) => {
    const id = crypto.randomUUID();
    const updatedAt = new Date().toISOString();
    changeFiles(previous => [
      { id, name: uniqueName(previous, name), content, updatedAt },
      ...previous,
    ]);
    if (open) openResume(id);
  };

  const renameResume = (id: string, name: string) => {
    const updatedAt = new Date().toISOString();
    changeFiles(previous => previous.map(file => file.id === id
      ? { ...file, name: uniqueName(previous.filter(other => other.id !== id), name), updatedAt }
      : file));
  };

  const removeResume = (id: string) => {
    changeFiles(previous => previous.filter(file => file.id !== id));
    setChats(previous => {
      const next = { ...previous };
      delete next[`${owner}:${id}`];
      return next;
    });
  };

  const updateResume = useCallback((id: string, content: string) => {
    const updatedAt = new Date().toISOString();
    changeFiles(previous => previous.map(file => file.id === id ? { ...file, content, updatedAt } : file));
  }, [changeFiles]);

  return (
    <ApiKeysProvider key={owner} user={user} openSettings={openSettings}>
      <div className={`paper-studio${resume && !view ? " studio-workspace" : ""}`}>
        {(!resume || view) && <header className="studio-header">
          <button className="studio-brand" onClick={() => goTo("/")} aria-label="FreeLaTeX resume library"><span aria-hidden="true">ƒ</span> FreeLaTeX</button>
          <nav className="studio-nav" aria-label="Workspace">
            <button onClick={() => goTo("/")} aria-current={!view ? "page" : undefined}>Resumes</button>
            <button onClick={openSettings} aria-current={view === "settings" ? "page" : undefined}>Settings</button>
            <button onClick={openProfile} aria-current={view === "profile" ? "page" : undefined}>Profile</button>
          </nav>
          <div className="studio-auth"><AuthButton /></div>
        </header>}
        {view === "settings" ? <StudioSettings /> : view === "profile" ? <StudioProfile key={user?.id ?? "guest"} user={user} supabase={supabase} /> : loadError ? (
          <main className="studio-section"><h1>Couldn’t open your resumes</h1><p role="alert" className="studio-muted my-4">{loadError}</p><button className="studio-button primary" onClick={retryLoad}>Try again</button></main>
        ) : !files ? (
          <main className="studio-section"><p role="status" className="studio-muted">Loading resumes…</p></main>
        ) : resume ? (
          <ResumeEditor
            key={chatKey}
            resume={resume}
            saveState={saveState}
            onBack={() => goTo("/")}
            onChange={updateResume}
            onCreateVersion={createResume}
            messages={chats[chatKey] ?? emptyChat}
            setMessages={changeChat}
            account={<AuthButton compact onProfile={openProfile} />}
          />
        ) : resumeId ? (
          <main className="studio-section"><h1>Resume not found</h1><p className="studio-muted my-4">This resume isn’t in the current library.</p><button className="studio-button primary" onClick={() => goTo("/")}>Back to resumes</button></main>
        ) : (
          <ResumeLibrary
            files={files}
            canRemove={file => !(isFileSystem && (file.id === "1" || file.name === "main.tex"))}
            onOpen={openResume}
            onCreate={createResume}
            onRename={renameResume}
            onDuplicate={file => createResume(`${resumeTitle(file.name)} copy`, file.content, false)}
            onRemove={removeResume}
          />
        )}
      </div>
    </ApiKeysProvider>
  );
}
