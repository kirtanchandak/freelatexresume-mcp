"use client";

import { useEffect, useRef, useState } from "react";
import type { ResumeFile } from "./useResumeLibrary";

export function resumeTitle(name: string) {
  return name.replace(/\.tex$/i, "");
}

function ResumeCover({ file }: { file: ResumeFile }) {
  const sections = [...file.content.matchAll(/\\section\*?\{([^{}]+)\}/g)].slice(0, 4);
  const candidateMatch = /\\(?:Huge|huge|LARGE|Large)\s+(?:\\(?:scshape|bfseries)\s+)?([^{}\\\n]+)/.exec(file.content);
  return (
    <span className="resume-cover" aria-hidden="true">
      <span className="resume-mini">
        <span className="resume-mini-name">{candidateMatch?.[1].trim() || resumeTitle(file.name)}</span>
        <span className="resume-mini-meta">{resumeTitle(file.name)}</span>
        {sections.length ? sections.map(([text, section], index) => (
          <span className="resume-mini-section" key={`${text}-${index}`}>
            <span>{section.replace(/\\&/g, "&")}</span><i /><i />
          </span>
        )) : <span className="resume-mini-section"><i /><i /><i /></span>}
      </span>
    </span>
  );
}

interface Props {
  files: ResumeFile[];
  canRemove: (file: ResumeFile) => boolean;
  onOpen: (id: string) => void;
  onCreate: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (file: ResumeFile) => void;
  onRemove: (id: string) => void;
}

export default function ResumeLibrary({ files, canRemove, onOpen, onCreate, onRename, onDuplicate, onRemove }: Props) {
  const [action, setAction] = useState<{ kind: "create" } | { kind: "rename" | "remove"; file: ResumeFile } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (action && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [action]);

  return (
    <main className="studio-section">
      <header className="studio-intro">
        <div><h1>Your resumes</h1><p>Keep a base resume and a version for each role.</p></div>
        <button className="studio-button primary" onClick={() => setAction({ kind: "create" })}><span aria-hidden="true">＋</span> New resume</button>
      </header>
      {files.length === 0 ? <p className="studio-card studio-empty">Your library is empty. Create a resume to get started.</p> : (
        <div className="resume-shelf">
          {files.map(file => (
            <article key={file.id} className="resume-card">
              <button type="button" className="resume-cover-button" aria-label={`Open ${resumeTitle(file.name)}`} onClick={() => onOpen(file.id)}>
                <ResumeCover file={file} />
              </button>
              <div className="resume-meta">
                <div className="min-w-0">
                  <button className="resume-name" onClick={() => onOpen(file.id)}>{resumeTitle(file.name)}</button>
                  <p>{file.updatedAt ? `Edited ${new Date(file.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : "LaTeX resume"}</p>
                </div>
                <details className="resume-menu">
                  <summary aria-label={`Actions for ${resumeTitle(file.name)}`}>···</summary>
                  <div className="resume-actions" onClick={event => event.currentTarget.closest("details")?.removeAttribute("open")}>
                    <button onClick={() => setAction({ kind: "rename", file })}>Rename</button>
                    <button onClick={() => onDuplicate(file)}>Duplicate</button>
                    {canRemove(file) && <button className="studio-danger" onClick={() => setAction({ kind: "remove", file })}>Delete</button>}
                  </div>
                </details>
              </div>
            </article>
          ))}
        </div>
      )}
      {action && (
        <dialog className="studio-dialog" ref={dialogRef} aria-labelledby="resume-dialog-title" onClose={() => setAction(null)}>
          <form onSubmit={event => {
            event.preventDefault();
            const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
            if (action.kind !== "remove" && !name.replace(/\.tex$/i, "").trim()) return;
            if (action.kind === "create") onCreate(name);
            if (action.kind === "rename") onRename(action.file.id, name);
            if (action.kind === "remove") onRemove(action.file.id);
            dialogRef.current?.close();
          }}>
            <h2 id="resume-dialog-title">{action.kind === "create" ? "New resume" : action.kind === "rename" ? "Rename resume" : "Delete resume?"}</h2>
            {action.kind === "remove" ? (
              <p className="studio-muted my-3">“{resumeTitle(action.file.name)}” will be removed from your library.</p>
            ) : (
              <label className="studio-field">Resume name
                <input name="name" defaultValue={action.kind === "rename" ? resumeTitle(action.file.name) : ""} required maxLength={80} autoFocus />
              </label>
            )}
            <div className="studio-dialog-actions">
              <button type="button" className="studio-button" onClick={() => dialogRef.current?.close()}>Cancel</button>
              <button type="submit" className="studio-button primary">{action.kind === "remove" ? "Delete resume" : action.kind === "create" ? "Create resume" : "Save name"}</button>
            </div>
          </form>
        </dialog>
      )}
    </main>
  );
}
