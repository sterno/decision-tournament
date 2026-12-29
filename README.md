# Decision Tournament

Make a big decision by researching every real option, then running a tournament to pick a winner. It works for anything with a list of candidates: cars, resorts, laptops, schools.

1. **Size the field.** You say what you're deciding. It searches the web to see how many options there are and suggests ways to narrow them down.
2. **Agree on the list.** You see the candidates by name, and you can add or remove some.
3. **Research five first.** You see how good the information is, and what it uses, before going further.
4. **Research the rest and judge.** Every finalist meets every other finalist twice, and you get a winner, a bracket and the reasons.

There are two ways to use it:

| | Claude Code plugin (recommended) | Web app |
|---|---|---|
| **Pays with** | Your paid Claude plan | Your own Claude API credits |
| **You need** | Claude Code and Node 20 or later | Node 20.9 or later and a Claude Console account |
| **You work in** | A Claude Code conversation | A page in your browser |
| **You get** | A results page saved as a file | The same results in the app |

## Know the costs first

**This can use a lot of your Claude plan or API credits, quickly.** Every candidate gets its own AI agent, which runs up to 9 web searches at the standard setting. More agents then compare the results. A big list can mean hundreds of agents.

At API prices, you pay for two things: the **tokens** the agents read and write, and **each web search**. For big lists, the searches can cost more than the tokens.

| Candidates | Agents, up to | Tokens | Web searches | Total |
|---|---|---|---|---|
| 14 (one run) | 42 | $1.70 | $1.20 | about $3 |
| 68 (one run) | 100 | $5 | $6 | about $11 |
| 200, the most allowed (an estimate, never tested) | 243 | $13 | $17 | roughly $30 |

**These figures use Anthropic's API prices from December 2026**, when web searches cost $10 per 1,000. Prices change, so check [current pricing](https://platform.claude.com/docs/en/about-claude/pricing) before a big run.

They're for the plugin, and leave out the conversation that guides you through it. Your own runs could cost more, depending on the topic and how much there is to read.

- **On a Claude plan**, a run counts against your usage limits and can use up a large share of them. If you have paid extra usage turned on, it can go past your plan and cost real money.
- **With an API key**, you pay for all of it, tokens and searches.

Both versions try to warn you. They show how many candidates there are, research only five at first, report what that used, and ask before doing the rest. But the warnings are estimates, and **the plugin has no spending limit** that stops a run partway. The web app has limits, but can go slightly over them.

To keep it small, narrow the list before you say go. Try 10 to 20 candidates the first time. You can stop a plugin run that's in progress from `/workflows`.

## Use the plugin

In a terminal:

```bash
claude plugin marketplace add sterno/decision-tournament
```

```bash
claude plugin install decision-tournament@decision-tournament
```

This also installs it for the Code tab of the Claude desktop app on the same computer. Then start a new Claude Code session and type:

```
/decision-tournament:decide I want to buy a new EV
```

- **Pro plans:** first turn on **Dynamic workflows** in `/config`. The plugin uses them to run its research.
- **Billing:** run `/status` in a terminal session first. If it shows API billing instead of your Claude plan, run `/login`, or the run will be charged to that API account.
- **Your results** are saved in a new folder where you started Claude Code. Open `result.html` to see the winner and the bracket.
- **Changing your mind:** you can add candidates after a decision has started. Finished research is kept, and any tournament is played again with everyone in it.
- **Updates:** run `claude plugin update decision-tournament@decision-tournament`.

## Use the web app

```bash
git clone https://github.com/sterno/decision-tournament.git
cd decision-tournament
npm install
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm run dev      # then open http://localhost:3000
```

The app only listens on your computer: anyone who can open it can spend your API credits. Scoping stops starting new searches at $5 unless you change its limit at the top of the page. A tournament has its own spending, and each big step stops at the amount you approve for it. Money is set aside for calls in progress, but an unusually expensive one can still go slightly over.

Every result is saved in `sessions/` as it arrives, so you can stop at any time and continue later. Tournaments are in `sessions/runs/`. Starting over or judging again keeps the earlier version there as a `.old` file.

There's also a command-line version of the scoping step that shares the same sessions:

```bash
npm run scope -- "Which board game should we buy for family game night?"
```

- `--filter "under $40"` starts with a filter (repeatable).
- `--once` prints one round and exits.
- `--max-spend 5` stops new searches once the session has spent this many dollars. A search already running can go slightly over.

Type `help` inside the loop for commands.

## How it decides

For the reasoning behind this, with diagrams and the limits of the approach, see [METHODOLOGY.md](METHODOLOGY.md).

Both versions share the same judging rules. A field can have up to 200 candidates.

- **Field size** comes from searching the web. In the web app, without a source that really appeared in the search results, it is labeled a guess.
- **Cost** (web app) is arithmetic in `src/cost.ts`. Estimates start from 180 resorts researched with Claude's web search and one real 11-candidate tournament. After the pilot, dossier estimates use what this run's dossiers really cost.
- **Dossiers** are written by Haiku. The web app can also use Sonnet for them. Code drops any claim whose source didn't appear in the search results.
- **Must-haves** are checked by Sonnet against the dossiers, and code drops clear failures. If a dossier doesn't settle it, the candidate stays in. In the web app you can let a dropped one play anyway.
- **Ranking** happens when more than 12 candidates remain: Sonnet ranks them all three times in different orders, and the best 12 on average reach the final.
- **The final** is a round robin judged by Sonnet. Every pair meets twice, once in each order, so listing order can't decide it. The result says when it's too close to call.
- **The bracket** is a view of the final's matches as a seeded knockout, so it costs nothing extra. If a pair won one match each, total wins across the final decide who goes through. Total wins also decide the winner, and the page says so if the bracket ends differently.
- **Data quality** (web app) researches four real candidates, from prominent to obscure, and counts which essential facts come back with a source. Code sets the grade in `src/quality.ts`. "Poor" blocks locking unless you type `lock anyway`.

## Work on the code

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

The plugin is in `plugin/`. Run `npm run build:plugin` after changing `plugin/src/` or the web app code it shares, and commit the rebuilt `plugin/scripts/`.

To run the plugin from your copy of the code, run `claude plugin marketplace add "$PWD"` in place of the first install command. It's read from that folder, so keep the folder where it is. New sessions pick up changes.

## License

[MIT](LICENSE). The plugin also includes code and a font from others, under the licenses in `plugin/scripts/`.
