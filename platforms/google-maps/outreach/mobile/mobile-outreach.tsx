"use client";

import { ChevronLeft, ChevronRight, FileText, Phone, Search, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AtcDialog, CallSummaryDialog, LabelChip } from "@/kit/sheet";
import { useSaveState, useWorkspace } from "@/kit/store";
import { BottomSheet, BrandIcon, Button, cn, LoadBar } from "@/kit/ui";
import { PamphletsSheet } from "../whatsapp/pamphlets-sheet";
import { defaultTree, labelById, type LabelNode } from "@street-wolf/core/labels";
import { ATC_KEY, fieldByKey, SUMMARY_KEY, sheetKeys } from "../../fields";
import { previewSummary } from "@street-wolf/core/call-summary";
import { isOverdue, previewAtc } from "@street-wolf/core/atc";
import { parsePhone } from "@street-wolf/core/phone";

const blankKeys = ["c1", "c2", "c3", "c4", "c5"];
/** What a phone shows until you pick more. */
const DEFAULT_SHOWN = ["name", "phone"];
const shownKey = (pid: string) => `sw-mobile-cols:${pid}`;

export function MobileOutreach({ id, domainId, cityId }: { id: string; domainId: string; cityId: string }) {
  const { ready, signedIn, campaigns } = useWorkspace();
  const campaign = campaigns.find((c) => c.id === id);
  const domain = campaign?.domains.find((d) => d.id === domainId);
  const city = domain?.cities.find((c) => c.id === cityId);

  if (!ready || !signedIn) return <LoadBar fullscreen />;
  if (!campaign || !domain || !city) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-neutral-500">This sheet doesn&apos;t exist, or your account isn&apos;t on this campaign.</p>
        <Link href="/dashboard" className="text-sm font-medium underline underline-offset-4">Go to dashboard</Link>
      </main>
    );
  }
  return <Leads key={cityId} id={id} domainId={domainId} cityId={cityId} tree={campaign.labelTree ?? defaultTree} title={`${domain.name} in ${city.name}`} />;
}

