"use client";

import { useCallback, useEffect, useRef } from "react";

export interface PdfRevision {
  id: number;
  blob: Blob;
}

function PdfFrame({ revision, visible, onReady }: {
  revision: PdfRevision;
  visible: boolean;
  onReady: (id: number) => void;
}) {
  const scheduled = useRef<number | null>(null);
  const ref = useCallback((frame: HTMLIFrameElement | null) => {
    if (!frame) return;
    const url = URL.createObjectURL(revision.blob);
    frame.src = `${url}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`;
    return () => URL.revokeObjectURL(url);
  }, [revision.blob]);

  useEffect(() => () => {
    if (scheduled.current !== null) cancelAnimationFrame(scheduled.current);
  }, []);

  return (
    <iframe
      ref={ref}
      title={visible ? "PDF Preview" : "Loading PDF Preview"}
      tabIndex={visible ? 0 : -1}
      aria-hidden={!visible}
      className={visible ? "pdf-frame is-visible" : "pdf-frame"}
      onLoad={() => {
        if (visible) return;
        if (scheduled.current !== null) cancelAnimationFrame(scheduled.current);
        // Give the native viewer a paint before swapping the visible frame.
        scheduled.current = requestAnimationFrame(() => {
          scheduled.current = requestAnimationFrame(() => onReady(revision.id));
        });
      }}
    />
  );
}

export default function PdfPreview({ displayed, pending, isLoading, error, onReady }: {
  displayed: PdfRevision | null;
  pending: PdfRevision | null;
  isLoading: boolean;
  error: string | null;
  onReady: (id: number) => void;
}) {
  return (
    <div className="studio-pdf">
      {error && (
        <details className="pdf-error" open={!displayed}>
          <summary>{displayed ? "Compilation failed. Showing the last successful PDF." : "Compilation failed"}</summary>
          <pre>{error}</pre>
        </details>
      )}
      <div className="pdf-stack">
        {!displayed && !error && <p className="pdf-placeholder" role="status">{isLoading || pending ? "Preparing preview…" : "Recompile to preview this resume."}</p>}
        {[displayed, pending].map(revision => revision && (
          <PdfFrame key={revision.id} revision={revision} visible={revision === displayed} onReady={onReady} />
        ))}
      </div>
    </div>
  );
}
