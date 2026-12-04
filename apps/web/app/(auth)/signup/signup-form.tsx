"use client";

import { useState } from "react";
import { BrandIcon } from "@/components/brand-icon";
import { GoogleLogo } from "@/components/google-button";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function SignupForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");
  const [googling, setGoogling] = useState(false);
  const [devLink, setDevLink] = useState<string | null>(null);
  const [linkError, setLinkError] = useState("");

  function openInThisApp(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = new FormData(e.currentTarget).get("sign-in-link");
    let link: URL;
    try {
      link = new URL(String(value).trim());
    } catch {
      setLinkError("Paste the full sign-in link from your Street Wolf email.");
      return;
    }
    const token = link.searchParams.get("token");
    if (link.origin !== window.location.origin || link.pathname !== "/auth/confirm" || !token) {
      setLinkError("Paste the full sign-in link from your Street Wolf email.");
      return;
    }
    const confirm = new URL("/auth/confirm", window.location.origin);
    confirm.searchParams.set("token", token);
    window.location.assign(confirm);
  }

  async function withGoogle() {
    setGoogling(true);
    const p = await fetch("/api/auth/providers").then((r) => r.json()).catch(() => ({ google: false }));
    // Full navigation on purpose: this is an API route that redirects to Google.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (p.google) window.location.href = `/api/auth/google?next=${encodeURIComponent(next)}`;
    else {
      setGoogling(false);
      setMessage("Google sign-in isn't switched on yet. Use the email link below.");
    }
  }

  async function withEmail(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    setMessage("");
    setLinkError("");
    const r = await fetch("/api/auth/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, next }) }).catch(() => null);
    const data = await r?.json().catch(() => null);
    if (r?.ok) {
      setDevLink(data?.devLink ?? null);
      setState("sent");
    } else {
      setMessage(data?.error ?? "Couldn't send the link. Try again.");
      setState("error");
    }
  }

  if (state === "sent") {
    return (
      <div className="mt-6 rounded-2xl border border-neutral-200 p-4 sm:mt-8 sm:p-5">
        <p className="font-medium">Check your inbox</p>
        <p className="mt-1 wrap-anywhere text-sm text-neutral-500">We sent a sign-in link to {email}. It works once and expires in 15 minutes.</p>
        {devLink && (
          <p className="mt-3 rounded-xl bg-neutral-50 p-3 text-xs text-neutral-600">
            Dev mode (no email provider yet):{" "}
            <a href={devLink} className="font-medium underline">open the sign-in link</a>
          </p>
        )}
        <details className="mt-3 border-t border-neutral-200 text-sm">
          <summary className="min-h-11 cursor-pointer py-3 font-medium">Use the link in this app</summary>
          <form onSubmit={openInThisApp} className="space-y-2">
            <Label htmlFor="sign-in-link">Copy the link from your email and paste it here.</Label>
            <Input id="sign-in-link" name="sign-in-link" type="url" autoComplete="off" required className="text-base" />
            {linkError && <p role="alert" className="text-red-700">{linkError}</p>}
            <Button type="submit">Open sign-in link</Button>
          </form>
        </details>
        <button onClick={() => setState("idle")} className="mt-2 min-h-11 text-sm text-neutral-500 hover:text-neutral-950">Use a different email</button>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-5 sm:mt-8 sm:space-y-6">
      <Button variant="outline" className="w-full" onClick={withGoogle} loading={googling}>
        {!googling && <GoogleLogo />}
        Continue with Google
      </Button>
      <div className="flex items-center gap-3 text-xs text-neutral-400">
        <div className="h-px flex-1 bg-neutral-200" /> or <div className="h-px flex-1 bg-neutral-200" />
      </div>
      <form onSubmit={withEmail} className="space-y-3">
        <div>
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" autoComplete="email" autoCapitalize="none" required placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} className="text-base sm:text-sm" />
        </div>
        <Button type="submit" className="w-full" loading={state === "sending"}>
          {state === "sending" ? "Sending…" : "Email me a link"}
        </Button>
      </form>
      {message && <p className="wrap-anywhere text-sm text-neutral-600">{message}</p>}
      <p className="text-xs text-neutral-400">
        Prefer your own server? <BrandIcon name="github" className="inline size-3" /> Self-host it, same app.
      </p>
    </div>
  );
}
