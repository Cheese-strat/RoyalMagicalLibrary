import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { Script } from "../src/builders/scriptWriters/library/emit.js";
import { BRIDGE_DECISIONS } from "../src/builders/scriptWriters/YGOPRO/bridgeDecisions.js";
import { YGOPRO_DIALECT } from "../src/builders/scriptWriters/YGOPRO/dialect.js";
import { checkScript, equivalent, explain, explainCard, standing, type Check, type Difference } from "../src/check.js";
import { openLibrary } from "../src/lib/library.js";
import type { Ruling } from "../src/lib/rulingSchema.js";
import { buildCard } from "../src/pipeline.js";

const library = await openLibrary();

const BLUE_EYES = 89631139; // Normal Monster: MyCard has no script for it
const FLASH_KNIGHT = 17390179; // Normal Pendulum Monster with no Pendulum Effect: MyCard's only sets up the Pendulum procedure
const EXPRESSROID = 984114; // one trigger registered three times, on a Normal, Special and Flip Summon
const ELFNOTE_LUCINA = 13597785; // count limits id+OATH (its procedure), id and id+o
const JUNOLDO = 10266279;
const script = (...lines: string[]) => [`function c${FLASH_KNIGHT}.initial_effect(c)`, ...lines.map((l) => `\t${l}`), "end", ""].join("\n");
/** MyCard's script for a card, with each [from, to] replaced once. */
const theirsWith = (code: number, ...edits: [string, string][]) =>
  edits.reduce((text, [from, to]) => {
    assert.ok(text.includes(from), `c${code}.lua has no ${from}`);
    return text.replace(from, to);
  }, library.script(`c${code}.lua`));
const atomsOf = (check: Check | undefined) => (check?.atoms ?? []).map((atom) => atom.atom);
const built = (code: number) => buildCard(library, code, { check: true });

test("a script that registers what MyCard's does matches it", () => {
  assert.equal(checkScript(library, FLASH_KNIGHT, script("aux.EnablePendulumAttribute(c)")).status, "MATCHES");
  assert.equal(checkScript(library, BLUE_EYES, null).status, "MATCHES");
});

test("what only one script registers is a difference", () => {
  const missing = checkScript(library, FLASH_KNIGHT, script());
  assert.equal(missing.status, "DIFFERS");
  assert.ok(missing.differences.includes("setup only in MyCard's: aux.EnablePendulumAttribute()"));
  assert.ok(missing.differences.some((line) => line.startsWith("effect only in MyCard's: #1 By=aux.EnablePendulumAttribute")));
  assert.ok(atomsOf(missing).includes("setup only in MyCard's: aux.EnablePendulumAttribute"));
});

test("a script error in ours is an engine error", () => {
  assert.equal(checkScript(library, FLASH_KNIGHT, script("c:NoSuchCall()")).status, "ENGINE_ERROR");
});

// ---- pairing ----

test("effects left after exact matches pair by best match, not in order", () => {
  // Ours registers the Special and Flip Summon triggers the other way round, and each with one more category
  const ours = theirsWith(
    EXPRESSROID,
    ["e1:SetCategory(CATEGORY_TOHAND)", "e1:SetCategory(CATEGORY_TOHAND+CATEGORY_GRAVE_ACTION)"],
    ["e2:SetCode(EVENT_SPSUMMON_SUCCESS)", "e2:SetCode(EVENT_FLIP_SUMMON_SUCCESS)"],
    ["e3:SetCode(EVENT_FLIP_SUMMON_SUCCESS)", "e3:SetCode(EVENT_SPSUMMON_SUCCESS)"],
  );
  const check = checkScript(library, EXPRESSROID, ours);
  assert.deepEqual(check.differences, [
    "MyCard's #1 / our #1: Category +GRAVE_ACTION",
    "MyCard's #2 / our #3: Category +GRAVE_ACTION",
    "MyCard's #3 / our #2: Category +GRAVE_ACTION",
  ]);
});

test("the cards written show no crossed pairs (Expressroid, Crowley, Promethean Princess)", () => {
  for (const code of [EXPRESSROID, 875572, 2772337]) {
    const check = built(code).check;
    assert.ok(check, `${code} is written`);
    const crossed = atomsOf(check).filter((atom) => /^(Code|Type|CountLimit) /.test(atom));
    assert.deepEqual(crossed, [], `${code}: ${check.differences.join("; ")}`);
  }
});

// ---- count-limit codes up to renaming ----

