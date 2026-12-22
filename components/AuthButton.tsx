"use client";

import { useState, useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import type { User } from "@supabase/supabase-js";
import { useApiKeys } from "./ApiKeysContext";

function SettingsIcon() {
  return (
    <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path d="M12.22 2h-.44a2 2 0 00-2 2v.18a2 2 0 01-1 1.73l-.43.25a2 2 0 01-2 0l-.15-.08a2 2 0 00-2.73.73l-.22.38a2 2 0 00.73 2.73l.15.1a2 2 0 011 1.72v.51a2 2 0 01-1 1.74l-.15.09a2 2 0 00-.73 2.73l.22.38a2 2 0 002.73.73l.15-.08a2 2 0 012 0l.43.25a2 2 0 011 1.73V20a2 2 0 002 2h.44a2 2 0 002-2v-.18a2 2 0 011-1.73l.43-.25a2 2 0 012 0l.15.08a2 2 0 002.73-.73l.22-.39a2 2 0 00-.73-2.73l-.15-.08a2 2 0 01-1-1.74v-.5a2 2 0 011-1.74l.15-.09a2 2 0 00.73-2.73l-.22-.38a2 2 0 00-2.73-.73l-.15.08a2 2 0 01-2 0l-.43-.25a2 2 0 01-1-1.73V4a2 2 0 00-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export default function AuthButton({ compact = false, onProfile }: { compact?: boolean; onProfile?: () => void }) {
  const { openSettings } = useApiKeys();
  const [supabase] = useState(createClient);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(supabase !== null);
  const [menuOpen, setMenuOpen] = useState(false);
  
  // Auth form state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);

  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!supabase) return;
    // Get initial session
    supabase.auth.getUser().then(({ data: { user } }) => {
      setUser(user);
      setLoading(false);
    });

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => subscription.unsubscribe();
  }, [supabase]);

  // Close menu on outside click
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        // Reset form errors
        setAuthError(null);
        setAuthMessage(null);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    setAuthMessage(null);
    
    if (!supabase) {
      setAuthError("Supabase is not configured.");
      setAuthLoading(false);
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setAuthError(error.message);
    } else {
      setMenuOpen(false);
      setEmail("");
      setPassword("");
    }
    setAuthLoading(false);
  };

  const handleSignUp = async () => {
    setAuthLoading(true);
    setAuthError(null);
    setAuthMessage(null);
    
    if (!supabase) {
      setAuthError("Supabase is not configured.");
      setAuthLoading(false);
      return;
    }
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
    });

    if (error) {
      setAuthError(error.message);
    } else if (data.session) {
      // Direct login successful (email confirmation is disabled)
      setMenuOpen(false);
      setEmail("");
      setPassword("");
    } else {
      // Fallback just in case email confirmation is still enabled
      setAuthMessage("Check your email for the confirmation link.");
    }
    setAuthLoading(false);
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setMenuOpen(false);
  };

  if (loading) {
    return (
      <div className="h-6 w-6 animate-pulse rounded-full studio-tint" />
    );
  }

  if (!user) {
    return (
      <div ref={menuRef} className="relative">
        <button
          onClick={() => setMenuOpen(!menuOpen)}
          aria-label={compact ? "Account menu" : undefined}
          aria-expanded={menuOpen}
          title={compact ? "Account menu" : undefined}
          className="flex items-center gap-1.5 rounded-md border studio-border studio-card-fill px-2.5 py-1 text-xs font-medium studio-ink transition-colors studio-soft-hover "
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
            <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" />
          </svg>
          {!compact && "Sign in"}
        </button>

        {menuOpen && (
          <div className="absolute right-0 top-full mt-1 z-50 w-64 rounded-lg border studio-border studio-card-fill p-3 shadow-xl">
            <form onSubmit={handleSignIn} className="flex flex-col gap-2">
              <p className="text-xs font-semibold studio-ink mb-1">Account Login</p>
              
              <input
                type="email"
                placeholder="Email address"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-md border studio-border studio-card-fill px-2.5 py-1.5 text-xs studio-ink placeholder:studio-muted studio-focus focus:outline-none"
              />
              
              <input
                type="password"
                placeholder="Password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-md border studio-border studio-card-fill px-2.5 py-1.5 text-xs studio-ink placeholder:studio-muted studio-focus focus:outline-none"
              />

              {authError && <p className="text-[10px] studio-danger">{authError}</p>}
              {authMessage && <p className="text-[10px] studio-accent">{authMessage}</p>}

              <div className="flex gap-2 mt-1">
                <button
                  type="submit"
                  disabled={authLoading}
                  className="flex-1 rounded-md studio-tint px-3 py-1.5 text-xs font-medium studio-action-label studio-soft-hover disabled:opacity-50 transition-colors"
                >
                  {authLoading ? "..." : "Sign in"}
                </button>
                <button
                  type="button"
                  onClick={handleSignUp}
                  disabled={authLoading || !email || !password}
                  className="flex-1 rounded-md border studio-border bg-transparent px-3 py-1.5 text-xs font-medium studio-ink studio-soft-hover  disabled:opacity-50 transition-colors"
                >
                  Sign up
                </button>
              </div>
            </form>
            <button
              onClick={() => { setMenuOpen(false); openSettings(); }}
              className="mt-3 flex w-full items-center gap-2 border-t studio-border pt-2.5 text-xs studio-muted  transition-colors"
            >
              <SettingsIcon />
              Settings
            </button>
            {onProfile && <button className="mt-2 block w-full text-left text-xs studio-muted studio-soft-hover"
              onClick={() => { setMenuOpen(false); onProfile(); }}>Profile</button>}
          </div>
        )}
      </div>
    );
  }

  const avatarUrl = user.user_metadata?.avatar_url;
  const displayName = user.user_metadata?.full_name || user.email?.split("@")[0] || "User";

  return (
    <div ref={menuRef} className="relative">
      <button
        onClick={() => setMenuOpen(!menuOpen)}
          aria-label={compact ? "Account menu" : undefined}
          aria-expanded={menuOpen}
          title={compact ? "Account menu" : undefined}
        className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 transition-colors studio-soft-hover"
      >
        {avatarUrl ? (
          // Account providers can return avatar URLs from different hosts.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt={displayName}
            className="h-5 w-5 rounded-full"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div className="flex h-5 w-5 items-center justify-center rounded-full studio-action text-[10px] font-bold studio-action-label">
            {displayName[0].toUpperCase()}
          </div>
        )}
        {!compact && <span className="text-xs studio-muted max-w-[100px] truncate hidden sm:inline">{displayName}</span>}
        {!compact && <svg className="h-3 w-3 studio-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
          <path d="M6 9l6 6 6-6" />
        </svg>}
      </button>

      {menuOpen && (
        <div className="absolute right-0 top-full mt-1 z-50 w-48 rounded-lg border studio-border studio-card-fill py-1 shadow-xl">
          <div className="border-b studio-border px-3 py-2">
            <p className="text-xs font-medium studio-ink truncate">{displayName}</p>
            <p className="text-[10px] studio-muted truncate">{user.email}</p>
          </div>
          <button
            onClick={() => { setMenuOpen(false); openSettings(); }}
            className="flex w-full items-center gap-2 px-3 py-2 text-xs studio-muted studio-soft-hover  transition-colors"
          >
            <SettingsIcon />
            Settings
          </button>
          {onProfile && <button className="w-full px-3 py-2 text-left text-xs studio-muted studio-soft-hover"
            onClick={() => { setMenuOpen(false); onProfile(); }}>Profile</button>}
          <button
            onClick={handleSignOut}
            className="flex w-full items-center gap-2 px-3 py-2 text-xs studio-muted studio-soft-hover  transition-colors"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />
            </svg>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
