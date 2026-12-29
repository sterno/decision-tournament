/** Session state and every step that changes it. Used by both the web app and the command line. */
import fs from "node:fs";
import path from "node:path";
import { SearchError } from "./claude.ts";
import { DEPTH_SEARCHES, usd, type Depth, type Quality } from "./cost.ts";
import { isSupported, type SampleResult } from "./quality.ts";
import type { Fact } from "./run-model.ts";
import { clearGrades, sizeField, testQuality, type Round, type Search } from "./scope.ts";

export interface Session {
  id: string;
  decision: string;
  quality: Quality;
  depth: Depth;
  spentUsd: number;
  maxSpendUsd: number;
  /** Set when the scope is locked, with the grade it was locked at. */
  locked: { at: string; grade: string; overridden: boolean } | null;
  rounds: Round[];
  /** Raw test-search results, kept so a grade can be checked by hand. */
  tests: { filters: string[]; results: SampleResult[] }[];
  /** Wishes that need research first. They don't shrink the field; the tournament will judge on them. */
  saved: string[];
  /** Why the last step failed, or null. */
  lastError: string | null;
}

export const DEFAULT_LIMIT = 5;
/** Catches typos such as 500 for 5.00. Scoping never needs more. */
const MAX_LIMIT = 100;
export const sessionsDir = () => process.env.SESSIONS_DIR ?? path.join(/* turbopackIgnore: true */ process.cwd(), "sessions");
const fileOf = (id: string) => path.join(sessionsDir(), `${id}.json`);

export function loadSession(id: string): Session | null {
  if (!/^[\w-]+$/.test(id) || !fs.existsSync(/* turbopackIgnore: true */ fileOf(id))) return null;
  const raw = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ fileOf(id), "utf8")) as Partial<Session>;
  // Sessions saved before these fields existed get defaults.
  return { maxSpendUsd: DEFAULT_LIMIT, saved: [], lastError: null, ...raw, id } as Session;
}

