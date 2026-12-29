import { notFound } from "next/navigation";
import { connection } from "next/server";
import { loadSession, runningLabel, toView } from "../../../session.ts";
import { Scope } from "./scope.tsx";

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const s = loadSession(id);
  if (!s) notFound();
  return <Scope key={id} initial={toView(s)} running={runningLabel(id)} />;
}
