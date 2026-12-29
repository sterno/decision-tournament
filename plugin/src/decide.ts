/** The plugin's command line. Claude runs it between steps: it holds the state, writes each workflow, and checks what comes back. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  bracketOf, dossierQuality, eligible, included, MAX_FIELD, nameOf, PILOT_SIZE, playable, RANKINGS, standings, unresearched,
  type Basis, type Run, type Tournament,
} from "../../src/run-model.ts";
import { basisOf } from "../../src/evidence.ts";
import { isSupported } from "../../src/quality.ts";
import { DossierSchema, LimitsSchema, MatchSchema, RankingSchema, VerdictSchema } from "../../src/schemas.ts";
import type { Outcome, Plan } from "./engine.ts";
import { marker } from "./prompts.ts";
import { readLogs, type AgentLog } from "./transcripts.ts";

/** The bundled files, whether this runs from plugin/scripts or, in tests, from plugin/src. */
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "../scripts");
const text = z.string().trim().min(1);
const FactList = z.array(z.object({ name: text, essential: z.boolean() })).min(1);

const CandidateList = z.array(z.object({ name: text, identify: z.string().default(""), urls: z.array(z.string()).default([]) }));
/** The plugin also remembers what was left out and why, so the user can see it and add it back. */
export type PluginRun = Run & { leftOut?: { name: string; reason: string }[] };

/** What Claude writes once the user has settled the decision. */
export const SetupSchema = z.object({
  decision: text,
  understanding: text,
  itemDefinition: text,
  filters: z.array(text).default([]),
  priorities: z.string().default(""),
  mustHaves: z.array(text).default([]),
  facts: FactList,
  depth: z.enum(["quick", "standard", "deep"]).default("standard"),
  candidates: CandidateList.min(2).max(MAX_FIELD),
  /** Required, even if empty, so near misses are never dropped silently. */
  leftOut: z.array(z.object({ name: text, reason: text })),
});

const MatchesSchema = z.object({
  matches: z.array(z.object({ match: z.number().describe("The match's number."), ...MatchSchema.shape })),
});
/** Notes come first so the judge has to weigh the field before ordering it. Without them, one in three test rankings was a snap answer that disagreed with the rest. */
const NotedRankingSchema = z.object({
  notes: z.array(z.object({ id: z.string(), note: z.string().describe("Up to 15 words: what helps and hurts it most for this person.") })).describe("One for every candidate, written before ranking."),
  ...RankingSchema.shape,
});
const jsonSchema = (s: z.ZodType): object => ({ ...z.toJSONSchema(s), $schema: undefined });

