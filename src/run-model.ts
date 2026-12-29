/** The shape of a tournament run, plus everything worked out from it. Pure code, shared by the server and the browser. */
import { discoveryCost, dossierCost, judgeCost, type Depth, type Quality } from "./cost.ts";
import { gradeQuality, type QualityReport } from "./quality.ts";

/** More than this and finding names and ranking them in one go stop being reliable. */
export const MAX_FIELD = 200;
export const PILOT_SIZE = 5;
export const FINALISTS = 12;
export const RANKINGS = 3;

export interface Candidate {
  id: string;
  name: string;
  identify: string;
  /** Pages that list it. Empty if no search result backed it up. */
  urls: string[];
  included: boolean;
}
/** What a claim rests on. Missing on runs saved before this was recorded. */
export type Basis = "official" | "several" | "one";
export interface Fact {
  name: string;
  status: "found" | "range" | "conflicting" | "missing";
  value: string;
  urls: string[];
  stale: boolean;
  basis?: Basis;
}
export interface Point {
  text: string;
  urls: string[];
  basis?: Basis;
}
export interface Dossier {
  identified: boolean;
  inScope: "yes" | "no" | "unclear";
  scopeNote: string;
  summary: string;
  facts: Fact[];
  pros: Point[];
  cons: Point[];
  note: string;
  usd: number;
}
export interface Brief {
  priorities: string;
  /** Must-haves. A candidate that clearly fails one is dropped by code, not left to the judge. */
  limits: string[];
  facts: { name: string; essential: boolean }[];
  /** Set once the user has settled what to research. */
  ready: boolean;
}
export interface Check {
  limit: string;
  verdict: "pass" | "fail" | "unknown";
  reason: string;
}
export interface Match {
  first: string;
  second: string;
  winner: string;
  margin: "clear" | "narrow";
  reason: string;
}
export interface Verdict {
  whyItWon: string;
  watchOuts: string[];
  alternatives: { id: string; chooseIf: string }[];
  checkFirst: string[];
}
export interface Tournament {
  checks: Record<string, Check[]>;
  /** Candidate ids, best first, one list per shuffled ranking. */
  rankings: string[][];
  finalists: string[];
  matches: Match[];
  verdict: Verdict | null;
}
export interface Run {
  id: string;
  scope: { decision: string; understanding: string; itemDefinition: string; filters: string[]; likely: number; sourceUrls: string[] };
  quality: Quality;
  depth: Depth;
  spentUsd: number;
  /** What the user has approved for this run in total. No call starts if it could go past this. */
  capUsd: number;
  lastError: string | null;
  candidates: Candidate[];
  found: boolean;
  brief: Brief | null;
  dossiers: Record<string, Dossier>;
  /** Ids the user keeps even though they failed a must-have. */
  kept: string[];
  tournament: Tournament | null;
  /** Earlier results from this run, kept when priorities change. */
  past: { priorities: string; limits: string[]; top: string[] }[];
}

export const included = (r: Run) => r.candidates.filter((c) => c.included);
export const unresearched = (r: Run) => included(r).filter((c) => !r.dossiers[c.id]);
/** Researched candidates that exist and fit the scope. */
export const playable = (r: Run) =>
  included(r).filter((c) => {
    const d = r.dossiers[c.id];
    return d && d.identified && d.inScope !== "no";
  });
export const failedLimits = (r: Run, id: string) => (r.tournament?.checks[id] ?? []).filter((c) => c.verdict === "fail");
export const eligible = (r: Run) => playable(r).filter((c) => r.kept.includes(c.id) || !failedLimits(r, c.id).length);
export const nameOf = (r: Run, id: string) => r.candidates.find((c) => c.id === id)?.name ?? id;

/** Average of what dossiers really cost so far, once there are enough to trust. */
export function dossierEstimate(r: Run): { usd: number; measured: boolean } {
  const costs = Object.values(r.dossiers).map((d) => d.usd);
  if (costs.length < 3) return { usd: dossierCost(r.quality, r.depth), measured: false };
  return { usd: costs.reduce((a, b) => a + b, 0) / costs.length, measured: true };
}
/** The most that finding names may spend without asking again. */
export const findAllowance = (r: Run) => Math.ceil(discoveryCost(r.scope.likely) * 3 * 2) / 2;

