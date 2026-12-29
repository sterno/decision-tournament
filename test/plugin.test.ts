import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { add, applyResearch, create, dossierSchemaFor, listing, load, matchFacts, next, page, parseResult, pilotOf, saveResult, SetupSchema, stepFor } from "../plugin/src/decide.ts";
import { matchDays, type Outcome } from "../plugin/src/engine.ts";
import { marker } from "../plugin/src/prompts.ts";
import { linksIn, parseLog } from "../plugin/src/transcripts.ts";
import { pairings, standings } from "../src/run-model.ts";

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "td-")), "run");
const setup = (n: number) =>
  SetupSchema.parse({
    decision: "Which one?", understanding: "Pick one.", itemDefinition: "One thing", priorities: "The higher number", mustHaves: ["Not number 1"],
    facts: [{ name: "Price", essential: true }], candidates: Array.from({ length: n }, (_, i) => ({ name: `Thing ${i + 1}` })),
    leftOut: [{ name: "Thing 99", reason: "Too big" }],
  });
const answer = (id: string) => ({
  identified: true, inScope: "yes", scopeNote: "", summary: `About ${id}.`, note: "Fine.", cons: [],
  pros: [{ text: "Real", basis: "several", sourceUrls: [`https://real.example/${id}`] }, { text: "Invented", basis: "one", sourceUrls: ["https://fake.example/x"] }],
  facts: [{ name: "price", status: "found", value: "$5", sourceUrls: [`https://www.real.example/${id}/`], stale: false, basis: "official" }],
});
/** A transcript like the ones Claude Code writes for a workflow agent. */
const transcript = (prompt: string, url: string) =>
  [
    { message: { role: "user", content: prompt } },
    { message: { role: "assistant", id: "m1", model: "claude-haiku-5-5", usage: { input_tokens: 1000, output_tokens: 100 }, content: [{ type: "tool_use", id: "t1", name: "WebSearch", input: {} }] } },
    { message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: `Web search results for query: "x"\n\nLinks: [{"title":"a","url":"${url}"}]\n\nSee https://fake.example/x` }] } },
  ].map((x) => JSON.stringify(x)).join("\n");

type Ask = (prompt: string, opts: { label: string; phase: string; model: string }) => Promise<unknown>;
/** Runs a generated workflow the way Claude Code does: as the body of an async function. */
async function play(file: string, agent: Ask): Promise<Outcome> {
  const source = fs.readFileSync(file, "utf8").replace(/^export const meta/, "const meta");
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...a: string[]) => (...a: unknown[]) => Promise<Outcome>;
  const parallel = (tasks: (() => Promise<unknown>)[]) => Promise.all(tasks.map((t) => t().catch(() => null)));
  return new AsyncFunction("agent", "parallel", "log", source)(agent, parallel, () => {});
}
const number = (s: string) => Number(/name="Thing (\d+)"/.exec(s)![1]);
/** Prefers higher numbers, and fails Thing 1 on the must-have. */
const judgeAgent: Ask = async (prompt, { phase }) => {
  const ids = [...prompt.matchAll(/<candidate id="(\w+)" name="Thing (\d+)"/g)].map((m) => ({ id: m[1]!, n: Number(m[2]) }));
  if (phase === "Must-haves") return { results: ids.map(({ id, n }) => ({ candidateId: id, mustHave: 1, verdict: n === 1 ? "fail" : "pass", reason: `Number ${n}` })) };
  if (phase === "Rankings") return { ranking: ids.sort((a, b) => b.n - a.n).map((x) => x.id) };
  if (phase === "Matches")
    return {
      matches: prompt.split("<match number=").slice(1).map((m) => {
        const [a, b] = m.split("Second:") as [string, string];
        return { match: Number(/^"(\d+)"/.exec(m)![1]), reason: "Higher.", winner: number(a) > number(b) ? "first" : "second", margin: "clear" };
      }),
    };
  return { whyItWon: "Highest.", watchOuts: ["None"], alternatives: [], checkFirst: ["It"] };
};

/** Goes through the real steps: write the workflow, run it, save what came back. */
async function step(dir: string, agent: Ask, all = false) {
  const { script } = next(dir, { all }) as { script: string };
  const logs = fs.mkdtempSync(path.join(os.tmpdir(), "td-logs-"));
  let n = 0;
  const result = await play(script, (prompt, opts) => {
    const id = /Research task: \[(\w+)\]/.exec(prompt)?.[1];
    fs.writeFileSync(path.join(logs, `agent-${n++}.jsonl`), transcript(prompt, `https://real.example/${id}`));
    return agent(prompt, opts);
  });
  const file = path.join(logs, "result.json");
  fs.writeFileSync(file, JSON.stringify({ result }));
  return saveResult(dir, file, logs) as Record<string, unknown>;
}
const researchAgent: Ask = async (prompt) => answer(/Research task: \[(\w+)\]/.exec(prompt)![1]!);

test("a whole run, from pilot to page", async () => {
  const dir = tmp();
  create(dir, setup(16));
  const pilot = await step(dir, researchAgent);
  assert.equal(pilot.saved, 5);
  assert.equal(pilot.dropped, 5, "each invented claim is dropped");
  assert.throws(() => next(dir, { all: false }), /go-ahead/);
  await step(dir, researchAgent, true);
  await step(dir, judgeAgent);
  const r = load(dir);
  const t = r.tournament!;
  assert.equal(t.finalists.length, 12);
  assert.ok(!t.finalists.includes("c1"), "a failed must-have is out");
  assert.equal(t.matches.length, 132);
  assert.equal(standings(t)[0]!.id, "c16");
  assert.equal(standings(t)[0]!.wins, 22);
  assert.equal(stepFor(r, false), null);
  const html = fs.readFileSync(page(dir), "utf8");
  assert.match(html, /Which one\?/);
  const notices = html.slice(html.indexOf("<!--"), html.indexOf("-->"));
  for (const owner of ["sterno", "Meta Platforms", "Colin McDonnell", "Archivo Project"]) assert.ok(notices.includes(owner), owner);
});

