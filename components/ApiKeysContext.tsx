"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { getProvider } from "@/lib/aiProviders";

export interface SavedKey {
  id: string;
  provider: string;
  base_url: string | null;
}

interface BrowserKey extends SavedKey {
  api_key: string;
}

interface AiPreferences {
  method: "api" | "subscription" | "auto";
  subscription: "ChatGPT" | "Claude";
  provider: string;
  models: Record<string, string>;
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
  preferences: AiPreferences;
  setPreferences: (update: Partial<AiPreferences>) => void;
  activeMethod: "api" | "subscription";
  activeProvider: string;
  activeModel: string;
  openSettings: () => void;
}

const BROWSER_KEYS_STORAGE = "freelatex-api-keys";
const defaultPreferences: AiPreferences = { method: "auto", subscription: "ChatGPT", provider: "", models: {} };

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

export function ApiKeysProvider({ user, children, openSettings }: { user: User | null; children: React.ReactNode; openSettings: () => void }) {
  const isFileSystem = process.env.NEXT_PUBLIC_STORAGE_MODE === "filesystem";
  const keysInBrowser = !isFileSystem && !user;

  const [savedKeys, setSavedKeys] = useState<SavedKey[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [preferences, setStoredPreferences] = useState(defaultPreferences);
  const preferenceKey = `freelatex-ai-preferences:${user?.id ?? (isFileSystem ? "local" : "browser")}`;

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const stored = JSON.parse(localStorage.getItem(preferenceKey) ?? "{}");
        setStoredPreferences({ ...defaultPreferences, ...stored });
      } catch {
        setStoredPreferences(defaultPreferences);
      }
    });
    return () => { cancelled = true; };
  }, [preferenceKey]);

  const setPreferences = useCallback((update: Partial<AiPreferences>) => {
    const next = { ...preferences, ...update };
    localStorage.setItem(preferenceKey, JSON.stringify(next));
    setStoredPreferences(next);
  }, [preferenceKey, preferences]);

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
      const response = await fetch("/api/keys", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      if (!response.ok) throw new Error("Could not remove the provider.");
    }
    setSavedKeys((prev) => prev.filter((k) => k.provider !== provider));
  }, [keysInBrowser]);

  const getBrowserKey = useCallback(
    (provider: string) => (keysInBrowser ? readBrowserKeys().find((k) => k.provider === provider) : undefined),
    [keysInBrowser]
  );

  const activeProvider = savedKeys.some(key => key.provider === preferences.provider)
    ? preferences.provider
    : savedKeys[0]?.provider ?? "";
  const activeModel = preferences.models[activeProvider] ?? getProvider(activeProvider)?.models[0] ?? "";
  const activeMethod = preferences.method === "auto" ? (activeProvider ? "api" : "subscription") : preferences.method;

  const value = useMemo(
    () => ({
      savedKeys, loaded, keysInBrowser, isFileSystem, saveKey, deleteKey, getBrowserKey,
      preferences, setPreferences, activeMethod, activeProvider, activeModel, openSettings,
    }),
    [savedKeys, loaded, keysInBrowser, isFileSystem, saveKey, deleteKey, getBrowserKey,
      preferences, setPreferences, activeMethod, activeProvider, activeModel, openSettings]
  );

  return <ApiKeysContext.Provider value={value}>{children}</ApiKeysContext.Provider>;
}
