---
description: Finds the best option for a decision by researching the whole field and running a tournament. Use when someone wants to choose between many real options, such as which car, resort, laptop or school, and wants more than a quick recommendation.
---

# Decide with a tournament

You guide the person and start each step. A script holds the state and the rules. Never pick the winner yourself, edit `run.json`, or change a result.

Script: `node "${CLAUDE_PLUGIN_ROOT}/scripts/decide.mjs"` (called `decide` below). It needs Node 20 or later.

## 1. Settle the decision

Work like a sizing tool, not an interview. A short request such as "I want to buy a new EV" is enough to start.

If they haven't said what they're deciding, ask only that: "What are you trying to decide?" Otherwise ask nothing yet.

**Size it first.** Search the web to see how big the field is, using what they've said. Then show, briefly:
- what you understood, and what counts as one candidate
- about how many candidates there are, as a range, and whether that was counted, estimated or a guess
- three or four filters that suit this topic, each with roughly how many candidates it would leave
- the 5 to 8 facts you'd compare

End with one short line: they can add filters, say what matters most, name anything a candidate must have, or tell you to go ahead. Ask at most one question, and only if its answer would change the field most. Never send a list of questions or use a multi-question form.

**Repeat as they narrow it.** Each reply may be a filter, a priority, a must-have or a change to the facts. Apply it, then show the new count and what changed. Don't ask about things they leave out: say what you're assuming and move on. Don't ask them to confirm what they already said.

**Build the real list** once they say go ahead, or once the field is down to about 60. Use several searches with different angles, and keep the links that list each candidate. Don't list candidates from memory. Never go over 200; if the field is bigger, suggest filters.

Then run at least one more search per segment or maker group to catch what the first lists missed. Check each name against their limits where a quick search can settle it.

The code drops anything that clearly fails a must-have, so only use limits they stated as firm. Everything else they care about is a priority. Add a fact for every must-have, one thing per fact, up to 12 in all. If they gave their situation, such as group size, space or how they'll use it, add a fact on how well a candidate works in exactly that situation: "How well it plays with exactly 5", not only "Number of players".

**Show the full list before any research,** even if they already said go ahead, because they haven't seen it yet. In one message:
- every candidate by name, never "and others"
- everything you considered and left out, each with its reason, including near misses, discontinued models and any you couldn't confirm
- the must-haves and facts, briefly

End with: "Anything to add or remove? If not, say go and I'll research the first five." Wait for the answer. This is the only stop before research.

Then write a setup file and create the decision in a new folder inside the current directory:

```json
{
  "decision": "", "understanding": "", "itemDefinition": "",
  "filters": [], "priorities": "", "mustHaves": [],
  "facts": [{ "name": "", "essential": true }],
  "depth": "standard",
  "candidates": [{ "name": "", "identify": "", "urls": [] }],
  "leftOut": [{ "name": "", "reason": "" }]
}
```

`depth` is `quick` (up to 4 searches per candidate), `standard` (9) or `deep` (14).

`decide new <folder> <setup.json>`

## 2. Research five first

1. `decide next <folder>` writes a workflow and prints its path.
2. Run it with the Workflow tool, using `scriptPath`. Don't edit the script.
3. When it finishes, run `decide save <folder> <result file> <transcript folder>`, using the two paths the Workflow tool reported. It throws out any claim whose link didn't come from that helper's own searches.
4. Tell them, in plain words, how much of the information was found, which facts were hard to find, and how much was used. Say how many candidates are left and that the rest will use roughly that many times more of their plan. If they have paid extra usage turned on, a large run can go past their plan and cost money.

**Stop and ask before going on.** They may want to add candidates or stop.

## 3. Research the rest

After a clear yes: `decide next <folder> --all`, then run and save as before. If some failed, repeat once.

## 4. Run the tournament

`decide next <folder>`, then run and save. If the report has a `problem`, tell them what it says. Running the step again carries on from what finished.

## 5. Show the result

`decide page <folder>` writes `result.html`. Open it or give them the path.

Give the winner, why it won, how close it was, what to watch out for, and what to check before committing. If the bracket winner and the overall winner differ, say so. Mention a strong option that went out early only because it met the winner.

## Adding candidates later

They can add candidates at any point, even after a winner. Write them to a file as `[{ "name": "", "identify": "", "urls": [] }]`, using a quick search to pin down exactly what each one is, then:

`decide add <folder> <candidates.json>`

- Finished research is kept. Only the new ones, and any still waiting, need research: `decide next <folder> --all`.
- Before running that, say how many it will research. If they've already approved those, don't ask again.
- If it reports `tournamentMustBeReplayed`, tell them the old result no longer stands until the tournament is played again with everyone in it.
- Don't add candidates while a workflow is running. Save its result first.

`decide list <folder>` shows everything in the decision, what's researched, and what was left out and why. Use it whenever they ask what's included.

## If something goes wrong

- Usage limit reached: finished work is kept. Ask Claude Code to relaunch the same workflow after the reset, then save.
- An error about an unknown agent type means the plugin isn't loaded in this session. Reload plugins and try again.
- `decide status <folder>` shows where things stand.
