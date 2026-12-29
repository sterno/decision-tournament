import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SearchError } from "../src/claude.ts";
import { bracketOf, bracketOrder, changesResult, decisiveness, eligible, FINALISTS, headToHead, outcome, pairings, playable, standings, unresearched, type Run, type Tournament } from "../src/run-model.ts";
import { addCandidates, edit, jobDone, launch, loadRun, resetJudging, scopeChanged, startOver, stop, type Stage } from "../src/run.ts";
import { CandidatesSchema, DossierSchema, FactsSchema, LimitsSchema, MatchSchema, RankingSchema, VerdictSchema } from "../src/schemas.ts";
import type { Search } from "../src/scope.ts";

process.env.SESSIONS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "runs-"));
const PAGE = "https://example.com/list";

let n = 0;
/** A session whose scope is already locked. */
function locked(likely = 20): string {
  const id = `s${++n}`;
  const sizing = {
    understanding: "u", itemDefinition: "one thing", question: null, filters: [], samples: [], keyFacts: [{ name: "Price", essential: true }, { name: "Size", essential: true }],
    count: { low: likely, likely, high: likely, basis: "counted", explanation: "", sourceUrls: [] },
  };
  fs.writeFileSync(
    path.join(process.env.SESSIONS_DIR!, `${id}.json`),
    JSON.stringify({ id, decision: "d", quality: "budget", depth: "standard", spentUsd: 0, locked: { at: "", grade: "good", overridden: false }, rounds: [{ filters: ["f"], sizing, quality: null }], tests: [] }),
  );
  return id;
}

interface World {
  names: string[];
  calls: string[];
  usd?: number;
  /** Called before each answer; throw here to simulate trouble. */
  before?: (kind: string, prompt: string) => void;
  dossier?: (name: string) => object;
  /** Higher wins. Default: later names are worse. */
  strength?: (id: string) => number;
}
/** Stands in for Claude, answering each kind of request from a small made-up world. */
function fake(w: World): Search {
  const ids = (prompt: string) => [...prompt.matchAll(/<candidate id="(c\d+)"/g)].map((m) => m[1]!);
  const strength = w.strength ?? ((id: string) => -Number(id.slice(1)));
  return (async (o: { schema: unknown; prompt: string }) => {
    await new Promise((r) => setTimeout(r, 1));
    const kinds: [unknown, string, () => object][] = [
      [CandidatesSchema, "find", () => ({ candidates: w.names.filter((x) => !o.prompt.split("\n").includes(x)).slice(0, 15).map((name) => ({ name, identify: "", sourceUrls: [PAGE] })) })],
      [FactsSchema, "facts", () => ({ facts: [{ name: "Price", essential: true }, { name: "Seat height", essential: true }] })],
      [DossierSchema, "dossier", () => {
        const name = /Candidate: (.*)/.exec(o.prompt)![1]!;
        return {
          identified: true, inScope: "yes", scopeNote: "", summary: name, note: "", pros: [{ text: "p", basis: "several", sourceUrls: [PAGE] }, { text: "invented", basis: "one", sourceUrls: ["https://no.example"] }], cons: [],
          facts: [{ name: "Price", status: "found", value: "$1", sourceUrls: [PAGE], stale: false, basis: "official" }, { name: "Size", status: "found", value: "big", sourceUrls: ["https://no.example"], stale: false, basis: "official" }],
          ...w.dossier?.(name),
        };
      }],
      [LimitsSchema, "limits", () => ({ results: ids(o.prompt).map((candidateId) => ({ candidateId, mustHave: 1, verdict: candidateId === "c1" ? "fail" : "pass", reason: "r" })) })],
      [RankingSchema, "rank", () => ({ ranking: ids(o.prompt).sort((a, b) => strength(b) - strength(a)) })],
      [MatchSchema, "match", () => { const [a, b] = ids(o.prompt); return { reason: "r", winner: strength(a!) >= strength(b!) ? "first" : "second", margin: "clear" }; }],
      [VerdictSchema, "verdict", () => ({ whyItWon: "w", watchOuts: [], checkFirst: [], alternatives: [{ id: "c999", chooseIf: "x" }] })],
    ];
    const [, kind, answer] = kinds.find(([schema]) => schema === o.schema)!;
    w.before?.(kind, o.prompt);
    w.calls.push(kind);
    return { data: answer(), urls: [PAGE], usd: w.usd ?? 0.001, searches: 0 };
  }) as unknown as Search;
}
const names = (k: number) => Array.from({ length: k }, (_, i) => `Thing ${i + 1}`);
async function go(id: string, stage: Stage, w: World, approve = 50): Promise<Run> {
  launch(id, stage, approve, fake(w));
  await jobDone(id);
  return loadRun(id)!;
}
const count = (w: World, kind: string) => w.calls.filter((c) => c === kind).length;

