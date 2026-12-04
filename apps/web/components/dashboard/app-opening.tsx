"use client";

import { preload } from "react-dom";

export function AppOpening() {
  preload("/api/bootstrap", { as: "fetch", crossOrigin: "anonymous" });
  preload("/pwa/icon-192.png", { as: "image" });
  return (
    <div role="status" aria-label="Opening Street Wolf" className="app-opening fixed inset-0 z-50 items-center justify-center bg-white">
      <div aria-hidden="true" className="relative">
        <div className="app-opening-logo size-28 rounded-[1.75rem] bg-neutral-900 bg-[url(/pwa/icon-192.png)] bg-cover shadow-lg" />
        <div className="absolute inset-x-4 top-full mt-6 h-0.5 overflow-hidden rounded-full bg-neutral-200">
          <div className="h-full w-2/5 rounded-full bg-neutral-950 motion-safe:animate-loadbar" />
        </div>
      </div>
    </div>
  );
}
