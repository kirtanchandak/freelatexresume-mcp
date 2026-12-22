"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { EditorView, basicSetup } from "codemirror";
import { EditorState } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { indentWithTab, isolateHistory } from "@codemirror/commands";
import type { ResumeSelection } from "@/lib/aiHelpers";

interface LatexEditorProps {
  value: string;
  onChange: (value: string, fromHistory: boolean) => void;
  onSelection: (selection: ResumeSelection | null) => void;
  viewRef: React.RefObject<EditorView | null>;
}

export default function LatexEditor({ value, onChange, onSelection, viewRef }: LatexEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const initialValue = useRef(value);
  const callbacks = useRef({ onChange, onSelection });

  useEffect(() => {
    callbacks.current = { onChange, onSelection };
  }, [onChange, onSelection]);

  useEffect(() => {
    if (!editorRef.current) return;

    const state = EditorState.create({
      doc: initialValue.current,
      extensions: [
        basicSetup,
        keymap.of([indentWithTab]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some(tr => tr.isUserEvent("input.ai"))) {
            const fromHistory = update.transactions.some(tr => tr.isUserEvent("undo") || tr.isUserEvent("redo"));
            callbacks.current.onChange(update.state.doc.toString(), fromHistory);
          }
          if (update.selectionSet || update.docChanged) {
            const { from, to } = update.state.selection.main;
            callbacks.current.onSelection(from < to && update.state.sliceDoc(from, to).trim() ? { from, to } : null);
          }
        }),
        EditorView.theme({
          "&": {
            height: "100%",
            fontSize: "13px",
            backgroundColor: "var(--studio-surface)",
            color: "var(--studio-ink)",
          },
          ".cm-scroller": {
            overflow: "auto",
            fontFamily: "var(--font-geist-mono), 'Fira Code', 'Cascadia Code', monospace",
          },
          ".cm-cursor": { borderLeftColor: "var(--studio-ink)" },
          ".cm-gutters": {
            backgroundColor: "var(--studio-ground)",
            borderRight: "1px solid var(--studio-line)",
            color: "var(--studio-muted)",
          },
          ".cm-activeLineGutter": {
            backgroundColor: "var(--studio-tint)",
          },
          ".cm-activeLine": {
            backgroundColor: "var(--studio-tint)",
          },
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: editorRef.current,
    });

    viewRef.current = view;

    return () => {
      view.destroy();
      if (viewRef.current === view) viewRef.current = null;
    };
  }, [viewRef]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    let from = 0;
    let to = current.length;
    let end = value.length;
    while (from < to && from < end && current[from] === value[from]) from++;
    while (to > from && end > from && current[to - 1] === value[end - 1]) {
      to--;
      end--;
    }
    const { scrollTop, scrollLeft } = view.scrollDOM;
    view.dispatch({
      changes: { from, to, insert: value.slice(from, end) },
      annotations: isolateHistory.of("full"),
      userEvent: "input.ai",
    });
    view.requestMeasure({
      read: () => null,
      write: () => view.scrollDOM.scrollTo({ top: scrollTop, left: scrollLeft }),
    });
  }, [value, viewRef]);

  return (
    <div
      ref={editorRef}
      className="h-full w-full overflow-hidden"
    />
  );
}
