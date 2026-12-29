"use client";
/** The finished result. The plugin's result page uses these too, so nothing here may call the server. */
import type { ReactNode } from "react";
import {
  decisiveness, failedLimits, headToHead, nameOf, outcome, standings,
  type Bracket as BracketData, type Candidate, type Run, type Stage, type Tournament as Results,
} from "../../../../run-model.ts";
import { Dossier, Sources } from "../parts.tsx";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const bracketGuide = (b: BracketData) =>
  `Click a match to see why it went that way. \u201cSplit\u201d means they won one match each and total wins decided it. ${b.seededBy === "ranking" ? "The small numbers are seeds from the ranking." : "The small numbers are seeds by total wins."}`;

const STAGES: [Stage, string][] = [
  ["bracket", "Made the bracket"],
  ["cut", "Just missed the bracket"],
  ["limit", "Failed a must-have"],
  ["scope", "Didn\u2019t fit the scope"],
  ["waiting", "Not judged yet"],
  ["removed", "Removed by you"],
];

/** Every candidate, grouped by how far it got. */
export function finishGroups(r: Run, b: BracketData | null): { id: string; title: string; rows: { c: Candidate; note: string }[] }[] {
  const rows = r.candidates.map((c) => ({ c, ...outcome(r, c, b) }));
  // Finalists go in finishing order.
  const place = new Map((r.tournament ? standings(r.tournament) : []).map((s, i) => [s.id, i]));
  return STAGES.flatMap(([stage, title]) => {
    const mine = rows.filter((x) => x.stage === stage);
    if (stage === "bracket") mine.sort((x, y) => (place.get(x.c.id) ?? 0) - (place.get(y.c.id) ?? 0));
    if (stage !== "limit") return [{ id: `out-${stage}`, title, rows: mine }];
    // Group must-have failures by the first one each candidate failed.
    return (r.brief?.limits ?? []).map((limit, i) => ({
      id: i ? `out-limit-${i}` : "out-limit",
      title: `Failed \u201c${limit}\u201d`,
      rows: mine.filter((x) => failedLimits(r, x.c.id)[0]!.limit === limit),
    }));
  });
}

export function CandidateDetails({ r, c, note, children }: { r: Run; c: Candidate; note: string; children?: ReactNode }) {
  const d = r.dossiers[c.id];
  return (
    <details>
      <summary>
        <strong>{c.name}</strong> {note && <span className="quiet">{note}</span>}
      </summary>
      {!d && (
        <p>
          {c.identify} <Sources urls={c.urls} />
        </p>
      )}
      {failedLimits(r, c.id).map((f) => (
        <p key={f.limit} className="missing">Fails &ldquo;{f.limit}&rdquo;: {f.reason}</p>
      ))}
      {children}
      {d && <Dossier d={d} />}
    </details>
  );
}

export function Result({ r, t, b }: { r: Run; t: Results; b: BracketData | null }) {
  const bracketWinner = b?.ties.at(-1)?.winner;
  const table = standings(t);
  const [champion, second] = table;
  const { close, lead, firstListedShare } = decisiveness(t);
  const v = t.verdict!;
  const name = (id: string) => nameOf(r, id);
  const versus = second ? ["lost both matches against", "split its two matches with", "won both matches against"][headToHead(t, champion!.id, second.id)] : "";
  return (
    <section className="result">
      <h2>{name(champion!.id)} wins</h2>
      <p>{v.whyItWon}</p>
      {second && (
        <p className={`grade ${close ? "usable" : "good"}`}>
          <strong>{close ? "It's a close call." : "It's a solid win."}</strong> {name(champion!.id)} won {champion!.wins} of {champion!.played} matches, {lead ? `${lead} more than` : "the same as"} {name(second.id)}, and {versus} it.
        </p>
      )}
      {bracketWinner && bracketWinner !== champion!.id && (
        <p className="grade usable">
          <strong>The bracket disagrees.</strong> {name(bracketWinner)} won the bracket, but {name(champion!.id)} won more matches overall, and the overall count decides. Look at both.
        </p>
      )}
      <h3>Watch out for</h3>
      <ul>{v.watchOuts.map((x) => <li key={x}>{x}</li>)}</ul>
      <h3>Check before you commit</h3>
      <ul>{v.checkFirst.map((x) => <li key={x}>{x}</li>)}</ul>
      {v.alternatives.length > 0 && (
        <>
          <h3>Also worth a look</h3>
          <ul>
            {v.alternatives.map((a) => (
              <li key={a.id}>
                <strong>{name(a.id)}</strong> if {a.chooseIf.replace(/^(choose this( instead)? )?if /i, "").replace(/^\.+\s*/, "")}
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>Final standings</h3>
      <p>Every finalist met every other one twice, once listed first and once listed second. The most wins decides it, and the bracket shows the same matches as a knockout.</p>
      <ol className="standings">
        {table.map((s) => (
          <li key={s.id}>
            <details>
              <summary>
                <strong>{name(s.id)}</strong>{" "}
                <span className="quiet">
                  {s.wins} of {s.played} won{s.splits.length ? `, ${plural(s.splits.length, "split")}` : ""}
                </span>
              </summary>
              <ul>
                {t.matches
                  .filter((m) => m.first === s.id || m.second === s.id)
                  .sort((a, b) => name(a.first === s.id ? a.second : a.first).localeCompare(name(b.first === s.id ? b.second : b.first)))
                  .map((m) => (
                    <li key={`${m.first}-${m.second}`}>
                      <strong>{m.winner === s.id ? "Beat" : "Lost to"} {name(m.first === s.id ? m.second : m.first)}</strong> ({m.margin}). {m.reason}
                    </li>
                  ))}
              </ul>
            </details>
          </li>
        ))}
      </ol>
      <p className="quiet">
        The candidate listed first won {Math.round(firstListedShare * 100)}% of matches. Near 50% means listing order had little effect. A split means the winner changed when the order was swapped.
      </p>
      {r.past.length > 0 && (
        <details>
          <summary>Earlier results with different priorities</summary>
          <ul>
            {r.past.map((p, i) => (
              <li key={i}>
                {p.top.join(", then ")}. <span className="quiet">{p.priorities || "No priorities given"}{p.limits.length ? `. Must have: ${p.limits.join("; ")}` : ""}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
