"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CampaignPreset } from "@street-wolf/db";
import type { LabelNode } from "@street-wolf/core/labels";
import { Button } from "@/components/ui/button";
import { clearToday, setToday } from "@/lib/presence";
import type { ScrapeConfig } from "@street-wolf/google-maps/fields";
import { type Change, diffRow, EMPTY, isEmpty, mergeRows, type Row, sameRow, type SheetBase } from "@street-wolf/core/sheet-merge";

/**
 * The client store. The server (MongoDB) is the source of truth: edits update the screen immediately, then sync in the
 * background; if the server refuses, we reload the truth and tell the user. Sheet rows are fetched per sheet and saved
 * as diffs, so a 20,000-row sheet never travels in one piece.
 */

// Older versions kept everything on this device. That data is deleted on load (accounts only now).
const LEGACY_KEY = "street-wolf:guest:v1";

export type Invite = { email: string; at: number };
export type Counts = { leads: number; outreached: number; converted: number };
export type Role = "owner" | "admin" | "member";
export type City = { id: string; name: string; scrape?: ScrapeConfig; /** Call-outcome label id per sheet row (by row number). */
  labels?: Record<string, string>;
  /** Sheet cells by row, keyed by column (field) key. */
  rows?: Record<string, string>[];
  /** Column order and widths the user chose. */
  view?: { order?: string[]; widths?: Record<string, number> };
  /** Server-side counters, so dashboards don't need the rows. Used while `rows` isn't loaded. */
  stats?: Counts;
  /** Account mode: the rows have been fetched from the server. */
  loaded?: boolean;
  outreachLoaded?: boolean;
  /** Bumped whenever rows arrive from the server (live scrape), so the sheet can drop its undo history. */
  syncTick?: number;
};

export type ScrapeJob = { id: string; status: "queued" | "running" | "done" | "failed" | "cancelled"; progress: number; leadsFound: number; error: string | null; at: number };
export type SaveState = "saved" | "saving" | "error";

// Per-sheet "is my data on the server yet?" indicator. A tiny external store so a keystroke doesn't re-render the whole app.
const saveStates = new Map<string, SaveState>();
const saveListeners = new Set<() => void>();
const setSaveState = (pid: string, s: SaveState) => {
  if (saveStates.get(pid) === s) return;
  saveStates.set(pid, s);
  saveListeners.forEach((l) => l());
};
export const useSaveState = (pid: string): SaveState =>
  useSyncExternalStore(
    (l) => (saveListeners.add(l), () => void saveListeners.delete(l)),
    () => saveStates.get(pid) ?? "saved",
    () => "saved",
  );
/** A niche to hunt (lawyers, clinics...) with the places (cities) it is scraped in. */
export type Domain = { id: string; name: string; /** Cover image URL shown on the domain card. */ image?: string; cities: City[] };
export type CampaignMember = { userId: string; role: Role; name: string; email: string; avatarUrl: string | null };
export type PendingInvite = { id: string; email: string; role: string; at: number; /** Share link; only sent to owners and admins. Works for that email address only. */ link?: string };
export type ServerStats = { totals: Counts; perMember: Record<string, Counts>; perDay: Record<string, number[]> };
export type Campaign = {
  id: string; name: string; purpose: string; features: string[]; team: string[]; domains: Domain[];
  /** b2b / b2c / d2c: see lib/presets.ts. */
  preset?: CampaignPreset;
  /** Custom call-outcome labels; the built-in tree when absent. */
  labelTree?: LabelNode;
  createdAt: number;
  myRole?: Role;
  members?: CampaignMember[];
  pendingInvites?: PendingInvite[];
  serverStats?: ServerStats;
};
export type IncomingInvite = { id: string; campaignId: string; campaign: string; inviter: string; role: string };
type Local = { name: string; role: string; welcomed: boolean; campaigns: Campaign[] };
type Account = { id: string; email: string; avatarUrl: string | null };

const empty: Local = { name: "", role: "", welcomed: false, campaigns: [] };

// ── API plumbing ────────────────────────────────────────────────────────────
class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
async function call<T = unknown>(method: string, path: string, body?: unknown, keepalive = false, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    keepalive,
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? "Something went wrong");
  return data as T;
}

type ServerCampaign = Omit<Campaign, "pendingInvites" | "serverStats"> & { invites: PendingInvite[]; stats: ServerStats };

