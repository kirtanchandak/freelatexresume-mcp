"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { User } from "@supabase/supabase-js";

export interface SavedKey {
  id: string;
  provider: string;
  base_url: string | null;
}

interface BrowserKey extends SavedKey {
  api_key: string;
}

interface ApiKeysContextValue {
  savedKeys: SavedKey[];
  loaded: boolean;
  /** Anonymous SaaS users keep keys in this browser and send them with each request. */
  keysInBrowser: boolean;
  isFileSystem: boolean;
  saveKey: (provider: string, apiKey: string, baseUrl: string | null) => Promise<void>;
  deleteKey: (provider: string) => Promise<void>;
  getBrowserKey: (provider: string) => BrowserKey | undefined;
  settingsOpen: boolean;
  openSettings: () => void;
  closeSettings: () => void;
}

const BROWSER_KEYS_STORAGE = "freelatex-api-keys";

function readBrowserKeys(): BrowserKey[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(BROWSER_KEYS_STORAGE) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function toSavedKey({ id, provider, base_url }: SavedKey): SavedKey {
  return { id, provider, base_url };
}

const ApiKeysContext = createContext<ApiKeysContextValue | null>(null);

export function useApiKeys(): ApiKeysContextValue {
  const ctx = useContext(ApiKeysContext);
  if (!ctx) throw new Error("useApiKeys must be used inside ApiKeysProvider");
  return ctx;
}

export function ApiKeysProvider({ user, children }: { user: User | null; children: React.ReactNode }) {
  const isFileSystem = process.env.NEXT_PUBLIC_STORAGE_MODE === "filesystem";
  const keysInBrowser = !isFileSystem && !user;

  const [savedKeys, setSavedKeys] = useState<SavedKey[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const fetchServerKeys = useCallback(
    (): Promise<SavedKey[]> => fetch("/api/keys").then((r) => r.json()).then((d) => d.keys ?? []),
    []
  );

  useEffect(() => {
    const load = keysInBrowser
      ? Promise.resolve(readBrowserKeys().map(toSavedKey))
      : fetchServerKeys();
    load
      .then(setSavedKeys)
      .catch(() => setSavedKeys([]))
      .finally(() => setLoaded(true));
  }, [keysInBrowser, fetchServerKeys]);

  const saveKey = useCallback(async (provider: string, apiKey: string, baseUrl: string | null) => {
    if (keysInBrowser) {
      const keys = readBrowserKeys().filter((k) => k.provider !== provider);
      keys.push({ id: provider, provider, api_key: apiKey, base_url: baseUrl });
      localStorage.setItem(BROWSER_KEYS_STORAGE, JSON.stringify(keys));
      setSavedKeys(keys.map(toSavedKey));
      return;
    }
    const res = await fetch("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, apiKey, baseUrl: baseUrl ?? undefined }),
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.error || "Failed to save key");
    }
    setSavedKeys(await fetchServerKeys());
  }, [keysInBrowser, fetchServerKeys]);

  const deleteKey = useCallback(async (provider: string) => {
    if (keysInBrowser) {
      const keys = readBrowserKeys().filter((k) => k.provider !== provider);
      localStorage.setItem(BROWSER_KEYS_STORAGE, JSON.stringify(keys));
    } else {
      await fetch("/api/keys", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
    }
    setSavedKeys((prev) => prev.filter((k) => k.provider !== provider));
  }, [keysInBrowser]);

  const getBrowserKey = useCallback(
    (provider: string) => (keysInBrowser ? readBrowserKeys().find((k) => k.provider === provider) : undefined),
    [keysInBrowser]
  );

  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  const value = useMemo(
    () => ({
      savedKeys, loaded, keysInBrowser, isFileSystem, saveKey, deleteKey, getBrowserKey,
      settingsOpen, openSettings, closeSettings,
    }),
    [savedKeys, loaded, keysInBrowser, isFileSystem, saveKey, deleteKey, getBrowserKey, settingsOpen, openSettings, closeSettings]
  );

  return <ApiKeysContext.Provider value={value}>{children}</ApiKeysContext.Provider>;
}
