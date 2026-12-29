"use server";

import { redirect } from "next/navigation";
import type { Depth, Quality } from "../cost.ts";
import * as session from "../session.ts";

const MAX_TEXT = 500;
function text(value: unknown): string {
  const t = typeof value === "string" ? value.trim() : "";
  if (!t || t.length > MAX_TEXT) throw new Error(`Enter between 1 and ${MAX_TEXT} characters.`);
  return t;
}

export async function create(form: FormData): Promise<void> {
  const s = session.createSession(text(form.get("decision")));
  redirect(`/s/${s.id}`);
}

const view = async (work: Promise<session.Session>) => session.toView(await work);

export const start = async (id: string) => view(session.start(id));
export async function addFilters(id: string, filters: string[]) {
  if (!Array.isArray(filters) || !filters.length || filters.length > 10) throw new Error("Choose between 1 and 10 filters.");
  return view(session.addFilters(id, filters.map(text)));
}
export const testData = async (id: string) => view(session.testData(id));
export const undo = async (id: string) => view(session.undo(id));
export const lock = async (id: string, override: boolean) => view(session.lock(id, override === true));
export const setLimit = async (id: string, limitUsd: number) => view(session.setLimit(id, limitUsd));
export const toggleSaved = async (id: string, wish: string) => view(session.toggleSaved(id, text(wish)));
export async function setOptions(id: string, options: { depth?: Depth; quality?: Quality }) {
  const { depth, quality } = options;
  if (depth && !["quick", "standard", "deep"].includes(depth)) throw new Error("Unknown depth.");
  if (quality && !["budget", "strong"].includes(quality)) throw new Error("Unknown model.");
  return view(session.setOptions(id, { ...(depth && { depth }), ...(quality && { quality }) }));
}
/** Pick a step back up after a page reload. */
export async function resume(id: string) {
  const s = await session.waitFor(id);
  if (!s) throw new Error("That session doesn't exist.");
  return session.toView(s);
}
