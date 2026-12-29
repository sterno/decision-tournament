"use client";
import { useEffect, useRef, useState } from "react";
import {
  eligible, failedLimits, included, nameOf, outcome, playable, roundName, standings,
  type Bracket as BracketData, type Run, type Tie,
} from "../../../../run-model.ts";
import { Dossier } from "../parts.tsx";

export type Selection = { tie: [round: number, slot: number] } | { candidate: string } | null;
interface Props {
  r: Run;
  b: BracketData;
  playing: boolean;
  selected: Selection;
  onSelect: (s: Selection) => void;
}

const isTie = (s: Selection, x: Tie) => !!s && "tie" in s && s.tie[0] === x.round && s.tie[1] === x.slot;

function TieCard({ x, props, hover, setHover }: { x: Tie; props: Props; hover: string | null; setHover: (id: string | null) => void }) {
  const { r, b, playing, selected, onSelect } = props;
  const open = () => onSelect(x.bye ? { candidate: x.a! } : { tie: [x.round, x.slot] });
  const onPath = !!hover && (x.a === hover || x.b === hover);
  const waiting = !x.bye && !x.winner;
  return (
    <button
      className={["tie", isTie(selected, x) && "selected", onPath && "path", waiting && playing && "playing"].filter(Boolean).join(" ")}
      disabled={!x.a || (!x.b && !x.bye)}
      onClick={open}
    >
      {(x.bye ? [x.a] : [x.a, x.b]).map((id, i) => (
        <span key={i} className={!x.winner || x.bye ? "" : id === x.winner ? "won" : "lost"} onMouseEnter={() => setHover(id)} onMouseLeave={() => setHover(null)}>
          <span className="seed">{id ? b.seeds.indexOf(id) + 1 : ""}</span>
          <span className="name" title={id ? nameOf(r, id) : undefined}>{id ? nameOf(r, id) : "To be decided"}</span>
          {x.bye && <span className="mark">bye</span>}
          {!x.bye && id && id === x.winner && <span className="mark">{x.split ? "split" : "won"}</span>}
        </span>
      ))}
    </button>
  );
}

function Champion({ r, b, onSelect }: { r: Run; b: BracketData; onSelect: Props["onSelect"] }) {
  const id = b.ties.at(-1)!.winner;
  if (!id) return <p className="champion empty">The winner goes here</p>;
  return (
    <button className="champion" onClick={() => onSelect({ candidate: id })}>
      Winner
      <strong>{nameOf(r, id)}</strong>
    </button>
  );
}

