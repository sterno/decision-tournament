import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { DEPTH_SEARCHES, runCost, usd, usdRange, type Depth } from "./cost.ts";
import type { QualityReport } from "./quality.ts";
import type { Round } from "./scope.ts";
import { addFilters, createSession, lock, setOptions, start, testData, toggleSaved, undo, type Session } from "./session.ts";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    filter: { type: "string", multiple: true, default: [] },
    once: { type: "boolean", default: false },
    "max-spend": { type: "string", default: "5" },
  },
});
const maxSpend = Number(args["max-spend"]);
if (!Number.isFinite(maxSpend) || maxSpend <= 0) throw new Error("--max-spend must be a number of dollars above 0.");

const color = (code: number) => (s: string) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = color(1);
const dim = color(2);
/** Web-derived text must not be able to send control codes to the terminal. */
const clean = (s: string) => s.replace(/\p{Cc}+/gu, " ").trim();
const say = (s = "") => console.log(s);
const num = (n: number) => n.toLocaleString("en-US");
const range = (a: number, b: number) => (a === b ? num(a) : `${num(a)} to ${num(b)}`);

const HELP = `Type a filter in your own words, or a number to use a suggestion. Commands:
  undo                          remove the last filter
  check                         test the data quality for the current scope
  depth quick|standard|deep     searches per dossier (${Object.values(DEPTH_SEARCHES).join(", ")})
  quality budget|strong         model that writes dossiers (Haiku or Sonnet)
  lock                          accept this scope (needs good enough data)
  help, quit`;

function costRange(s: Session, low: number, high: number): string {
  return usdRange(runCost(low, s.quality, s.depth).total, runCost(high, s.quality, s.depth).total);
}

function showCost(s: Session, round: Round): void {
  const { low, likely, high } = round.sizing.count;
  const c = runCost(likely, s.quality, s.depth);
  say(`${bold("Cost to a champion:")} ${costRange(s, low, high)}, most likely ${usd(c.total)}`);
  say(dim(`  find candidates ${usd(c.discovery)} · dossiers ${usd(c.dossiers)} · tournament ${usd(c.tournament)}  [${s.quality} model, ${s.depth} depth]`));
}

function showRound(s: Session, round: Round): void {
  const { sizing } = round;
  const c = sizing.count;
  say(`\n${bold(clean(sizing.understanding))}`);
  say(dim(`One candidate = ${clean(sizing.itemDefinition)}`));
  say(`\n${bold("Field size:")} ${range(c.low, c.high)}, most likely ${num(c.likely)}  (${c.basis})`);
  say(dim(`  ${clean(c.explanation)}`));
  for (const u of c.sourceUrls.slice(0, 3)) say(dim(`  ${clean(u)}`));
  showCost(s, round);
  if (sizing.question) say(`\n${bold("Worth deciding:")} ${clean(sizing.question)}`);
  if (sizing.filters.length) {
    say(`\n${bold("Ways to narrow it:")}`);
    sizing.filters.forEach((f, i) => {
      const cost = f.checkableBeforeResearch ? costRange(s, f.low, f.high) : "little or no saving, because every candidate must be researched to apply it";
      say(`  ${i + 1}. ${clean(f.label)}: ${range(f.low, f.high)} left, ${cost}`);
      say(dim(`     May drop: ${clean(f.risk).replace(/^(may )?drops? /i, "")}`));
    });
  }
}

function showQuality(q: QualityReport): void {
  say(`\n${bold("Data quality:")} ${bold(q.grade.toUpperCase())}. ${q.reason}`);
  for (const x of q.samples) {
    say(`  ${clean(x.name)} (${x.prominence}): ${x.identified ? `${x.found} of ${x.essential} essential facts` : "could not be identified"}`);
    say(dim(`    ${clean(x.note)}`));
  }
  if (q.weakFacts.length) say(`  Often missing or contradictory: ${q.weakFacts.map(clean).join("; ")}. Don't rely on the tournament to judge these.`);
  if (q.staleFacts.length) say(`  Often out of date: ${q.staleFacts.map(clean).join("; ")}.`);
  if (q.unsupported) say(`  Ignored ${q.unsupported} claim(s) whose source wasn't in the search results.`);
  say(dim(`  Based on ${q.samples.length} test candidates, so treat it as an early warning, not a guarantee.`));
  if (q.grade === "poor") say("  What could help: narrow to better-documented candidates, drop the facts that are hard to find, or supply your own information.");
}

