import assert from "node:assert/strict";
import { test } from "node:test";
import { basisOf, dossierText } from "../src/evidence.ts";
import type { Dossier } from "../src/run-model.ts";

test("several sources means at least two different websites", () => {
  assert.equal(basisOf("several", ["https://a.example/1", "https://b.example/1"]), "several");
  assert.equal(basisOf("several", ["https://a.example/1", "https://www.a.example/2"]), "one");
  assert.equal(basisOf("one", ["https://a.example/1", "https://b.example/1"]), "one");
  assert.equal(basisOf("official", ["https://a.example/1"]), "official");
});

test("judges see which claims are one person's account, and older dossiers still read normally", () => {
  const d: Dossier = {
    identified: true, inScope: "yes", scopeNote: "", summary: "A game.", note: "", usd: 0, cons: [],
    facts: [{ name: "Replay", status: "found", value: "50 plays", urls: [], stale: true, basis: "one" }, { name: "Price", status: "found", value: "$5", urls: [], stale: false }, { name: "Age", status: "missing", value: "", urls: [], stale: false }],
    pros: [{ text: "Fast.", urls: [], basis: "several" }, { text: "Never dull.", urls: [], basis: "one" }],
  };
  assert.equal(dossierText(d), "A game.\n- Replay: 50 plays (one person's account) (may be out of date)\n- Price: $5\n- Age: not found\nPraised for:\n- Fast.\n- Never dull. (one person's account)");
});