test("a whole run, from finding names to a champion", async () => {
  const id = locked();
  const w: World = { names: names(20), calls: [] };
  let r = await go(id, "find", w);
  assert.deepEqual([r.candidates.length, r.found, r.lastError], [20, true, null]);
  r = await go(id, "pilot", w);
  assert.equal(Object.keys(r.dossiers).length, 5);
  r = await go(id, "pilot", w);
  assert.equal(count(w, "dossier"), 5, "a finished pilot isn't paid for twice");
  r = await go(id, "research", w);
  assert.equal(r.lastError, null);
  assert.deepEqual([count(w, "dossier"), count(w, "rank"), count(w, "match"), count(w, "verdict"), count(w, "limits")], [20, 3, FINALISTS * (FINALISTS - 1), 1, 0]);
  const table = standings(r.tournament!);
  assert.deepEqual([table[0]!.id, table[0]!.wins, table[0]!.played], ["c1", 22, 22]);
  assert.deepEqual(r.tournament!.verdict!.alternatives, [], "made-up ids are dropped");
  assert.ok(Math.abs(r.spentUsd - w.calls.length * 0.001) < 1e-9);
});

test("claims without a real source don't reach the dossier", async () => {
  const id = locked();
  const w: World = { names: names(3), calls: [] };
  await go(id, "find", w);
  const d = Object.values((await go(id, "pilot", w)).dossiers)[0]!;
  assert.deepEqual(d.facts.map((f) => [f.name, f.status, f.value]), [["Price", "found", "$1"], ["Size", "missing", ""]]);
  assert.deepEqual(d.pros.map((p) => p.text), ["p"]);
});

test("the cap is never passed, even with calls running side by side, and approving more resumes", async () => {
  const id = locked();
  const w: World = { names: names(20), calls: [], usd: 0.05 };
  await go(id, "find", w);
  const before = loadRun(id)!.spentUsd;
  let r = await go(id, "research", w, 0.5);
  assert.match(r.lastError!, /Approve more/);
  assert.ok(r.spentUsd <= before + 0.5 + 1e-9, String(r.spentUsd));
  const done = Object.keys(r.dossiers).length;
  assert.ok(done > 0 && done < 20);
  r = await go(id, "research", w);
  assert.equal(r.lastError, null);
  assert.equal(count(w, "dossier"), 20);
});

test("failed calls are retried once, reported, and picked up later without repeating the rest", async () => {
  const id = locked();
  const w: World = { names: names(6), calls: [] };
  await go(id, "find", w);
  w.before = (kind, prompt) => { if (kind === "dossier" && prompt.includes("Candidate: Thing 3")) throw new SearchError("bad answer", 0.01); };
  const spent = loadRun(id)!.spentUsd;
  let r = await go(id, "research", w);
  assert.match(r.lastError!, /1 of 6 calls failed \(bad answer\)/);
  assert.equal(unresearched(r).length, 1);
  assert.ok(Math.abs(r.spentUsd - spent - 0.025) < 1e-9, "failed calls still count as spending");
  w.before = undefined;
  r = await go(id, "research", w);
  assert.deepEqual([r.lastError, count(w, "dossier"), count(w, "rank"), count(w, "match")], [null, 6, 0, 30]);
});