test("the card's own count-limit codes compare up to a one-to-one renaming that keeps their bits", () => {
  const renamed = theirsWith(ELFNOTE_LUCINA, ["SetCountLimit(1,id+o)", "SetCountLimit(1,id+o*2)"], ["SetCountLimit(1,id)", "SetCountLimit(1,id+o)"]);
  assert.equal(checkScript(library, ELFNOTE_LUCINA, renamed).status, "MATCHES");
  // Two effects sharing a code where MyCard's has one each
  const shared = theirsWith(ELFNOTE_LUCINA, ["SetCountLimit(1,id)", "SetCountLimit(1,id+o)"]);
  assert.deepEqual(atomsOf(checkScript(library, ELFNOTE_LUCINA, shared)), ["CountLimit: a code shared differently"]);
  // The OATH bit is kept
  const unsworn = theirsWith(ELFNOTE_LUCINA, ["SetCountLimit(1,id+EFFECT_COUNT_CODE_OATH)", "SetCountLimit(1,id+o*5)"]);
  assert.deepEqual(atomsOf(checkScript(library, ELFNOTE_LUCINA, unsworn)), ["CountLimit 1, code+OATH / 1, code"]);
  // Another card's code is a limit shared with that card, not renamed
  const others = theirsWith(ELFNOTE_LUCINA, ["SetCountLimit(1,id)", `SetCountLimit(1,${BLUE_EYES})`]);
  assert.deepEqual(atomsOf(checkScript(library, ELFNOTE_LUCINA, others)), [`CountLimit 1, code / 1, ${BLUE_EYES}`]);
});

test("Elfnote Lucina's written script no longer differs on its count-limit codes", () => {
  assert.ok(!atomsOf(built(ELFNOTE_LUCINA).check).some((atom) => atom.startsWith("CountLimit")));
});

// ---- procedure arguments procedure.lua makes the same ----

test("procedure arguments that procedure.lua makes the same compare as one", () => {
  const link = { code: 0, link: 3 };
  assert.equal(equivalent("aux.AddLinkProcedure(nil,2,nil,s.function)", link), "aux.AddLinkProcedure(nil,2,3,s.function)");
  assert.equal(equivalent("aux.AddLinkProcedure(f,1)", { code: 0, link: 1 }), "aux.AddLinkProcedure(f,1,1)");
  assert.equal(equivalent("aux.AddLinkProcedure(f,2,3,nil)", link), "aux.AddLinkProcedure(f,2,3)");
  assert.equal(equivalent("aux.AddSynchroProcedure(nil,aux.NonTuner(nil),1)", link), "aux.AddSynchroProcedure(nil,aux.NonTuner(),1)");
  assert.equal(equivalent("aux.SynCondition(aux.Tuner(nil),aux.NonTuner(nil),1,6)", link), "aux.SynCondition(aux.Tuner(),aux.NonTuner(),1,6)");
  // f is called with one more argument: not the same
  assert.equal(equivalent("aux.NonTuner(f,nil)", link), "aux.NonTuner(f,nil)");
  // Berserker of the Tenyi, Medicurius, Linkuriboh, Wind Pegasus @Ignister
  for (const code of [5402805, 4063756, 41999284, 98506199]) {
    const atoms = atomsOf(built(code).check);
    assert.ok(!atoms.some((atom) => /Procedure|Tuner/.test(atom)), `${code}: ${atoms.join("; ")}`);
  }
});

// ---- explained differences ----

const ruling = (id: string, sources: Ruling["sources"]): Ruling => ({
  id,
  statement: "a rule",
  kind: "ADDITION",
  region: "OCG",
  status: "APPLIED",
  sources,
});
const OFFICIAL = ruling("official", [{ from: "QA", id: 1, date: "2020-01-01", says: "so" }]);
const WORD = ruling("word", [{ from: "PLAYER", by: "Cheesestrat", date: "2026-12-09" }]);
const UNSOURCED = ruling("unsourced", [{ from: "PLAYER", by: "Claude (the reader's reading)", date: "2026-12-09" }]);

const atom = (key: string, place: string): Difference => ({ text: key, atom: key, key, place, rulings: [], bridges: [] });
const fake = (atoms: Difference[], shape = "shape"): Check => ({ status: "DIFFERS", differences: [], atoms, official: [], ours: [], shape });

