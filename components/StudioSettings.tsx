"use client";

import { useState } from "react";
import { PROVIDERS, getProvider, getProviderName, isKeylessProvider } from "@/lib/aiProviders";
import { useApiKeys } from "./ApiKeysContext";

export default function StudioSettings() {
  const {
    savedKeys, loaded, keysInBrowser, isFileSystem, saveKey, deleteKey, getBrowserKey,
    preferences, setPreferences, activeMethod, activeProvider, activeModel,
  } = useApiKeys();
  const [providerChoice, setProviderChoice] = useState("openai");
  const [customProvider, setCustomProvider] = useState("");
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error?: boolean; text: string }>();
  const provider = providerChoice === "custom" ? customProvider.trim().toLowerCase() : providerChoice;
  const needsKey = !isKeylessProvider(provider);
  const models = getProvider(activeProvider)?.models ?? [];

  const run = async (operation: () => Promise<string>) => {
    setBusy(true);
    setFeedback(undefined);
    try {
      setFeedback({ text: await operation() });
    } catch (error) {
      setFeedback({ error: true, text: error instanceof Error ? error.message : "Something went wrong." });
    } finally {
      setBusy(false);
    }
  };

  const testConnection = async () => {
    const browserKey = getBrowserKey(activeProvider);
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "connection-test",
        messages: [{ role: "user", content: "Reply with OK." }],
        provider: activeProvider,
        model: activeModel.trim(),
        ...(browserKey ? { apiKey: browserKey.api_key, baseUrl: browserKey.base_url } : {}),
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || "Could not connect to the provider.");
    }
    return `Connection test passed for ${getProviderName(activeProvider)} · ${activeModel}.`;
  };

  return (
    <main className="studio-section">
      <header className="studio-intro"><div><h1>Settings</h1><p>Choose how to use AI across your resumes.</p></div></header>
      <section className="studio-card studio-connection" aria-labelledby="studio-connection-heading">
        <div aria-live="polite">
          <h2 id="studio-connection-heading">Currently using</h2>
          {!loaded ? <p className="studio-muted">Loading AI configuration…</p> : activeMethod === "api" ? (
            <p><strong>API key chat</strong>{activeProvider ? ` · ${getProviderName(activeProvider)}${activeModel.trim() ? ` · ${activeModel}` : ""}` : " · Add a provider below"}</p>
          ) : <p><strong>{preferences.subscription} handoff</strong> · Copy and paste</p>}
        </div>
        <label className="studio-field">Assistant mode
          <select value={preferences.method} onChange={event => {
            const method = event.target.value === "api" ? "api" : event.target.value === "subscription" ? "subscription" : "auto";
            setPreferences({ method });
          }}>
            <option value="auto">Automatic</option>
            <option value="api">API key chat</option>
            <option value="subscription">Copy and paste</option>
          </select>
        </label>
      </section>
      <div className="studio-settings-grid">
        <section className="studio-card" aria-labelledby="studio-api-heading">
          <h2 id="studio-api-heading">API key</h2>
          <p className="studio-muted">Chat and review edits inside FreeLaTeX.</p>
          {savedKeys.length > 0 && (
            <div className="studio-settings-block">
              <label className="studio-field">Provider for API key chat
                <select value={activeProvider} onChange={event => setPreferences({ provider: event.target.value })}>
                  {savedKeys.map(entry => <option key={entry.id} value={entry.provider}>{getProviderName(entry.provider)}</option>)}
                </select>
              </label>
              <label className="studio-field">Model
                <input list="studio-models" value={activeModel} placeholder="Provider model ID" onChange={event => setPreferences({ models: { ...preferences.models, [activeProvider]: event.target.value } })} />
                <datalist id="studio-models">{models.map(model => <option key={model} value={model} />)}</datalist>
              </label>
              <div className="flex flex-wrap gap-2">
                <button className="studio-button" disabled={busy || !activeModel.trim()} onClick={() => void run(testConnection)}>Test connection</button>
                <button className="studio-button" disabled={busy} onClick={() => void run(async () => {
                  await deleteKey(activeProvider);
                  return "Provider removed.";
                })}>Remove provider</button>
              </div>
            </div>
          )}
          <form className="studio-settings-block" onSubmit={event => {
            event.preventDefault();
            if (!provider || (needsKey && !key.trim())) return;
            void run(async () => {
              await saveKey(provider, key.trim(), baseUrl.trim() || null);
              setPreferences({ provider });
              setKey("");
              setBaseUrl("");
              return `${getProviderName(provider)} saved.`;
            });
          }}>
            <h3>Add or update a provider</h3>
            <label className="studio-field">Provider
              <select value={providerChoice} onChange={event => setProviderChoice(event.target.value)}>
                {PROVIDERS.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
                <option value="custom">Other supported provider</option>
              </select>
            </label>
            {providerChoice === "custom" && <label className="studio-field">Provider ID<input required value={customProvider} onChange={event => setCustomProvider(event.target.value)} placeholder="e.g. xai" /></label>}
            <label className="studio-field">{needsKey ? "API key" : "API key (optional)"}
              <input type="password" required={needsKey} value={key} onChange={event => setKey(event.target.value)} autoComplete="off" placeholder={getProvider(provider)?.placeholder} />
            </label>
            <details>
              <summary>Advanced connection settings</summary>
              <label className="studio-field">Base URL
                <input type="url" value={baseUrl} onChange={event => setBaseUrl(event.target.value)} placeholder={getProvider(provider)?.defaultBaseUrl ?? "https://api.example.com/v1"} />
              </label>
            </details>
            <button className="studio-button primary mt-3" disabled={busy || !loaded || !provider || (needsKey && !key.trim())}>{busy ? "Working…" : "Save provider"}</button>
            <p className="studio-muted mt-3">{keysInBrowser ? "Keys are kept in this browser and sent with AI requests." : isFileSystem ? "Keys are saved on this machine." : "Keys are encrypted and stored with your account."}</p>
          </form>
          {feedback && <p className={`mt-3 ${feedback.error ? "studio-danger" : "studio-accent"}`} role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
        </section>

          <section className="studio-card" aria-labelledby="studio-sub-heading">
            <h2 id="studio-sub-heading">Copy and paste with your AI</h2>
            <p className="studio-muted">Open ChatGPT or Claude with your own account, then paste the rewrite back into FreeLaTeX to review it.</p>
            <fieldset className="studio-settings-block">
              <legend className="sr-only">Preferred AI app</legend>
              {(["ChatGPT", "Claude"] as const).map(subscription => (
                <label className="studio-radio" key={subscription}><input type="radio" name="subscription" value={subscription}
                  checked={preferences.subscription === subscription} onChange={() => setPreferences({ subscription })} />{subscription}</label>
              ))}
            </fieldset>
          </section>
      </div>
    </main>
  );
}