const runFile = (dir: string) => path.join(dir, "run.json");
export function load(dir: string): PluginRun {
  if (!fs.existsSync(runFile(dir))) throw new Error(`There's no decision saved in ${dir}.`);
  return JSON.parse(fs.readFileSync(runFile(dir), "utf8")) as PluginRun;
}
function save(dir: string, r: Run): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${runFile(dir)}.tmp`, JSON.stringify(r, null, 2));
  fs.renameSync(`${runFile(dir)}.tmp`, runFile(dir));
}

const nameKey = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");
const webLinks = (urls: string[]) => urls.filter((u) => /^https?:\/\//.test(u));

export function create(dir: string, setup: z.infer<typeof SetupSchema>): Run {
  if (fs.existsSync(runFile(dir))) throw new Error(`${dir} already holds a decision. Use another folder.`);
  const seen = new Set<string>();
  const candidates = setup.candidates.filter((c) => {
    const key = nameKey(c.name);
    return !seen.has(key) && seen.add(key);
  });
  const r: PluginRun = {
    leftOut: setup.leftOut.filter((x) => !seen.has(nameKey(x.name))),
    id: path.basename(path.resolve(dir)),
    scope: { decision: setup.decision, understanding: setup.understanding, itemDefinition: setup.itemDefinition, filters: setup.filters, likely: candidates.length, sourceUrls: [] },
    quality: "budget",
    depth: setup.depth,
    spentUsd: 0,
    capUsd: 0,
    lastError: null,
    candidates: candidates.map((c, i) => ({ id: `c${i + 1}`, name: c.name, identify: c.identify, urls: webLinks(c.urls), included: true })),
    found: true,
    brief: { priorities: setup.priorities, limits: setup.mustHaves, facts: setup.facts, ready: true },
    dossiers: {},
    kept: [],
    tournament: null,
    past: [],
  };
  save(dir, r);
  return r;
}

/** Adds candidates to a decision that's already under way. Finished research is kept, but any tournament has to be played again with everyone in it. */
export function add(dir: string, list: z.infer<typeof CandidateList>): object {
  const r = load(dir);
  const added: string[] = [];
  const alreadyIn: string[] = [];
  for (const c of list) {
    const key = nameKey(c.name);
    if (r.candidates.some((x) => nameKey(x.name) === key)) {
      alreadyIn.push(c.name);
      continue;
    }
    const last = Math.max(0, ...r.candidates.map((x) => Number(x.id.slice(1))));
    r.candidates.push({ id: `c${last + 1}`, name: c.name, identify: c.identify, urls: webLinks(c.urls), included: true });
    r.leftOut = (r.leftOut ?? []).filter((x) => nameKey(x.name) !== key);
    added.push(c.name);
  }
  if (included(r).length > MAX_FIELD) throw new Error(`That would make more than ${MAX_FIELD} candidates. Nothing was added.`);
  const replay = added.length > 0 && r.tournament !== null;
  if (replay) {
    const t = r.tournament!;
    if (t.matches.length) r.past.push({ priorities: r.brief!.priorities, limits: r.brief!.limits, top: standings(t).slice(0, 3).map((s) => nameOf(r, s.id)) });
    r.tournament = null;
  }
  if (added.length) {
    r.scope.likely = included(r).length;
    save(dir, r);
  }
  return { added, alreadyIn, tournamentMustBeReplayed: replay, ...listing(r) };
}

/** Everything in the decision and everything left out, for showing to the user. */
export function listing(r: PluginRun): object {
  return {
    candidates: included(r).map((c) => ({ name: c.name, identify: c.identify, researched: !!r.dossiers[c.id] })),
    leftOut: r.leftOut ?? [],
    mustHaves: r.brief?.limits ?? [],
    facts: r.brief?.facts.map((f) => f.name) ?? [],
  };
}

function shuffled<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
/** Spread across the list, so the first few aren't all from one maker. */
export const pilotOf = (ids: string[]) => (ids.length <= PILOT_SIZE ? ids : Array.from({ length: PILOT_SIZE }, (_, i) => ids[Math.floor((i * ids.length) / PILOT_SIZE)]!));

type Step = "pilot" | "research" | "judge";
export function stepFor(r: Run, all: boolean): Step | null {
  if (!unresearched(r).length) return r.tournament?.verdict ? null : "judge";
  if (!Object.keys(r.dossiers).length) return "pilot";
  if (!all) throw new Error("The rest of the field needs the user's go-ahead. Ask, then run this again with --all.");
  return "research";
}

/** Only what the agents are shown. Links stay behind: they're most of the size, and workflow scripts have a limit of about 500 KB. */
function forWorkflow(r: Run, step: Step): Run {
  const bare = <T extends { urls: string[] }>(xs: T[]) => xs.map((x) => ({ ...x, urls: [] }));
  const dossiers = step === "judge" ? Object.fromEntries(Object.entries(r.dossiers).map(([id, d]) => [id, { ...d, facts: bare(d.facts), pros: bare(d.pros), cons: bare(d.cons) }])) : {};
  return { ...r, candidates: bare(r.candidates), dossiers };
}

/** Only accepts the exact fact names asked for. Agents otherwise shorten them, and the answers no longer line up. */
export function dossierSchemaFor(names: string[]) {
  const name = z.enum([...new Set(names)] as [string, ...string[]]);
  return jsonSchema(DossierSchema.extend({ facts: z.array(DossierSchema.shape.facts.element.extend({ name })) }));
}

/** Writes the next workflow, with everything it needs inside it. */
export function next(dir: string, opts: { all: boolean; generalAgents?: boolean }): object {
  const r = load(dir);
  const step = stepFor(r, opts.all);
  if (!step) return { step: "done", message: "Every step is finished. Build the page." };
  const todo = unresearched(r).map((c) => c.id);
  const plan: Plan = {
    run: forWorkflow(r, step),
    today: new Date().toISOString().slice(0, 10),
    schemas: { dossier: dossierSchemaFor(r.brief!.facts.map((f) => f.name)), limits: jsonSchema(LimitsSchema), ranking: jsonSchema(NotedRankingSchema), matches: jsonSchema(MatchesSchema), verdict: jsonSchema(VerdictSchema) },
    agents: opts.generalAgents ? {} : { researcher: "decision-tournament:researcher", judge: "decision-tournament:judge" },
    ids: step === "judge" ? [] : step === "pilot" ? pilotOf(todo) : todo,
    orders: Array.from({ length: RANKINGS }, () => shuffled(r.candidates.map((c) => c.id))),
  };
  const meta = {
    name: `tournament-${step}`,
    description: step === "judge" ? `Judge ${included(r).length} researched candidates and pick a winner` : `Research ${plan.ids.length} candidates`,
    phases: (step === "judge" ? ["Must-haves", "Rankings", "Matches", "Write-up"] : ["Research"]).map((title) => ({ title })),
  };
  const engine = fs.readFileSync(path.join(HERE, "engine.js"), "utf8");
  const script = `export const meta = ${JSON.stringify(meta)}\n${engine}\nconst plan = ${JSON.stringify(plan)}\nreturn await Engine.${step === "judge" ? "judge" : "research"}(plan, { agent, parallel, log })\n`;
  const file = path.resolve(dir, "steps", `${step}.js`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, script);
  return { step, script: file, candidates: plan.ids.length || included(r).length };
}

const Result = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("research"), dossiers: z.array(z.object({ id: z.string(), data: z.unknown() })), failed: z.array(z.string()) }),
  z.object({ kind: z.literal("judge"), tournament: z.custom<Tournament>((x) => !!x && typeof x === "object" && "matches" in x), problem: z.string().nullable() }),
]);
/** Accepts the workflow's return value on its own or wrapped with the run's details. */
export function parseResult(json: unknown): Outcome {
  const inner = json && typeof json === "object" && "result" in json ? (json as { result: unknown }).result : json;
  return Result.parse(typeof inner === "string" ? JSON.parse(inner) : inner) as Outcome;
}

const firstWord = (s: string) => nameKey(s.trim().split(/[\s(,]+/)[0] ?? "");
/**
 * Lines a dossier's facts up with the ones asked for. A reworded name only counts if the agent answered every fact,
 * it's in the same place in the list, it starts with the same word, and neither name matches anything else.
 */
export function matchFacts<T extends { name: string }>(names: string[], facts: T[]): (T | undefined)[] {
  const asked = new Set(names.map(nameKey));
  return names.map((name, i) => {
    const exact = facts.find((f) => nameKey(f.name) === nameKey(name));
    if (exact) return exact;
    const same = facts.length === names.length ? facts[i] : undefined;
    return same && !asked.has(nameKey(same.name)) && firstWord(same.name) === firstWord(name) ? same : undefined;
  });
}

/** Keeps only claims whose link came back from that agent's own searches. */
export function applyResearch(r: Run, out: Extract<Outcome, { kind: "research" }>, logs: AgentLog[]): { saved: number; dropped: number; rejected: string[] } {
  let saved = 0;
  let dropped = 0;
  const rejected: string[] = [];
  for (const { id, data } of out.dossiers) {
    const parsed = DossierSchema.safeParse(data);
    const mine = logs.filter((l) => l.prompt.includes(marker(id)));
    if (!parsed.success || !mine.length || !r.candidates.some((c) => c.id === id)) {
      rejected.push(nameOf(r, id));
      continue;
    }
    const d = parsed.data;
    const seen = mine.flatMap((l) => l.urls);
    const names = r.brief!.facts.map((f) => f.name);
    const matched = matchFacts(names, d.facts);
    const real = (list: string[]) => list.filter((u) => /^https?:\/\//.test(u) && isSupported([u], seen));
    const points = (list: { text: string; basis: Basis; sourceUrls: string[] }[]) =>
      list.flatMap((p) => {
        const urls = real(p.sourceUrls);
        if (!urls.length) dropped++;
        return urls.length ? { text: p.text, urls, basis: basisOf(p.basis, urls) } : [];
      });
    r.dossiers[id] = {
      identified: d.identified,
      inScope: d.inScope,
      scopeNote: d.scopeNote,
      summary: d.summary,
      note: d.note,
      pros: points(d.pros),
      cons: points(d.cons),
      facts: names.map((name, i) => {
        const f = matched[i];
        const urls = real(f?.sourceUrls ?? []);
        if (f && f.status !== "missing" && !urls.length) dropped++;
        return f && f.status !== "missing" && urls.length ? { name, status: f.status, value: f.value, urls, stale: f.stale, basis: basisOf(f.basis, urls) } : { name, status: "missing", value: "", urls: [], stale: false };
      }),
      usd: mine.reduce((t, l) => t + l.usd, 0),
    };
    saved++;
  }
  return { saved, dropped, rejected };
}

export function saveResult(dir: string, resultFile: string, transcripts: string): object {
  const r = load(dir);
  const out = parseResult(JSON.parse(fs.readFileSync(resultFile, "utf8")));
  const logs = readLogs(transcripts);
  const used = {
    agents: logs.length,
    searches: logs.reduce((t, l) => t + l.searches, 0),
    tokens: logs.reduce((t, l) => t + l.tokens, 0),
    apiPriceUsd: Number(logs.reduce((t, l) => t + l.usd, 0).toFixed(3)),
  };
  let report: object;
  let kept = true;
  if (out.kind === "research") {
    const got = applyResearch(r, out, logs);
    kept = got.saved > 0;
    report = { ...got, failed: out.failed.map((id) => nameOf(r, id)), left: unresearched(r).length, quality: dossierQuality(r) };
  } else {
    if (unresearched(r).length) throw new Error("Candidates were added after this tournament started, so its result wasn't saved. Research them, then play it again.");
    r.tournament = out.tournament;
    report = { problem: out.problem, ...status(r) };
  }
  // If nothing could be saved, the same files get saved again after a fix, so don't count them twice.
  if (kept) r.spentUsd += used.apiPriceUsd;
  save(dir, r);
  return { ...report, used };
}

export function status(r: Run): object {
  const t = r.tournament;
  return {
    decision: r.scope.decision,
    candidates: included(r).length,
    researched: Object.keys(r.dossiers).length,
    fitScope: playable(r).length,
    metMustHaves: t ? eligible(r).length : null,
    finalists: t?.finalists.map((id) => nameOf(r, id)) ?? [],
    standings: t?.matches.length ? standings(t).map((s) => `${nameOf(r, s.id)}: ${s.wins} of ${s.played}`) : [],
    bracketWinner: t ? nameOf(r, bracketOf(t)?.ties.at(-1)?.winner ?? "") || null : null,
    verdict: t?.verdict ?? null,
  };
}

export function page(dir: string): string {
  const r = load(dir);
  if (!r.tournament?.verdict) throw new Error("The tournament hasn't finished yet.");
  const part = (name: string) => fs.readFileSync(path.join(HERE, name), "utf8");
  const title = r.scope.decision.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  // The page contains other people's code and font, so their notices travel with it.
  const notices = ["../LICENSE", "THIRD-PARTY-LICENSES.txt", "ARCHIVO-LICENSE.txt"].map((f) => part(f).trim()).join("\n\n---\n\n");
  const html = `<!doctype html>
