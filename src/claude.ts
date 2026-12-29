import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { costOf, type Model } from "./cost.ts";

/** One shared client: separate clients race each other to refresh the same sign-in. */
let client: Anthropic | undefined;
const claude = () => (client ??= new Anthropic({ maxRetries: 4 }));

export interface SearchResult<T> {
  data: T;
  /** URLs the searches really returned, for checking what the model cites. */
  urls: string[];
  usd: number;
  searches: number;
}
/** Carries what was spent before the failure, so session totals stay honest. */
export class SearchError extends Error {
  readonly usd: number;
  /** False when trying again can't help, such as when signed out. */
  readonly retry: boolean;
  constructor(message: string, usd: number, retry = true) {
    super(message);
    this.usd = usd;
    this.retry = retry;
  }
}

const MAX_RESUMES = 5;

function collectUrls(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) for (const v of value) collectUrls(v, into);
  else if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if ((o.type === "web_search_result" || o.type === "web_fetch_result") && typeof o.url === "string") into.add(o.url);
    else if ("content" in o) collectUrls(o.content, into);
  }
}

/** Ask Claude for an answer in the shape of `schema`, searching the web first unless `maxSearches` is 0. */
export async function searchFor<S extends z.ZodType>(opts: {
  model: Model;
  effort: "low" | "medium";
  system: string;
  prompt: string;
  schema: S;
  maxSearches: number;
}): Promise<SearchResult<z.infer<S>>> {
  const { type, schema } = betaZodOutputFormat(opts.schema);
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: opts.prompt }];
  const urls = new Set<string>();
  let usd = 0;
  let searches = 0;
  let container: string | undefined;

  for (let i = 0; i <= MAX_RESUMES; i++) {
    let res: Anthropic.Beta.BetaMessage;
    try {
      res = await claude()
        .beta.messages.stream({
          model: opts.model,
          max_tokens: 32_000,
          system: opts.system,
          messages,
          output_config: { effort: opts.effort, format: { type, schema } },
          // Direct calls put every result in the response, so citations can be checked against them.
          // Caching pays off only when a search loop re-reads its own results.
          ...(opts.maxSearches
            ? { cache_control: { type: "ephemeral" as const }, tools: [{ type: "web_search_20260318" as const, name: "web_search" as const, max_uses: opts.maxSearches, allowed_callers: ["direct" as const] }] }
            : {}),
          ...(container ? { container } : {}),
          // Haiku has no server-side fallback.
          ...(opts.model === "claude-haiku-5-5" ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        })
        .finalMessage();
    } catch (e) {
      throw new SearchError(describeError(e), usd, !(e instanceof Anthropic.APIError || isSignInProblem(e)));
    }
    const u = res.usage;
    const n = u.server_tool_use?.web_search_requests ?? 0;
    searches += n;
    usd += costOf(opts.model, {
      input: u.input_tokens,
      output: u.output_tokens,
      cacheWrite: u.cache_creation_input_tokens ?? 0,
      cacheRead: u.cache_read_input_tokens ?? 0,
      searches: n,
    });
    collectUrls(res.content, urls);
    container = res.container?.id ?? container;

    if (res.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
      continue;
    }
    if (res.stop_reason !== "end_turn") throw new SearchError(`Claude stopped early (${res.stop_reason}).`, usd);
    const text = res.content.findLast((b) => b.type === "text")?.text ?? "";
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new SearchError("Claude's answer was not valid JSON.", usd);
    }
    const parsed = opts.schema.safeParse(json);
    if (!parsed.success) throw new SearchError("Claude's answer did not have the expected fields.", usd);
    return { data: parsed.data, urls: [...urls], usd, searches };
  }
  throw new SearchError("The search was still running after several resumes.", usd);
}

const isSignInProblem = (e: unknown) => e instanceof Anthropic.AuthenticationError || (e instanceof Error && /invalid_grant|OAuth|credential/i.test(e.message));

function describeError(e: unknown): string {
  if (isSignInProblem(e))
    return "Not signed in to the Claude API. Run `ant auth login` or set ANTHROPIC_API_KEY.";
  if (e instanceof Anthropic.RateLimitError) return "Rate limited by the Claude API. Wait a minute and try again.";
  if (e instanceof Anthropic.APIError) return `Claude API error ${e.status ?? ""}: ${e.message}`;
  return e instanceof Error ? e.message : String(e);
}
