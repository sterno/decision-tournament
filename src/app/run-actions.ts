"use server";

import { changesResult, type Run } from "../run-model.ts";
import * as engine from "../run.ts";

export interface RunView {
  run: Run;
  /** What it's doing right now, or null if idle. */
  job: string | null;
  scopeChanged: boolean;
  /** Why the last action was refused. Returned, not thrown, because production builds hide thrown messages. */
  problem?: string;
}

export async function getRun(id: string): Promise<RunView | null> {
  const run = engine.loadRun(id);
  return run && { run, job: engine.jobLabel(id), scopeChanged: engine.scopeChanged(run) };
}
async function attempt(id: string, work: () => void): Promise<RunView> {
  let problem: string | undefined;
  try {
    work();
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  const v = await getRun(id);
  if (!v) throw new Error("Lock the scope first.");
  return { ...v, problem };
}

const line = (value: unknown, max = 300): string => {
  const t = typeof value === "string" ? value.trim() : "";
  if (!t || t.length > max) throw new Error(`Each entry needs 1 to ${max} characters.`);
  return t;
};
const lines = (values: unknown, max: number): string[] => {
  if (!Array.isArray(values) || values.length > max) throw new Error(`Keep it to ${max} entries.`);
  return [...new Set(values.map((v) => line(v)))];
};

/** `approveUsd` matters only for the big steps. The small ones have fixed allowances. */
export const runStage = async (id: string, stage: engine.Stage, approveUsd = 0) =>
  attempt(id, () => {
    const run = engine.loadRun(id);
    if (!run) return;
    const allowance = { ...engine.smallAllowance(run), research: Number(approveUsd), judge: Number(approveUsd) }[stage];
    if (allowance === undefined) throw new Error("Unknown step.");
    engine.launch(id, stage, allowance);
  });

export const stopRun = async (id: string) => attempt(id, () => engine.stop(id));

/** Save what matters. Once research has begun the facts are fixed, but priorities and must-haves can still change. */
export const saveBrief = async (id: string, brief: { priorities: string; limits: string[]; facts: string[] }) =>
  attempt(id, () => {
    const priorities = String(brief.priorities ?? "").trim();
    if (priorities.length > 4000) throw new Error("Keep your priorities under 4,000 characters.");
    const limits = lines(brief.limits, 10);
    const facts = lines(brief.facts, 15);
    engine.edit(id, (r) => {
      const old = r.brief;
      const same = old?.priorities === priorities && old.limits.join("\n") === limits.join("\n");
      const started = Object.keys(r.dossiers).length > 0;
      if (!same) {
        engine.resetJudging(r);
        r.kept = [];
      }
      r.brief = {
        priorities,
        limits,
        ready: true,
        facts: started && old ? old.facts : facts.map((name) => ({ name, essential: old?.facts.find((f) => f.name === name)?.essential ?? true })),
      };
    });
  });

export const setIncluded = async (id: string, candidate: string, included: boolean) =>
  attempt(id, () =>
    engine.edit(id, (r) => {
      const c = r.candidates.find((x) => x.id === candidate);
      if (!c) throw new Error("That candidate isn't on the list.");
      if (changesResult(r, c.id, included === true)) engine.resetJudging(r);
      c.included = included === true;
    }),
  );

export const addCandidate = async (id: string, name: string) =>
  attempt(id, () =>
    engine.edit(id, (r) => {
      if (!engine.addCandidates(r, [{ name: line(name, 120), identify: "added by the user", urls: [] }])) throw new Error("That one is already on the list.");
      engine.resetJudging(r);
    }),
  );

/** Let a candidate play even though it failed a must-have. */
export const keepAnyway = async (id: string, candidate: string) =>
  attempt(id, () =>
    engine.edit(id, (r) => {
      if (!r.kept.includes(candidate)) r.kept.push(candidate);
      engine.resetJudging(r);
    }),
  );

export const startOver = async (id: string) => attempt(id, () => engine.startOver(id));