<!--
Made with Decision Tournament. License notices for the code and font in this page:

${notices.replace(/--(!?)>/g, "-- $1>")}
-->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${part("page.css")}</style>
</head>
<body>
<div id="root"></div>
<script type="application/json" id="run">${JSON.stringify(r).replace(/</g, "\\u003c")}</script>
<script>${part("page.js").replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>
`;
  const file = path.resolve(dir, "result.html");
  fs.writeFileSync(file, html);
  return file;
}

/** --general-agents is for testing the steps without the plugin installed. Those helpers have every tool and use far more of a plan. */
const HELP = `node decide.mjs new <folder> <setup.json>
node decide.mjs list <folder>
node decide.mjs add <folder> <candidates.json>
node decide.mjs next <folder> [--all] [--general-agents]
node decide.mjs save <folder> <result.json> <transcript folder>
node decide.mjs status <folder>
node decide.mjs page <folder>`;

export function main(argv: string[]): void {
  const flags = argv.filter((a) => a.startsWith("--"));
  const [command, dir, a, b] = argv.filter((x) => !x.startsWith("--"));
  const show = (x: unknown) => console.log(typeof x === "string" ? x : JSON.stringify(x, null, 2));
  if (command === "new" && dir && a) show(status(create(dir, SetupSchema.parse(JSON.parse(fs.readFileSync(a, "utf8"))))));
  else if (command === "list" && dir) show(listing(load(dir)));
  else if (command === "add" && dir && a) show(add(dir, CandidateList.min(1).parse(JSON.parse(fs.readFileSync(a, "utf8")))));
  else if (command === "next" && dir) show(next(dir, { all: flags.includes("--all"), generalAgents: flags.includes("--general-agents") }));
  else if (command === "save" && dir && a && b) show(saveResult(dir, a, b));
  else if (command === "status" && dir) show(status(load(dir)));
  else if (command === "page" && dir) show(page(dir));
  else throw new Error(HELP);
}
