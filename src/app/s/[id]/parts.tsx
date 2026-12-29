"use client";
import { useEffect, useState } from "react";
import type { Dossier as DossierData, Fact } from "../../../run-model.ts";

const STATUS = { found: "Found", range: "Varies", conflicting: "Sources disagree", missing: "Not found" };
const host = (url: string) => new URL(url).hostname.replace(/^www\./, "");

export function Sources({ urls }: { urls: string[] }) {
  if (!urls.length) return null;
  return (
    <span className="sources">
      {[...new Set(urls)].map((u) => (
        <a key={u} href={u} target="_blank" rel="noreferrer">
          {host(u)}
        </a>
      ))}
    </span>
  );
}

export function Facts({ facts }: { facts: Fact[] }) {
  return (
    <dl>
      {facts.map((f) => (
        <div key={f.name}>
          <dt>{f.name}</dt>
          <dd>
            <strong className={f.status}>
              {STATUS[f.status]}
              {f.stale && f.status !== "missing" ? ", may be out of date" : ""}
              {f.basis === "one" ? ", one person's account" : ""}
            </strong>
            {f.status !== "missing" && ` ${f.value}`}
            <Sources urls={f.urls} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Seconds() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return <>{seconds}s</>;
}

export function Dossier({ d }: { d: DossierData }) {
  return (
    <>
      <p>{d.summary}</p>
      {d.scopeNote && <p>Scope: {d.scopeNote}</p>}
      <Facts facts={d.facts} />
      {([["Praised for", d.pros], ["Criticized for", d.cons]] as const).map(([title, points]) =>
        points.length ? (
          <div key={title}>
            <h3>{title}</h3>
            <ul>
              {points.map((p) => (
                <li key={p.text}>
                  {p.text}
                  {p.basis === "one" && <span className="quiet"> (one person&apos;s account)</span>} <Sources urls={p.urls} />
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      <p className="quiet">{d.note}</p>
    </>
  );
}
