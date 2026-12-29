"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DEPTH_SEARCHES, runCost, usd, usdRange, type Depth, type Quality } from "../../../cost.ts";
import type { QualityReport } from "../../../quality.ts";
import type { Evidence, View } from "../../../session.ts";
import * as actions from "../../actions.ts";
import { Field } from "./field.tsx";
import { Facts, Seconds, Sources } from "./parts.tsx";

const num = (n: number) => n.toLocaleString("en-US");
const range = (a: number, b: number) => (a === b ? num(a) : `${num(a)} to ${num(b)}`);
const BASIS = { counted: "Counted from a source", estimated: "Estimated from sources", guess: "A guess, with no source behind it" };
const GRADES = { good: "Good data", usable: "Usable data", poor: "Poor data", unknown: "Couldn't tell" };

export function Scope({ initial, running }: { initial: View; running: string | null }) {
  const [s, setS] = useState(initial);
  const needsStart = !initial.rounds.length && !initial.lastError;
  const [busy, setBusy] = useState<string | null>(running ?? (needsStart ? "Searching the web to size the field" : null));
  const [problem, setProblem] = useState<string | null>(null);
  const [pointed, setPointed] = useState<number | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [nudge, setNudge] = useState(false);
  const { id } = initial;

  const run = useCallback(async (label: string, work: () => Promise<View>): Promise<View | null> => {
    setBusy(label);
    setProblem(null);
    try {
      const next = await work();
      setS(next);
      return next;
    } catch {
      setProblem("Couldn't reach the app. Check that it's still running, then reload this page.");
      return null;
    } finally {
      setBusy(null);
    }
  }, []);

  const test = useCallback(() => run("Researching four sample candidates to test the data", () => actions.testData(id)), [run, id]);
  const begin = useCallback(async () => {
    const next = await run("Searching the web to size the field", () => actions.start(id));
    if (next?.rounds.length === 1 && !next.rounds[0]!.quality && !next.lastError) await test();
  }, [run, test, id]);

  // Start a new session, or pick a running step back up after a reload. The ref stops React's double effect in development.
  const begun = useRef(false);
  useEffect(() => {
    if (begun.current) return;
    begun.current = true;
    if (needsStart) queueMicrotask(begin);
    else if (running) queueMicrotask(() => run(running, () => actions.resume(id)));
  }, [begin, run, needsStart, running, id]);

  const round = s.rounds.at(-1);
  const error = problem ?? s.lastError;
  const overLimit = s.spentUsd >= s.maxSpendUsd;

  const setLimit = (limit: number) => run("Saving", () => actions.setLimit(id, limit));
  const nextLimit = Math.min(100, Math.ceil(Math.max(s.spentUsd, s.maxSpendUsd)) + 5);

  const status = (
    <div className="status" aria-live="polite">
      {busy && <Working label={busy} />}
      {error && !busy && (
        <div className="error">
          <p>{error}</p>
          {overLimit && <button onClick={() => setLimit(nextLimit)}>Raise the limit to {usd(nextLimit)}</button>}
        </div>
      )}
    </div>
  );

  if (!round)
    return (
      <main className="scope-empty">
        <Header s={s} busy={!!busy} onLimit={setLimit} />
        {status}
        {!busy && <button className="primary" onClick={begin}>Try sizing the field again</button>}
      </main>
    );

  const { count, filters, question, understanding, itemDefinition } = round.sizing;
  const cost = (n: number) => runCost(n, s.quality, s.depth);
  const total = cost(count.likely);
  const now = filters.filter((f) => f.checkableBeforeResearch);
  const later = [...new Set([...s.saved, ...filters.filter((f) => !f.checkableBeforeResearch).map((f) => f.label)])];
  const free = (work: () => Promise<View>) => () => void run("Saving", work);

  const middle = (f: { low: number; high: number }) => Math.min(count.likely, Math.round((f.low + f.high) / 2));
  const picked = now.filter((f) => ticked.includes(f.label));
  // Several filters overlap by an unknown amount, so the tightest one is the most that can be left.
  const preview = pointed ?? (picked.length ? Math.min(...picked.map(middle)) : null);
  const leaves = pointed === null && picked.length > 1 ? "at most, with these filters" : "left by this filter";

  async function resize() {
    const chosen = [...picked.map((f) => f.label), ...(text.trim() ? [text.trim()] : [])];
    if (!chosen.length) return setNudge(true);
    const next = await run("Resizing the field", () => actions.addFilters(id, chosen));
    if (next && !next.lastError) {
      setText("");
      setTicked([]);
      window.scrollTo({ top: 0 });
    }
  }

  return (
    <main className="scope">
      <Header s={s} busy={!!busy} onLimit={setLimit} />
      {status}

      <aside className="table">
        <p className="count">{num(preview ?? count.likely)}</p>
        <p>{preview === null ? `candidates, somewhere from ${range(count.low, count.high)}` : `${leaves}, out of ${num(count.likely)}`}</p>
        <Field count={count.likely} keep={preview} />
        <p className="price">
          {usd(preview === null ? total.total : cost(preview).total)} <span>to reach a champion</span>
        </p>
        {preview === null ? (
          <p>
            Could be {usdRange(cost(count.low).total, cost(count.high).total)}. Finding names is {usd(total.discovery)}, dossiers {usd(total.dossiers)}, the tournament {usd(total.tournament)}.
          </p>
        ) : (
          <p>Now {usd(total.total)}.</p>
        )}
        <Choice<Depth>
          legend="Searches per dossier"
          value={s.depth}
          disabled={!!busy}
          options={(["quick", "standard", "deep"] as const).map((d) => [d, `${d[0]!.toUpperCase()}${d.slice(1)} (${DEPTH_SEARCHES[d]})`])}
          onPick={(depth) => run("Saving", () => actions.setOptions(id, { depth }))}
        />
        <Choice<Quality>
          legend="Model that writes them"
          value={s.quality}
          disabled={!!busy}
          options={[["budget", "Budget (Haiku)"], ["strong", "Strong (Sonnet)"]]}
          onPick={(quality) => run("Saving", () => actions.setOptions(id, { quality }))}
        />
      </aside>

      <div className="work">
        <section>
          <h2>{understanding}</h2>
          <p>One candidate means: {itemDefinition}</p>
          <p>
            <strong>{BASIS[count.basis]}.</strong> {count.explanation}
          </p>
          <Sources urls={count.sourceUrls} />
          {round.filters.length > 0 && (
            <>
              <h3>Your filters so far</h3>
              <ol className="trail">
                {s.rounds.slice(1).map((r, i) => (
                  <li key={i}>
                    {r.filters.slice(s.rounds[i]!.filters.length).join("; ")} <span className="quiet">({num(s.rounds[i]!.sizing.count.likely)} to {num(r.sizing.count.likely)})</span>
                  </li>
                ))}
              </ol>
              {s.rounds.length > 1 && <button disabled={!!busy} onClick={free(() => actions.undo(id))}>Undo the last step</button>}
            </>
          )}
        </section>

        <DataQuality report={round.quality} evidence={s.evidence} busy={!!busy} onTest={test} />

        <section>
          <h2>Narrow the field</h2>
          <form
            className="ask"
            onSubmit={(e) => {
              e.preventDefault();
              void resize();
            }}
          >
            <label htmlFor="filter">{question ?? "Add a filter, or say what matters to you."}</label>
            <input
              id="filter"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setNudge(false);
              }}
              maxLength={500}
              autoComplete="off"
              placeholder="Answer, or add any filter in your own words"
            />
            {now.length > 0 && (
              <fieldset className="filters" disabled={!!busy} onMouseLeave={() => setPointed(null)}>
                <legend>And tick any of these. Point at one to see what it leaves.</legend>
                {now.map((f) => (
                  <label key={f.label} onMouseEnter={() => setPointed(middle(f))}>
                    <input
                      type="checkbox"
                      checked={ticked.includes(f.label)}
                      onChange={(e) => {
                        setTicked(e.target.checked ? [...ticked, f.label] : ticked.filter((t) => t !== f.label));
                        setNudge(false);
                      }}
                    />
                    <strong>{f.label}</strong>
                    <span className="leaves">
                      {range(f.low, f.high)} left, {usdRange(cost(f.low).total, cost(f.high).total)}
                    </span>
                    <span className="quiet">May drop: {f.risk.replace(/^(may )?drops? /i, "")}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <div className="go">
              <button className="primary" disabled={!!busy}>{busy ? "Working" : "Resize the field"}</button>
              <p className="quiet">One search covers everything you chose, for roughly $0.10 to $0.20.</p>
            </div>
            <p role="alert" className="nudge">{nudge && "Type something above or tick a filter first."}</p>
          </form>
        </section>

        {later.length > 0 && (
          <section>
            <h2>Leave these for the tournament</h2>
            <p>Checking these takes research on every candidate, so they won&rsquo;t lower the cost. Tick any you care about and they&rsquo;ll be saved for judging.</p>
            {later.map((wish) => (
              <label key={wish} className="check">
                <input type="checkbox" checked={s.saved.includes(wish)} disabled={!!busy} onChange={free(() => actions.toggleSaved(id, wish))} />
                {wish}
              </label>
            ))}
          </section>
        )}

        <Lock s={s} busy={!!busy} onLock={(override) => run("Checking the data before locking", () => actions.lock(id, override))} />
      </div>
    </main>
  );
}

function Header({ s, busy, onLimit }: { s: View; busy: boolean; onLimit: (usd: number) => Promise<View | null> }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <header>
      <Link href="/">All decisions</Link>
      <h1>{s.decision}</h1>
      {draft === null ? (
        <p className="quiet limit">
          Spent {usd(s.spentUsd)} of this decision&rsquo;s {usd(s.maxSpendUsd)} limit
          <button disabled={busy} onClick={() => setDraft(s.maxSpendUsd.toFixed(2))}>Change limit</button>
        </p>
      ) : (
        <form
          className="limit"
          onSubmit={async (e) => {
            e.preventDefault();
            const next = await onLimit(Number(draft));
            if (next && !next.lastError) setDraft(null);
          }}
          onKeyDown={(e) => e.key === "Escape" && setDraft(null)}
        >
          <label htmlFor="limit">Stop new searches after spending $</label>
          <input id="limit" type="number" inputMode="decimal" min="0.01" max="100" step="0.01" required autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} />
          <button className="primary" disabled={busy}>Save limit</button>
          <button type="button" onClick={() => setDraft(null)}>Cancel</button>
        </form>
      )}
    </header>
  );
}

function Working({ label }: { label: string }) {
  return (
    <p className="working">
      {label}
      {label !== "Saving" && (
        <span aria-hidden="true">
          , <Seconds /> so far. This usually takes 10 to 30 seconds.
        </span>
      )}
    </p>
  );
}

function Choice<T extends string>({ legend, value, options, disabled, onPick }: { legend: string; value: T; options: [T, string][]; disabled: boolean; onPick: (v: T) => void }) {
  return (
    <fieldset disabled={disabled}>
      <legend>{legend}</legend>
      {options.map(([v, label]) => (
        <label key={v}>
          <input type="radio" name={legend} checked={v === value} onChange={() => onPick(v)} />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

function DataQuality({ report, evidence, busy, onTest }: { report: QualityReport | null; evidence: Evidence[]; busy: boolean; onTest: () => void }) {
  if (!report)
    return (
      <section>
        <h2>Is there enough information?</h2>
        <p>Not tested for this field yet. The test researches four real candidates, from well known to obscure, and counts what it can back with a source.</p>
        <button disabled={busy} onClick={onTest}>Test the data</button>
      </section>
    );
  return (
    <section>
      <h2>Is there enough information?</h2>
      <p className={`grade ${report.grade}`}>
        <strong>{GRADES[report.grade]}.</strong> {report.reason}
      </p>
      {report.samples.map((x) => (
        <details key={x.name}>
          <summary>
            <strong>{x.name}</strong> ({x.prominence}): {x.identified ? `${x.found} of ${x.essential} essential facts` : "couldn't be identified"}
          </summary>
          <p>{x.note}</p>
          <Facts facts={evidence.find((e) => e.name === x.name)?.facts ?? []} />
        </details>
      ))}
      {report.weakFacts.length > 0 && <p>Often missing or contradictory: {report.weakFacts.join("; ")}. Don&rsquo;t rely on the tournament to judge these.</p>}
      {report.staleFacts.length > 0 && <p>Often out of date: {report.staleFacts.join("; ")}.</p>}
      {report.unsupported > 0 && <p>Ignored {report.unsupported} {report.unsupported === 1 ? "claim whose source wasn't" : "claims whose sources weren't"} in the search results.</p>}
      {report.grade === "poor" && <p>To improve it, narrow to better-documented candidates, or say below which facts you can live without.</p>}
      <p className="quiet">This rests on {report.samples.length} candidates, so treat it as an early warning.</p>
      <button disabled={busy} onClick={onTest}>Test again</button>
    </section>
  );
}

function Lock({ s, busy, onLock }: { s: View; busy: boolean; onLock: (override: boolean) => void }) {
  const grade = s.rounds.at(-1)?.quality?.grade;
  if (s.locked)
    return (
      <section className="locked">
        <h2>Scope locked</h2>
        <p>{s.locked.overridden ? `You accepted ${s.locked.grade} data. ` : ""}Adding a filter or changing a setting unlocks it.</p>
        <Link className="button" href={`/s/${s.id}/run`} prefetch={false}>Go to the tournament</Link>
      </section>
    );
  const weak = grade === "poor" || grade === "unknown";
  return (
    <section>
      <h2>Happy with this field?</h2>
      <p>{weak ? "The data isn't good enough to lock this safely. Dossiers built on it would have big gaps." : grade ? "The data is good enough to lock." : "Locking tests the data first, and stops if it's poor."}</p>
      <button className={weak ? "" : "primary"} disabled={busy} onClick={() => onLock(weak)}>
        {weak ? "Lock anyway" : "Lock this scope"}
      </button>
    </section>
  );
}
