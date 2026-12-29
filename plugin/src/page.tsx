/** The result page: the web app's own bracket, result and dossiers, in one file that opens without a server. */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Bracket, Funnel, Panel, type Selection } from "../../src/app/s/[id]/run/bracket.tsx";
import { bracketGuide, CandidateDetails, finishGroups, Result } from "../../src/app/s/[id]/run/result.tsx";
import { bracketOf } from "../../src/run-model.ts";
import type { PluginRun } from "./decide.ts";
import "../../src/app/globals.css";
import "./page.css";

function Page({ r }: { r: PluginRun }) {
  const [selected, setSelected] = useState<Selection>(null);
  const t = r.tournament!;
  const b = bracketOf(t);
  const { priorities = "", limits = [] } = r.brief ?? {};
  return (
    <main className="scope played">
      <header>
        <h1>{r.scope.decision}</h1>
        <p className="quiet">{r.scope.understanding}</p>
      </header>
      <div className="table">
        <Funnel r={r} />
        {b && <Bracket r={r} b={b} playing={false} selected={selected} onSelect={setSelected} />}
        {b && <p>{bracketGuide(b)}</p>}
      </div>
      <div className="work">
        <Result r={r} t={t} b={b} />
        {(priorities || limits.length > 0) && (
          <section>
            <h2>What it was judged on</h2>
            {priorities && <p>{priorities}</p>}
            {limits.length > 0 && <h3>Must-haves</h3>}
            {limits.length > 0 && <ul>{limits.map((x) => <li key={x}>{x}</li>)}</ul>}
          </section>
        )}
      </div>
      <section className="field">
        <h2>Where everyone finished</h2>
        <p className="quiet">Open one to see what was found and where.</p>
        {finishGroups(r, b).map((g) =>
          // Keep the anchor even if the first must-have dropped nobody.
          !g.rows.length ? (g.id === "out-limit" ? <span key={g.id} id={g.id} /> : null) : (
            <div key={g.id} id={g.id} className="group">
              <h3>{g.title} ({g.rows.length})</h3>
              <ul className="candidates">
                {g.rows.map(({ c, note }) => <li key={c.id} className="plain"><CandidateDetails r={r} c={c} note={note} /></li>)}
              </ul>
            </div>
          ),
        )}
        {!!r.leftOut?.length && (
          <div className="group">
            <h3>Left out before research ({r.leftOut.length})</h3>
            <ul className="candidates">
              {r.leftOut.map((x) => <li key={x.name} className="plain"><p><strong>{x.name}</strong> <span className="quiet">{x.reason}</span></p></li>)}
            </ul>
          </div>
        )}
      </section>
      {selected && <Panel r={r} b={b} selected={selected} onSelect={setSelected} />}
    </main>
  );
}

const run = JSON.parse(document.getElementById("run")!.textContent!) as PluginRun;
createRoot(document.getElementById("root")!).render(<Page r={run} />);