export function remainingCost(r: Run): { dossiers: number; judging: number; total: number } {
  const dossiers = unresearched(r).length * dossierEstimate(r).usd;
  const judging = r.tournament?.verdict ? 0 : judgeCost(included(r).length, r.brief?.limits.length ?? 0);
  return { dossiers, judging, total: dossiers + judging };
}

export function dossierQuality(r: Run): QualityReport {
  return gradeQuality(
    r.brief?.facts ?? [],
    included(r).flatMap((c) => {
      const d = r.dossiers[c.id];
      if (!d) return [];
      const facts = d.facts.map((f) => ({ ...f, sourceUrls: f.urls }));
      return { name: c.name, prominence: "typical" as const, probe: { identified: d.identified, facts, note: d.note }, seenUrls: d.facts.flatMap((f) => f.urls) };
    }),
  );
}

/** Average place across the rankings. A candidate a ranking left out counts as last. */
export function averageRanks(ids: string[], rankings: string[][]): { id: string; rank: number }[] {
  return ids
    .map((id) => ({ id, rank: rankings.length ? rankings.reduce((t, r) => t + (r.includes(id) ? r.indexOf(id) + 1 : ids.length), 0) / rankings.length : 0 }))
    .sort((a, b) => a.rank - b.rank);
}

export function pairings(ids: string[]): { first: string; second: string }[] {
  return ids.flatMap((first) => ids.filter((second) => second !== first).map((second) => ({ first, second })));
}

export interface Standing {
  id: string;
  wins: number;
  played: number;
  clearWins: number;
  /** Opponents where the winner changed when the order was swapped. */
  splits: string[];
}
export function standings(t: Tournament): Standing[] {
  const seed = new Map(t.finalists.map((id, i) => [id, i]));
  const rows = t.finalists.map((id): Standing => {
    const mine = t.matches.filter((m) => m.first === id || m.second === id);
    const won = mine.filter((m) => m.winner === id);
    const splits = t.finalists.filter((o) => o !== id && headToHead(t, id, o) === 1 && headToHead(t, o, id) === 1);
    return { id, wins: won.length, played: mine.length, clearWins: won.filter((m) => m.margin === "clear").length, splits };
  });
  return rows.sort((a, b) => b.wins - a.wins || headToHead(t, b.id, a.id) - headToHead(t, a.id, b.id) || b.clearWins - a.clearWins || seed.get(a.id)! - seed.get(b.id)!);
}
/** How many of their two matches `a` won against `b`. */
export const headToHead = (t: Tournament, a: string, b: string) =>
  t.matches.filter((m) => m.winner === a && (m.first === b || m.second === b)).length;

/** Is the winner ahead by enough to mean something? */
export function decisiveness(t: Tournament): { close: boolean; lead: number; firstListedShare: number } {
  const [a, b] = standings(t);
  const lead = a && b ? a.wins - b.wins : 0;
  const first = t.matches.filter((m) => m.winner === m.first).length;
  return { close: !!b && (lead <= 1 || headToHead(t, a!.id, b.id) === 0), lead, firstListedShare: t.matches.length ? first / t.matches.length : 0.5 };
}

/** Would including or excluding this candidate make the judging out of date? Dropping one that isn't a finalist changes nothing. */
export const changesResult = (r: Run, id: string, include: boolean) => !!r.tournament && (include || !r.tournament.finalists.length || r.tournament.finalists.includes(id));

// ---- The bracket ----

export interface Tie {
  round: number;
  slot: number;
  /** The better seed, once known. */
  a: string | null;
  b: string | null;
  /** `a` had no opponent in the first round. */
  bye: boolean;
  games: Match[];
  winner: string | null;
  /** Each won once, so total wins across all matches decided it. */
  split: boolean;
}
export interface Bracket {
  rounds: number;
  /** Candidate ids, best seed first. */
  seeds: string[];
  /** How seeds were set: by the rankings, or by total wins for fields too small to need ranking. */
  seededBy: "ranking" | "wins";
  ties: Tie[];
}