export function Bracket(props: Props) {
  const { r, b, onSelect } = props;
  const [hover, setHover] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const rounds = Array.from({ length: b.rounds }, (_, i) => i);
  const early = rounds.slice(0, -1);
  const final = b.ties.at(-1)!;
  const of = (round: number) => b.ties.filter((x) => x.round === round);
  const card = (x: Tie) => <TieCard key={`${x.round}-${x.slot}`} x={x} props={props} hover={hover} setHover={setHover} />;
  const shown = picked ?? b.ties.find((x) => !x.winner)?.round ?? b.rounds - 1;

  /** The left side holds the first half of each round and the right side the rest. */
  const column = (round: number, side: "left" | "right") => {
    const all = of(round);
    const half = side === "left" ? all.slice(0, all.length / 2) : all.slice(all.length / 2);
    const pairs = half.length === 1 ? [half] : Array.from({ length: half.length / 2 }, (_, i) => half.slice(i * 2, i * 2 + 2));
    return (
      <div key={`${side}${round}`} className="round">
        <h3>{roundName(round, b.rounds)}</h3>
        <div className="ties">
          {pairs.map((p, i) => (
            <div key={i} className={p.length === 2 ? `pair ${side}` : "pair"}>{p.map(card)}</div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="bracket" style={{ gridTemplateColumns: `repeat(${b.rounds * 2 - 1}, minmax(9.5rem, 1fr))` }} tabIndex={0} role="region" aria-label="Bracket">
        {early.map((x) => column(x, "left"))}
        <div className="round">
          <h3>Final</h3>
          <div className="ties center">
            <Champion r={r} b={b} onSelect={onSelect} />
            {card(final)}
          </div>
        </div>
        {[...early].reverse().map((x) => column(x, "right"))}
      </div>
      <div className="rounds">
        <Champion r={r} b={b} onSelect={onSelect} />
        <div className="tabs">
          {rounds.map((x) => (
            <button key={x} aria-pressed={x === shown} onClick={() => setPicked(x)}>{roundName(x, b.rounds)}</button>
          ))}
        </div>
        {of(shown).map(card)}
      </div>
    </>
  );
}

/** How many were left after each stage, with links to the ones that went out. */
export function Funnel({ r }: { r: Run }) {
  const steps = [
    { left: included(r).length, label: "candidates", out: "" },
    { left: playable(r).length, label: "fit the scope", out: "scope" },
    { left: eligible(r).length, label: "met your must-haves", out: "limit" },
    { left: r.tournament?.finalists.length ?? 0, label: "made the bracket", out: "cut" },
  ];
  return (
    <ol className="funnel">
      {steps.map((s, i) => {
        const gone = i ? steps[i - 1]!.left - s.left : 0;
        if (i && !gone && i < 3) return null;
        return (
          <li key={s.label}>
            <strong>{s.left}</strong> {s.label}
            {gone > 0 && <a href={`#out-${s.out}`}>{gone} out</a>}
          </li>
        );
      })}
    </ol>
  );
}

export function Panel({ r, b, selected, onSelect }: { r: Run; b: BracketData | null; selected: NonNullable<Selection>; onSelect: (s: Selection) => void }) {
  const ref = useRef<HTMLElement>(null);
  const key = JSON.stringify(selected);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollTo(0, 0);
    // The page makes room for this panel, so the chosen match may need scrolling back into view.
    document.querySelector(".bracket .tie.selected")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [key]);
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onSelect(null);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onSelect]);
  const tie = "tie" in selected ? b?.ties.find((x) => isTie(selected, x)) : undefined;
  return (
    <aside className="panel" ref={ref} tabIndex={-1} aria-label="Details">
      <button className="close" onClick={() => onSelect(null)}>Close</button>
      {tie && b && <TieDetails r={r} b={b} x={tie} onSelect={onSelect} />}
      {"candidate" in selected && <CandidateDetails r={r} b={b} id={selected.candidate} onSelect={onSelect} />}
    </aside>
  );
}

function TieDetails({ r, b, x, onSelect }: { r: Run; b: BracketData; x: Tie; onSelect: (s: Selection) => void }) {
  const [a, c] = [x.a!, x.b!];
  const wins = (id: string) => standings(r.tournament!).find((s) => s.id === id)!.wins;
  const loser = x.winner === a ? c : a;
  const facts = r.dossiers[a]!.facts;
  return (
    <>
      <p className="quiet">{roundName(x.round, b.rounds)}</p>
      <h2>{x.winner ? `${nameOf(r, x.winner)} beat ${nameOf(r, loser)}` : `${nameOf(r, a)} against ${nameOf(r, c)}`}</h2>
      {x.split && <p>They won one match each. {x.winner ? `${nameOf(r, x.winner)} went through on the final standings, with ${wins(x.winner)} wins in all against ${wins(loser)}.` : "Total wins will decide it once every match is played."}</p>}
      {!x.games.length && <p>These two haven&rsquo;t played yet.</p>}
      {x.games.map((m) => (
        <div key={m.first} className="game">
          <h3>With {nameOf(r, m.first)} listed first</h3>
          <p><strong>{nameOf(r, m.winner)} won{m.margin === "narrow" ? " narrowly" : ""}.</strong> {m.reason}</p>
        </div>
      ))}
      <table>
        <thead>
          <tr>
            <td />
            {[a, c].map((id) => <th key={id} scope="col"><button className="link" onClick={() => onSelect({ candidate: id })}>{nameOf(r, id)}</button></th>)}
          </tr>
        </thead>
        <tbody>
          {facts.map((f) => (
            <tr key={f.name}>
              <th scope="row">{f.name}</th>
              {[a, c].map((id) => {
                const mine = r.dossiers[id]!.facts.find((y) => y.name === f.name);
                return <td key={id}>{!mine || mine.status === "missing" ? <span className="missing">Not found</span> : <>{mine.value}{mine.status === "conflicting" && <span className="conflicting"> (sources disagree)</span>}</>}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function CandidateDetails({ r, b, id, onSelect }: { r: Run; b: BracketData | null; id: string; onSelect: (s: Selection) => void }) {
  const c = r.candidates.find((x) => x.id === id)!;
  const path = b?.ties.filter((x) => !x.bye && x.winner && (x.a === id || x.b === id)) ?? [];
  return (
    <>
      <h2>{c.name}</h2>
      <p>{outcome(r, c, b).note}.</p>
      {b && path.length > 0 && (
        <ul>
          {path.map((x) => (
            <li key={x.round}>
              {roundName(x.round, b.rounds)}:{" "}
              <button className="link" onClick={() => onSelect({ tie: [x.round, x.slot] })}>
                {x.winner === id ? "beat" : "lost to"} {nameOf(r, x.a === id ? x.b! : x.a!)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {failedLimits(r, id).map((f) => <p key={f.limit} className="missing">Fails &ldquo;{f.limit}&rdquo;: {f.reason}</p>)}
      {r.dossiers[id] && <Dossier d={r.dossiers[id]} />}
    </>
  );
}