test("a sign-in problem stops everything at once", async () => {
  const id = locked();
  const w: World = { names: names(20), calls: [] };
  await go(id, "find", w);
  let tries = 0;
  w.before = () => { tries++; throw new SearchError("Not signed in", 0, false); };
  const r = await go(id, "research", w);
  assert.equal(r.lastError, "Not signed in");
  assert.ok(tries <= 8, String(tries));
});

test("stopping mid-match keeps finished matches, and continuing plays only the rest", async () => {
  const id = locked();
  const w: World = { names: names(8), calls: [] };
  await go(id, "find", w);
  w.before = (kind) => { if (kind === "match" && count(w, "match") === 20) stop(id); };
  let r = await go(id, "research", w);
  assert.match(r.lastError!, /Stopped/);
  const kept = r.tournament!.matches.length;
  assert.ok(kept >= 20 && kept < 56, String(kept));
  w.before = undefined;
  r = await go(id, "judge", w);
  assert.deepEqual([r.lastError, count(w, "match"), r.tournament!.matches.length], [null, 56, 56]);
});

test("code drops must-have failures, and the user can keep one anyway", async () => {
  const id = locked();
  const w: World = { names: names(6), calls: [] };
  await go(id, "find", w);
  edit(id, (r) => { r.brief!.limits = ["cheap"]; });
  let r = await go(id, "research", w);
  assert.ok(!r.tournament!.finalists.includes("c1"));
  assert.equal(eligible(r).length, 5);
  edit(id, (x) => { x.kept.push("c1"); resetJudging(x); });
  r = await go(id, "judge", w);
  assert.equal(standings(r.tournament!)[0]!.id, "c1");
  assert.equal(count(w, "dossier"), 6, "judging again doesn't research again");
  assert.deepEqual(r.past.map((p) => p.top[0]), ["Thing 2"]);
  const saved = fs.readdirSync(path.join(process.env.SESSIONS_DIR!, "runs")).filter((f) => f.startsWith(`${id}.`) && f.endsWith(".old"));
  assert.equal(saved.length, 1, "the earlier result is kept in full");
  assert.deepEqual([changesResult(r, "c1", false), changesResult({ ...r, tournament: { ...r.tournament!, finalists: ["c2"] } }, "c1", false)], [true, false]);
});

test("candidates that aren't real or don't fit the scope can't play", async () => {
  const id = locked();
  const w: World = { names: names(5), calls: [], dossier: (name) => (name === "Thing 1" ? { identified: false } : name === "Thing 2" ? { inScope: "no" } : {}) };
  await go(id, "find", w);
  const r = await go(id, "research", w);
  assert.deepEqual(playable(r).map((c) => c.id), ["c3", "c4", "c5"]);
  assert.equal(r.tournament!.matches.length, 6);
});

test("the same name spelled differently is added once", () => {
  const r = loadRun(locked())!;
  const as = (name: string) => ({ name, identify: "", urls: [] });
  assert.equal(addCandidates(r, [as("Kia EV-6"), as("KIA EV6"), as("Citroën ë-C3"), as("Citroen e C3"), as("!!")]), 2);
});

test("priorities can change which facts get researched", async () => {
  const id = locked();
  const r = await go(id, "facts", { names: [], calls: [] });
  assert.deepEqual(r.brief!.facts.map((f) => f.name), ["Price", "Seat height"]);
});

test("fields that are too big are refused before any spending", async () => {
  const w: World = { names: [], calls: [] };
  const r = await go(locked(500), "find", w);
  assert.match(r.lastError!, /narrow the scope/);
  assert.equal(w.calls.length, 0);
});

test("two stages can't run at once, and starting over keeps the old file", async () => {
  const id = locked();
  const w: World = { names: names(3), calls: [] };
  launch(id, "find", 5, fake(w));
  assert.throws(() => launch(id, "find", 5, fake(w)), /still working/);
  assert.throws(() => edit(id, () => {}), /still working/);
  await jobDone(id);
  assert.equal(scopeChanged(loadRun(id)!), false);
  startOver(id);
  assert.equal(loadRun(id)!.candidates.length, 0);
  assert.equal(fs.readdirSync(path.join(process.env.SESSIONS_DIR!, "runs")).filter((f) => f.startsWith(`${id}.`) && f.endsWith(".old")).length, 1);
});

