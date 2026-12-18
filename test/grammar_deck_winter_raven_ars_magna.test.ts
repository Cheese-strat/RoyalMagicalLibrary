import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { openLibrary, type Library } from "../src/lib/library.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";

describe("Winter Raven & New Ars Magna grammar (Task 072)", () => {
  let library: Library;

  before(async () => {
    library = await openLibrary();
  });

  const read = (code: number) => konamiReader(library, code, "test");

  it("95294854 Aitvaras, Knight of the Winter Raven — sentFromMode with targeting bullet", () => {
    const card = read(95294854);
    assert.equal(card.summons?.[0]?.method, "SYNCHRO");
    assert.equal(card.effects?.length, 2);

    const [onSp, onGy] = card.effects!;
    assert.equal(onSp.kind, "TRIGGER");
    assert.equal(onSp.event, "SPSUMMON_SUCCESS");
    assert.equal(onSp.targets, true);
    assert.equal(onSp.does?.[0]?.moves?.[0]?.move, "TO_HAND");

    assert.equal(onGy.kind, "TRIGGER");
    assert.equal(onGy.event, "TO_GRAVE");
    assert.equal(onGy.modes?.length, 2);
    assert.deepEqual(onGy.modes?.[0]?.legal, [
      { is: { cards: { who: "THIS_CARD" }, filter: { wasIn: ["ONFIELD"] } } },
    ]);
    assert.deepEqual(onGy.modes?.[1]?.legal, [
      { is: { cards: { who: "THIS_CARD" }, filter: { wasIn: ["EXTRA"] } } },
    ]);
    assert.equal(onGy.targets, true);
    assert.equal(onGy.does?.[0]?.moves?.[0]?.move, "TO_DECK");
    assert.equal(onGy.does?.[1]?.moves?.[0]?.move, "SPECIAL_SUMMON");
  });

  it("16389132 Anu, Knight of the Winter Raven — hand reveal Ignition + Quick S/T placement", () => {
    const card = read(16389132);
    assert.equal(card.effects?.length, 2);
    assert.equal(card.effects![0].kind, "IGNITION");
    assert.equal(card.effects![0].cost?.[0]?.move, "REVEAL");
    assert.equal(card.effects![0].does?.[0]?.moves?.[0]?.move, "SPECIAL_SUMMON");
    assert.equal(card.effects![1].kind, "QUICK");
    assert.equal(card.effects![1].event, "FREE_CHAIN");
    assert.equal(card.effects![1].targets, true);
    assert.equal(card.effects![1].does?.[0]?.moves?.[0]?.move, "PLACE");
    assert.equal(card.effects![1].does?.[1]?.moves?.[0]?.move, "SPECIAL_SUMMON");
  });

  it("19954877 Deep Forest of the Winter Raven — Field Spell activation search, protection, End Phase Set", () => {
    const card = read(19954877);
    assert.equal(card.effects?.length, 3);
    assert.equal(card.effects![0].kind, "ACTIVATE");
    assert.equal(card.effects![0].does?.[0]?.moves?.[0]?.move, "TO_HAND");
    assert.equal(card.effects![1].kind, "CONTINUOUS");
    assert.equal(card.effects![1].applies?.[0]?.effect, "INDESTRUCTABLE_EFFECT");
    assert.equal(card.effects![2].kind, "TRIGGER");
    assert.equal(card.effects![2].event, "PHASE_END");
    assert.equal(card.effects![2].does?.[0]?.moves?.[0]?.move, "SET");
  });

  it("63928793 Diabellze, Heiress of the Winter Raven's Forest — face-up Fusion Summoned material lock, ATK/DEF gain, S/T place + bounce", () => {
    const card = read(63928793);
    assert.equal(card.summons?.[0]?.method, "FUSION");
    assert.equal(card.effects?.length, 3);

    const [matLock, statGain, onSp] = card.effects!;
    assert.equal(matLock.kind, "CONTINUOUS");
    assert.equal(matLock.applies?.[0]?.effect, "CANNOT_BE_FUSION_MATERIAL");
    assert.deepEqual(matLock.requires, [
      { is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["FUSION"] } } },
      { is: { cards: { who: "THIS_CARD" }, filter: { states: ["FACEUP"] } } },
    ]);

    assert.equal(statGain.kind, "CONTINUOUS");
    assert.deepEqual(
      statGain.applies?.map((a) => a.effect),
      ["UPDATE_ATTACK", "UPDATE_DEFENSE"],
    );

    assert.equal(onSp.kind, "TRIGGER");
    assert.equal(onSp.event, "SPSUMMON_SUCCESS");
    assert.equal(onSp.does?.[0]?.moves?.[0]?.move, "PLACE");
    assert.equal(onSp.does?.[1]?.moves?.[0]?.move, "TO_HAND");
  });

  it("31321471 Illusion of the Winter Raven Witch — Fusion + hand/GY monster effect lock except Illusion + CHAIN_NEGATED GY trigger", () => {
    const card = read(31321471);
    assert.equal(card.effects?.length, 2);

    const [act, onNeg] = card.effects!;
    assert.equal(act.kind, "ACTIVATE");
    assert.equal(act.limit?.oath, true);
    assert.equal(act.does?.[0]?.moves?.[0]?.move, "FUSION_SUMMON");
    const lockMove = act.does?.[1]?.moves?.[0];
    assert.equal(lockMove?.move, "PLAYER_EFFECT");
    assert.deepEqual(lockMove?.effect?.applies?.[0], {
      effect: "CANNOT_ACTIVATE",
      to: { players: "OWN" },
      requires: [
        {
          effect: {
            types: ["MONSTER"],
            card: { places: ["HAND", "GRAVE"], none: [{ races: ["ILLUSION"] }] },
          },
        },
      ],
    });

    assert.equal(onNeg.kind, "TRIGGER");
    assert.equal(onNeg.event, "CHAIN_NEGATED");
    assert.deepEqual(onNeg.from, ["GRAVE"]);
    assert.equal(onNeg.does?.[0]?.moves?.[0]?.move, "SET");
    assert.equal(onNeg.does?.[1]?.moves?.[0]?.move, "TO_HAND");
  });

  it("79980427 Mart, Knight of the Winter Raven — distinctPick with except + Continuous Spell attack trigger", () => {
    const card = read(79980427);
    assert.equal(card.effects?.length, 2);

    const [ign, onAtk] = card.effects!;
    assert.equal(ign.kind, "IGNITION");
    assert.equal(ign.cost?.[0]?.move, "TO_GRAVE");
    const spMove = ign.does?.[1]?.moves?.[0];
    assert.equal(spMove?.move, "SPECIAL_SUMMON");
    assert.deepEqual(spMove?.count, { min: 1, max: 2 });
    assert.deepEqual(spMove?.card?.none, [{ names: [79980427] }]);
    assert.ok(spMove?.pickRequires?.length);

    assert.equal(onAtk.kind, "TRIGGER");
    assert.equal(onAtk.event, "ATTACK_ANNOUNCE");
    assert.deepEqual(onAtk.from, ["SZONE"]);
    assert.equal(onAtk.targets, true);
    assert.equal(onAtk.does?.[0]?.moves?.[0]?.move, "SPECIAL_SUMMON");
  });

  it("43596329 Purifire of the Winter Raven's Forest — hand SS proc, summon search, S/T Zone SS Ignition", () => {
    const card = read(43596329);
    assert.equal(card.summons?.[0]?.method, "PROCEDURE");
    assert.equal(card.effects?.length, 3);
    assert.equal(card.effects![0].event, "SUMMON_SUCCESS");
    assert.equal(card.effects![1].event, "SPSUMMON_SUCCESS");
    assert.equal(card.effects![2].kind, "IGNITION");
    assert.equal(card.effects![2].does?.[0]?.moves?.[0]?.move, "SPECIAL_SUMMON");
  });

  it("42373771 Sinful Spoils of the Winter Raven's Forest — SS proc placing on bottom of Deck + Quick Effect S/T placement", () => {
    const card = read(42373771);
    const proc = card.summons?.find((s) => s.method === "PROCEDURE");
    assert.ok(proc);
    assert.equal(proc.cost?.[0]?.move, "TO_DECK");
    assert.deepEqual(proc.cost?.[0]?.deckPlace, ["DECKBOT"]);
    assert.equal(proc.limit?.count, 1);

    assert.equal(card.effects?.length, 1);
    const [quick] = card.effects!;
    assert.equal(quick.kind, "QUICK");
    assert.equal(quick.event, "CHAINING");
    assert.equal(quick.cost?.[0]?.move, "TO_HAND");
    assert.equal(quick.targets, true);
    assert.equal(quick.does?.[0]?.moves?.[0]?.move, "PLACE");
  });

  it("5837376 Splendor of the Winter Raven Witch — 3-mode Continuous Trap with 1-per-place Fusion material limit", () => {
    const card = read(5837376);
    assert.equal(card.effects?.length, 2);
    const [, quick] = card.effects!;
    assert.equal(quick.kind, "QUICK");
    assert.equal(quick.modes?.length, 3);
    assert.equal(quick.does?.[0]?.moves?.[0]?.move, "SPECIAL_SUMMON");
    const fusionMove = quick.does?.[1]?.moves?.[0];
    assert.equal(fusionMove?.move, "FUSION_SUMMON");
    assert.deepEqual(fusionMove?.requires, [
      {
        compare: {
          value: {
            countOf: { different: { cards: { who: "SUMMON_MATERIALS", of: { ref: "CHOSEN2" } }, by: "PLACE" } },
          },
          is: "EQUAL",
          to: { countOf: { cards: { who: "SUMMON_MATERIALS", of: { ref: "CHOSEN2" } } } },
        },
      },
    ]);
    assert.ok(quick.modes?.[2]?.legal?.length);
    assert.equal(quick.does?.[2]?.moves?.[0]?.move, "GIVE_EFFECT");
    assert.equal(quick.does?.[2]?.moves?.[0]?.effect?.applies?.[0]?.effect, "DISABLE");
  });

  it("52806255 Zaltys, Knight of the Winter Raven — sentFromMode Set Trap / Add to hand", () => {
    const card = read(52806255);
    assert.equal(card.summons?.[0]?.method, "SYNCHRO");
    assert.equal(card.effects?.length, 2);
    const [, onGy] = card.effects!;
    assert.equal(onGy.kind, "TRIGGER");
    assert.equal(onGy.event, "TO_GRAVE");
    assert.equal(onGy.modes?.length, 2);
    assert.deepEqual(onGy.modes?.[0]?.legal, [
      { is: { cards: { who: "THIS_CARD" }, filter: { wasIn: ["ONFIELD"] } } },
    ]);
    assert.deepEqual(onGy.modes?.[1]?.legal, [
      { is: { cards: { who: "THIS_CARD" }, filter: { wasIn: ["EXTRA"] } } },
    ]);
    assert.equal(onGy.does?.[0]?.moves?.[0]?.move, "SET");
    assert.equal(onGy.does?.[1]?.moves?.[0]?.move, "TO_HAND");
  });

  it("82833574 Ars Magna Academic Arcane Apparition Acropolis — CANNOT_DISEFFECT + uniqueThisTurn DECLARE + Extra Deck SS", () => {
    const card = read(82833574);
    assert.equal(card.effects?.length, 3);

    const [, protect, ign] = card.effects!;
    assert.equal(protect.kind, "CONTINUOUS");
    assert.deepEqual(protect.applies?.[0], {
      effect: "CANNOT_DISEFFECT",
      to: "DUEL",
      requires: [{ effect: { player: "OWN", types: ["MONSTER"], card: { archetypes: [488] } } }],
    });

    assert.equal(ign.kind, "IGNITION");
    assert.equal(ign.cost?.[0]?.move, "BANISH");
    assert.equal(ign.onActivation?.[0]?.move, "DECLARE");
    assert.deepEqual(ign.onActivation?.[0]?.declare, ["CODE"]);
    assert.equal(ign.onActivation?.[0]?.uniqueThisTurn, "NAME");
    assert.equal(ign.does?.[0]?.moves?.[0]?.move, "SPECIAL_SUMMON");
    assert.deepEqual(ign.does?.[0]?.moves?.[0]?.card, { names: [{ declared: "CODE" }] });
    assert.deepEqual(ign.does?.[0]?.moves?.[0]?.from, { own: ["EXTRA"] });
    assert.equal(ign.does?.[0]?.moves?.[1]?.move, "GIVE_EFFECT");
  });

  it("60344723 Ars Magna Artmage — Link target protection + Deck add/SS + 3-Types GY/banishment SS", () => {
    const card = read(60344723);
    assert.equal(card.summons?.[0]?.method, "LINK");
    assert.equal(card.effects?.length, 2);
    assert.equal(card.effects![0].kind, "CONTINUOUS");
    assert.equal(card.effects![0].applies?.[0]?.effect, "CANNOT_BE_EFFECT_TARGET");
    assert.equal(card.effects![1].kind, "IGNITION");
    assert.equal(card.effects![1].modes?.length, 2);
  });
});