/** Server shape → client shape, keeping any sheet rows already loaded (a refresh must not throw away open sheets). */
function fromServer(list: ServerCampaign[], prev: Campaign[] = []): Campaign[] {
  const oldCity = new Map(prev.flatMap((c) => c.domains.flatMap((d) => d.cities)).map((c) => [c.id, c]));
  return list.map(({ invites, stats, ...c }) => ({
    ...c,
    pendingInvites: invites,
    serverStats: stats,
    domains: c.domains.map((d) => ({
      ...d,
      cities: d.cities.map((city) => {
        const o = oldCity.get(city.id);
        return o?.loaded || o?.outreachLoaded ? { ...city, rows: o.rows, labels: o.labels, loaded: o.loaded, outreachLoaded: o.outreachLoaded } : city;
      }),
    })),
  }));
}

type Workspace = {
  ready: boolean;
  signedIn: boolean;
  /** Signed in with a real account (data is on the server). */
  account: boolean;
  name: string;
  firstName: string;
  email: string | null;
  avatarUrl: string | null;
  userId: string | null;
  role: string;
  welcomed: boolean;
  invites: Invite[];
  campaigns: Campaign[];
  incomingInvites: IncomingInvite[];
  /** Last background-sync failure, shown once as a toast. */
  error: string | null;
  clearError: () => void;
  refresh: () => Promise<void>;
  updateProfile: (patch: Partial<Pick<Local, "name" | "role" | "welcomed">>) => void;
  /** Revokes pending invites for this email, in one campaign or (without `campaignId`) in all of them. */
  removeInvite: (email: string, campaignId?: string) => void;
  addTeamMember: (campaignId: string, email: string) => void;
  setMemberRole: (campaignId: string, userId: string, role: "admin" | "member") => void;
  removeMember: (campaignId: string, userId: string) => void;
  deleteCampaign: (campaignId: string) => void;
  acceptInvite: (inviteId: string) => Promise<void>;
  declineInvite: (inviteId: string) => Promise<void>;
  addCampaign: (c: Pick<Campaign, "name" | "purpose" | "preset" | "features" | "team">) => void;
  addDomain: (campaignId: string, name: string, image?: string) => void;
  removeDomain: (campaignId: string, domainId: string) => void;
  addCity: (campaignId: string, domainId: string, name: string) => void;
  removeCity: (campaignId: string, domainId: string, cityId: string) => void;
  /** `dropFields`: columns the person deleted. Their values are removed from every lead on the sheet, in the database too. */
  setScrape: (campaignId: string, domainId: string, cityId: string, config: ScrapeConfig, dropFields?: string[]) => void;
  setLabelTree: (campaignId: string, tree: LabelNode | null) => void;
  setSheet: (campaignId: string, domainId: string, cityId: string, patch: Pick<City, "rows" | "labels"> & { view?: City["view"] }) => void;
  /** Fetch a sheet's rows (no-op if already loaded). */
  loadSheet: (campaignId: string, domainId: string, cityId: string) => Promise<void>;
  loadOutreachPage: (campaignId: string, domainId: string, cityId: string, options: { after: number; query: string; todo: boolean; signal: AbortSignal }) => Promise<{ through: number; next: number | null }>;
  /** Live scrape: pulls rows the scraper has saved since the last call into the open sheet. Returns the newest job for the sheet. */
  syncSheet: (campaignId: string, domainId: string, cityId: string) => Promise<ScrapeJob | null>;
  startScrape: (campaignId: string, domainId: string, cityId: string) => Promise<void>;
  stopScrape: (jobId: string) => Promise<void>;
  signInWithGoogle: (next?: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<Workspace | null>(null);

export function useWorkspace() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWorkspace must be used inside <WorkspaceProvider>");
  return ctx;
}

/**
 * `baseRows` / `baseLabels` are what the server is known to hold. The difference between them and the screen is exactly what this
 * person changed and hasn't saved, so a save sends only that (never a whole row), and a teammate's change is merged key by key.
 */
type SheetSync = SheetBase & {
  cid: string; did: string; cursor: number;
  timer?: ReturnType<typeof setTimeout>; retry?: ReturnType<typeof setTimeout>; fails: number;
  sending?: boolean; again?: boolean; syncing?: Promise<ScrapeJob | null>;
  outreach?: { through: number; afterRow: number | null };
};

/** Rows the server rejects as invalid (400/413) are set aside one by one instead of blocking every later save. */
const permanent = (e: unknown) => e instanceof ApiError && (e.status === 400 || e.status === 413);
/** No point retrying: the person lost access, or the sheet is gone. */
const gone = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.status === 403 || e.status === 404);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [local, setLocal] = useState<Local>(empty);
  const [account, setAccount] = useState<Account | null>(null);
  const [incoming, setIncoming] = useState<IncomingInvite[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [startupFailed, setStartupFailed] = useState(false);
  // Latest state, so mutations persist immediately: the provider can unmount (route change) before an effect runs.
  const latest = useRef<Local>(empty);
  const accountRef = useRef<Account | null>(null);
  const starting = useRef(false);
  const sheets = useRef(new Map<string, SheetSync>());
  const loading = useRef(new Set<string>());
  const lastRefresh = useRef(0);
  const refreshRef = useRef<() => Promise<void>>(async () => {});

  const mutate = useCallback((fn: (l: Local) => Local) => {
    const next = fn(latest.current);
    latest.current = next;
    setLocal(next);
  }, []);

  const applyBoot = useCallback(
    (boot: { user: { id: string; email: string; name: string; title: string; avatarUrl: string | null; welcomed: boolean } | null; campaigns?: ServerCampaign[]; incomingInvites?: IncomingInvite[] }) => {
      if (boot.user === null) {
        accountRef.current = null;
        setAccount(null);
        latest.current = empty;
        setLocal(empty);
        setIncoming([]);
        clearToday();
        return;
      }
      clearToday();
      const acc = { id: boot.user.id, email: boot.user.email, avatarUrl: boot.user.avatarUrl };
      accountRef.current = acc;
      setAccount(acc);
      setIncoming(boot.incomingInvites ?? []);
      const next: Local = {
        name: boot.user.name,
        role: boot.user.title,
        welcomed: boot.user.welcomed,
        campaigns: fromServer(boot.campaigns ?? [], latest.current.campaigns),
      };
      latest.current = next;
      setLocal(next);
    },
    [],
  );

  const refresh = useCallback(async () => {
    if (!accountRef.current) return;
    lastRefresh.current = Date.now();
    try {
      applyBoot(await call("GET", "/api/bootstrap"));
    } catch {}
  }, [applyBoot]);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  /** Run a server write. On failure, reload the server's version (the optimistic change disappears) and say why. */
  const sync = useCallback(
    async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't save that");
        await refresh();
      }
    },
    [refresh],
  );

  const start = useCallback((retry = false) => {
    if (starting.current) return;
    starting.current = true;
    void call<Parameters<typeof applyBoot>[0]>("GET", retry ? "/api/bootstrap?retry=1" : "/api/bootstrap")
      .then((boot) => {
        applyBoot(boot);
        setReady(true);
      })
      .catch(() => setStartupFailed(true))
      .finally(() => { starting.current = false; });
  }, [applyBoot]);

  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_KEY);
    } catch {}
    start();
  }, [start]);

  // A server-confirmed missing session can send the user to sign in. A failed request cannot.
  useEffect(() => {
    if (!ready || account) return;
    const signup = new URL("/signup", window.location.origin);
    signup.searchParams.set("next", window.location.pathname + window.location.search);
    window.location.replace(signup);
  }, [ready, account]);

  // While the tab is open, re-pull the workspace every 2 minutes so teammates' outreach reaches the charts without a reload.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && accountRef.current) void refresh();
    }, 120_000);
    return () => clearInterval(t);
  }, [refresh]);

  // Pick up team changes made elsewhere when the tab regains focus (at most every 30s).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && accountRef.current && Date.now() - lastRefresh.current > 30_000) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  // ── Sheet sync ───────────────────────────────────────────────────────────
  const findCity = (pid: string) => latest.current.campaigns.flatMap((c) => c.domains.flatMap((d) => d.cities)).find((c) => c.id === pid);

  /** Replaces one sheet in the store (rows and labels live per sheet). */
  const editCity = useCallback(
    (pid: string, fn: (c: City) => City) =>
      mutate((l) => ({ ...l, campaigns: l.campaigns.map((c) => ({ ...c, domains: c.domains.map((d) => (d.cities.some((x) => x.id === pid) ? { ...d, cities: d.cities.map((x) => (x.id === pid ? fn(x) : x)) } : d)) })) })),
    [mutate],
  );

  /**
   * The server put these new rows on other row numbers because a scrape or a teammate had just taken theirs. Their data follows
   * it; the row they typed into shows what is really there (it arrives with the next live sync).
   */
  const placeMoved = useCallback((pid: string, sh: SheetSync, sent: Change[], moved: { from: number; to: number }[]) => {
    editCity(pid, (c) => {
      const rows = [...(c.rows ?? [])];
      const labels = { ...(c.labels ?? {}) };
      for (const m of moved) {
        const ch = sent.find((x) => x.row === m.from);
        while (rows.length <= m.to) rows.push({});
        rows[m.to] = rows[m.from] ?? {};
        rows[m.from] = {};
        if (labels[m.from]) {
          labels[m.to] = labels[m.from];
          delete labels[m.from];
        }
        sh.baseRows[m.to] = { ...(ch?.set ?? {}) };
        if (ch?.label) sh.baseLabels[m.to] = ch.label;
        sh.baseRows[m.from] = EMPTY;
        delete sh.baseLabels[m.from];
      }
      sh.cursor = Math.min(sh.cursor, Date.now() - 60_000); // fetch what really sits on the old row numbers
      return { ...c, rows, labels, syncTick: (c.syncTick ?? 0) + 1 };
    });
  }, [editCity]);

  const flushRef = useRef<((pid: string) => Promise<void>) | null>(null);
  const flushSheet = useCallback(async (pid: string, keepalive = false) => {
    const sh = sheets.current.get(pid);
    const city = findCity(pid);
    if (!sh || !city) return;
    clearTimeout(sh.timer);
    clearTimeout(sh.retry);
    if (sh.sending) {
      sh.again = true;
      return;
    }
    const rows = city.rows ?? [];
    const labels = city.labels ?? {};
    let len = Math.max(rows.length, sh.baseRows.length);
    for (const k of Object.keys(labels)) len = Math.max(len, +k + 1);
    for (const k of Object.keys(sh.baseLabels)) len = Math.max(len, +k + 1);
    // Only what this person changed, cell by cell. A row they never touched is never sent, and a row they edited sends just
    // the edited cells, so a screen that is behind a teammate's work can't put old values back.
    const changes: Change[] = [];
    for (let i = 0; i < len; i++) {
      const cur = rows[i] ?? EMPTY;
      const base = sh.baseRows[i] ?? EMPTY;
      const label = labels[i] ?? null;
      const baseLabel = sh.baseLabels[i] ?? null;
      const d = cur === base ? {} : diffRow(cur, base);
      const labelChanged = label !== baseLabel;
      if (!d.set && !d.unset && !labelChanged) continue;
      changes.push({ row: i, ...d, ...(labelChanged ? { label } : {}), ...(isEmpty(base) && baseLabel === null && (d.set || (labelChanged && label !== null)) ? { isNew: true } : {}) });
    }
    if (!changes.length) {
      sh.fails = 0;
      setSaveState(pid, "saved");
      return;
    }
    sh.sending = true;
    setSaveState(pid, "saving");
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const url = `/api/campaigns/${sh.cid}/domains/${sh.did}/places/${pid}/sheet`;
    type Resp = { today: number | null; moved?: { from: number; to: number }[] };
    const rejected: Change[] = [];
    const post = (chunk: Change[]) => call<Resp>("PATCH", url, { changes: chunk, tz }, keepalive && chunk.length < 100);
    // A chunk the server refuses as invalid is split until the offending row is found; everything else still saves.
    const send = async (chunk: Change[]): Promise<{ chunk: Change[]; r: Resp }[]> => {
      try {
        return [{ chunk, r: await post(chunk) }];
      } catch (e) {
        if (!permanent(e)) throw e;
        if (chunk.length === 1) {
          rejected.push(chunk[0]);
          return [];
        }
        const mid = chunk.length >> 1;
        return [...(await send(chunk.slice(0, mid))), ...(await send(chunk.slice(mid)))];
      }
    };
    try {
      for (let i = 0; i < changes.length; i += 2000) {
        for (const { chunk, r } of await send(changes.slice(i, i + 2000))) {
          // Each chunk moves the baseline as soon as it is safely on the server, so a later failure can't make it be sent twice.
          for (const ch of chunk) {
            sh.baseRows[ch.row] = rows[ch.row] ?? EMPTY;
            if (ch.label !== undefined) {
              if (ch.label) sh.baseLabels[ch.row] = ch.label;
              else delete sh.baseLabels[ch.row];
            }
          }
          if (r.moved?.length) placeMoved(pid, sh, chunk, r.moved);
          // Outreach moved: show today's number right away and pull fresh chart data (throttled).
          if (r?.today != null && accountRef.current) {
            setToday(sh.cid, accountRef.current.id, r.today);
            if (Date.now() - lastRefresh.current > 10_000) void refreshRef.current();
          }
        }
      }
      sh.fails = 0;
      if (rejected.length) {
        // These rows can never be saved as typed (for example a cell over 5,000 characters). They go back to what the server has.
        editCity(pid, (c) => {
          const nr = [...(c.rows ?? [])];
          const nl = { ...(c.labels ?? {}) };
          for (const ch of rejected) {
            nr[ch.row] = sh.baseRows[ch.row] ?? EMPTY;
            const bl = sh.baseLabels[ch.row];
            if (bl) nl[ch.row] = bl;
            else delete nl[ch.row];
          }
          return { ...c, rows: nr, labels: nl, syncTick: (c.syncTick ?? 0) + 1 };
        });
        setError(`${rejected.length === 1 ? "One row" : `${rejected.length} rows`} couldn't be saved and went back to the last saved version. A cell can hold up to 5,000 characters.`);
      }
      if (!sh.again) setSaveState(pid, "saved");
    } catch (e) {
      setSaveState(pid, "error");
      if (gone(e)) {
        // Removed from the campaign (or the sheet was deleted) while working: say so once and let the workspace drop it.
        setError("You no longer have access to this sheet, so your latest edits weren't saved.");
        void refreshRef.current();
      } else if (sh.fails++ === 0) setError(e instanceof Error ? `Couldn't save the sheet: ${e.message}` : "Couldn't save the sheet");
      // Network blips, a busy server or a rate limit heal themselves: keep trying with a growing pause.
      if (!gone(e)) sh.retry = setTimeout(() => flushRef.current?.(pid), Math.min(30_000, 1500 * 2 ** Math.min(sh.fails - 1, 5)));
    } finally {
      sh.sending = false;
      if (sh.again) {
        sh.again = false;
        void flushSheet(pid);
      }
    }
  }, [editCity, placeMoved]);
  useEffect(() => {
    flushRef.current = flushSheet;
  }, [flushSheet]);

  const scheduleSheet = useCallback(
    (pid: string) => {
      const sh = sheets.current.get(pid);
      if (!sh) return;
      clearTimeout(sh.timer);
      setSaveState(pid, "saving");
      sh.timer = setTimeout(() => void flushSheet(pid), 700);
    },
    [flushSheet],
  );

  // Don't lose the last edits when the tab is closed or hidden.
  useEffect(() => {
    const flushAll = () => sheets.current.forEach((_, pid) => void flushSheet(pid, true));
    const onHide = () => document.visibilityState === "hidden" && flushAll();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushAll);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flushAll);
    };
  }, [flushSheet]);

  const loadSheet = useCallback<Workspace["loadSheet"]>(
    async (cid, did, pid) => {
      if (!accountRef.current || sheets.current.has(pid) || loading.current.has(pid)) return;
      loading.current.add(pid);
      try {
        const s = await call<{ rows: Record<string, string>[]; labels: Record<string, string>; stats: Counts; cursor: number }>("GET", `/api/campaigns/${cid}/domains/${did}/places/${pid}/sheet`);
        sheets.current.set(pid, { cid, did, cursor: s.cursor, baseRows: s.rows.slice(), baseLabels: { ...s.labels }, fails: 0 });
        mutate((l) => ({
          ...l,
          campaigns: l.campaigns.map((c) => (c.id !== cid ? c : { ...c, domains: c.domains.map((d) => (d.id !== did ? d : { ...d, cities: d.cities.map((city) => (city.id !== pid ? city : { ...city, rows: s.rows, labels: s.labels, stats: s.stats, loaded: true })) })) })),
        }));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't open that sheet");
      } finally {
        loading.current.delete(pid);
      }
    },
    [mutate],
  );

  const loadOutreachPage = useCallback<Workspace["loadOutreachPage"]>(
    async (cid, did, pid, { after, query, todo, signal }) => {
      const params = new URLSearchParams({ outreach: "1", after: String(after), q: query, todo: todo ? "1" : "0" });
      type Page = { rows: { row: number; cells: Row; label: string | null }[]; next: number | null; stats: Counts; cursor: number };
      const page = await call<Page>("GET", `/api/campaigns/${cid}/domains/${did}/places/${pid}/sheet?${params}`, undefined, false, signal);
      signal.throwIfAborted();
      const through = page.rows.at(-1)?.row ?? after;
      const sh = sheets.current.get(pid) ?? { cid, did, cursor: page.cursor, baseRows: [], baseLabels: {}, fails: 0 };
      sheets.current.set(pid, sh);
      if (!sh.outreach || sh.outreach.through !== through) sh.outreach = { through, afterRow: null };
      // A page can arrive while an edit is saving. Bring in new rows without replacing the baseline of that edit.
      const rows = sh.sending ? page.rows.filter(({ row }) => !(row in sh.baseRows)) : page.rows;
      editCity(pid, (city) => {
        const m = mergeRows(sh, city, rows);
        return { ...city, rows: m.rows, labels: m.labels, stats: page.stats, outreachLoaded: true };
      });
      return { through, next: page.next };
    },
    [editCity],
  );

  /**
   * Rows and labels saved by the scraper or a teammate arrive here, for every open sheet. They are merged cell by cell: what the
   * person has typed and not yet saved stays theirs, everything else takes the server's value. Returns the newest job for the sheet.
   */
  const syncSheet = useCallback<Workspace["syncSheet"]>(
    (cid, did, pid) => {
      const sh = sheets.current.get(pid);
      if (!accountRef.current || !sh) return Promise.resolve(null);
      if (sh.syncing) return sh.syncing; // one poll at a time per sheet, however many places ask
      type Page = { job: ScrapeJob | null; rows: { row: number; cells: Row; label: string | null }[]; more: boolean; cursor: { at: number; row: number } | null; now: number; stats: Counts };
      const run = async () => {
        let job: ScrapeJob | null = null;
        const outreach = sh.outreach;
        let since = Math.max(0, outreach?.afterRow != null ? sh.cursor : sh.cursor - 3000);
        let afterRow: number | null = outreach?.afterRow ?? null;
        for (let guard = 0; guard < (outreach ? 1 : 50); guard++) {
          const r: Page = await call<Page>(
            "GET",
            `/api/campaigns/${cid}/domains/${did}/places/${pid}/sync?since=${since}${afterRow !== null ? `&afterRow=${afterRow}` : ""}${outreach ? `&through=${outreach.through}` : ""}`,
          );
          job = r.job;
          // While a save is in flight the server may already hold rows the browser hasn't been told about; merging now could
          // mistake the person's own new row for somebody else's. Try again on the next poll.
          if (sh.sending || sh.outreach !== outreach) return job;
          // Nothing new and the counters are the same: leave the store alone (a state update re-renders the whole app).
          const known = findCity(pid)?.stats;
          const unchanged = !r.rows.length && !!known && known.leads === r.stats.leads && known.outreached === r.stats.outreached && known.converted === r.stats.converted;
          if (!unchanged) mutate((l) => ({
            ...l,
            campaigns: l.campaigns.map((c) =>
              c.id !== cid ? c : { ...c, domains: c.domains.map((d) => d.id !== did ? d : { ...d, cities: d.cities.map((city) => {
                if (city.id !== pid) return city;
                if (!r.rows.length) return { ...city, stats: r.stats };
                const m = mergeRows(sh, city, r.rows);
                // Only a real change from outside drops the undo history; the echo of the person's own save does not.
                return { ...city, rows: m.rows, labels: m.labels, stats: r.stats, ...(m.changed ? { syncTick: (city.syncTick ?? 0) + 1 } : {}) };
              }) }) }
            ),
          }));
          if (!r.more || !r.cursor) {
            sh.cursor = r.now;
            if (outreach) outreach.afterRow = null;
            break;
          }
          since = r.cursor.at; // a big backlog: keep pulling, paged by (time, row), until we've caught up
          afterRow = r.cursor.row;
          if (outreach) {
            sh.cursor = since;
            outreach.afterRow = afterRow;
          }
        }
        return job;
      };
      return (sh.syncing = run().finally(() => {
        sh.syncing = undefined;
      }));
    },
    [mutate],
  );

  const startScrape = useCallback<Workspace["startScrape"]>(
    async (cid, did, pid) => {
      const city = findCity(pid);
      if (!city?.scrape) throw new Error("Set up the scrape first");
      await call("POST", "/api/jobs", { campaignId: cid, placeId: pid, tool: "googlemaps", input: { location: city.name, config: city.scrape } });
    },
    [],
  );

  const stopScrape = useCallback<Workspace["stopScrape"]>(async (jobId) => {
    await call("PATCH", `/api/jobs/${jobId}`, { status: "cancelled" });
  }, []);

  // ── Mutations ────────────────────────────────────────────
  const updateProfile = useCallback<Workspace["updateProfile"]>(
    (patch) => {
      mutate((l) => ({ ...l, ...patch }));
      if (accountRef.current) void sync(call("PATCH", "/api/profile", { ...(patch.name !== undefined && { name: patch.name }), ...(patch.role !== undefined && { title: patch.role }), ...(patch.welcomed !== undefined && { welcomed: patch.welcomed }) }));
    },
    [mutate, sync],
  );

  const editDomains = useCallback(
    (campaignId: string, fn: (d: Domain[]) => Domain[]) =>
      mutate((l) => ({ ...l, campaigns: l.campaigns.map((c) => (c.id === campaignId ? { ...c, domains: fn(c.domains) } : c)) })),
    [mutate],
  );

  const value = useMemo<Workspace>(() => {
    const api = (p: Promise<unknown>) => void sync(p);
    // Dates and ids are minted here so the screen can update before the server answers.
    const mine = account ? { userId: account.id, role: "owner" as Role, name: local.name, email: account.email, avatarUrl: account.avatarUrl } : null;
    const name = local.name;
    const pendingEmails = [...new Set(local.campaigns.flatMap((c) => c.pendingInvites ?? []).map((i) => i.email))];

    return {
      ready,
      signedIn: !!account,
      account: !!account,
      name,
      firstName: name.split(" ")[0] ?? "",
      email: account?.email ?? null,
      avatarUrl: account?.avatarUrl ?? null,
      userId: account?.id ?? null,
      role: local.role,
      welcomed: local.welcomed,
      invites: pendingEmails.map((email) => ({ email, at: 0 })),
      campaigns: local.campaigns,
      incomingInvites: incoming,
      error,
      clearError: () => setError(null),
      refresh,
      updateProfile,
      addTeamMember: (campaignId, email) => {
        mutate((l) => ({ ...l, campaigns: l.campaigns.map((c) => (c.id === campaignId && !c.team.includes(email) ? { ...c, team: [...c.team, email] } : c)) }));
        api(call("POST", `/api/campaigns/${campaignId}/invites`, { email }).then(refresh));
      },
      removeInvite: (email, campaignId) => {
        for (const c of local.campaigns) if (!campaignId || c.id === campaignId) for (const i of c.pendingInvites ?? []) if (i.email === email) api(call("DELETE", `/api/campaigns/${c.id}/invites/${i.id}`).then(refresh));
      },
      setMemberRole: (cid, userId, role) => api(call("PATCH", `/api/campaigns/${cid}/members/${userId}`, { role }).then(refresh)),
      removeMember: (cid, userId) => api(call("DELETE", `/api/campaigns/${cid}/members/${userId}`).then(refresh)),
      deleteCampaign: (cid) => {
        mutate((l) => ({ ...l, campaigns: l.campaigns.filter((c) => c.id !== cid) }));
        api(call("DELETE", `/api/campaigns/${cid}`));
      },
      acceptInvite: async (inviteId) => {
        await call("POST", `/api/invites/by-id/${inviteId}/accept`);
        await refresh();
      },
      declineInvite: async (inviteId) => {
        await call("POST", `/api/invites/by-id/${inviteId}/decline`);
        await refresh();
      },
      addCampaign: (c) => {
        const id = crypto.randomUUID();
        mutate((l) => ({
          ...l,
          campaigns: [{ ...c, domains: [], id, createdAt: Date.now(), ...(mine && { myRole: "owner" as Role, members: [mine], pendingInvites: [] }) }, ...l.campaigns],
        }));
        api(call("POST", "/api/campaigns", { id, name: c.name, purpose: c.purpose, preset: c.preset, features: c.features, team: c.team }).then(refresh));
      },
      addDomain: (cid, name, image) => {
        const id = crypto.randomUUID();
        let added = false;
        editDomains(cid, (ds) => {
          if (ds.some((d) => d.name.toLowerCase() === name.toLowerCase())) return ds;
          added = true;
          return [...ds, { id, name, image: image || undefined, cities: [] }];
        });
        if (added) api(call("POST", `/api/campaigns/${cid}/domains`, { id, name, image: image || null }));
      },
      removeDomain: (cid, did) => {
        editDomains(cid, (ds) => ds.filter((d) => d.id !== did));
        api(call("DELETE", `/api/campaigns/${cid}/domains/${did}`));
      },
      addCity: (cid, did, name) => {
        const id = crypto.randomUUID();
        let added = false;
        editDomains(cid, (ds) =>
          ds.map((d) => {
            if (d.id !== did || d.cities.some((c) => c.name.toLowerCase() === name.toLowerCase())) return d;
            added = true;
            return { ...d, cities: [...d.cities, { id, name, loaded: true, rows: [], labels: {} }] };
          }),
        );
        if (added) {
          sheets.current.set(id, { cid, did, cursor: Date.now(), baseRows: [], baseLabels: {}, fails: 0 });
          api(call("POST", `/api/campaigns/${cid}/domains/${did}/places`, { id, name }));
        }
      },
      removeCity: (cid, did, city) => {
        editDomains(cid, (ds) => ds.map((d) => (d.id === did ? { ...d, cities: d.cities.filter((c) => c.id !== city) } : d)));
        const gone = sheets.current.get(city);
        if (gone) {
          clearTimeout(gone.timer);
          clearTimeout(gone.retry);
        }
        sheets.current.delete(city);
        api(call("DELETE", `/api/campaigns/${cid}/domains/${did}/places/${city}`));
      },
      setScrape: (cid, did, city, config, dropFields) => {
        editDomains(cid, (ds) => ds.map((d) => (d.id === did ? { ...d, cities: d.cities.map((c) => (c.id === city ? { ...c, scrape: config } : c)) } : d)));
        const drop = dropFields?.length ? dropFields : undefined;
        const req = call<{ stats?: Counts }>("PATCH", `/api/campaigns/${cid}/domains/${did}/places/${city}`, { scrape: config, ...(drop && { dropFields: drop }) });
        // Only after the server has deleted the data do the values disappear from the open sheet (a refused request leaves them).
        api(
          req.then((r) => {
            if (!drop) return;
            const sh = sheets.current.get(city);
            const strip = (row: Record<string, string>) => Object.fromEntries(Object.entries(row).filter(([k]) => !drop.includes(k)));
            mutate((l) => ({
              ...l,
              campaigns: l.campaigns.map((c) => c.id !== cid ? c : { ...c, domains: c.domains.map((d) => d.id !== did ? d : { ...d, cities: d.cities.map((ct) => {
                if (ct.id !== city || !ct.rows) return ct;
                const rows = ct.rows.map((row, i) => {
                  const next = strip(row);
                  // A row with no unsaved edits stays "clean" so the cleanup isn't sent back to the server as a change.
                  if (sh && sameRow(row, sh.baseRows[i])) sh.baseRows[i] = next;
                  return next;
                });
                return { ...ct, rows, stats: r.stats ?? ct.stats, syncTick: (ct.syncTick ?? 0) + 1 };
              }) }) }),
            }));
          }),
        );
      },
      setLabelTree: (cid, tree) => {
        mutate((l) => ({ ...l, campaigns: l.campaigns.map((c) => (c.id === cid ? { ...c, labelTree: tree ?? undefined } : c)) }));
        api(call("PATCH", `/api/campaigns/${cid}`, { labelTree: tree }));
      },
      setSheet: (cid, did, city, patch) => {
        editDomains(cid, (ds) =>
          ds.map((d) =>
            d.id !== did
              ? d
              : {
                  ...d,
                  cities: d.cities.map((c) =>
                    c.id !== city
                      ? c
                      : {
                          ...c,
                          ...(patch.rows && { rows: patch.rows }),
                          ...(patch.labels && { labels: patch.labels }),
                          ...(patch.view && { view: { ...c.view, ...patch.view } }),
                        },
                  ),
                },
          ),
        );
        if (patch.rows || patch.labels) scheduleSheet(city);
        if (patch.view) {
          const view = findCity(city)?.view;
          const sh = sheets.current.get(city);
          if (sh && view) {
            const key = `view:${city}`;
            clearTimeout((viewTimers.get(key) as ReturnType<typeof setTimeout>) ?? undefined);
            viewTimers.set(key, setTimeout(() => api(call("PATCH", `/api/campaigns/${cid}/domains/${did}/places/${city}`, { view })), 600));
          }
        }
      },
      loadSheet,
      loadOutreachPage,
      syncSheet,
      startScrape,
      stopScrape,
      signInWithGoogle: async (next = "/dashboard") => {
        let google = false;
        try {
          google = (await call<{ google: boolean }>("GET", "/api/auth/providers")).google;
        } catch {}
        // Full navigation on purpose: an API route that redirects to Google.
        window.location.href = google ? `/api/auth/google?next=${encodeURIComponent(next)}` : `/signup?next=${encodeURIComponent(next)}`;
      },
      signOut: async () => {
        try {
          await call("POST", "/api/auth/logout");
        } catch {
          setError("Couldn't sign out. Check your connection and try again.");
          return;
        }
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = "/"; // hard reload clears every trace of the account from memory
      },
    };
  }, [local, account, incoming, error, ready, updateProfile, mutate, editDomains, sync, refresh, loadSheet, loadOutreachPage, syncSheet, startScrape, stopScrape, scheduleSheet]);

  if (startupFailed) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
        <p role="status" className="text-neutral-600">Couldn&apos;t reach Street Wolf. Check your connection and try again.</p>
        <Button variant="outline" onClick={() => {
          setStartupFailed(false);
          start(true);
        }}>Try again</Button>
      </main>
    );
  }

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const viewTimers = new Map<string, ReturnType<typeof setTimeout>>();