test("a ruling explains the differences the card without it doesn't have, and only those", () => {
  const check = fake([atom("#1 Property +DAMAGE_STEP", "#1"), atom("#1 Category +GRAVE_ACTION", "#1")]);
  explain(check, [OFFICIAL], () => fake([atom("#1 Category +GRAVE_ACTION", "#1")]));
  assert.deepEqual(
    check.atoms.map((each) => each.rulings),
    [["official"], []],
  );
  assert.equal(check.status, "DIFFERS");
  const all = fake([atom("#1 Property +DAMAGE_STEP", "#1")]);
  explain(all, [OFFICIAL], () => fake([]));
  assert.equal(all.status, "EXPLAINED");
});

test("a difference that only turns into another isn't explained", () => {
  // At the same place
  const moved = fake([atom("#2 Property +DELAY", "#2")]);
  explain(moved, [OFFICIAL], () => fake([atom("#2 Condition", "#2")]));
  assert.deepEqual(moved.atoms[0].rulings, []);
  // With the card's shape changed, anywhere
  const reshaped = fake([atom("setup only in ours: aux.AddFusionProcCode2 (a,b)", "setup only in ours: aux.AddFusionProcCode2")]);
  explain(reshaped, [OFFICIAL], () => fake([atom("setup only in ours: aux.AddFusionProcFun2 (f,g)", "setup only in ours: aux.AddFusionProcFun2")], "other"));
  assert.deepEqual(reshaped.atoms[0].rulings, []);
  // With the shape changed and nothing new, it is
  const removed = fake([atom("effect only in ours: Type=ACTIVATE", "effect only in ours: Type=ACTIVATE")]);
  explain(removed, [OFFICIAL], () => fake([], "other"));
  assert.equal(removed.status, "EXPLAINED");
});

test("only a ruling with someone's word explains: an official source, or Cheesestrat's with a warning", () => {
  assert.equal(standing(OFFICIAL), "OFFICIAL");
  assert.equal(standing(WORD), "PLAYER");
  assert.equal(standing(UNSOURCED), "NONE");
  assert.equal(standing(library.rulings.get("own-move-triggers-activate-in-the-damage-step")), "OFFICIAL");
  assert.equal(standing(library.rulings.get("which-effects-target-a-player")), "PLAYER");
  assert.equal(standing(library.rulings.get("if-triggers-do-not-miss-timing")), "NONE");
  const check = fake([atom("#1 Property +PLAYER_TARGET", "#1")]);
  explain(check, [UNSOURCED, WORD], () => fake([]));
  assert.deepEqual(check.atoms[0].rulings, ["word"]);
});

test("Junoldo: its own-move trigger's DAMAGE_STEP is explained where the ruling gave it, its categories by the writer's bridge decision", () => {
  const card = built(JUNOLDO);
  assert.ok(card.check);
  explainCard(library, card.check, card.rml?.ruled, (rulings) => buildCard(library, JUNOLDO, { check: true, rulings }).check);
  const by = (wanted: string) => card.check!.atoms.find((each) => each.atom === wanted);
  assert.deepEqual(by("Property +DAMAGE_STEP")?.rulings, ["own-move-triggers-activate-in-the-damage-step"]);
  assert.deepEqual(by("Property +DAMAGE_STEP")?.bridges, []);
  assert.deepEqual(by("Category +GRAVE_ACTION")?.rulings, []);
  assert.deepEqual(by("Category +GRAVE_ACTION")?.bridges, ["ocgcore-categories"]);
  // Its setup calls (aux.AddCodeList) are neither's
  assert.deepEqual(by("setup only in ours: aux.AddCodeList")?.bridges, []);
  assert.equal(card.check.status, "DIFFERS");
});

// ---- explained by a bridge decision ----

const CYBER_END_DRAGON = 1546123; // its Fusion procedure registers #1; its PIERCE, registered by the script itself, is #2
const RUCIA = 24779554; // one difference explained by a ruling with only Cheesestrat's word, two by a bridge decision
const NO_COLOR = { ...process.env, NO_COLOR: "1" };
const cli = (...args: string[]) => execFileSync("npx", ["tsx", "src/cli.ts", ...args], { env: NO_COLOR, encoding: "utf8" });

