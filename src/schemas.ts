import { z } from "zod";

/** What one sizing round returns. Field descriptions are part of the prompt. */
export const SizingSchema = z.object({
  understanding: z.string().describe("One sentence: the decision being made and the current scope, in plain words."),
  itemDefinition: z.string().describe("What counts as one candidate, e.g. 'one car model, not each trim'."),
  question: z.string().nullable().describe("One question whose answer would change the field most. Null if nothing important is unclear."),
  count: z.object({
    low: z.number(),
    likely: z.number(),
    high: z.number(),
    basis: z
      .enum(["counted", "estimated", "guess"])
      .describe("counted = a source lists or counts this exact field; estimated = worked out from sourced figures; guess = no useful source."),
    explanation: z.string().describe("One or two sentences on where the numbers come from."),
    sourceUrls: z.array(z.string()).describe("URLs from your search results that support the count. Empty for a guess."),
  }),
  keyFacts: z
    .array(
      z.object({
        name: z.string().describe("Short name for one single thing, e.g. 'Total price'. Never bundle two facts together."),
        essential: z.boolean().describe("True if a sensible choice can't be made without it."),
      }),
    )
    .describe("The 5 to 8 facts a dossier needs so two candidates can be compared for this decision."),
  samples: z
    .array(
      z.object({
        name: z.string(),
        identify: z.string().describe("A few words that pin down which one is meant: maker, place, year."),
        prominence: z.enum(["prominent", "typical", "obscure"]),
      }),
    )
    .describe("Exactly 4 real candidates inside the current scope: 1 prominent, 2 typical, 1 obscure."),
  filters: z
    .array(
      z.object({
        label: z.string().describe("The filter as the user would say it."),
        kind: z.enum(["trusted_list", "segment", "hard_limit"]),
        low: z.number(),
        high: z.number(),
        checkableBeforeResearch: z.boolean().describe("True if it can be applied from a list or one quick lookup, without researching each candidate."),
        risk: z.string().describe("Up to 12 words: what good options this might drop."),
      }),
    )
    .describe("3 to 5 different ways to narrow the current field further. Empty if the field is already 20 or fewer."),
});
export type Sizing = z.infer<typeof SizingSchema>;

/** What researching one sample candidate returns. */
export const ProbeSchema = z.object({
  identified: z.boolean().describe("True if search results clearly show this candidate exists and matches the description."),
  facts: z.array(
    z.object({
      name: z.string().describe("The fact's name exactly as given."),
      status: z
        .enum(["found", "range", "conflicting", "missing"])
        .describe(
          "found = sources state it, small differences included; range = it really varies, such as price by seller, and sources show the range; conflicting = sources contradict each other so badly you couldn't tell how this candidate compares; missing = no source states it.",
        ),
      value: z.string().describe("The value in a few words, or an empty string if missing."),
      sourceUrls: z.array(z.string()).describe("URLs from your search results that state it."),
      stale: z.boolean().describe("True if this fact changes over time and the best source is over 18 months old or undated."),
    }),
  ),
  note: z.string().describe("One sentence on how good the available information is, including any problem with the sources."),
});
export type Probe = z.infer<typeof ProbeSchema>;

export const CandidatesSchema = z.object({
  candidates: z.array(
    z.object({
      name: z.string(),
      identify: z.string().describe("A few words that pin down which one is meant: maker, place, version."),
      sourceUrls: z.array(z.string()).describe("URLs from your search results that show it belongs to the field."),
    }),
  ),
});

export const FactsSchema = z.object({
  facts: z.array(z.object({ name: z.string(), essential: z.boolean().describe("True if this person couldn't choose sensibly without it.") })),
});

const BasisSchema = z
  .enum(["official", "several", "one"])
  .describe("official = a specification, listing, price or rating anyone could look up; several = at least two independent sources each say it; one = a single reviewer or owner says it.");
const PointSchema = z.object({ text: z.string().describe("One specific point in a short sentence."), basis: BasisSchema, sourceUrls: z.array(z.string()) });
export const DossierSchema = ProbeSchema.extend({
  facts: z.array(ProbeSchema.shape.facts.element.extend({ basis: BasisSchema })),
  inScope: z.enum(["yes", "no", "unclear"]).describe("Whether it fits the scope and its filters. no = search results clearly show it doesn't."),
  scopeNote: z.string().describe("Why it doesn't or may not fit, or an empty string."),
  summary: z.string().describe("Two or three neutral sentences on what it is and who it suits, using only what you found. Leave out anything only one person reports."),
  pros: z.array(PointSchema).describe("Up to 4 things reviewers or owners praise."),
  cons: z.array(PointSchema).describe("Up to 4 things reviewers or owners criticize."),
});

export const LimitsSchema = z.object({
  results: z.array(
    z.object({
      candidateId: z.string(),
      mustHave: z.number().describe("The must-have's number."),
      verdict: z.enum(["pass", "fail", "unknown"]),
      reason: z.string().describe("Up to 20 words, quoting the figure relied on."),
    }),
  ),
});

export const RankingSchema = z.object({ ranking: z.array(z.string()).describe("Every candidate id once, best fit first.") });

export const MatchSchema = z.object({
  reason: z.string().describe("One or two sentences on what decided it, naming the winner."),
  winner: z.enum(["first", "second"]),
  margin: z.enum(["clear", "narrow"]),
});

export const VerdictSchema = z.object({
  whyItWon: z.string().describe("Two or three sentences tying the win to what this person said."),
  watchOuts: z.array(z.string()).describe("2 to 4 real drawbacks or unknowns about the winner."),
  alternatives: z.array(z.object({ id: z.string(), chooseIf: z.string().describe("Finishes 'Choose this instead if...'") })).describe("2 or 3 other finalists worth considering."),
  checkFirst: z.array(z.string()).describe("2 to 4 things to confirm in person or with a seller before committing."),
});