function save(s: Session): void {
  fs.mkdirSync(sessionsDir(), { recursive: true });
  const tmp = `${fileOf(s.id)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, fileOf(s.id));
}

export function listSessions(): Session[] {
  if (!fs.existsSync(/* turbopackIgnore: true */ sessionsDir())) return [];
  return fs
    .readdirSync(/* turbopackIgnore: true */ sessionsDir())
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse()
    .flatMap((f) => loadSession(f.slice(0, -5)) ?? []);
}

export function createSession(decision: string, maxSpendUsd = DEFAULT_LIMIT): Session {
  const s: Session = {
    id: new Date().toISOString().replace(/[:.]/g, "-"),
    decision, quality: "budget", depth: "standard", spentUsd: 0, maxSpendUsd, locked: null, rounds: [], tests: [], saved: [], lastError: null,
  };
  save(s);
  return s;
}

/** Steps in progress, one per session. On globalThis so dev-server reloads don't lose track of paid work. */
interface Running { label: string; promise: Promise<Session> }
const store = globalThis as typeof globalThis & { __running?: Map<string, Running> };
const running = (store.__running ??= new Map());
export const runningLabel = (id: string): string | null => running.get(id)?.label ?? null;
export const waitFor = async (id: string): Promise<Session | null> => (await running.get(id)?.promise) ?? loadSession(id);

/** Run one step at a time per session, saving the result even when it fails. */
function step(id: string, label: string, work: (s: Session) => Promise<void> | void): Promise<Session> {
  if (running.has(id)) return Promise.reject(new Error("This session is still working on the last step."));
  const promise = (async () => {
    const s = loadSession(id);
    if (!s) throw new Error("That session doesn't exist.");
    s.lastError = null;
    try {
      await work(s);
    } catch (e) {
      if (e instanceof SearchError) s.spentUsd += e.usd;
      s.lastError = e instanceof Error ? e.message : String(e);
    }
    save(s);
    return s;
  })().finally(() => running.delete(id));
  running.set(id, { label, promise });
  return promise;
}

function checkLimit(s: Session): void {
  if (s.spentUsd >= s.maxSpendUsd) throw new Error(`This session has spent ${usd(s.spentUsd)}, reaching its ${usd(s.maxSpendUsd)} limit. Raise the limit to keep searching.`);
}

async function size(s: Session, filters: string[], search?: Search): Promise<void> {
  checkLimit(s);
  const res = await sizeField(s.decision, filters, s.rounds.at(-1)?.sizing ?? null, search);
  s.spentUsd += res.usd;
  s.rounds.push({ filters, sizing: res.data, quality: null });
  s.locked = null;
}

async function test(s: Session, search?: Search): Promise<void> {
  const round = s.rounds.at(-1);
  if (!round) throw new Error("Size the field first.");
  checkLimit(s);
  const { report, usd: cost, results } = await testQuality(s.decision, round.sizing, s.quality, DEPTH_SEARCHES[s.depth], search);
  s.spentUsd += cost;
  round.quality = report;
  s.tests.push({ filters: round.filters, results });
  const failed = results.filter((r) => r.error);
  if (failed.length) s.lastError = `${failed.length} of ${results.length} test searches failed: ${failed[0]!.error}`;
}

/** First sizing. Safe to call twice: it joins a run in progress and never repeats a finished one. */
export function start(id: string, filters: string[] = [], search?: Search): Promise<Session> {
  const current = running.get(id);
  if (current) return current.promise;
  return step(id, "Searching the web to size the field", async (s) => {
    if (!s.rounds.length) await size(s, filters, search);
  });
}

/** Add one or more filters with a single search. */
export const addFilters = (id: string, filters: string[], search?: Search) =>
  step(id, "Resizing the field", (s) => size(s, [...(s.rounds.at(-1)?.filters ?? []), ...filters], search));

export const testData = (id: string, search?: Search) => step(id, "Researching four sample candidates to test the data", (s) => test(s, search));

export const undo = (id: string) =>
  step(id, "Undoing", (s) => {
    if (s.rounds.length < 2) throw new Error("There's no filter to undo.");
    s.rounds.pop();
    s.locked = null;
  });

export const setOptions = (id: string, options: Partial<Pick<Session, "depth" | "quality">>) =>
  step(id, "Saving", (s) => {
    const { depth = s.depth, quality = s.quality } = options;
    if (depth === s.depth && quality === s.quality) return;
    Object.assign(s, { depth, quality, locked: null });
    clearGrades(s.rounds);
  });

/** Change the spending limit. Setting it below what's already spent just stops new searches. */
export const setLimit = (id: string, limitUsd: number) =>
  step(id, "Saving", (s) => {
    if (!Number.isFinite(limitUsd) || limitUsd < 0.01 || limitUsd > MAX_LIMIT) throw new Error(`Enter a limit between $0.01 and $${MAX_LIMIT}.`);
    s.maxSpendUsd = Math.round(limitUsd * 100) / 100;
  });

export const toggleSaved = (id: string, wish: string) =>
  step(id, "Saving", (s) => {
    s.saved = s.saved.includes(wish) ? s.saved.filter((w) => w !== wish) : [...s.saved, wish];
  });

export const canLock = (grade: string | undefined) => grade === "good" || grade === "usable";

/** Accept the scope. Tests the data first if needed, and refuses weak data unless overridden. */
export const lock = (id: string, override: boolean, search?: Search) =>
  step(id, "Testing the data before locking", async (s) => {
    const round = s.rounds.at(-1);
    if (!round?.quality) await test(s, search);
    const grade = round?.quality?.grade ?? "unknown";
    if (canLock(grade) || override) s.locked = { at: new Date().toISOString(), grade, overridden: !canLock(grade) };
  });

export interface Evidence {
  name: string;
  facts: Fact[];
}
/** What the browser needs: no raw search dumps, and only sources that really came back from a search. */
export type View = Omit<Session, "tests"> & { evidence: Evidence[] };

export function toView({ tests, ...s }: Session): View {
  const round = s.rounds.at(-1);
  const results = round?.quality ? tests.findLast((t) => t.filters.join("\n") === round.filters.join("\n"))?.results : undefined;
  const evidence = (results ?? []).flatMap((r) =>
    r.probe
      ? {
          name: r.name,
          facts: r.probe.facts.map((f) => {
            const urls = f.sourceUrls.filter((u) => /^https?:\/\//.test(u) && isSupported([u], r.seenUrls));
            return { name: f.name, value: f.value, stale: f.stale, urls, status: urls.length ? f.status : ("missing" as const) };
          }),
        }
      : [],
  );
  return { ...s, evidence };
}
