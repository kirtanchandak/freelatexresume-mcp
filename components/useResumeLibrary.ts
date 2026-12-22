"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { defaultLatexTemplate } from "@/lib/defaultTemplate";

export interface ResumeFile {
  id: string;
  name: string;
  content: string;
  updatedAt?: string;
}

const storageKey = "freelatex-files";
const sample = { id: "1", name: "Sample resume.tex", content: defaultLatexTemplate };

function browserFiles(): ResumeFile[] {
  const value = localStorage.getItem(storageKey);
  if (!value) return [sample];
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error("The browser library could not be read.");
  return parsed;
}

interface Library {
  files: ResumeFile[];
  target: { owner: string; rowId?: string };
}

export function useResumeLibrary() {
  const [supabase] = useState(createClient);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!supabase);
  const [library, setLibrary] = useState<Library | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "unsaved">("saved");
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const persisted = useRef<Library | null>(null);
  const writes = useRef(Promise.resolve());
  const isFileSystem = process.env.NEXT_PUBLIC_STORAGE_MODE === "filesystem";
  const owner = isFileSystem ? "filesystem" : user?.id ?? "browser";

  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setAuthReady(true);
    });
    return () => subscription.unsubscribe();
  }, [supabase]);

  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;
    const controller = new AbortController();

    async function load() {
      const target: Library["target"] = { owner };
      let files: ResumeFile[];
      let migrate = false;
      if (isFileSystem) {
        const response = await fetch("/api/resume", { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load the local resume library.");
        const data = await response.json();
        files = data.files ?? [{ ...sample, content: data.content ?? sample.content }];
      } else if (owner === "browser") {
        files = browserFiles();
      } else {
        if (!supabase) throw new Error("Cloud storage is unavailable.");
        const { data, error } = await supabase.from("resumes").select("id, files")
          .eq("user_id", owner).order("updated_at", { ascending: false }).limit(1)
          .abortSignal(controller.signal).maybeSingle();
        if (error) throw new Error(error.message);
        target.rowId = data?.id;
        files = data ? data.files as ResumeFile[] : browserFiles();
        migrate = !data && localStorage.getItem(storageKey) !== null;
      }
      if (cancelled) return;
      const loaded = { files, target };
      persisted.current = migrate ? null : loaded;
      setLoadError("");
      setSaveState("saved");
      setLibrary(loaded);
    }

    load().catch(error => {
      if (!cancelled) setLoadError(error instanceof Error ? error.message : "Could not load your resumes.");
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [authReady, isFileSystem, owner, retry, supabase]);

  const current = library?.target.owner === owner && authReady ? library : null;
  useEffect(() => {
    if (!current || current === persisted.current) return;
    const { files, target } = current;
    let superseded = false;
    const timer = setTimeout(() => {
      setSaveState("saving");
      writes.current = writes.current.then(async () => {
        if (superseded) return;
        try {
          if (target.owner === "browser") {
            localStorage.setItem(storageKey, JSON.stringify(files));
          } else if (target.owner === "filesystem") {
            const response = await fetch("/api/resume", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ files }),
            });
            if (!response.ok) throw new Error("Could not save the resume library.");
          } else if (supabase) {
            if (target.rowId) {
              const { error } = await supabase.from("resumes")
                .update({ files, updated_at: new Date().toISOString() })
                .eq("id", target.rowId).eq("user_id", target.owner);
              if (error) throw error;
            } else {
              const { data, error } = await supabase.from("resumes")
                .insert({ user_id: target.owner, files }).select("id").single();
              if (error) throw error;
              target.rowId = data.id;
            }
          }
          if (!superseded) {
            persisted.current = current;
            setSaveState("saved");
          }
        } catch {
          if (!superseded) setSaveState("unsaved");
        }
      });
    }, target.owner === "browser" ? 0 : 450);
    return () => {
      superseded = true;
      clearTimeout(timer);
    };
  }, [current, supabase]);

  const changeFiles = useCallback((update: (files: ResumeFile[]) => ResumeFile[]) => {
    setLibrary(previous => previous?.target.owner === owner
      ? { ...previous, files: update(previous.files) }
      : previous);
  }, [owner]);

  const retryLoad = () => {
    setLoadError("");
    setRetry(value => value + 1);
  };

  return {
    user, supabase, owner, isFileSystem, saveState,
    files: current?.files,
    loadError: current ? "" : loadError,
    changeFiles, retryLoad,
  };
}
