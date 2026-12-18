import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

function read(code: number) {
  return konamiReader(library, code, "test");
}

test("11333460 Carol, the Elegance of Raise Moon reads Main Deck to hand activation-turn lock", () => {
  const card = read(11333460);
  assert.equal(card.effects?.length, 3);
  for (const eff of [card.effects![1], card.effects![2]]) {
    assert.equal(eff.kind, "TRIGGER");
    assert.ok(
      eff.onActivation?.some(
        (m) =>
          m.move === "PLAYER_EFFECT" &&
          m.oath === true &&
          m.effect?.applies?.some(
            (a) =>
              a.effect === "CANNOT_TO_HAND" &&
              JSON.stringify(a.to) === JSON.stringify({ players: "OWN" }) &&
              JSON.stringify(a.cards) === JSON.stringify({ places: ["DECK"] }),
          ),
      ),
    );
    assert.ok(
      eff.requires?.some(
        (r) =>
          "not" in r &&
          "exists" in r.not &&
          "happened" in r.not.exists &&
          r.not.exists.happened.events.includes("TO_HAND"),
      ),
    );
  }
});

test("73090586 Cielo, the Night Sky of Raise Moon - No More Bets! reads bulleted CHANGE_EFFECT", () => {
  const card = read(73090586);
  assert.equal(card.effects?.length, 5);
  const rep = card.effects![2];
  assert.equal(rep.kind, "AUTO");
  assert.equal(rep.event, "CHAIN_SOLVING");
  assert.equal(rep.does?.[0]?.optional, true);
  assert.equal(rep.does?.[0]?.moves?.[0]?.move, "CHANGE_EFFECT");
  assert.equal(rep.does?.[0]?.moves?.[0]?.parts?.[0]?.moves?.[0]?.move, "DRAW");
});

test("75934716 Cielo, the Veil of Raise Moon reads Main Deck to hand activation-turn lock", () => {
  const card = read(75934716);
  const quick = card.effects!.find((e) => e.kind === "QUICK");
  assert.ok(quick);
  assert.equal(quick.limit?.shared, "NAME");
  assert.ok(
    quick.onActivation?.some(
      (m) =>
        m.move === "PLAYER_EFFECT" &&
        m.oath === true &&
        m.effect?.applies?.some((a) => a.effect === "CANNOT_TO_HAND"),
    ),
  );
});

test("10611873 Kulshe, the Beacon of Raise Moon links draw-summon and If you do: trigger", () => {
  const card = read(10611873);
  assert.equal(card.effects?.length, 3);
  const [drawSummon, followUp, discardDraw] = card.effects!;
  assert.deepEqual(drawSummon.does?.[0]?.moves?.[0]?.summonType, ["SELF"]);
  assert.equal(followUp.kind, "TRIGGER");
  assert.equal(followUp.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(followUp.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["SELF"] } } },
  ]);
  assert.equal(followUp.does?.[0]?.moves?.[0]?.move, "TO_DECK");
  assert.deepEqual(followUp.does?.[0]?.moves?.[0]?.deckPlace, ["DECKBOT"]);
  assert.deepEqual(followUp.does?.[0]?.moves?.[0]?.card, { types: ["SPELL", "TRAP"] });
  assert.equal(discardDraw.kind, "IGNITION");
  assert.ok(
    discardDraw.onActivation?.some(
      (m) =>
        m.move === "PLAYER_EFFECT" &&
        m.effect?.applies?.some((a) => a.effect === "CANNOT_TO_HAND"),
    ),
  );
});

test("47828069 Lapi, the Wings of Raise Moon reads Main Deck lock and opponent-turn Xyz Summon", () => {
  const card = read(47828069);
  assert.equal(card.effects?.length, 4);
  const quickXyz = card.effects![3];
  assert.equal(quickXyz.kind, "QUICK");
  assert.equal(quickXyz.does?.[0]?.moves?.[0]?.move, "XYZ_SUMMON");
  assert.ok(
    card.effects![1].onActivation?.some(
      (m) =>
        m.move === "PLAYER_EFFECT" &&
        m.effect?.applies?.some((a) => a.effect === "CANNOT_TO_HAND"),
    ),
  );
});

test("22589918 Reload reads Add all cards in your hand to your Deck and shuffle it. Then draw...", () => {
  const card = read(22589918);
  assert.equal(card.effects?.length, 1);
  const parts = card.effects![0].does!;
  assert.equal(parts.length, 2);
  assert.equal(parts[0].moves?.[0]?.move, "TO_DECK");
  assert.equal(parts[0].moves?.[0]?.pick, "ALL");
  assert.deepEqual(parts[0].moves?.[0]?.from, { own: ["HAND"] });
  assert.deepEqual(parts[0].moves?.[0]?.deckPlace, ["DECKSHUFFLE"]);
  assert.equal(parts[1].link, "THEN");
  assert.equal(parts[1].moves?.[0]?.move, "DRAW");
  assert.deepEqual(parts[1].moves?.[0]?.amount, { countOf: { moved: "TO_DECK" } });
});

