/** Grades data quality from what test searches actually returned, not from the model's opinion of itself. */
import type { Probe, Sizing } from "./schemas.ts";

type Prominence = Sizing["samples"][number]["prominence"];
export interface SampleResult {
  name: string;
  prominence: Prominence;
  /** Null if the research call failed; failed samples are never counted as evidence either way. */
  probe: Probe | null;
  /** Every URL the searches returned. */
  seenUrls: string[];
  error?: string;
}
export type Grade = "good" | "usable" | "poor" | "unknown";
export interface QualityReport {
  grade: Grade;
  reason: string;
  /** Share of essential facts backed by a real source, averaged over samples (0 to 1). */
  coverage: number;
  samples: { name: string; prominence: Prominence; /** Essential facts found; contradictory ones count as half. */ found: number; essential: number; identified: boolean; note: string }[];
  /** Facts missing or contradictory for at least half the samples: the tournament could not judge on these. */
  weakFacts: string[];
  staleFacts: string[];
  /** Claims dropped because their source never appeared in the search results. */
  unsupported: number;
}

export function normalizeUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "")).toLowerCase();
  } catch {
    return null;
  }
}
/** True if at least one cited URL really came back from a search. */
export function isSupported(cited: string[], seen: string[]): boolean {
  const known = new Set(seen.map(normalizeUrl));
  return cited.some((c) => {
    const n = normalizeUrl(c);
    return n !== null && known.has(n);
  });
}

/** A real range (such as price by seller) is usable. Contradictory sources are worth half. */
const CREDIT = { found: 1, range: 1, conflicting: 0.5, missing: 0 } as const;

const key = (s: string) => s.trim().toLowerCase();

export function gradeQuality(facts: Sizing["keyFacts"], results: SampleResult[]): QualityReport {
  const essentials = facts.filter((f) => f.essential);
  const judged = essentials.length ? essentials : facts;
  const ok = results.filter((r): r is SampleResult & { probe: Probe } => r.probe !== null);
  let unsupported = 0;
  const missing = new Map<string, number>();
  const stale = new Map<string, number>();

  const samples = ok.map((r) => {
    const credit = new Map<string, number>();
    for (const f of facts) {
      const got = r.probe.facts.find((x) => key(x.name) === key(f.name));
      const claimed = r.probe.identified && got !== undefined && got.status !== "missing";
      const backed = claimed && isSupported(got.sourceUrls, r.seenUrls);
      if (claimed && !backed) unsupported++;
      if (backed) {
        credit.set(key(f.name), CREDIT[got.status]);
        if (got.stale) stale.set(f.name, (stale.get(f.name) ?? 0) + 1);
      }
      if (!backed || got.status === "conflicting") missing.set(f.name, (missing.get(f.name) ?? 0) + 1);
    }
    return {
      name: r.name,
      prominence: r.prominence,
      identified: r.probe.identified,
      essential: judged.length,
      found: judged.reduce((t, f) => t + (credit.get(key(f.name)) ?? 0), 0),
      note: r.probe.note,
    };
  });

  const atLeastHalf = (m: Map<string, number>) => [...m].filter(([, n]) => n * 2 >= ok.length).map(([name]) => name);
  const share = (s: (typeof samples)[number]) => (s.essential ? s.found / s.essential : 0);
  const coverage = samples.length ? samples.reduce((t, s) => t + share(s), 0) / samples.length : 0;
  const base = { coverage, samples, weakFacts: atLeastHalf(missing), staleFacts: atLeastHalf(stale), unsupported };

  if (!judged.length || ok.length < 2) return { ...base, grade: "unknown", reason: "Too few test searches finished to tell." };
  // The least-known sample matters most: a big field is mostly made of candidates like it.
  const worst = Math.min(...samples.map(share));
  const pct = `${Math.round(coverage * 100)}% of essential facts were found with a source`;
  if (coverage >= 0.8 && worst >= 0.6) return { ...base, grade: "good", reason: `${pct}, including for lesser-known candidates.` };
  if (coverage >= 0.6 && worst >= 0.35) return { ...base, grade: "usable", reason: `${pct}, with gaps for some candidates.` };
  if (coverage >= 0.6) return { ...base, grade: "poor", reason: `${pct} overall, but only ${Math.round(worst * 100)}% for the least-known candidate, so many dossiers would be mostly gaps.` };
  return { ...base, grade: "poor", reason: `Only ${pct}, so dossiers would be mostly gaps.` };
}