async function timed<T>(label: string, work: () => Promise<T>): Promise<T> {
  const start = Date.now();
  say(dim(`\n${label}...`));
  try {
    return await work();
  } finally {
    say(dim(`(${Math.round((Date.now() - start) / 1000)}s)`));
  }
}

/** Handle one line of input. Returns true when the session is over. */
async function handle(line: string): Promise<boolean> {
  const round = s.rounds.at(-1)!;
  const lower = line.toLowerCase();
  const [cmd = "", arg = ""] = lower.split(/\s+/);
  if (lower === "quit" || lower === "exit") return true;
  if (lower === "help") say(HELP);
  else if (lower === "check") await check();
  else if (lower === "lock" || lower === "lock anyway") return lockScope(arg === "anyway");
  else if (lower === "undo") {
    if (await run(undo(s.id))) {
      showRound(s, s.rounds.at(-1)!);
      if (s.rounds.at(-1)!.quality) showQuality(s.rounds.at(-1)!.quality!);
    }
  } else if (cmd === "depth" && arg in DEPTH_SEARCHES) {
    if (await run(setOptions(s.id, { depth: arg as Depth }))) showCost(s, s.rounds.at(-1)!);
  } else if (cmd === "quality" && (arg === "budget" || arg === "strong")) {
    if (await run(setOptions(s.id, { quality: arg }))) showCost(s, s.rounds.at(-1)!);
  } else if (/^\d+$/.test(line)) {
    const pick = round.sizing.filters[Number(line) - 1];
    if (!pick) say("There's no suggestion with that number.");
    else if (!pick.checkableBeforeResearch) {
      if (!s.saved.includes(pick.label)) await run(toggleSaved(s.id, pick.label));
      say("Saved for the tournament to judge. It doesn't change the cost.");
    } else await narrow(pick.label);
  } else await narrow(line);
  return false;
}

/** Take the result of a step. Returns false and says why if it failed. */
async function run(work: Promise<Session>): Promise<boolean> {
  s = await work;
  if (s.lastError) say(`That didn't work: ${clean(s.lastError)}`);
  return !s.lastError;
}
async function narrow(filter: string): Promise<void> {
  if (await timed("Searching to size the field", () => run(addFilters(s.id, [filter])))) showRound(s, s.rounds.at(-1)!);
}
async function check(): Promise<void> {
  await timed("Testing data quality on four samples", () => run(testData(s.id)));
  const q = s.rounds.at(-1)!.quality;
  if (q) showQuality(q);
}
async function lockScope(override: boolean): Promise<boolean> {
  const tested = s.rounds.at(-1)!.quality !== null;
  await timed("Locking", () => run(lock(s.id, override)));
  const round = s.rounds.at(-1)!;
  if (!tested && round.quality) showQuality(round.quality);
  if (!s.locked) {
    say(`\nNot locked: data quality is ${round.quality?.grade ?? "untested"}. Change the scope, or type "lock anyway" to accept the risk.`);
    return false;
  }
  say(`\n${bold("Scope locked.")} ${clean(round.sizing.understanding)}`);
  showCost(s, round);
  say(`To run the tournament, start the web app (npm run dev) and open http://localhost:3000/s/${s.id}/run`);
  return true;
}

let s: Session;

async function main(): Promise<void> {
  const rl = createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (label: string): Promise<string | null> => {
    process.stdout.write(label);
    const next = await lines.next();
    return next.done ? null : next.value.trim();
  };

  const decision = positionals.join(" ").trim() || (await ask("What are you trying to decide? ")) || "";
  if (!decision) return rl.close();
  s = createSession(decision, maxSpend);

  if (await timed("Searching to size the field", () => run(start(s.id, args.filter)))) {
    showRound(s, s.rounds.at(-1)!);
    await check();
    if (!args.once) {
      say(`\n${HELP}`);
      for (;;) {
        const tested = s.rounds.at(-1)!.quality !== null;
        const line = await ask(`\n${dim(`[spent ${usd(s.spentUsd)}${tested ? "" : ", data quality not tested for this scope"}]`)}\n> `);
        if (line === null) break;
        if (line && (await handle(line))) break;
      }
    }
  } else process.exitCode = 1;
  rl.close();
  say(`\nThis session cost about ${usd(s.spentUsd)}. Saved to sessions/${s.id}.json`);
}

await main();
