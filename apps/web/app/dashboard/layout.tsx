import type { Metadata } from "next";
import { Suspense } from "react";
import { Shell } from "@/components/dashboard/shell";
import { AppOpening } from "@/components/dashboard/app-opening";
import { LoadBar } from "@/components/ui/load-bar";
import { WorkspaceProvider } from "@/lib/workspace";

export const metadata: Metadata = { title: "Dashboard · Street Wolf", robots: { index: false, follow: false } };

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <WorkspaceProvider>
      <Suspense fallback={
        <>
          <LoadBar fullscreen className="hide-during-app-opening" />
          <AppOpening />
        </>
      }>
        <Shell>{children}</Shell>
      </Suspense>
    </WorkspaceProvider>
  );
}
