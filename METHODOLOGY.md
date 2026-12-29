# How Decision Tournament works, and why

Decision Tournament helps with choices that have many real options, such as which car, resort or laptop to pick. It researches every option the same way, then compares the best ones head to head.

**The result is only as good as what a web search can find.** If the information is thin, outdated or slanted, the winner will be too. [Garbage in, garbage out](#garbage-in-garbage-out) explains why, and what to watch for.

This page describes the Claude Code plugin. The web app follows the same method and judging rules, with a few differences [listed below](#how-the-web-app-differs).

## The problem it tries to solve

You can ask an AI "which electric car should I buy?" and get a sensible answer in seconds. But it's hard to tell:

- **What it considered.** It may have weighed five options or fifty, and it rarely says what it skipped.
- **Where the facts came from.** Some may come from memory, which can be out of date.
- **Whether the options got equal attention.** Famous ones are easier to say a lot about.
- **How close it was.** A confident answer sounds the same whether the choice was easy or a coin flip.

Decision Tournament makes each of those visible.

## The flow

```mermaid
flowchart LR
    subgraph S1["1. Set up"]
        direction TB
        A["Describe the decision"] --> B["Size the field"]
        B --> C["Narrow it down"]
        C --> D{{"You approve the list"}}
    end
    subgraph S2["2. Research"]
        direction TB
        E["Research 5 candidates"] --> F{{"You decide whether to go on"}}
        F --> G["Research the rest"]
    end
    subgraph S3["3. Tournament"]
        direction TB
        H["Drop must-have failures"] --> I["Rank 3 times, keep 12"]
        I --> J["Every pair meets twice"]
        J --> K["Winner and reasons"]
    end
    S1 --> S2 --> S3
```

The two six-sided boxes are your decisions. The list matters because a missing candidate can't win. The five-candidate pilot matters because it shows what the information and the cost are really like before most of the money is spent.

## Who does what

The work is split between ordinary code and many short-lived AI agents. The code decides who goes through and who won. The agents do the reading and judging, each with a narrow job and only the information it needs.

```mermaid
flowchart TD
    W[("Web search")] --> R1["Agent researches candidate 1"]
    W --> R2["Agent researches candidate 2"]
    W --> R3["Agent researches candidate N"]
    R1 --> C1["Code checks the links"]
    R2 --> C1
    R3 --> C1
    C1 --> D[("One dossier per candidate")]
    D --> M["Agents check must-haves"]
    M --> C2["Code drops clear failures"]
    C2 --> K1["Ranking agent 1"]
    C2 --> K2["Ranking agent 2"]
    C2 --> K3["Ranking agent 3"]
    K1 --> C3["Code averages them and picks 12 finalists"]
    K2 --> C3
    K3 --> C3
    C3 --> H["22 agents judge 132 matches"]
    H --> C4["Code counts the wins"]
    C4 --> V["Agent writes up the result"]
    classDef code fill:#0b4f8a,color:#ffffff,stroke:#0b4f8a
    class C1,C2,C3,C4 code
```

Blue boxes are code, the other boxes are AI agents, and cylinders are information.

| Step | Agents | Model | What each one gets |
|---|---|---|---|
| Research | 1 per candidate | Haiku | One candidate, the facts to find, and web search |
| Must-haves | 1 per 12 candidates, if you set any | Sonnet | Those dossiers and your must-haves |
| Rankings | 3, if more than 12 candidates remain | Sonnet | Every remaining dossier, in a different random order each time |
| Matches | 22 for 12 finalists | Sonnet | 6 matches, with no candidate appearing twice |
| Write-up | 1 | Sonnet | The top five and the winner's matches |

A 68-candidate decision can use up to 100 agents. The [README](README.md#know-the-costs-first) covers what that costs. Your own Claude Code conversation sizes the field, builds the list and explains the result, using whichever model you've chosen.

## Why it works this way

**One researcher per candidate.** Each agent looks for the same facts, with the same limit on searches, and sees no other candidates. That gives lesser-known options a fair chance and keeps details from being mixed up. Researchers are told to look for criticism as hard as for praise, and not to recommend anything.

**"Not found" is a proper answer.** Agents are told never to fill a gap from memory or from what's typical. Judges are told that "not found" means unknown, not bad.

**Every claim needs a link that really came up.** Code compares the links each agent cites with the results of that agent's own searches, and drops any claim without a match.

```mermaid
flowchart LR
    A["Claim with a link"] --> B{{"Was the link in this agent's own search results?"}}
    B -->|"Yes"| C["Keep the claim"]
    B -->|"No"| D["Drop the claim"]
```

This catches invented links. It doesn't prove that the page says what the agent claims, or that the page is right.

**Must-haves only remove clear failures.** If the research doesn't settle it, the candidate stays in.

**Three rankings instead of one.** AI models can be swayed by the order of a list. Ranking the field three times in different random orders and averaging the results softens that.

**Head-to-head matches for the final.** Choosing between two options is a simpler question than ordering dozens, and each match leaves a reason you can read. Every pair meets twice with the order swapped, so being listed first can't decide it. For 12 finalists that's 132 matches.

**Total wins decide the winner, not the bracket.** In a knockout, a strong option can go out early just because it met the eventual winner. Here everyone plays everyone. The bracket is a view of those same matches, and the page says so if it ends differently.

**Close calls are reported.** If the top two are nearly level, the result says so.

## Why we think it has value

**It researches each option, not only the category.** Ask an AI once which car to buy and it has dozens of cars to cover in one answer. We expect it to lean on "best of" lists and other roundups, which have already decided which cars to include and what matters about them. It's unlikely to look into each car separately.

Decision Tournament spreads that work across many agents. Each one spends all its searches on a single option, looking for the facts you care about. We believe that makes it a better way to handle a long list.  It will still see those top 10 lists, but it will also more likely see targeted reviews of a vehicle.

In our 68-car test, the research cited 1,267 different pages, about 19 per car. 99% of those pages were cited for only one car.

It has other benefits too:

- **It gives you a good shortlist.** The winner is one answer. Much of the value is in the finalists: a handful of well-researched options, with their trade-offs, for you to apply your own judgment to.
- **It widens the search.** You may find a good option you'd never have thought to ask about.
- **You can check it.** You see the full list, what was left out and why, the links behind the research, and the reason for each match.
- **It shows what isn't known.** Gaps are listed instead of being smoothed over.
- **It fits you.** Your priorities are used in every ranking and match, unlike a general "best of" list.

### What we haven't shown

**We haven't tested whether this leads to better decisions** than asking a good AI model once. More research isn't automatically better research, and a trusted expert who has compared the options in person may well beat both.

Roundups still play a part here, too. They're often how the list of candidates gets built, which is why it's worth checking that list yourself.

### What our tests suggest

These come from a handful of runs, about electric cars and family board games:

- **Results are fairly repeatable, but close calls aren't.** We judged the same 68-car research twice. 123 of the 132 matches had the same winner, but the top two cars swapped places. Treat a narrow win as a tie.
- **The finalists held up better than their order.** We researched the 68 cars twice from scratch. Each time, 21 cars were left after the must-haves, and 11 of the 12 finalists were the same. But when the same two cars met in both finals, the winner differed about 4 times in 10.
- **The research matters more than the matches.** The car ranked first before the final went on to win in three of four judgings, and tied for the most wins in the other. The matches mostly showed how close it was.
- **There are always gaps.** About three quarters of the facts were found with a source (629 of 816).
- **One striking claim could carry a winner.** In a board game run, one reviewer's "over 50 plays" was cited in 18 of the winner's 21 wins, and in 18 of 20 when we judged it again. We now label claims that rest on one person and tell the judges not to let them decide. We researched the same 12 finalists again and judged them twice: no match cited a play count, and that game fell from first to mid-table. One criticism can still come up in match after match.
- **That change isn't a clear win everywhere.** Judging the same car research twice gave the same match winner 123 and 122 times out of 132 under the old rules, and 112 and 114 under the new ones. We kept it because it stops one person's story from deciding, not because it makes results steadier.
- **Sonnet researches better than Haiku, but we kept Haiku.** On the same 12 board games, Sonnet left fewer gaps and overstated less: 3% of the claims we checked, against 13%. The same game came first with either one, though it tied for first in one Haiku run. Sonnet's tokens cost about 15 times as much for that step, which we didn't think was worth it.

## Garbage in, garbage out

Everything after the research step depends on what the web searches returned. The judges never look anything up. They can weigh the evidence carefully and still be wrong because the evidence was.

### How search and SEO can skew it

SEO (search engine optimization) is the work sites do to appear higher in search results. A high position shows that a page is good at ranking, not that it's accurate or fair. That affects a tournament in several ways:

- **Who gets in.** Options that rank poorly in search may never make the list.
- **Whose view is heard.** Results often include sellers' own pages, "top 10" lists that earn a commission, and low-effort pages written to attract clicks.
- **False agreement.** Several sites repeating one press release can look like several independent sources.
- **Uneven detail.** Well-marketed options tend to have more written about them. Judges are told that "not found" isn't a fault, but a fuller dossier can still make a stronger case.
- **Old information.** Prices, ownership and stock change faster than pages do.
- **Reviews.** Star ratings can be faked or based on very few people.

The agents also work from search results, which are often summaries. They don't open and read each full page, so details and context can be lost.

### Where it tends to work

| Usually a better fit | Usually a weaker fit |
|---|---|
| Products with published specs and professional reviews | Local businesses and individual people |
| Options that many people have written about independently | New, niche or rarely reviewed options |
| Facts that stay true for months | Prices, stock and availability that change daily |

In one test on local car dealers, the first five averaged 62% of the key facts, and one dealer had only 30%. Much of it was old or came from a handful of reviews, so we stopped before the tournament. A winner would mostly have shown who had more reviews online.

### What the tool does about it

- It researches five candidates first and grades the information as good, usable or poor.
- It marks facts as missing, conflicting or possibly out of date, and the judges see those marks.
- It drops claims whose links didn't come from a search.
- It labels claims that rest on one person's account, and judges are told not to let those decide a match. A claim only counts as having several sources if its links come from at least two websites.
- It looks for how an option does in your exact situation, such as with five players, not only whether it's possible.

None of this can turn bad sources into good ones. The grade measures **how much** was found with a source, not whether it's **true**. One old review can count as "found".

### What you can do

- **Add options you know about**, and question anything surprising in the "left out" list.
- **Take a "poor" grade seriously.** Stopping is often the right choice.
- **Open the sources** behind the facts that matter most to you.
- **Treat the winner as a shortlist.** Look closely at the top two or three, and confirm the price and any must-haves with the seller before you commit.
- **Don't rely on it alone** for medical, legal, financial or safety decisions.

## Other limits

- **The judge is an AI model** with its own preferences. Swapping the order and repeating matches reduces the effect of listing order. It doesn't remove a bias the model has every time.
- **Results vary.** Running it again can find different facts and pick a different winner, especially when it's close.
- **It only knows what you told it.** If something matters to you and you don't mention it, it won't be weighed properly.

## How the web app differs

- It tests the information on four candidates while you're still sizing the field, before you commit to a list. It then researches five first, as the plugin does.
- It uses your Claude API credits, estimates the cost before each big step, and has spending limits.
- You can choose Sonnet instead of Haiku for the research.
- Each match is judged by its own request to Claude, not in groups of six.
- You can let a candidate that failed a must-have play anyway.

## Building on this

The biggest improvement would probably be better data. The process doesn't depend on web search: finding candidates, researching each one the same way and comparing them would work with any source you trust. The judges only see the finished dossiers, so better facts going in need no change to the tournament.

### Better sources to add

| Kind of source | How it could help |
|---|---|
| Official or public databases, such as safety ratings, school data or licensing records | Checked facts in the same format for every candidate |
| A paid or specialist data service | Current prices, specs and stock instead of old web pages |
| A complete catalog or directory | A full list of candidates, without relying on what ranks well in search |
| Your own data, such as quotes, test results or notes from visits | Facts nobody else has, about what matters to you |

If you focus on one subject, such as cars or colleges, you could use a fixed set of facts and sources for it. That gives up some flexibility for more reliable results. Web search can still fill the gaps.

Before adding a source, check that its terms allow this kind of use, and keep any keys out of your code.

### Where to make the change

For the plugin:

1. **Candidates.** The setup file takes any list of up to 200, so it can come from a catalog instead of a search. [`SKILL.md`](plugin/skills/decide/SKILL.md) describes the format and tells Claude how to build the list.
2. **Research tools.** [`researcher.md`](plugin/agents/researcher.md) only allows web search. Add your tool there, such as one from an MCP server, a standard way to connect Claude to other data.
3. **Research instructions.** [`prompts.ts`](plugin/src/prompts.ts) tells agents to search the web. Say when to use your source, and which to trust if they disagree.
4. **The link check.** [`transcripts.ts`](plugin/src/transcripts.ts) only recognizes links from web searches. **Until you teach it about your source, claims from it will be dropped as unsupported.** Each claim also needs a web link, so a source without links needs another way to prove where a fact came from.

Then run `npm run build:plugin` and the tests. Keep the check in some form: it's what stops invented facts from getting through.

### Other ideas

- **Grade the quality of sources**, not only whether one exists. A safety agency and a seller's own page count the same today.
- **Require agreement.** Ask for two independent sources for the facts that matter most.
- **Open the pages.** Reading the full source would catch details that search summaries miss, but costs more.
- **Warn sooner.** The plugin could test a few candidates while sizing the field, as the web app does.
- **Test it against other approaches,** such as asking an AI once, or a decision where the right answer is known later.