test("every tagged bridge decision is named, with its reason and where it is shown right", () => {
  for (const id of ["ocgcore-categories", "single-range-from-location", "equip-limit-uncopyable", "faceup-field-target", "race-attribute-all-declare"] as const) {
    const decision = BRIDGE_DECISIONS[id];
    assert.equal(decision.id, id);
    assert.ok(decision.reason.length > 40, id);
    assert.match(decision.source, /test\/|README|ruling|notes\//, id);
  }
});

test("Script numbers its tags by the effects s.initial_effect registers on the card itself, whatever wrote them", () => {
  const s = new Script(CYBER_END_DRAGON, "Bridge test", YGOPRO_DIALECT);
  // A procedure's effects are its own: registration.ts reports them with procedure, and nothing here numbers them
  s.setup.push("aux.AddXyzProcedure(c,nil,4,2)");
  const pierce = ["SetType(EFFECT_TYPE_SINGLE)", "SetCode(EFFECT_PIERCE)"];
  s.bridge("single-range-from-location", { sets: pierce, atoms: ["Property +SINGLE_RANGE", "Range +MZONE"] });
  s.effect(pierce);
  // Registered by hand (as advanced.ts writes some), then a clone of it, which keeps its SetType
  const [h, k] = [s.handle(), s.handle()];
  s.setup.push(`local ${h}=Effect.CreateEffect(c)`, `${h}:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_TRIGGER_O)`, `c:RegisterEffect(${h})`);
  s.setup.push(`local ${k}=${h}:Clone()`, `c:RegisterEffect(${k})`);
  // A global check's effect, registered for the duel inside its guard: not the card's
  s.setup.push(["if not s.global_check then", "\ts.global_check=true", "\tlocal ge1=Effect.CreateEffect(c)", "\tDuel.RegisterEffect(ge1,0)", "end"].join("\n"));
  // Tags on Set* calls never registered in s.initial_effect (a temporary effect's) are dropped
  const temporary = ["SetType(EFFECT_TYPE_SINGLE)", "SetCode(EFFECT_EQUIP_LIMIT)"];
  s.bridge("equip-limit-uncopyable", { sets: temporary, atoms: ["Property +UNCOPYABLE"] });
  const search = ["SetCategory(CATEGORY_TOHAND+CATEGORY_SEARCH)", "SetType(EFFECT_TYPE_IGNITION)"];
  s.bridge("ocgcore-categories", { sets: search, atoms: ["Category +SEARCH"] });
  s.effect(search);
  s.bridge("faceup-field-target");
  s.bridge("ocgcore-categories", { setup: "setup only in ours: aux.Example" });
  const table = s.bridgeTable();
  assert.equal(table.direct, 4);
  assert.deepEqual(
    [...table.effects].map(([ordinal, tags]) => [ordinal, [...tags]]),
    [
      [1, [["Property +SINGLE_RANGE", "single-range-from-location"], ["Range +MZONE", "single-range-from-location"]]],
      [4, [["Category +SEARCH", "ocgcore-categories"]]],
    ],
  );
  assert.deepEqual(
    [...table.types],
    [
      [1, "EFFECT_TYPE_SINGLE"],
      [2, "EFFECT_TYPE_FIELD+EFFECT_TYPE_TRIGGER_O"],
      [3, "EFFECT_TYPE_FIELD+EFFECT_TYPE_TRIGGER_O"],
      [4, "EFFECT_TYPE_IGNITION"],
    ],
  );
  assert.deepEqual([...table.setup], [["setup only in ours: aux.Example", "ocgcore-categories"]]);
  assert.deepEqual([...table.functions], ["faceup-field-target"]);
  // Nothing of it is in the script
  assert.doesNotMatch(s.render(), /bridge|single-range-from-location|ocgcore-categories|faceup-field-target/);
});

test("writeYgopro returns the bridge side-table beside the script; neither the script nor the RML holds it", () => {
  const card = built(CYBER_END_DRAGON);
  assert.equal(typeof card.ygopro, "string");
  assert.ok(card.bridge);
  assert.equal(card.bridge.direct, 1);
  assert.deepEqual(
    [...card.bridge.effects.get(1)!],
    [
      ["Property +SINGLE_RANGE", "single-range-from-location"],
      ["Range +MZONE", "single-range-from-location"],
    ],
  );
  assert.equal(card.bridge.types.get(1), "EFFECT_TYPE_SINGLE");
  assert.doesNotMatch(card.ygopro!, /single-range-from-location/);
  assert.doesNotMatch(JSON.stringify(card.rml), /single-range-from-location|ocgcore-categories|"bridge"/);
});

test("a bridge tag is found by the order ours registers effects directly, after the effects a procedure registers", () => {
  const card = built(CYBER_END_DRAGON);
  const check = card.check!;
  assert.equal(check.bridge?.aligned, true);
  assert.deepEqual(atomsOf(check), ["Property +SINGLE_RANGE", "Range +MZONE"]);
  for (const each of check.atoms) {
    // Registered #2, the first effect the script registers itself (#1 is aux.AddFusionProcCodeRep's)
    assert.equal(each.ours, 2);
    assert.deepEqual(each.bridges, ["single-range-from-location"]);
    assert.deepEqual(each.rulings, []);
  }
  // Every difference a bridge decision's, with no ruling: EXPLAINED
  assert.equal(check.status, "EXPLAINED");
  // The same script without its side-table differs
  assert.equal(checkScript(library, CYBER_END_DRAGON, card.ygopro!).status, "DIFFERS");
});

test("tags that don't line up with what ours registers explain nothing", () => {
  const card = built(CYBER_END_DRAGON);
  const bridge = card.bridge!;
  const uncited = (check: Check) => check.atoms.every((each) => !each.bridges.length) && check.status === "DIFFERS";
  // One effect more than ours registers directly (counting the procedure's would)
  const counted = checkScript(library, CYBER_END_DRAGON, card.ygopro!, { ...bridge, direct: 2, effects: new Map([[2, bridge.effects.get(1)!]]) });
  assert.equal(counted.bridge?.aligned, false);
  assert.ok(uncited(counted));
  // Another SetType at that place: not the same effect
  const retyped = checkScript(library, CYBER_END_DRAGON, card.ygopro!, { ...bridge, types: new Map([[1, "EFFECT_TYPE_FIELD"]]) });
  assert.equal(retyped.bridge?.aligned, false);
  assert.ok(uncited(retyped));
  // A tag on another atom explains only that atom
  const other = checkScript(library, CYBER_END_DRAGON, card.ygopro!, {
    ...bridge,
    effects: new Map([[1, new Map([["Property +SINGLE_RANGE", "single-range-from-location" as const]])]]),
  });
  assert.equal(other.bridge?.aligned, true);
  assert.deepEqual(
    other.atoms.map((each) => each.bridges),
    [["single-range-from-location"], []],
  );
  assert.equal(other.status, "DIFFERS");
});

test("a card is EXPLAINED when rulings and bridge decisions explain its differences between them", () => {
  const card = built(RUCIA);
  assert.ok(card.check);
  // The bridge decisions alone leave the ruling's difference
  assert.equal(card.check.status, "DIFFERS");
  explainCard(library, card.check, card.rml?.ruled, (rulings) => buildCard(library, RUCIA, { check: true, rulings }).check);
  assert.deepEqual(
    card.check.atoms.map((each) => [each.atom, each.rulings, each.bridges]),
    [
      ["Property +PLAYER_TARGET", ["which-effects-target-a-player"], []],
      ["Category +DISABLE", [], ["ocgcore-categories"]],
      ["Category +GRAVE_SPSUMMON", [], ["ocgcore-categories"]],
    ],
  );
  assert.equal(card.check.status, "EXPLAINED");
});

test("inspect cites bridge decisions as bridge:<id>, apart from rulings and their warning, with why", () => {
  const out = cli("inspect", String(RUCIA));
  assert.match(out, /=== Rucia of the White Forest \(24779554\): READ WRITTEN EXPLAINED/);
  assert.match(out, /Property \+PLAYER_TARGET\n {4}← which-effects-target-a-player \(only Cheesestrat's word\)\n/);
  assert.match(out, /Category \+GRAVE_SPSUMMON\n {4}← bridge:ocgcore-categories\n/);
  assert.match(out, /--- Bridge decisions[^\n]*\nbridge:ocgcore-categories\n {4}An activated effect's SetCategory/);
  assert.match(out, /\n {4}source: src\/builders\/scriptWriters\/README\.md/);
});

test("report counts the cards bridge decisions explain, apart from those only on Cheesestrat's word", () => {
  const out = cli("report", String(CYBER_END_DRAGON), String(RUCIA), String(JUNOLDO));
  assert.match(
    out,
    /\n {7}2 {3}66\.7% {2}differ only where a ruling or a bridge decision explains it \(1 only on Cheesestrat's word; 2 by a bridge decision, 1 by bridge decisions alone\)\n/,
  );
  assert.match(out, /What the rulings explain \(cards\):\n(.*\n)*? {7}1 {2}which-effects-target-a-player \(only Cheesestrat's word\)\n/);
  assert.match(out, /What the bridge decisions explain \(cards\):\n {7}2 {2}bridge:ocgcore-categories\n {7}1 {2}bridge:single-range-from-location\n/);
  // Junoldo's explained differences are no longer counted as unexplained
  const unexplained = out.split("What differs on the most cards (nothing explains it):")[1].split("\n\n")[0];
  assert.doesNotMatch(unexplained, /GRAVE_ACTION|DAMAGE_STEP/);
  assert.doesNotMatch(out, /don't line up/);
});
