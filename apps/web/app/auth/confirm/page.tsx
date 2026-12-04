import type { Metadata } from "next";
import { Suspense } from "react";
import { Logo } from "@/components/logo";
import { Confirm } from "./confirm";

export const metadata: Metadata = { robots: { index: false, follow: false } };

async function Body({ searchParams }: Pick<PageProps<"/auth/confirm">, "searchParams">) {
  const { token } = await searchParams;
  return <Confirm token={typeof token === "string" ? token : ""} />;
}

export default function ConfirmPage({ searchParams }: PageProps<"/auth/confirm">) {
  return (
    <main className="flex min-h-dvh flex-col bg-white">
      <div className="px-4 py-5 sm:px-6">
        <Logo />
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-8 pt-4 sm:pb-24 sm:pt-0">
        <div className="w-full min-w-0 max-w-sm">
          <Suspense>
            <Body searchParams={searchParams} />
          </Suspense>
        </div>
      </div>
    </main>
  );
}