/** Standard order: 1 v 8, 4 v 5, 2 v 7, 3 v 6, so top seeds meet as late as possible. */
export function bracketOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) order = order.flatMap((s) => [s, order.length * 2 + 1 - s]);
  return order;
}

/**
 * The finalists as a knockout, read from matches already played: every pair has met twice, so each tie's result is known.
 * Null until there's something to seed by.
 */
export function bracketOf(t: Tournament): Bracket | null {
  const n = t.finalists.length;
  const finished = t.matches.length >= n * (n - 1);
  if (n < 2 || (!t.rankings.length && !finished)) return null;
  const table = standings(t).map((s) => s.id);
  const seeds = t.rankings.length ? t.finalists : table;
  const rounds = Math.ceil(Math.log2(n));
  const order = bracketOrder(2 ** rounds);
  const ties: Tie[] = [];
  let entrants: (string | null)[] = order.map((s) => seeds[s - 1] ?? null);
  for (let round = 0; round < rounds; round++) {
    const winners: (string | null)[] = [];
    for (let slot = 0; slot < entrants.length / 2; slot++) {
      const a = entrants[slot * 2] ?? null;
      const b = entrants[slot * 2 + 1] ?? null;
      const bye = round === 0 && !b;
      const games = a && b ? t.matches.filter((m) => (m.first === a && m.second === b) || (m.first === b && m.second === a)) : [];
      const split = games.length === 2 && games[0]!.winner !== games[1]!.winner;
      let winner = bye ? a : null;
      if (games.length === 2 && !split) winner = games[0]!.winner;
      if (split && finished) winner = table.indexOf(a!) < table.indexOf(b!) ? a : b;
      ties.push({ round, slot, a, b, bye, games, winner, split });
      winners.push(winner);
    }
    entrants = winners;
  }
  return { rounds, seeds, seededBy: t.rankings.length ? "ranking" : "wins", ties };
}
export function roundName(round: number, rounds: number): string {
  return ["Final", "Semifinals", "Quarterfinals", "First round"][rounds - 1 - round] ?? `Round ${round + 1}`;
}

/** Where a candidate finished and why, in the order the stages happen. */
export type Stage = "bracket" | "cut" | "limit" | "scope" | "waiting" | "removed";
export function outcome(r: Run, c: Candidate, b: Bracket | null): { stage: Stage; note: string } {
  const d = r.dossiers[c.id];
  const t = r.tournament;
  if (!c.included) return { stage: "removed", note: "You removed it" };
  if (!d) return { stage: "waiting", note: c.urls.length ? "" : "No source confirmed this one" };
  if (!d.identified) return { stage: "scope", note: d.note || "Couldn't confirm it exists" };
  if (d.inScope === "no") return { stage: "scope", note: d.scopeNote };
  const failed = failedLimits(r, c.id);
  if (failed.length && !r.kept.includes(c.id)) return { stage: "limit", note: failed.map((f) => f.reason).join(" ") };
  if (t?.finalists.includes(c.id)) {
    if (!b) return { stage: "bracket", note: "In the final matches" };
    const lost = b.ties.find((x) => x.winner && x.winner !== c.id && (x.a === c.id || x.b === c.id));
    if (lost) return { stage: "bracket", note: `Lost to ${nameOf(r, lost.winner!)} in the ${roundName(lost.round, b.rounds).toLowerCase()}` };
    return { stage: "bracket", note: b.ties.at(-1)!.winner === c.id ? "Won the bracket" : "Still in" };
  }
  if (t?.rankings.length && t.finalists.length) {
    const ranks = averageRanks(eligible(r).map((x) => x.id), t.rankings);
    return { stage: "cut", note: `Ranked ${ranks.findIndex((x) => x.id === c.id) + 1} of ${ranks.length}, and the top ${t.finalists.length} went through` };
  }
  return { stage: "waiting", note: "Researched" };
}