function Leads({ id, domainId, cityId, tree, title }: { id: string; domainId: string; cityId: string; tree: LabelNode; title: string }) {
  const { campaigns, setSheet, loadOutreachPage, syncSheet } = useWorkspace();
  const city = campaigns.find((c) => c.id === id)!.domains.find((d) => d.id === domainId)!.cities.find((c) => c.id === cityId)!;
  const save = useSaveState(cityId);
  const [query, setQuery] = useState("");
  const [todo, setTodo] = useState(false);
  const [page, setPage] = useState<{ filter: string; through: number; next: number | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState<{ filter: string; after: number } | null>(null);
  const pendingPage = useRef<AbortController | null>(null);
  const [colsOpen, setColsOpen] = useState(false);
  const [pick, setPick] = useState<number | null>(null);
  // Pamphlets: opened for one lead (r), or as the plain library from the top bar (-1).
  const [pam, setPam] = useState<number | null>(null);
  const [note, setNote] = useState<number | null>(null);
  const [atc, setAtc] = useState<number | null>(null);

  const rows = useMemo(() => city.rows ?? [], [city.rows]);
  const labels = useMemo(() => city.labels ?? {}, [city.labels]);

  // Same column set and order as the web sheet. Which of them this phone shows is its own choice, remembered per sheet.
  const cfg = city.scrape;
  const keys = sheetKeys(cfg, blankKeys, city.view?.order);
  const labelOf = (k: string) => (cfg || k === SUMMARY_KEY || k === ATC_KEY ? (fieldByKey(k)?.label ?? k) : k.toUpperCase());

  // Only ever rendered after the workspace has loaded in the browser, so reading localStorage here is safe.
  // null = never chosen, so the defaults apply; an empty list is a real choice (show only the name).
  const [chosen, setChosen] = useState<string[] | null>(() => {
    try {
      const raw = localStorage.getItem(shownKey(cityId));
      return raw ? (JSON.parse(raw) as string[]) : null;
    } catch {
      return null;
    }
  });
  const defaults = keys.filter((k) => DEFAULT_SHOWN.includes(k));
  const shown = chosen ? keys.filter((k) => chosen.includes(k)) : defaults.length ? defaults : keys.slice(0, 2);
  const setShown = (next: string[]) => {
    setChosen(next);
    try {
      localStorage.setItem(shownKey(cityId), JSON.stringify(next));
    } catch {}
  };

  const search = query.trim();
  const filter = JSON.stringify([search, todo]);
  const currentPage = page?.filter === filter ? page : null;
  const failedPage = pageError?.filter === filter ? pageError : null;

  const loadPage = useCallback(async (after: number, quiet = false) => {
    if (pendingPage.current) return;
    const controller = new AbortController();
    pendingPage.current = controller;
    if (!quiet) {
      setPageError(null);
      setLoadingMore(after >= 0);
    }
    try {
      const result = await loadOutreachPage(id, domainId, cityId, { after, query: search, todo, signal: controller.signal });
      setPage((old) => old?.filter === filter && old.through === result.through && old.next === result.next ? old : { filter, ...result });
    } catch {
      if (!controller.signal.aborted && !quiet) setPageError({ filter, after });
    } finally {
      if (pendingPage.current === controller) {
        pendingPage.current = null;
        if (!quiet) setLoadingMore(false);
      }
    }
  }, [id, domainId, cityId, loadOutreachPage, search, todo, filter]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadPage(-1), search ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      pendingPage.current?.abort();
      pendingPage.current = null;
    };
  }, [loadPage, search]);

  // Refresh edits within the rows already reached. Once the unfiltered list is exhausted, look for new leads.
  useEffect(() => {
    if (!currentPage) return;
    const pull = () => {
      if (document.visibilityState !== "visible") return;
      void syncSheet(id, domainId, cityId).catch(() => undefined);
      if (!search && !todo && currentPage.next === null) void loadPage(currentPage.through, true);
    };
    const t = setInterval(pull, 5000);
    document.addEventListener("visibilitychange", pull);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", pull);
    };
  }, [currentPage, syncSheet, id, domainId, cityId, loadPage, search, todo]);

  const list = useMemo(() => {
    if (!currentPage) return [];
    const q = search.toLowerCase();
    const out: number[] = [];
    for (let row = 0; row <= currentPage.through; row++) {
      const cells = rows[row];
      if (!cells || !Object.keys(cells).length || (todo && labels[row])) continue;
      if (!q || Object.values(cells).some((v) => v.toLowerCase().includes(q))) out.push(row);
    }
    return out;
  }, [currentPage, rows, labels, search, todo]);

  const more = useRef<HTMLDivElement>(null);
  const next = currentPage?.next;
  useEffect(() => {
    const el = more.current;
    if (!el || next == null || loadingMore || failedPage) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void loadPage(next);
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [next, loadingMore, failedPage, loadPage]);

  const setLabel = useCallback(
    (r: number, l: string | null) => {
      const next = { ...labels };
      if (l) next[r] = l;
      else delete next[r];
      setSheet(id, domainId, cityId, { labels: next });
    },
    [labels, setSheet, id, domainId, cityId],
  );

  const saveCell = (r: number, key: string, v: string) => {
    const next = rows.slice();
    const cell = { ...next[r] };
    if (v) cell[key] = v;
    else delete cell[key];
    next[r] = cell;
    setSheet(id, domainId, cityId, { rows: next });
  };

  const done = list.filter((row) => labels[row]).length;
  const phoneKey = keys.includes("phone") ? "phone" : null;
  const nameKey = keys.includes("name") ? "name" : null;
  const bodyKeys = shown.filter((k) => k !== nameKey && k !== SUMMARY_KEY && k !== ATC_KEY);
  const showNote = shown.includes(SUMMARY_KEY);
  const showAtc = shown.includes(ATC_KEY);

  return (
    <div className="min-h-dvh bg-neutral-50 pb-[env(safe-area-inset-bottom)]">
      {/* Top bar: back, sheet, save state, and the columns switch. */}
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-1 px-2">
          <Link href={`/dashboard/maps/${id}/${domainId}/${cityId}`} aria-label="Back to the web sheet" className="flex size-11 shrink-0 items-center justify-center rounded-full text-neutral-600 active:bg-neutral-100">
            <ChevronLeft className="size-6" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[15px] leading-tight font-semibold">{title}</h1>
            <p className="flex items-center gap-1.5 text-xs text-neutral-500 tabular-nums">
              <span
                aria-label={save}
                className={cn("size-1.5 rounded-full", save === "saved" ? "bg-emerald-500" : save === "saving" ? "animate-pulse bg-amber-400" : "bg-red-500")}
              />
              {list.length} shown · {done} labelled
            </p>
          </div>
          <button type="button" onClick={() => setPam(-1)} aria-label="Pamphlets" className="flex size-11 shrink-0 items-center justify-center rounded-full text-neutral-700 active:bg-neutral-100">
            <FileText className="size-5" />
          </button>
          <button type="button" onClick={() => setColsOpen(true)} aria-label="Choose columns" className="flex size-11 shrink-0 items-center justify-center rounded-full text-neutral-700 active:bg-neutral-100">
            <SlidersHorizontal className="size-5" />
          </button>
        </div>
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-3 pb-3">
          <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-neutral-100 px-3.5 focus-within:ring-1 focus-within:ring-neutral-300">
            <Search className="size-4 shrink-0 text-neutral-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search leads"
              inputMode="search"
              enterKeyHint="search"
              aria-label="Search leads"
              className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-neutral-400"
            />
            {query && (
              <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="-mr-3.5 flex size-11 shrink-0 items-center justify-center rounded-full text-neutral-500 active:bg-neutral-200">
                <X className="size-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            aria-pressed={todo}
            onClick={() => setTodo((v) => !v)}
            className={cn("h-11 shrink-0 rounded-full px-4 text-sm font-medium transition-colors", todo ? "bg-neutral-950 text-white" : "bg-neutral-100 text-neutral-700")}
          >
            To do
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-2.5 px-3 py-3 sm:px-4">
        {list.map((r) => {
          const row = rows[r];
          const ph = phoneKey ? parsePhone(row[phoneKey] ?? "") : null;
          return (
            <article key={r} className="rounded-2xl border border-neutral-200 bg-white p-3.5">
              <div className="flex flex-col items-start gap-2 min-[440px]:flex-row min-[440px]:gap-3">
                <div className="w-full min-w-0 flex-1">
                  <h2 className="wrap-anywhere text-base leading-snug font-semibold">{(nameKey && row[nameKey]) || `Lead ${r + 1}`}</h2>
                  {bodyKeys.length > 0 && (
                    <dl className="mt-1 space-y-0.5 text-sm">
                      {bodyKeys.map((k) =>
                        row[k] ? (
                          <div key={k} className="flex gap-2">
                            {k !== "phone" && <dt className="w-20 shrink-0 truncate text-neutral-400">{labelOf(k)}</dt>}
                            <dd className={cn("min-w-0 flex-1 wrap-anywhere text-neutral-700", k === "phone" && "font-medium tabular-nums text-neutral-950")}>{row[k]}</dd>
                          </div>
                        ) : null,
                      )}
                    </dl>
                  )}
                </div>
                {ph?.tel && (
                  <div className="flex shrink-0 items-center gap-2">
                    <button type="button" onClick={() => setPam(r)} aria-label="Send a pamphlet or message" className="flex size-11 shrink-0 items-center justify-center rounded-full border border-neutral-200 text-neutral-700 active:scale-95">
                      <FileText className="size-5" />
                    </button>
                    <a href={`tel:${ph.tel}`} aria-label={`Call ${row[nameKey ?? ""] ?? "lead"}`} className="flex size-11 shrink-0 items-center justify-center rounded-full bg-neutral-950 text-white active:scale-95">
                      <Phone className="size-5" />
                    </a>
                    {ph.wa && (
                    <a
                      href={`https://wa.me/${ph.wa}`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`WhatsApp ${row[nameKey ?? ""] ?? "lead"}`}
                      className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#25D366] text-white active:scale-95"
                    >
                      <BrandIcon name="whatsapp" className="size-5" />
                    </a>
                    )}
                  </div>
                )}
              </div>
              {showNote && (
                <button type="button" onClick={() => setNote(r)} className="mt-3 block min-h-11 w-full rounded-xl border border-dashed border-neutral-300 px-3 py-2 text-left active:bg-neutral-50">
                  {row[SUMMARY_KEY] ? (
                    <span className="line-clamp-3 text-sm leading-relaxed text-neutral-700">{previewSummary(row[SUMMARY_KEY])}</span>
                  ) : (
                    <span className="text-sm text-neutral-400">Add call summary</span>
                  )}
                </button>
              )}
              {showAtc && (
                <button type="button" onClick={() => setAtc(r)} className="mt-2 block min-h-11 w-full rounded-xl border border-dashed border-neutral-300 px-3 py-2 text-left active:bg-neutral-50">
                  {row[ATC_KEY] ? (
                    <span className={cn("line-clamp-2 text-sm leading-relaxed", isOverdue(row[ATC_KEY]) ? "font-medium text-red-600" : "text-neutral-700")}>Call back: {previewAtc(row[ATC_KEY])}</span>
                  ) : (
                    <span className="text-sm text-neutral-400">Add callback date (ATC)</span>
                  )}
                </button>
              )}
              <button type="button" onClick={() => setPick(r)} className="mt-2 flex min-h-11 w-full items-center justify-between rounded-xl bg-neutral-50 px-3 text-left active:bg-neutral-100">
                <LabelChip tree={tree} id={labels[r]} />
                <ChevronRight className="size-4 shrink-0 text-neutral-400" />
              </button>
            </article>
          );
        })}
        {currentPage && list.length === 0 && <p className="py-16 text-center text-neutral-500">{search || todo ? "Nothing matches." : "No leads on this sheet yet."}</p>}
        {failedPage ? (
          <div role="status" className="flex flex-wrap items-center justify-center gap-3 py-5 text-sm text-neutral-600">
            <span>Couldn&apos;t load leads.</span>
            <Button variant="outline" onClick={() => void loadPage(failedPage.after)}>Try again</Button>
          </div>
        ) : !currentPage || loadingMore ? (
          <p role="status" className="py-5 text-center text-sm text-neutral-500">Loading leads…</p>
        ) : next != null ? (
          <div ref={more} className="flex justify-center py-3">
            <Button variant="outline" onClick={() => void loadPage(next)}>Load 20 more</Button>
          </div>
        ) : null}
      </main>

      {colsOpen && (
        <BottomSheet title="Columns" onClose={() => setColsOpen(false)}>
          <p className="px-5 text-sm text-neutral-500">Pick what each lead card shows on this phone. The name is always the title.</p>
          <ul className="mt-3 pb-3">
            {keys.map((k) => {
              const on = shown.includes(k);
              return (
                <li key={k}>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    onClick={() => setShown(on ? shown.filter((x) => x !== k) : keys.filter((x) => x === k || shown.includes(x)))}
                    className="flex h-14 w-full items-center justify-between px-5 text-left active:bg-neutral-50"
                  >
                    <span className="text-base">{labelOf(k)}</span>
                    <span className={cn("flex h-7 w-12 items-center rounded-full px-0.5 transition-colors", on ? "justify-end bg-neutral-950" : "justify-start bg-neutral-200")}>
                      <span className="size-6 rounded-full bg-white shadow" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </BottomSheet>
      )}

      {note !== null && (
        <CallSummaryDialog
          name={(nameKey && rows[note]?.[nameKey]) || `Lead ${note + 1}`}
          value={rows[note]?.[SUMMARY_KEY] ?? ""}
          onSave={(v) => saveCell(note, SUMMARY_KEY, v)}
          onClose={() => setNote(null)}
        />
      )}

      {atc !== null && (
        <AtcDialog
          name={(nameKey && rows[atc]?.[nameKey]) || `Lead ${atc + 1}`}
          value={rows[atc]?.[ATC_KEY] ?? ""}
          onSave={(v) => saveCell(atc, ATC_KEY, v)}
          onClose={() => setAtc(null)}
        />
      )}

      {pam !== null && (
        <PamphletsSheet
          campaignId={id}
          lead={pam < 0 ? null : { name: (nameKey && rows[pam]?.[nameKey]) || "", phone: phoneKey ? parsePhone(rows[pam]?.[phoneKey] ?? "").wa : null }}
          onClose={() => setPam(null)}
        />
      )}

      {pick !== null && (
        <LabelSheet
          tree={tree}
          selected={labels[pick]}
          title={(nameKey && rows[pick]?.[nameKey]) || `Lead ${pick + 1}`}
          onPick={(l) => {
            setLabel(pick, l);
            setPick(null);
          }}
          onClose={() => setPick(null)}
        />
      )}
    </div>
  );
}

/** Pick an outcome. Tap a row to set it; the arrow opens that row's more specific outcomes. */
function LabelSheet({ tree, selected, title, onPick, onClose }: { tree: LabelNode; selected?: string; title: string; onPick: (l: string | null) => void; onClose: () => void }) {
  const [trail, setTrail] = useState<LabelNode[]>([tree]);
  const here = trail[trail.length - 1];
  const options = here.children ?? [];
  // The top of the tree ("Called") is itself a valid outcome.
  const rows = trail.length === 1 ? [tree, ...options] : options;
  return (
    <BottomSheet title={title} onClose={onClose}>
      <div className="flex flex-wrap items-center gap-1 px-5 pb-2 text-sm text-neutral-500">
        {trail.length > 1 ? (
          trail.map((n, i) => (
            <span key={n.id} className="flex min-w-0 items-center gap-1">
              {i > 0 && <ChevronRight className="size-3.5" />}
              <button type="button" onClick={() => setTrail(trail.slice(0, i + 1))} className={cn("min-w-0 wrap-anywhere text-left", i === trail.length - 1 && "font-medium text-neutral-950")}>
                {n.name}
              </button>
            </span>
          ))
        ) : (
          <span>How did it go?</span>
        )}
      </div>
      <ul>
        {rows.map((n) => {
          const kids = n.id !== tree.id && !!n.children?.length;
          return (
            <li key={n.id} className="flex items-stretch border-t border-neutral-100">
              <button type="button" onClick={() => onPick(n.id)} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-5 text-left active:bg-neutral-50">
                <span className="size-3 shrink-0 rounded-full" style={{ background: n.color }} />
                <span className={cn("min-w-0 wrap-anywhere text-base", selected === n.id && "font-semibold")}>{n.name}</span>
                {selected === n.id && <span className="ml-auto text-xs text-neutral-400">Current</span>}
              </button>
              {kids && (
                <button type="button" aria-label={`More under ${n.name}`} onClick={() => setTrail([...trail, labelById(tree, n.id) ?? n])} className="flex w-14 shrink-0 items-center justify-center border-l border-neutral-100 text-neutral-500 active:bg-neutral-50">
                  <ChevronRight className="size-5" />
                </button>
              )}
            </li>
          );
        })}
        {selected && (
          <li className="border-t border-neutral-100">
            <button type="button" onClick={() => onPick(null)} className="flex min-h-14 w-full items-center px-5 text-left text-base text-red-600 active:bg-neutral-50">
              Clear label
            </button>
          </li>
        )}
      </ul>
    </BottomSheet>
  );
}