test("74212164 Sharna, the Blade of Raise Moon links draw-summon and If you do: trigger", () => {
  const card = read(74212164);
  assert.equal(card.effects?.length, 3);
  const [drawSummon, followUp, discardDraw] = card.effects!;
  assert.deepEqual(drawSummon.does?.[0]?.moves?.[0]?.summonType, ["SELF"]);
  assert.equal(followUp.kind, "TRIGGER");
  assert.equal(followUp.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(followUp.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["SELF"] } } },
  ]);
  assert.equal(followUp.does?.[0]?.moves?.[0]?.move, "TO_DECK");
  assert.deepEqual(followUp.does?.[0]?.moves?.[0]?.from, { opponent: ["MZONE"] });
  assert.deepEqual(followUp.does?.[0]?.moves?.[0]?.deckPlace, ["DECKBOT"]);
  assert.equal(discardDraw.kind, "IGNITION");
});

test("9484285 Squeeze, the Full Moon of Raise Moon - JACKPOT! reads Main Deck leave trigger", () => {
  const card = read(9484285);
  assert.equal(card.effects?.length, 3);
  const attach = card.effects![2];
  assert.equal(attach.kind, "TRIGGER");
  assert.equal(attach.event, "LEAVE_DECK");
  assert.deepEqual(attach.requires, [
    {
      eventCards: {
        count: 1,
        card: {
          wasIn: ["DECK"],
          wasController: "OPPONENT",
          none: [{ reasons: ["DRAW"] }],
        },
      },
    },
    { player: { which: "REASON", is: "OPPONENT" } },
  ]);
  assert.equal(attach.does?.[0]?.moves?.[0]?.move, "ATTACH");
  assert.equal(attach.does?.[0]?.moves?.[0]?.pick, "DECK_TOP");
});

test("47605577 Squeeze, the New Moon of Raise Moon reads leading Duel lock and modal lingering watcher", () => {
  const card = read(47605577);
  assert.equal(card.effects?.length, 1);
  const eff = card.effects![0];
  assert.equal(eff.kind, "QUICK");
  assert.ok(
    eff.onActivation?.some(
      (m) =>
        m.move === "PLAYER_EFFECT" &&
        m.oath === true &&
        !m.until &&
        m.effect?.applies?.some((a) => a.effect === "CANNOT_TO_HAND"),
    ),
  );
  assert.ok(
    eff.requires?.some(
      (r) =>
        "not" in r &&
        "exists" in r.not &&
        "happened" in r.not.exists &&
        r.not.exists.happened.duringDuel === true,
    ),
  );
  const parts = eff.does!;
  assert.equal(parts.length, 3);
  assert.equal(parts[0].mode, 1);
  assert.equal(parts[0].moves?.[0]?.move, "PLAYER_EFFECT");
  assert.equal(parts[0].moves?.[0]?.effect?.kind, "AUTO");
  assert.equal(parts[0].moves?.[0]?.effect?.event, "TO_HAND");
  assert.equal(parts[0].moves?.[0]?.effect?.does?.[0]?.moves?.[0]?.move, "DRAW");
  assert.equal(parts[1].mode, 1);
  assert.equal(parts[1].link, "AND");
  assert.equal(parts[1].moves?.[0]?.times, 2);
  assert.equal(parts[2].mode, 2);
  assert.equal(parts[2].moves?.[0]?.move, "DRAW");
});

test("46983930 Stars of Raise Moon reads uniqueThisTurn placement and both-player Main Deck lock", () => {
  const card = read(46983930);
  assert.equal(card.effects?.length, 2);
  const act = card.effects![0];
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.does?.[0]?.moves?.[0]?.move, "TO_DECK");
  assert.deepEqual(act.does?.[0]?.moves?.[0]?.deckPlace, ["DECKTOP"]);
  assert.equal(act.does?.[0]?.moves?.[0]?.uniqueThisTurn, "NAME");
  assert.equal(act.does?.[1]?.link, "AND");
  assert.ok(
    act.does?.[1]?.moves?.[0]?.effect?.applies?.some(
      (a) =>
        a.effect === "CANNOT_TO_HAND" &&
        JSON.stringify(a.to) === JSON.stringify({ players: "BOTH" }),
    ),
  );
});

test("9362643 The Bright Lights of Raise Moon reads Duel lock across both effects", () => {
  const card = read(9362643);
  assert.equal(card.effects?.length, 2);
  for (const eff of card.effects!) {
    assert.ok(
      eff.onActivation?.some(
        (m) =>
          m.move === "PLAYER_EFFECT" &&
          m.oath === true &&
          !m.until &&
          m.effect?.applies?.some((a) => a.effect === "CANNOT_TO_HAND"),
      ),
    );
    assert.ok(
      eff.requires?.some(
        (r) =>
          "not" in r &&
          "exists" in r.not &&
          "happened" in r.not.exists &&
          r.not.exists.happened.duringDuel === true,
      ),
    );
  }
});
