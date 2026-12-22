"use client";

import { useState } from "react";
import type { User } from "@supabase/supabase-js";
import type { createClient } from "@/lib/supabase/client";
import AuthButton from "./AuthButton";

export default function StudioProfile({ user, supabase }: { user: User | null; supabase: ReturnType<typeof createClient> }) {
  const displayName = String(user?.user_metadata?.full_name ?? user?.email?.split("@")[0] ?? "");
  const [name, setName] = useState(displayName);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ error?: boolean; text: string }>();
  const initial = displayName.slice(0, 1).toUpperCase();

  return (
    <main className="studio-section">
      <header className="studio-intro"><div><h1>Profile</h1><p>Manage your FreeLaTeX account.</p></div></header>
      {!user ? (
        <section className="studio-card studio-profile">
          <h2>Guest workspace</h2>
          <p className="studio-muted mb-4">Sign in to sync your resume library across devices.</p>
          <AuthButton />
        </section>
      ) : (
        <form className="studio-card studio-profile" onSubmit={async event => {
          event.preventDefault();
          if (!supabase || !name.trim()) return;
          setSaving(true);
          setResult(undefined);
          try {
            const { error } = await supabase.auth.updateUser({ data: { full_name: name.trim() } });
            setResult(error ? { error: true, text: error.message } : { text: "Profile saved." });
          } catch {
            setResult({ error: true, text: "Could not save your profile." });
          } finally {
            setSaving(false);
          }
        }}>
          <div className="studio-identity"><span className="studio-avatar" aria-hidden="true">{initial}</span><div><h2>{displayName}</h2><p className="studio-muted">Your FreeLaTeX account</p></div></div>
          <label className="studio-field">Display name<input value={name} onChange={event => setName(event.target.value)} required maxLength={100} autoComplete="name" /></label>
          <label className="studio-field">Email<input value={user.email ?? ""} readOnly type="email" /></label>
          <button className="studio-button primary" disabled={saving || !name.trim()}>{saving ? "Saving…" : "Save profile"}</button>
          {result && <p role={result.error ? "alert" : "status"} className={`mt-3 ${result.error ? "studio-danger" : "studio-accent"}`}>{result.text}</p>}
        </form>
      )}
    </main>
  );
}
