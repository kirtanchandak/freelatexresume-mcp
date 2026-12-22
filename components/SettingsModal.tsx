"use client";

import { useEffect, useState } from "react";
import { PROVIDERS, getProvider, getProviderName, isKeylessProvider } from "@/lib/aiProviders";
import { useApiKeys } from "./ApiKeysContext";

const CUSTOM_PROVIDER = "__custom__";

export default function SettingsModal() {
  const { settingsOpen, closeSettings, savedKeys, keysInBrowser, isFileSystem, saveKey, deleteKey } = useApiKeys();
  return settingsOpen ? (
    <SettingsDialog
      onClose={closeSettings}
      savedKeys={savedKeys}
      keysInBrowser={keysInBrowser}
      isFileSystem={isFileSystem}
      saveKey={saveKey}
      deleteKey={deleteKey}
    />
  ) : null;
}

type ApiKeys = ReturnType<typeof useApiKeys>;

function SettingsDialog({
  onClose, savedKeys, keysInBrowser, isFileSystem, saveKey, deleteKey,
}: { onClose: () => void } & Pick<ApiKeys, "savedKeys" | "keysInBrowser" | "isFileSystem" | "saveKey" | "deleteKey">) {

  const [setupProvider, setSetupProvider] = useState("openai");
  const [customProviderId, setCustomProviderId] = useState("");
  const [setupKey, setSetupKey] = useState("");
  const [setupBaseUrl, setSetupBaseUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const provider = setupProvider === CUSTOM_PROVIDER ? customProviderId.trim().toLowerCase() : setupProvider;
  const needsKey = !isKeylessProvider(provider);
  const canSave = Boolean(provider) && (!needsKey || Boolean(setupKey.trim()));
  const selected = getProvider(provider);

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    setSavedMessage(null);
    try {
      await saveKey(provider, setupKey.trim(), setupBaseUrl.trim() || null);
      setSavedMessage(`${getProviderName(provider)} saved.`);
      setSetupKey("");
      setSetupBaseUrl("");
      setCustomProviderId("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save key");
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    "mt-1 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-green-500 focus:outline-none";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="Settings"
        onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-md flex-col rounded-lg border border-zinc-700 bg-[#12121f] text-zinc-100 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-zinc-700 px-4 py-3">
          <span className="text-sm font-semibold text-zinc-200">Settings</span>
          <button onClick={onClose} className="text-xs text-zinc-500 hover:text-zinc-300">Close</button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div>
            <p className="text-xs font-semibold text-zinc-300">AI API keys</p>
            <p className="mt-1 text-xs text-zinc-400">
              Bring your own API key — no account needed.{" "}
              {keysInBrowser
                ? "Your key is kept in this browser only and sent with each request, never stored on our servers."
                : isFileSystem
                  ? "Your key is saved to local-api-keys.json on this machine."
                  : "Your key is encrypted and stored with your account."}
            </p>
          </div>

          {savedKeys.length > 0 && (
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 mb-1.5">Saved keys</p>
              {savedKeys.map((k) => (
                <div key={k.id} className="flex items-center justify-between rounded-md bg-zinc-800/50 px-2 py-1.5 mb-1">
                  <span className="text-xs text-zinc-300">{getProviderName(k.provider)}</span>
                  <button
                    onClick={() => { setSavedMessage(null); deleteKey(k.provider); }}
                    className="text-xs text-zinc-500 hover:text-red-400"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-3 rounded-md border border-zinc-800 p-3">
            <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">Add or update a key</p>

            <div className="grid grid-cols-2 gap-1.5">
              {[...PROVIDERS, { id: CUSTOM_PROVIDER, name: "Other..." }].map((p) => (
                <button
                  key={p.id}
                  onClick={() => setSetupProvider(p.id)}
                  className={`rounded-md border px-2 py-1.5 text-xs transition-colors ${
                    setupProvider === p.id
                      ? "border-green-500 bg-green-500/10 text-green-400"
                      : "border-zinc-700 text-zinc-400 hover:border-zinc-500"
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
            {setupProvider === CUSTOM_PROVIDER && (
              <input
                type="text"
                value={customProviderId}
                onChange={(e) => setCustomProviderId(e.target.value)}
                placeholder="Provider ID, e.g. xai, mistral, together, lmstudio"
                className={inputClass}
              />
            )}

            <div>
              <label className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                API Key {!needsKey && <span className="text-zinc-600">(not required)</span>}
              </label>
              <input
                type="password"
                value={setupKey}
                onChange={(e) => setSetupKey(e.target.value)}
                placeholder={selected?.placeholder ?? "API key"}
                className={inputClass}
              />
            </div>

            <div>
              <label className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                Custom Base URL <span className="text-zinc-600">(optional)</span>
              </label>
              <input
                type="url"
                value={setupBaseUrl}
                onChange={(e) => setSetupBaseUrl(e.target.value)}
                placeholder={selected?.defaultBaseUrl ?? "https://api.example.com/v1"}
                className={inputClass}
              />
            </div>

            {error && <p className="text-xs text-red-400">{error}</p>}
            {savedMessage && <p className="text-xs text-green-400">{savedMessage}</p>}

            <button
              onClick={handleSave}
              disabled={!canSave || saving}
              className="w-full rounded-md bg-green-600 px-3 py-2 text-xs font-semibold text-white hover:bg-green-500 disabled:opacity-50 transition-colors"
            >
              {saving ? "Saving..." : needsKey ? "Save API Key" : "Save Provider"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
