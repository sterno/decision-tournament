import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { loadSession } from "../../../../session.ts";
import { getRun } from "../../../run-actions.ts";
import { Tournament } from "./tournament.tsx";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  if (!loadSession(id)) notFound();
  const view = await getRun(id);
  if (!view) redirect(`/s/${id}`);
  return <Tournament key={id} initial={view} />;
}
