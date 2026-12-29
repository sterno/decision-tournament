/**
 * Runs inside a Claude Code workflow, which has no files, clock or randomness. Everything random or dated is passed in.
 * The rules (who is dropped, who goes through, who won) are the web app's own, from src/run-model.ts.
 */
import {
  averageRanks, eligible, FINALISTS, nameOf, pairings, playable, standings,
  type Match, type Run, type Tournament,
} from "../../src/run-model.ts";
import { checkPrompt, matchPrompt, rankPrompt, researchPrompt, verdictPrompt } from "./prompts.ts";

interface AgentOptions {
  label: string;
  phase: string;
  schema: object;
  model: string;
  effort: string;
  agentType?: string;
}
export interface Tools {
  agent: (prompt: string, opts: AgentOptions) => Promise<unknown>;
  parallel: (tasks: (() => Promise<unknown>)[]) => Promise<unknown[]>;
  log: (message: string) => void;
}
export interface Plan {
  run: Run;
  today: string;
  schemas: Record<"dossier" | "limits" | "ranking" | "matches" | "verdict", object>;
  agents: { researcher?: string; judge?: string };
  /** Research: candidate ids to research now. */
  ids: string[];
  /** Judging: every candidate id in several random orders. */
  orders: string[][];
}
/** `problem` is set when it stopped early. What was finished is still returned, so running it again carries on. */
export type Outcome =
  | { kind: "research"; dossiers: { id: string; data: unknown }[]; failed: string[] }
  | { kind: "judge"; tournament: Tournament; problem: string | null };

const CHECK_GROUP = 12;

export async function research(p: Plan, { agent, parallel, log }: Tools): Promise<Outcome> {
  const results = await parallel(
    p.ids.map((id) => async () => {
      const c = p.run.candidates.find((x) => x.id === id)!;
      const data = await agent(researchPrompt(p.run, c, p.today), {
        label: c.name, phase: "Research", schema: p.schemas.dossier, model: "haiku", effort: "low", agentType: p.agents.researcher,
      });
      return data ? { id, data } : null;
    }),
  );
  const dossiers = results.filter((x): x is { id: string; data: unknown } => !!x);
  const failed = p.ids.filter((id) => !dossiers.some((d) => d.id === id));
  if (failed.length) log(`${failed.length} could not be researched: ${failed.map((id) => nameOf(p.run, id)).join(", ")}`);
  return { kind: "research", dossiers, failed };
}

/**
 * Every pair, both ways round, in groups where nobody appears twice. Grouping cuts the number of agents about sixfold,
 * and meeting each candidate once per group keeps one result from leaning on another.
 */
export function matchDays(ids: string[]): { first: string; second: string }[][] {
  const slots: (string | null)[] = ids.length % 2 ? [...ids, null] : [...ids];
  const n = slots.length;
  const days: { first: string; second: string }[][] = [];
  for (let round = 0; round < n - 1; round++) {
    const day: { first: string; second: string }[] = [];
    for (let i = 0; i < n / 2; i++) {
      const [a, b] = [slots[i], slots[n - 1 - i]];
      if (a && b) day.push((round + i) % 2 ? { first: a, second: b } : { first: b, second: a });
    }
    days.push(day, day.map((m) => ({ first: m.second, second: m.first })));
    slots.splice(1, 0, slots.pop()!);
  }
  return days;
}

export async function judge(p: Plan, { agent, parallel, log }: Tools): Promise<Outcome> {
  const r = p.run;
  const t: Tournament = (r.tournament ??= { checks: {}, rankings: [], finalists: [], matches: [], verdict: null });
  const stop = (problem: string): Outcome => ({ kind: "judge", tournament: t, problem });
  const ask = <T>(phase: string, label: string, prompt: string, schema: object, effort: string) =>
    agent(prompt, { label, phase, schema, model: "sonnet", effort, agentType: p.agents.judge }) as Promise<T | null>;

  if (!t.finalists.length) {
    const limits = r.brief?.limits ?? [];
    const todo = limits.length ? playable(r).filter((c) => !t.checks[c.id]).map((c) => c.id) : [];
    const groups = Array.from({ length: Math.ceil(todo.length / CHECK_GROUP) }, (_, i) => todo.slice(i * CHECK_GROUP, (i + 1) * CHECK_GROUP));
    await parallel(
      groups.map((ids, i) => async () => {
        const got = await ask<{ results: { candidateId: string; mustHave: number; verdict: "pass" | "fail" | "unknown"; reason: string }[] }>("Must-haves", `Must-haves, group ${i + 1}`, checkPrompt(r, ids), p.schemas.limits, "medium");
        if (!got) return;
        for (const id of ids)
          t.checks[id] = limits.map((limit, n) => {
            const x = got.results.find((y) => y.candidateId === id && y.mustHave === n + 1);
            return { limit, verdict: x?.verdict ?? "unknown", reason: x?.reason ?? "The check gave no answer." };
          });
      }),
    );
    if (todo.some((id) => !t.checks[id])) return stop("Some must-have checks didn't finish.");

    const field = eligible(r).map((c) => c.id);
    log(`${field.length} of ${playable(r).length} meet the must-haves`);
    if (field.length < 2) return stop(`Only ${field.length} of ${playable(r).length} candidates meet the must-haves. Loosen one.`);
    if (field.length > FINALISTS) {
      await parallel(
        p.orders.slice(t.rankings.length).map((order, i) => async () => {
          const got = await ask<{ ranking: string[] }>("Rankings", `Ranking ${i + 1}`, rankPrompt(r, order.filter((id) => field.includes(id))), p.schemas.ranking, "medium");
          const valid = [...new Set(got?.ranking ?? [])].filter((id) => field.includes(id));
          if (valid.length >= field.length * 0.9) t.rankings.push(valid);
        }),
      );
      if (t.rankings.length < p.orders.length) return stop("Not every ranking finished.");
    }
    t.finalists = averageRanks(field, t.rankings).slice(0, FINALISTS).map((x) => x.id);
  }

  const played = (m: { first: string; second: string }) => t.matches.some((x) => x.first === m.first && x.second === m.second);
  const mixed = p.orders[0]!.filter((id) => t.finalists.includes(id));
  // A group can come back with a match missing, so ask once more for whatever is left.
  for (let attempt = 0; attempt < 2; attempt++) {
    const days = matchDays(mixed).map((d) => d.filter((m) => !played(m))).filter((d) => d.length);
    if (!days.length) break;
    await parallel(
      days.map((day, i) => async () => {
        const got = await ask<{ matches: { match: number; winner: "first" | "second"; margin: Match["margin"]; reason: string }[] }>("Matches", `Match group ${i + 1}`, matchPrompt(r, day), p.schemas.matches, "low");
        for (const [n, m] of day.entries()) {
          const x = got?.matches.find((y) => y.match === n + 1);
          if (x) t.matches.push({ ...m, winner: m[x.winner], margin: x.margin, reason: x.reason });
        }
      }),
    );
  }
  const total = pairings(t.finalists).length;
  if (t.matches.length < total) return stop(`${total - t.matches.length} of ${total} matches didn't finish.`);

  if (!t.verdict) {
    const top = standings(t).slice(0, 5);
    const got = await ask<NonNullable<Tournament["verdict"]>>("Write-up", "Write-up", verdictPrompt(r, top), p.schemas.verdict, "medium");
    if (!got) return stop("The write-up didn't finish.");
    t.verdict = { ...got, alternatives: got.alternatives.filter((a) => a.id !== top[0]!.id && t.finalists.includes(a.id)) };
  }
  return { kind: "judge", tournament: t, problem: null };
}
