import Link from "next/link";
import { connection } from "next/server";
import { usd } from "../cost.ts";
import { listSessions } from "../session.ts";
import { create } from "./actions.ts";
import { StartButton } from "./start-button.tsx";

export default async function Home() {
  await connection();
  const sessions = listSessions();
  return (
    <main className="home">
      <h1>What are you trying to decide?</h1>
      <form action={create} className="ask">
        <label htmlFor="decision">Say it the way you&rsquo;d say it to a friend. You can narrow it down next.</label>
        <div className="ask-row">
          <input id="decision" name="decision" required maxLength={500} autoComplete="off" autoFocus placeholder="Which board game should we buy for family game night?" />
          <StartButton />
        </div>
        <p className="quiet">Sizing the field and testing the data usually costs $0.20 to $0.30. Nothing bigger runs without you.</p>
      </form>
      {sessions.length > 0 && (
        <section>
          <h2>Earlier decisions</h2>
          <ul className="past">
            {sessions.map((s) => {
              const count = s.rounds.at(-1)?.sizing.count.likely;
              return (
                <li key={s.id}>
                  <Link href={`/s/${s.id}`} prefetch={false}>
                    {s.decision}
                  </Link>
                  <span className="quiet">
                    {count === undefined ? "Not sized yet" : `About ${count.toLocaleString("en-US")} candidates`}
                    {s.locked ? ", locked" : ""}. Spent {usd(s.spentUsd)}.
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </main>
  );
}