test("matches that go missing are asked for again, and an unfinished tournament carries on", async () => {
  const dir = tmp();
  create(dir, setup(6));
  await step(dir, researchAgent);
  await step(dir, researchAgent, true);
  const broken = await step(dir, async (p, o) => (o.phase === "Matches" ? null : judgeAgent(p, o)));
  assert.match(String(broken.problem), /20 of 20 matches/);
  let dropped = false;
  const fixed = await step(dir, async (p, o) => {
    const got = (await judgeAgent(p, o)) as { matches: unknown[] };
    if (o.phase !== "Matches" || dropped) return got;
    dropped = true;
    return { matches: got.matches.slice(1) };
  });
  assert.equal(fixed.problem, null);
  assert.equal(load(dir).tournament!.matches.length, 20);
});

test("match groups cover every pair both ways, with nobody twice in a group", () => {
  for (const n of [2, 5, 12]) {
    const ids = Array.from({ length: n }, (_, i) => `c${i}`);
    const days = matchDays(ids);
    const key = (m: { first: string; second: string }) => `${m.first}>${m.second}`;
    assert.deepEqual(days.flat().map(key).sort(), pairings(ids).map(key).sort());
    for (const d of days) assert.equal(new Set(d.flatMap((m) => [m.first, m.second])).size, d.length * 2);
  }
});

test("a dossier is refused if its helper's searches can't be found", () => {
  const r = create(tmp(), setup(2));
  const out = { kind: "research" as const, dossiers: [{ id: "c1", data: answer("c1") }], failed: [] };
  assert.deepEqual(applyResearch(r, out, []).rejected, ["Thing 1"]);
  const other = parseLog(transcript(marker("c2"), "https://real.example/c1"));
  assert.deepEqual(applyResearch(r, out, [other]).rejected, ["Thing 1"], "another helper's searches don't count");
});

test("only the search tool's own link list counts as a source", () => {
  assert.deepEqual(linksIn('Links: [{"title":"a","url":"https://a.example"}]\nhttps://b.example'), ["https://a.example"]);
  assert.deepEqual(linksIn("Links: not json"), []);
});

test("setup and result files are checked", () => {
  assert.throws(() => SetupSchema.parse({ decision: "x" }));
  assert.throws(() => parseResult({ result: { nope: 1 } }));
  const dir = tmp();
  create(dir, setup(3));
  assert.throws(() => create(dir, setup(3)), /already holds/);
  assert.equal(new Set(pilotOf(Array.from({ length: 66 }, (_, i) => `c${i}`))).size, 5);
});

test("finds an agent's task when other messages come before it", () => {
  const line = (role: string, content: string) => JSON.stringify({ message: { role, content } });
  const log = parseLog([line("user", "Project instructions"), line("user", "Research task: [c1]"), line("assistant", "ok"), line("user", "later")].join("\n"));
  assert.match(log.prompt, /Research task: \[c1\]/);
  assert.doesNotMatch(log.prompt, /later/);
});

test("lines up reworded facts, but never guesses", () => {
  const names = ["Overall length in inches", "Cabin noise", "Reliability"];
  const f = (...xs: string[]) => xs.map((name) => ({ name }));
  assert.deepEqual(matchFacts(names, f("Overall length", "Cabin noise", "Reliability")).map((x) => x?.name), ["Overall length", "Cabin noise", "Reliability"]);
  assert.equal(matchFacts(names, f("Overall length", "Cabin noise"))[0], undefined);
  assert.equal(matchFacts(names, f("Width", "Cabin noise", "Reliability"))[0], undefined);
  assert.match(JSON.stringify(dossierSchemaFor(names)), /"enum":\["Overall length in inches"/);
});

test("adding candidates keeps the research and replays the tournament with everyone in it", async () => {
  const dir = tmp();
  create(dir, setup(6));
  await step(dir, researchAgent);
  await step(dir, researchAgent, true);
  const before = load(dir).dossiers;
  await step(dir, judgeAgent);
  assert.equal(stepFor(load(dir), false), null);
  const late = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "td-late-")), "late.json");
  fs.writeFileSync(late, JSON.stringify({ kind: "judge", tournament: load(dir).tournament, problem: null }));

  const c = (name: string) => ({ name, identify: "", urls: [] });
  const got = add(dir, [c("Thing 99"), c("thing 2")]) as Record<string, unknown>;
  assert.deepEqual([got.added, got.alreadyIn, got.tournamentMustBeReplayed], [["Thing 99"], ["thing 2"], true]);
  const r = load(dir);
  assert.deepEqual(r.leftOut, [], "it's no longer listed as left out");
  assert.deepEqual(r.dossiers, before);
  assert.equal(r.past.length, 1);
  assert.throws(() => next(dir, { all: false }), /go-ahead/);
  assert.throws(() => saveResult(dir, late, path.dirname(late)), /added after/);

  assert.equal((await step(dir, researchAgent, true)).saved, 1, "only the new one is researched");
  await step(dir, judgeAgent);
  assert.ok(load(dir).tournament!.finalists.includes("c7"));
  assert.equal(stepFor(load(dir), false), null);
});

test("a setup has to say what was left out, and the list shows it", () => {
  const { leftOut, ...rest } = setup(2);
  assert.equal(SetupSchema.safeParse(rest).success, false);
  assert.deepEqual((listing(create(tmp(), setup(2))) as { leftOut: unknown }).leftOut, leftOut);
});
