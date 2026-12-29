"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { discoveryCost, usd } from "../../../../cost.ts";
import {
  bracketOf, changesResult, dossierEstimate, dossierQuality, failedLimits, findAllowance, included, pairings, PILOT_SIZE, remainingCost, unresearched,
  type Bracket as BracketData, type Run,
} from "../../../../run-model.ts";
import * as actions from "../../../run-actions.ts";
import type { RunView } from "../../../run-actions.ts";
import { Field } from "../field.tsx";
import { Seconds } from "../parts.tsx";
import { Bracket, Funnel, Panel, type Selection } from "./bracket.tsx";
import { bracketGuide, CandidateDetails, finishGroups, Result } from "./result.tsx";

const GRADES = { good: "Good data", usable: "Usable data", poor: "Poor data", unknown: "Couldn't tell" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
type Act = (work: () => Promise<RunView>) => Promise<boolean>;

export function Tournament({ initial }: { initial: RunView }) {
  const [view, setView] = useState(initial);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selection>(null);
  const { run: r, job } = view;

  // While work runs on the server, keep the page up to date.
  useEffect(() => {
    if (!job) return;
    const t = setTimeout(async () => {
      try {
        const next = await actions.getRun(r.id);
        if (next) setView(next);
      } catch {
        setProblem("Lost touch with the app. Check that it's still running, then reload this page.");
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [view, job, r.id]);

  const act: Act = async (work) => {
    setSending(true);
    setProblem(null);
    try {
      const next = await work();
      setView(next);
      setProblem(next.problem ?? null);
      return !next.problem;
    } catch {
      setProblem("Couldn't reach the app. Check that it's still running, then reload this page.");
      return false;
    } finally {
      setSending(false);
    }
  };

  const busy = !!job || sending;
  const error = problem ?? r.lastError;
  const field = included(r);
  const researched = field.length - unresearched(r).length;
  const t = r.tournament;
  const keep = researched || null;
  const played = !!t?.finalists.length;
  const bracket = t ? bracketOf(t) : null;

  return (
    <main className={played ? "scope played" : "scope"}>
      <header>
        <Link href={`/s/${r.id}`}>Back to the scope</Link>
        <h1>{r.scope.decision}</h1>
        <p className="quiet">{r.scope.understanding}</p>
      </header>

      <div className="status" aria-live="polite">
        {job && (
          <div className="working">
            <p>
              {job}
              <span aria-hidden="true">
                {" "}
                (<Seconds key={job.replace(/\d+/g, "")} />)
              </span>
            </p>
            <button onClick={() => act(() => actions.stopRun(r.id))}>Stop</button>
          </div>
        )}
        {error && !job && <p className="error">{error}</p>}
      </div>

      {played && t ? (
        <div className="table">
          <Funnel r={r} />
          {bracket ? (
            <Bracket r={r} b={bracket} playing={!!job} selected={selected} onSelect={setSelected} />
          ) : (
            <p>The bracket appears when the matches finish.</p>
          )}
          <p>
            {!t.verdict && `${t.matches.length} of ${pairings(t.finalists).length} matches played. `}
            {bracket && `${bracketGuide(bracket)} `}
            {usd(r.spentUsd)} spent on this run{job ? `, of up to ${usd(r.capUsd)}` : ""}.
          </p>
        </div>
      ) : (
        <aside className="table">
          <p className="count">{keep ?? (field.length || r.scope.likely)}</p>
          <p>{researched ? `researched, out of ${field.length}` : field.length ? "candidates on the list" : "candidates expected"}</p>
          <Field count={field.length || r.scope.likely} keep={keep} />
          <p className="price">
            {usd(r.spentUsd)} <span>spent on this run</span>
          </p>
          {field.length > 0 && <p>About {usd(remainingCost(r).total)} more to reach a champion.</p>}
          {job && <p>You approved up to {usd(r.capUsd)} in total.</p>}
        </aside>
      )}

      <div className="work">
        {view.scopeChanged && !job && (
          <section className="locked">
            <h2>The scope has changed since this run began</h2>
            <p>You can carry on with the old scope, or start a new run. Starting over sets this run&rsquo;s research aside, and new research has to be paid for.</p>
            <button disabled={busy} onClick={() => act(() => actions.startOver(r.id))}>Start over with the new scope</button>
          </section>
        )}
        {t?.verdict ? <Result r={r} t={t} b={bracket} /> : <NextStep r={r} busy={busy} act={act} />}
        {r.found && <Brief key={`${r.brief?.facts.map((f) => f.name).join()}|${r.brief?.ready}`} r={r} busy={busy} act={act} />}
      </div>
      {r.candidates.length > 0 && <Candidates r={r} b={bracket} busy={busy} act={act} />}
      {selected && <Panel r={r} b={bracket} selected={selected} onSelect={setSelected} />}
    </main>
  );
}

function NextStep({ r, busy, act }: { r: Run; busy: boolean; act: Act }) {
  const field = included(r);
  const left = unresearched(r);
  const done = field.length - left.length;
  const each = dossierEstimate(r);

  if (!r.found)
    return (
      <section>
        <h2>Find every candidate by name</h2>
        <p>It searches for the real list, then searches again for any it missed. This should cost about {usd(discoveryCost(r.scope.likely))}, and it stops at {usd(findAllowance(r))}. You can add or remove names before anything is researched.</p>
        <button className="primary" disabled={busy} onClick={() => act(() => actions.runStage(r.id, "find"))}>
          {r.candidates.length ? "Keep looking" : "Find the candidates"}
        </button>
      </section>
    );
  if (!r.brief?.ready)
    return (
      <section>
        <h2>{plural(field.length, "candidate")} found</h2>
        <p>Next, say what matters to you below, so the research covers it. Then look over the list and untick any you already know you don&rsquo;t want.</p>
      </section>
    );
  if (done < Math.min(PILOT_SIZE, field.length))
    return (
      <section>
        <h2>Research {PILOT_SIZE} first</h2>
        <p>A small sample shows whether the research is any good and what it really costs, before you pay for the rest. Expect about {usd((PILOT_SIZE - done) * each.usd)}.</p>
        <button className="primary" disabled={busy} onClick={() => act(() => actions.runStage(r.id, "pilot"))}>Research {PILOT_SIZE - done} candidates</button>
      </section>
    );

  const quality = dossierQuality(r);
  const cost = remainingCost(r);
  const stage = left.length ? "research" : "judge";
  return (
    <section>
      <h2>{left.length ? `Research the other ${left.length} and pick a winner` : "Pick a winner"}</h2>
      <p className={`grade ${quality.grade}`}>
        <strong>{GRADES[quality.grade]}.</strong> {quality.reason.replace("including for lesser-known candidates", "with no weak spots so far")}
      </p>
      {quality.weakFacts.length > 0 && <p>Often missing or contradictory: {quality.weakFacts.join("; ")}.</p>}
      <p>
        {left.length > 0 && `Dossiers ${each.measured ? "have cost" : "should cost"} about $${each.usd.toFixed(3)} each, so the rest should be about ${usd(cost.dossiers)}. `}
        Judging should be about {usd(cost.judging)}. Look through the finished dossiers below before you pay for more.
      </p>
      {r.lastError && left.length > 0 && <p>To go on without one that keeps failing, untick it below.</p>}
      <Approve key={`${stage}-${left.length}`} suggested={Math.max(1, Math.ceil(cost.total * 1.3 * 2) / 2)} busy={busy} label={quality.grade === "poor" ? "Continue anyway" : "Start"} onApprove={(amount) => act(() => actions.runStage(r.id, stage, amount))} />
    </section>
  );
}

function Approve({ suggested, busy, label, onApprove }: { suggested: number; busy: boolean; label: string; onApprove: (amount: number) => void }) {
  const [amount, setAmount] = useState(suggested.toFixed(2));
  return (
    <form
      className="limit"
      onSubmit={(e) => {
        e.preventDefault();
        onApprove(Number(amount));
      }}
    >
      <label htmlFor="approve">Spend up to $</label>
      <input id="approve" type="number" inputMode="decimal" min="0.01" max="200" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} />
      <button className="primary" disabled={busy}>{label}</button>
      <span className="quiet">It pauses before going over, and keeps everything it finished.</span>
    </form>
  );
}

const toLines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

function Brief({ r, busy, act }: { r: Run; busy: boolean; act: Act }) {
  const brief = r.brief;
  const [priorities, setPriorities] = useState(brief?.priorities ?? "");
  const [limits, setLimits] = useState(brief?.limits.join("\n") ?? "");
  const [facts, setFacts] = useState(brief?.facts.map((f) => f.name).join("\n") ?? "");
  const started = Object.keys(r.dossiers).length > 0;
  const input = () => ({ priorities, limits: toLines(limits), facts: toLines(facts) });
  const changed = priorities.trim() !== brief?.priorities || toLines(limits).join() !== brief?.limits.join() || toLines(facts).join() !== brief?.facts.map((f) => f.name).join();

  const save = () => {
    if (r.tournament?.verdict && !confirmClear(r)) return;
    act(() => actions.saveBrief(r.id, input()));
  };
  async function suggest() {
    if (await act(() => actions.saveBrief(r.id, input()))) await act(() => actions.runStage(r.id, "facts"));
  }
  return (
    <section className="brief">
      <h2>What matters to you</h2>
      <label htmlFor="priorities">Describe your situation and what you care about, most important first.</label>
      <textarea id="priorities" rows={6} maxLength={4000} value={priorities} onChange={(e) => setPriorities(e.target.value)} disabled={busy} placeholder="Who it's for, how it will be used, what you liked or disliked about the last one" />
      <label htmlFor="limits">Must-haves, one per line. A candidate that clearly fails one is out, however good it is.</label>
      <textarea id="limits" rows={3} value={limits} onChange={(e) => setLimits(e.target.value)} disabled={busy} placeholder="Costs less than $500" />
      {started ? (
        <p>Researching: {brief?.facts.map((f) => f.name).join("; ")}. These are fixed now that research has begun.</p>
      ) : (
        <>
          <label htmlFor="facts">Facts to research about every candidate, one per line.</label>
          <textarea id="facts" rows={8} value={facts} onChange={(e) => setFacts(e.target.value)} disabled={busy} />
        </>
      )}
      <div className="go">
        {!started && <button className={brief?.ready ? "" : "primary"} disabled={busy} onClick={suggest}>Match the facts to my priorities</button>}
        {(started ? changed : true) && (
          <button disabled={busy || (!!brief?.ready && !changed)} onClick={save}>
            {brief?.ready ? "Save changes" : "Use these as they are"}
          </button>
        )}
        {started && <span className="quiet">Changing these means judging again, about {usd(remainingCost({ ...r, tournament: null }).judging)}. The research is reused.</span>}
        {!started && <span className="quiet">Matching costs about a cent or two.</span>}
      </div>
    </section>
  );
}

const confirmClear = (r: Run) => window.confirm(`This clears the current result. Judging again costs about ${usd(remainingCost({ ...r, tournament: null }).total)}, and the research is kept. Go ahead?`);

function Candidates({ r, b, busy, act }: { r: Run; b: BracketData | null; busy: boolean; act: Act }) {
  const [name, setName] = useState("");
  const finished = !!r.tournament?.verdict;
  const played = !!r.tournament?.finalists.length;
  const groups = finishGroups(r, b);
  return (
    <section className="field">
      <h2>{played ? "Where everyone finished" : "The candidates"}</h2>
      {groups.map((g) =>
        // Keep the anchor even if the first must-have dropped nobody.
        !g.rows.length ? (g.id === "out-limit" ? <span key={g.id} id={g.id} /> : null) : (
          <div key={g.id} id={g.id} className="group">
            {played && <h3>{g.title} ({g.rows.length})</h3>}
            <ul className="candidates">
              {g.rows.map(({ c, note }) => {
                const failed = failedLimits(r, c.id);
                return (
                  <li key={c.id}>
                    <input
                      type="checkbox"
                      aria-label={`Include ${c.name}`}
                      checked={c.included}
                      disabled={busy}
                      onChange={(e) => {
                        const include = e.target.checked;
                        if (!finished || !changesResult(r, c.id, include) || confirmClear(r)) act(() => actions.setIncluded(r.id, c.id, include));
                      }}
                    />
                    <CandidateDetails r={r} c={c} note={note}>
                      {failed.length > 0 && !r.kept.includes(c.id) && (
                        <button disabled={busy} onClick={() => (!finished || confirmClear(r)) && act(() => actions.keepAnyway(r.id, c.id))}>Let it play anyway</button>
                      )}
                    </CandidateDetails>
                  </li>
                );
              })}
            </ul>
          </div>
        ),
      )}
      <form
        className="ask"
        onSubmit={async (e) => {
          e.preventDefault();
          if (name.trim() && (!finished || confirmClear(r)) && (await act(() => actions.addCandidate(r.id, name)))) setName("");
        }}
      >
        <label htmlFor="add">Missing one? Add it by name.</label>
        <div className="ask-row">
          <input id="add" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="off" />
          <button disabled={busy}>Add to the list</button>
        </div>
      </form>
    </section>
  );
}