test("standings, split pairs and close calls", () => {
  const t: Tournament = { checks: {}, rankings: [], finalists: ["a", "b", "c"], matches: [], verdict: null };
  // a and b split by listing order; both beat c twice.
  t.matches = pairings(t.finalists).map(({ first, second }) => {
    const winner = first === "c" ? second : second === "c" ? first : first;
    return { first, second, winner, margin: first === "a" ? "clear" : "narrow", reason: "" };
  });
  const [a, b, c] = standings(t);
  assert.deepEqual([a!.id, a!.wins, b!.id, b!.wins, c!.wins], ["a", 3, "b", 3, 0]);
  assert.deepEqual([a!.splits, headToHead(t, "a", "b")], [["b"], 1]);
  assert.deepEqual([decisiveness(t).close, decisiveness(t).lead], [true, 0]);
});

/** Every pair played, with `beats` deciding each match. */
function complete(ids: string[], beats: (first: string, second: string) => string, rankings = [ids]): Tournament {
  const matches = pairings(ids).map(({ first, second }) => ({ first, second, winner: beats(first, second), margin: "clear" as const, reason: "" }));
  return { checks: {}, rankings, finalists: ids, matches, verdict: null };
}
const twelve = Array.from({ length: 12 }, (_, i) => `c${i + 1}`);
const better = (a: string, b: string) => (Number(a.slice(1)) < Number(b.slice(1)) ? a : b);

test("twelve finalists make a bracket with four byes, and top seeds meet last", () => {
  assert.deepEqual(bracketOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  const b = bracketOf(complete(twelve, better))!;
  assert.deepEqual([b.rounds, b.ties.length, b.ties.filter((x) => x.bye).map((x) => x.a).sort()], [4, 15, ["c1", "c2", "c3", "c4"]]);
  const final = b.ties.at(-1)!;
  assert.deepEqual([final.a, final.b, final.winner, final.games.length], ["c1", "c2", "c1", 2]);
});

test("a split tie goes to the one with more wins overall, and waits until everything is played", () => {
  // c3 and c2 each win when listed first. c3 loses to c4 as well, so c2 has more wins.
  const beats = (a: string, b: string) => (new Set([a, b]).size === 2 && [a, b].sort().join() === "c2,c3" ? a : [a, b].sort().join() === "c3,c4" ? "c4" : better(a, b));
  const t = complete(["c1", "c2", "c3", "c4"], beats);
  const tie = bracketOf(t)!.ties[1]!;
  assert.deepEqual([tie.a, tie.b, tie.split, tie.winner], ["c2", "c3", true, "c2"]);
  const early = bracketOf({ ...t, matches: t.matches.filter((m) => m.first !== "c1") })!;
  assert.deepEqual([early.ties[1]!.winner, early.ties[2]!.b], [null, null]);
});

test("small fields without rankings are seeded by wins once every match is played", () => {
  const t = complete(["c3", "c1", "c2"], better, []);
  assert.deepEqual(bracketOf(t)!.seeds, ["c1", "c2", "c3"]);
  assert.equal(bracketOf({ ...t, matches: t.matches.slice(1) }), null);
});

test("every candidate gets a stage and a reason", async () => {
  const id = locked();
  const w: World = { names: names(15), calls: [], dossier: (name) => (name === "Thing 2" ? { inScope: "no", scopeNote: "Not sold here" } : {}) };
  await go(id, "find", w);
  edit(id, (r) => { r.brief!.limits = ["cheap"]; r.candidates[14]!.included = false; });
  const r = await go(id, "research", w);
  const b = bracketOf(r.tournament!);
  const at = (i: number) => outcome(r, r.candidates[i]!, b);
  assert.deepEqual([at(0).stage, at(1), at(2).note, at(14).stage], ["limit", { stage: "scope", note: "Not sold here" }, "Won the bracket", "removed"]);
  assert.match(at(3).note, /^Lost to Thing 3 in the final$/);
  assert.equal(r.candidates.filter((c) => outcome(r, c, b).stage === "bracket").length, 12);
});
