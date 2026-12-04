"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/logo";
import { useWorkspace } from "@/lib/workspace";
import { AppOpening } from "./app-opening";
import { NotificationBell } from "./notification-bell";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadBar } from "@/components/ui/load-bar";
import { ProfileDialog } from "./profile-dialog";
import { ProfileMenu } from "./profile-menu";
import { ScraperStatus } from "./scraper-status";
import { ShellActions } from "./shell-actions";

const noopSubscribe = () => () => {};

export function Shell({ children }: { children: React.ReactNode }) {
  const { ready: workspaceReady, welcomed, signedIn, error, clearError } = useWorkspace();
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const ready = hydrated && workspaceReady;
  const showContent = ready && signedIn;
  const [editing, setEditing] = useState(false);
  const router = useRouter();
  const path = usePathname();
  const onScrapePage = path.startsWith("/dashboard/maps");
  const newCampaign = () => router.push("/new");

  return (
    <ShellActions.Provider value={{ newCampaign, editProfile: () => setEditing(true) }}>
      {!showContent && <AppOpening />}
      <div className={cn("flex min-h-dvh flex-col bg-white", !showContent && "hide-during-app-opening")}>
        <header className="relative flex h-14 shrink-0 items-center justify-between gap-2 border-b border-neutral-200 px-3 sm:h-16 sm:px-6">
          <Logo href="/dashboard" className="text-2xl sm:text-3xl" />
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
            {!ready && (
              <>
                <Skeleton className="size-9 rounded-full" />
                <Skeleton className="size-9 rounded-full" />
              </>
            )}
            {showContent && (
              <>
                {onScrapePage && <ScraperStatus />}
                <NotificationBell />
                <ProfileMenu onEditProfile={() => setEditing(true)} />
              </>
            )}
          </div>
        </header>
        <main className="flex min-w-0 flex-1 flex-col">{showContent ? children : <LoadBar />}</main>
      </div>
      {error && (
        <div role="alert" className="fixed bottom-5 left-1/2 z-[60] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-3 rounded-2xl bg-neutral-950 px-4 py-3 text-sm text-white shadow-xl">
          <span className="min-w-0 flex-1 wrap-anywhere">{error}</span>
          <button onClick={clearError} className="text-neutral-400 hover:text-white" aria-label="Dismiss">✕</button>
        </div>
      )}
      <ProfileDialog open={ready && signedIn && !welcomed} onClose={() => {}} welcome />
      <ProfileDialog key={String(editing)} open={editing} onClose={() => setEditing(false)} />
    </ShellActions.Provider>
  );
}
