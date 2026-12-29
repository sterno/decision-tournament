import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import { SearchError } from "../src/claude.ts";
import { dossierCost, runCost, usd, usdRange } from "../src/cost.ts";
import { gradeQuality, isSupported, type SampleResult } from "../src/quality.ts";
import type { Probe, Sizing } from "../src/schemas.ts";
import { checkSizing, clearGrades, testQuality, type Search } from "../src/scope.ts";
import { addFilters, createSession, loadSession, lock, setLimit, setOptions, start, testData, toView, undo } from "../src/session.ts";

process.env.SESSIONS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sessions-"));

const facts = ["Price", "Size", "Reviews", "Warranty", "Color"].map((name, i) => ({ name, essential: i < 4 }));
const URL_OK = "https://www.example.com/a/";

/** A sample where the first `found` facts are sourced and the rest are missing. */
function sample(found: number, over: Partial<SampleResult> & { cite?: string; identified?: boolean; stale?: boolean } = {}): SampleResult {
  const probe: Probe = {
    identified: over.identified ?? true,
    note: "",
    facts: facts.map((f, i) => ({ name: f.name, status: i < found ? "found" : "missing", value: "x", sourceUrls: i < found ? [over.cite ?? URL_OK] : [], stale: over.stale ?? false })),
  };
  return { name: "n", prominence: "typical", probe, seenUrls: [URL_OK], ...over };
}

const sizing: Sizing = {
  understanding: "", itemDefinition: "", question: null, keyFacts: facts, filters: [],
  count: { low: 300, likely: 100, high: 200.4, basis: "counted", explanation: "", sourceUrls: ["https://made-up.example/x"] },
  samples: [1, 2, 3, 4].map((n) => ({ name: `c${n}`, identify: "", prominence: "typical" as const })),
};

test("dossier cost matches the measured resort batch", () => {
  const measured = dossierCost("budget", "standard");
  assert.ok(measured > 0.06 && measured < 0.08, String(measured));
  assert.ok(dossierCost("budget", "quick") < measured && measured < dossierCost("budget", "deep"));
  assert.ok(dossierCost("strong", "standard") > 3 * measured);
});

test("run cost grows with the field and handles tiny fields", () => {
  const totals = [0, 1, 2, 12, 13, 200, 201, 9000].map((n) => runCost(n, "budget", "standard").total);
  assert.equal(totals[0], 0);
  for (let i = 1; i < totals.length; i++) assert.ok(totals[i]! > totals[i - 1]!, `step ${i}`);
  assert.equal(runCost(1, "budget", "standard").tournament, 0);
});

test("money formatting", () => {
  assert.equal(usd(0.236), "$0.24");
  assert.equal(usd(2361), "$2,400");
  assert.equal(usdRange(12.1, 12.2), "~$12");
});

test("only URLs that came back from a search count as sources", () => {
  assert.ok(isSupported(["http://example.com/A?utm=1"], [URL_OK]));
  assert.ok(!isSupported(["https://example.com/b", "not a url"], [URL_OK, "also not a url"]));
});

test("grades follow coverage and the weakest sample", () => {
  assert.equal(gradeQuality(facts, [sample(4), sample(4), sample(4), sample(3)]).grade, "good");
  assert.equal(gradeQuality(facts, [sample(4), sample(4), sample(4), sample(2)]).grade, "usable");
  assert.equal(gradeQuality(facts, [sample(4), sample(4), sample(4), sample(0)]).grade, "poor");
  assert.equal(gradeQuality(facts, [sample(1), sample(2), sample(2), sample(1)]).grade, "poor");
});

test("invented sources and misidentified candidates earn nothing", () => {
  const invented = gradeQuality(facts, [sample(5, { cite: "https://invented.example/" }), sample(5, { cite: "https://invented.example/" })]);
  assert.equal(invented.grade, "poor");
  assert.equal(invented.unsupported, 10);
  assert.equal(gradeQuality(facts, [sample(5, { identified: false }), sample(5, { identified: false })]).coverage, 0);
});

test("a price range is usable, a contradiction is worth half", () => {
  const withStatus = (status: "range" | "conflicting") => {
    const s = sample(4);
    s.probe!.facts[0]!.status = status;
    return s;
  };
  assert.equal(gradeQuality(facts, [withStatus("range"), withStatus("range")]).coverage, 1);
  const q = gradeQuality(facts, [withStatus("conflicting"), withStatus("conflicting")]);
  assert.equal(q.coverage, 3.5 / 4);
  assert.deepEqual(q.weakFacts, ["Price", "Color"]);
});

