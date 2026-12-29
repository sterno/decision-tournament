/** Reads what a workflow's agents really searched and used, from the transcripts Claude Code keeps for each run. */
import fs from "node:fs";
import path from "node:path";
import { costOf, PRICES, type Model } from "../../src/cost.ts";

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}
interface Block {
  type?: string;
  id?: string;
  name?: string;
  tool_use_id?: string;
  content?: unknown;
  text?: string;
}
interface Line {
  message?: { id?: string; role?: string; model?: string; usage?: Usage; content?: string | Block[] };
  toolUseResult?: unknown;
}
export interface AgentLog {
  /** The task it was given. */
  prompt: string;
  /** Links its searches returned. */
  urls: string[];
  searches: number;
  tokens: number;
  /** What this would have cost on the API, for comparing with the web app. A plan isn't billed this. */
  usd: number;
}

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((b: Block) => b.text ?? textOf(b.content)).join("\n") : "";

/** A search result lists its links as JSON after "Links:". The summary under it is written by a model, so links there don't count. */
export function linksIn(result: string): string[] {
  return result.split("\n").flatMap((line) => {
    if (!line.startsWith("Links: ")) return [];
    try {
      const list: unknown = JSON.parse(line.slice(7));
      return Array.isArray(list) ? list.flatMap((x: { url?: unknown }) => (typeof x?.url === "string" ? x.url : [])) : [];
    } catch {
      return [];
    }
  });
}

export function parseLog(jsonl: string): AgentLog {
  const searchIds = new Set<string>();
  const urls = new Set<string>();
  const usage = new Map<string, { model: string; u: Usage }>();
  let prompt = "";
  let started = false;
  for (const raw of jsonl.split("\n")) {
    if (!raw.trim()) continue;
    let line: Line;
    try {
      line = JSON.parse(raw) as Line;
    } catch {
      continue; // The last line can be cut short if the run is still being written.
    }
    const m = line.message;
    if (!m) continue;
    // The task can come after other messages, such as project instructions, so keep everything sent before the agent's first reply.
    if (m.role === "assistant") started = true;
    if (m.role === "user" && !started) prompt += `${textOf(m.content)}\n`;
    if (m.id && m.usage) usage.set(m.id, { model: m.model ?? "", u: m.usage });
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type === "tool_use" && b.name === "WebSearch" && b.id) searchIds.add(b.id);
      if (b.type === "tool_result" && b.tool_use_id && searchIds.has(b.tool_use_id)) for (const u of linksIn(textOf(b.content))) urls.add(u);
    }
  }
  let tokens = 0;
  let usd = searchIds.size * 0.01;
  for (const { model, u } of usage.values()) {
    const t = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, searches: 0 };
    tokens += t.input + t.output + t.cacheWrite + t.cacheRead;
    if (model in PRICES) usd += costOf(model as Model, t);
  }
  return { prompt, urls: [...urls], searches: searchIds.size, tokens, usd };
}

export function readLogs(dir: string): AgentLog[] {
  return fs
    .readdirSync(dir)
    .filter((f) => /^agent-.*\.jsonl$/.test(f))
    .map((f) => parseLog(fs.readFileSync(path.join(dir, f), "utf8")));
}
