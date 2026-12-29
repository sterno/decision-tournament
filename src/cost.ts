/** Cost estimates. No API calls: everything here is arithmetic on measured usage and list prices. */

/** USD per million tokens. Source: platform.claude.com/docs/en/about-claude/pricing, read 2026-12-28. */
export const PRICES = {
  "claude-opus-5-6": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  // Prompts over 100K tokens cost 5x this; costOf applies that.
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
} as const;
export type Model = keyof typeof PRICES;
export const SEARCH_USD = 0.01;

export interface Tokens {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  searches: number;
}

export function costOf(model: Model, t: Tokens): number {
  const p = PRICES[model];
  // Only the last steps of a search loop may be over the line, so this errs on the high side.
  const long = model === "claude-haiku-5-5" && t.input + t.cacheWrite > 100_000 ? 5 : 1;
  const tokens = (t.input * p.input + t.output * p.output + t.cacheWrite * p.cacheWrite + t.cacheRead * p.cacheRead) / 1e6;
  return tokens * long + t.searches * SEARCH_USD;
}

export type Quality = "budget" | "strong";
export type Depth = "quick" | "standard" | "deep";
export const DOSSIER_MODEL: Record<Quality, Model> = { budget: "claude-haiku-5-5", strong: "claude-sonnet-5-6" };
export const DEPTH_SEARCHES: Record<Depth, number> = { quick: 2, standard: 5, deep: 10 };

/**
 * Average usage per dossier across 180 resorts researched with Claude's web search and Haiku 5.5
 * (AllInclusiveTourney data/enrich-pacific.log). Other depths scale the research part by searches.
 */
const MEASURED = {
  searches: 857 / 180,
  research: { input: 17, output: 18_239, cacheWrite: 53_917, cacheRead: 175_900 },
  structure: { input: 7_400, output: 7_778, cacheWrite: 122, cacheRead: 3_933 },
};

export function dossierCost(quality: Quality, depth: Depth): number {
  const model = DOSSIER_MODEL[quality];
  const searches = DEPTH_SEARCHES[depth];
  const k = searches / MEASURED.searches;
  const r = MEASURED.research;
  const research = { input: r.input * k, output: r.output * k, cacheWrite: r.cacheWrite * k, cacheRead: r.cacheRead * k, searches };
  return costOf(model, research) + costOf(model, { ...MEASURED.structure, searches: 0 });
}

/** Cost of judging `n` researched candidates: must-haves, rankings, then every pair of finalists in both orders. */
export function judgeCost(n: number, limits: number): number {
  const call = (input: number, output: number) => costOf(TOURNAMENT_MODEL, { input, output, cacheWrite: 0, cacheRead: 0, searches: 0 });
  if (n < 2) return 0;
  const checks = limits ? call(n * DOSSIER_TOKENS, n * limits * 60) : 0;
  const ranking = n > FINALISTS ? 3 * call(n * DOSSIER_TOKENS, 2000 + n * 10) : 0;
  const m = Math.min(n, FINALISTS);
  return checks + ranking + m * (m - 1) * call(2 * DOSSIER_TOKENS + 700, 300) + call(6 * DOSSIER_TOKENS, 1500);
}

export interface Breakdown {
  discovery: number;
  dossiers: number;
  tournament: number;
  total: number;
}

/** Ranks the field and judges the finals. Opus gave nearly the same rankings at twice the price in our tests. */
export const TOURNAMENT_MODEL: Model = "claude-sonnet-5-6";
const FINALISTS = 12;
/** Measured on a real 11-candidate run: judging it cost $0.35, and this formula gives $0.34. */
const DOSSIER_TOKENS = 650;

/** One round of searching for names cost about $0.22 on the same run. Most fields need a round per 60 names and one more to check. */
export const DISCOVERY_ROUND_USD = 0.22;
export const discoveryCost = (n: number) => (n > 0 ? (Math.ceil(n / 60) + 1) * DISCOVERY_ROUND_USD : 0);

/** Cost of going from `count` candidates to a champion. */
export function runCost(count: number, quality: Quality, depth: Depth): Breakdown {
  const n = Math.max(0, Math.round(count));
  const discovery = discoveryCost(n);
  const dossiers = n * dossierCost(quality, depth);
  const tournament = judgeCost(n, 0);
  return { discovery, dossiers, tournament, total: discovery + dossiers + tournament };
}

export function usd(n: number): string {
  if (n < 20) return `$${n.toFixed(n < 10 ? 2 : 0)}`;
  const step = n < 100 ? 5 : n < 1000 ? 10 : 100;
  return `$${(Math.round(n / step) * step).toLocaleString("en-US")}`;
}
export function usdRange(low: number, high: number): string {
  const [a, b] = [usd(low), usd(high)];
  return a === b ? `~${a}` : `${a} to ${b}`;
}