test("weak and stale facts are named", () => {
  const q = gradeQuality(facts, [sample(3, { stale: true }), sample(3)]);
  assert.deepEqual(q.weakFacts, ["Warranty", "Color"]);
  assert.deepEqual(q.staleFacts, ["Price", "Size", "Reviews"]);
});

test("a count without a real source is downgraded to a guess, and ranges are ordered", () => {
  const c = checkSizing(sizing, [URL_OK]).count;
  assert.deepEqual([c.low, c.likely, c.high, c.basis, c.sourceUrls.length], [100, 200, 300, "guess", 0]);
});

test("failed searches give an unknown grade, not a poor one, and still count as spend", async () => {
  const failing: Search = async () => { throw new SearchError("down", 0.01); };
  const { report, usd: spent } = await testQuality("d", sizing, "budget", 5, failing);
  assert.equal(report.grade, "unknown");
  assert.ok(Math.abs(spent - 0.04) < 1e-9);
});

test("changing depth or model clears the grades of earlier rounds too", () => {
  const quality = gradeQuality(facts, [sample(4), sample(4)]);
  const rounds = [{ filters: [], sizing, quality }, { filters: ["x"], sizing, quality }];
  clearGrades(rounds);
  assert.ok(rounds.every((r) => r.quality === null));
});

/** Stands in for Claude: sizing calls get `sizing`, sample calls find the first `found` facts. */
function fake(found: number, calls = { n: 0 }): Search {
  return (async (o: { prompt: string }) => {
    calls.n++;
    await new Promise((r) => setTimeout(r, 5));
    const data = o.prompt.includes("Facts to find") ? sample(found).probe : sizing;
    return { data, urls: [URL_OK], usd: 0.1, searches: 1 };
  }) as unknown as Search;
}

test("starting twice pays once", async () => {
  const calls = { n: 0 };
  const { id } = createSession("d");
  await Promise.all([start(id, [], fake(4, calls)), start(id, [], fake(4, calls))]);
  await start(id, [], fake(4, calls));
  assert.equal(calls.n, 1);
  assert.equal(loadSession(id)!.rounds.length, 1);
});

test("weak data blocks locking unless overridden, and later changes unlock", async () => {
  const { id } = createSession("d2");
  await start(id, [], fake(0));
  assert.equal((await lock(id, false, fake(0))).locked, null);
  const forced = await lock(id, true, fake(0));
  assert.deepEqual([forced.locked?.grade, forced.locked?.overridden], ["poor", true]);
  const narrowed = await addFilters(id, ["cheap", "small"], fake(4));
  assert.equal(narrowed.locked, null);
  assert.deepEqual(narrowed.rounds.map((r) => r.filters), [[], ["cheap", "small"]]);
  assert.equal((await lock(id, false, fake(4))).locked?.grade, "good");
  const changed = await setOptions(id, { depth: "deep" });
  assert.deepEqual([changed.locked, changed.rounds.map((r) => r.quality)], [null, [null, null]]);
  assert.equal((await undo(id)).rounds.length, 1);
  assert.match((await undo(id)).lastError!, /no filter/);
});

test("the spending limit stops searches", async () => {
  const calls = { n: 0 };
  const { id } = createSession("d3", 0.1);
  await start(id, [], fake(4, calls));
  const s = await addFilters(id, ["x"], fake(4, calls));
  assert.match(s.lastError!, /limit/);
  assert.deepEqual([calls.n, s.rounds.length], [1, 1]);
  for (const bad of [0, -1, NaN, 101]) {
    const refused = await setLimit(id, bad);
    assert.deepEqual([refused.maxSpendUsd, !!refused.lastError], [0.1, true]);
  }
  assert.equal((await setLimit(id, 2.5)).maxSpendUsd, 2.5);
  assert.equal((await addFilters(id, ["x"], fake(4, calls))).rounds.length, 2);
});

test("the browser view drops raw results and unsupported sources", async () => {
  const { id } = createSession("d4");
  await start(id, [], fake(2));
  const s = await testData(id, fake(2));
  s.tests[0]!.results[0]!.probe!.facts[0]!.sourceUrls = ["javascript:alert(1)", "https://invented.example/"];
  const view = toView(s);
  assert.ok(!("tests" in view));
  assert.deepEqual(view.evidence[0]!.facts[0]!.urls, []);
  assert.equal(view.evidence[0]!.facts[0]!.status, "missing");
  assert.deepEqual(view.evidence[1]!.facts[0]!.urls, [URL_OK]);
});

test("session ids can't reach other files", () => {
  assert.equal(loadSession("../package"), null);
});
