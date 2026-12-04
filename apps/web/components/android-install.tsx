"use client";

import { Smartphone, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

type InstallPrompt = Event & {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const browserMode = "(display-mode: browser)";

function isAndroidBrowser() {
  return /\bAndroid\b/i.test(navigator.userAgent) && window.matchMedia(browserMode).matches;
}

function subscribe(callback: () => void) {
  const mode = window.matchMedia(browserMode);
  mode.addEventListener("change", callback);
  return () => mode.removeEventListener("change", callback);
}

export function AndroidInstall() {
  const show = useSyncExternalStore(subscribe, isAndroidBrowser, () => false);
  const prompt = useRef<InstallPrompt | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [guide, setGuide] = useState(false);

  useEffect(() => {
    if (!show) return;
    const savePrompt = (event: Event) => {
      event.preventDefault();
      prompt.current = event as InstallPrompt;
    };
    const installed = () => {
      prompt.current = null;
      setDismissed(true);
    };
    window.addEventListener("beforeinstallprompt", savePrompt);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", savePrompt);
      window.removeEventListener("appinstalled", installed);
      prompt.current = null;
    };
  }, [show]);

  async function install() {
    const available = prompt.current;
    if (!available) {
      setGuide(true);
      return;
    }

    prompt.current = null;
    setInstalling(true);
    try {
      await available.prompt();
      const { outcome } = await available.userChoice;
      if (outcome === "accepted") setDismissed(true);
      else setGuide(true);
    } catch {
      setGuide(true);
    } finally {
      setInstalling(false);
    }
  }

  if (!show || dismissed) return null;

  return (
    <>
      <aside aria-label="Install Street Wolf" className="border-b border-neutral-200 bg-neutral-50">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 sm:px-6">
          <Smartphone aria-hidden="true" className="size-5 shrink-0 text-neutral-600" />
          <p className="min-w-0 flex-1 text-sm font-medium leading-tight">Street Wolf for Android</p>
          <Button className="shrink-0 px-4" loading={installing} onClick={install}>Install now</Button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss install option"
            className="-mr-1 flex size-11 shrink-0 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-200 hover:text-neutral-950"
          >
            <X className="size-5" />
          </button>
        </div>
      </aside>
      <Dialog open={guide} onClose={() => setGuide(false)} title="Install with Chrome">
        <ol className="list-decimal space-y-3 pl-5 text-sm leading-relaxed text-neutral-700">
          <li>Open this website in Chrome on your Android phone.</li>
          <li>Tap the three-dot menu beside the address bar.</li>
          <li>Choose <strong>Install and create shortcut</strong>, then <strong>Install</strong>. If you see <strong>Install app</strong>, tap it instead.</li>
        </ol>
        <Button className="mt-5 w-full" onClick={() => setGuide(false)}>Done</Button>
      </Dialog>
    </>
  );
}
