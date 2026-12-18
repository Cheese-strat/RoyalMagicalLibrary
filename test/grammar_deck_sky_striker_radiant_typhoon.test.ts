// Task 051: Sky Striker, Radiant Typhoon Sky Striker, and Azalea remainders (13 cards).
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import type { CardSchema, EffectSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
const card = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const effects = (code: number): EffectSchema[] => card(code).effects ?? [];

const TARGET_CARDS: [number, string][] = [
  [63288573, "Sky Striker Ace - Kagari"],
  [8491308, "Sky Striker Ace - Hayate"],
  [90673288, "Sky Striker Ace - Shizuku"],
  [12421694, "Sky Striker Ace - Kaina"],
  [98462037, "Sky Striker Ace - Azalea"],
  [52340444, "Sky Striker Mecha - Hornet Drones"],
  [9726840, "Sky Striker Mobilize - Linkage!"],
  [34433770, "Sky Striker Special Maneuver - Lemnisgate!"],
  [24010609, "Sky Striker Mecha Modules - Multirole"],
  [25072579, "Prototype Sky Striker Ace - Amatsu"],
  [75147529, "Sky Striker Ace - Zeke"],
  [63013339, "Sky Striker Ace - Camellia"],
  [20508881, "Radiant Typhoon Vision"],
];

test("all 13 Sky Striker & Radiant Typhoon target cards read completely", () => {
  for (const [code, name] of TARGET_CARDS) {
    assert.equal(card(code).name, name, `${code}`);
  }
});

test("Kagari, Hayate, Shizuku, Kaina: non-Attribute Link materials", () => {
  const cases: [number, string][] = [
    [63288573, "FIRE"],
    [8491308, "WIND"],
    [90673288, "WATER"],
    [12421694, "EARTH"],
  ];
  for (const [code, attr] of cases) {
    const link = card(code).summons?.find((s) => s.method === "LINK");
    assert.ok(link, `${code} has LINK summon`);
    assert.deepEqual(link.materials, [
      {
        count: { min: 1, max: 1 },
        role: "ANY",
        card: { none: [{ attributes: [attr] }], archetypes: [0x1115] },
      },
    ]);
  }
});

test("Shizuku (90673288): End Phase search with a name different from cards in GY", () => {
  const [, epSearch] = effects(90673288);
  assert.equal(epSearch.kind, "TRIGGER");
  assert.equal(epSearch.event, "PHASE_END");
  const move = epSearch.does?.[0]?.moves?.[0];
  assert.equal(move?.move, "TO_HAND");
  assert.deepEqual(move?.from, { own: ["DECK"] });
  assert.deepEqual(move?.card?.none, [
    {
      needs: [
        {
          count: 1,
          from: { own: ["GRAVE"] },
          card: { names: [{ code: { who: "CHECKED_CARD" } }] },
          targetable: false,
        },
      ],
    },
  ]);
});

test("Kaina (12421694): non-chain AUTO LP gain on CHAIN_SOLVED after Sky Striker Spell activation", () => {
  const [, gain] = effects(12421694);
  assert.equal(gain.kind, "AUTO");
  assert.equal(gain.event, "CHAIN_SOLVED");
  assert.deepEqual(gain.requires, [
    { player: { which: "REASON", is: "OWN" } },
    { chainLink: { types: ["SPELL"], card: { archetypes: [0x115] }, activatedWhileOnField: true } },
  ]);
  assert.deepEqual(gain.does?.[0]?.moves, [
    { move: "GAIN_LP", amount: 100, player: "OWN", reasons: ["EFFECT"] },
  ]);
});

test("Azalea (98462037): LIGHT and/or DARK materials, 3 or less Spells in GY, Damage Step battle destroy", () => {
  const azalea = card(98462037);
  const link = azalea.summons?.find((s) => s.method === "LINK");
  assert.deepEqual(link?.materials, [
    { count: { min: 2, max: 2 }, role: "ANY", card: { attributes: ["LIGHT", "DARK"] } },
  ]);
  const [, onSp, onBattle] = azalea.effects ?? [];
  assert.equal(onSp.kind, "TRIGGER");
  assert.equal(onSp.does?.length, 2);
  assert.deepEqual(onSp.does?.[1]?.requires, [
    {
      not: {
        atLeast: 4,
        of: { matching: { count: 4, from: { own: ["GRAVE"] }, card: { types: ["SPELL"] }, targetable: false } },
      },
    },
  ]);
  assert.equal(onBattle.kind, "TRIGGER");
  assert.equal(onBattle.event, "BATTLE_START");
  assert.equal(onBattle.does?.[0]?.moves?.[0]?.move, "DESTROY");
  assert.deepEqual(onBattle.does?.[0]?.moves?.[0]?.cards, { who: "BATTLE_TARGET" });
});

test("Hornet Drones (52340444): Token cannot be Tributed and becomes 1500/1500 with 3+ Spells in GY", () => {
  const [act] = effects(52340444);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.does?.length, 2);
  const [summon, noTribute] = act.does![0].moves!;
  assert.equal(summon.move, "SPECIAL_SUMMON");
  assert.deepEqual(summon.cards, { token: 52340445 });
  assert.deepEqual(summon.position, ["FACEUP_DEFENSE"]);
  assert.equal(noTribute.move, "GIVE_EFFECT");
  assert.deepEqual(noTribute.cards, { moved: "SPECIAL_SUMMON" });
  assert.deepEqual(
    noTribute.effect?.applies?.map((a) => a.effect),
    ["UNRELEASABLE_SUM", "UNRELEASABLE_NONSUM"],
  );
  const boost = act.does![1];
  assert.equal(boost.link, "AND_IF_YOU_DO");
  assert.deepEqual(boost.requires, [
    {
      atLeast: 3,
      of: { matching: { count: 3, from: { own: ["GRAVE"] }, card: { types: ["SPELL"] }, targetable: false } },
    },
  ]);
  assert.deepEqual(
    boost.moves?.[0]?.effect?.applies?.map((a) => [a.effect, a.value]),
    [
      ["SET_ATTACK", 1500],
      ["SET_DEFENSE", 1500],
    ],
  );
});

test("Linkage! (9726840): 1 LIGHT and 1 DARK Sky Striker Ace check + 1000 ATK boost to Summoned monster", () => {
  const [act] = effects(9726840);
  assert.equal(act.kind, "ACTIVATE");
  const atkPart = act.does!.at(-1)!;
  assert.equal(atkPart.link, "AND_IF_YOU_DO");
  assert.deepEqual(atkPart.requires, [
    {
      oneOfEach: {
        in: {
          all: {
            from: { own: ["MZONE", "GRAVE"] },
            card: {
              archetypes: [0x1115],
              types: ["MONSTER"],
              states: ["FACEUP"],
            },
          },
        },
        attributes: ["LIGHT", "DARK"],
      },
    },
  ]);
  assert.equal(atkPart.moves?.[0]?.move, "GIVE_EFFECT");
  assert.deepEqual(atkPart.moves?.[0]?.cards, { moved: "SPECIAL_SUMMON" });
  assert.deepEqual(atkPart.moves?.[0]?.effect?.applies, [
    { effect: "UPDATE_ATTACK", to: "THIS_CARD", value: 1000 },
  ]);
});

test("Lemnisgate! (34433770): equal-count target + return up to floor(shuffled/3) cards", () => {
  const [act, gyLink] = effects(34433770);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.targets, true);
  const shuffle = act.does![0].moves![0];
  assert.equal(shuffle.move, "TO_DECK");
  assert.deepEqual(shuffle.count, { min: 2, max: 99 });
  assert.equal(shuffle.pickRequires?.length, 2);
  assert.deepEqual(shuffle.pickRequires?.[1], {
    compare: {
      value: { countOf: { among: { cards: { ref: "TARGET" }, card: { archetypes: [0x1115], types: ["MONSTER"] } } } },
      is: "EQUAL",
      to: { countOf: { among: { cards: { ref: "TARGET" }, card: { archetypes: [0x115], types: ["SPELL"] } } } },
    },
  });
  const bouncePart = act.does![1];
  assert.equal(bouncePart.link, "THEN");
  assert.equal(bouncePart.optional, true);
  assert.deepEqual(bouncePart.requires, [
    { compare: { value: { divide: [{ countOf: { moved: "TO_DECK" } }, 3], round: "DOWN" }, is: "AT_LEAST", to: 1 } },
  ]);
  const bounce = bouncePart.moves![0];
  assert.equal(bounce.move, "TO_HAND");
  assert.deepEqual(bounce.count, {
    min: 1,
    max: { divide: [{ countOf: { moved: "TO_DECK" } }, 3], round: "DOWN" },
  });
  assert.equal(gyLink.kind, "TRIGGER");
  assert.equal(gyLink.does?.[0]?.moves?.[0]?.move, "LINK_SUMMON");
});

test("Multirole (24010609): response lock with hard alsoLimit + End Phase Set up to whileOnField activations", () => {
  const [, sendLock, epSet] = effects(24010609);
  assert.equal(sendLock.kind, "IGNITION");
  assert.equal(sendLock.limit?.shared, "COPY");
  assert.equal(sendLock.alsoLimit?.shared, "NAME");
  const playerLock = sendLock.does![1].moves![0];
  assert.equal(playerLock.move, "PLAYER_EFFECT");
  assert.deepEqual(playerLock.until, ["END_PHASE"]);
  assert.equal(playerLock.effect?.kind, "AUTO");
  assert.equal(playerLock.effect?.event, "CHAINING");
  assert.deepEqual(playerLock.effect?.does?.[0]?.moves?.[0], {
    move: "CHAIN_LIMIT",
    canRespond: "YOU",
    until: ["THIS_CHAIN_LINK"],
    reasons: ["EFFECT"],
  });

  assert.equal(epSet.kind, "TRIGGER");
  assert.equal(epSet.event, "PHASE_END");
  const [setMove, banishRedirect] = epSet.does![0].moves!;
  assert.equal(setMove.move, "SET");
  assert.deepEqual(setMove.count, {
    min: 1,
    max: {
      activations: {
        player: "OWN",
        types: ["SPELL"],
        effectTypes: ["ACTIVATE"],
        card: { archetypes: [0x115] },
        whileOnField: true,
      },
    },
  });
  assert.equal(banishRedirect.move, "GIVE_EFFECT");
  assert.deepEqual(banishRedirect.effect?.applies, [
    { effect: "LEAVE_FIELD_REDIRECT", to: "THIS_CARD", value: "LOCATION_REMOVED" },
  ]);
});

test("Amatsu (25072579): CHANGE_EFFECT on 2000+ ATK opponent monster + attack-declared destroy", () => {
  const [changeEff, onAtk] = effects(25072579);
  assert.equal(changeEff.kind, "QUICK");
  assert.equal(changeEff.event, "CHAINING");
  assert.deepEqual(changeEff.requires, [
    { player: { which: "REASON", is: "OPPONENT" } },
    {
      chainLink: {
        types: ["MONSTER"],
        from: ["MZONE"],
        card: { numbers: { ATTACK: { min: 2000 } } },
      },
    },
  ]);
  const replaceMove = changeEff.does![0].moves![0];
  assert.equal(replaceMove.move, "CHANGE_EFFECT");
  assert.equal(replaceMove.parts?.[0]?.moves?.[0]?.move, "DESTROY");
  assert.deepEqual(replaceMove.parts?.[0]?.moves?.[0]?.from, { opponent: ["MZONE"] });

  assert.equal(onAtk.kind, "TRIGGER");
  assert.equal(onAtk.event, "ATTACK_ANNOUNCE");
  assert.equal(onAtk.targets, true);
});

test("Zeke (75147529): temporary banish until opponent's next End Phase", () => {
  const [, onLink] = effects(75147529);
  assert.equal(onLink.kind, "TRIGGER");
  const banish = onLink.does?.[0]?.moves?.[0];
  assert.equal(banish?.move, "BANISH");
  assert.deepEqual(banish?.until, ["OPPONENT_NEXT_END_PHASE"]);
});

test("Camellia (63013339): 3 or less Spells in GY + shift control to owner during End Phase", () => {
  const [mill, revive] = effects(63013339);
  assert.equal(mill.kind, "IGNITION");
  assert.deepEqual(mill.requires, [
    {
      not: {
        atLeast: 4,
        of: { matching: { count: 4, from: { own: ["GRAVE"] }, card: { types: ["SPELL"] }, targetable: false } },
      },
    },
  ]);
  assert.equal(revive.kind, "TRIGGER");
  const [sp, shift] = revive.does![0].moves!;
  assert.equal(sp.move, "SPECIAL_SUMMON");
  assert.equal(sp.player, "OPPONENT");
  assert.equal(shift.move, "PLAYER_EFFECT");
  assert.deepEqual(shift.until, ["END_PHASE"]);
  assert.deepEqual(shift.effect?.does?.[0]?.moves?.[0], {
    move: "TAKE_CONTROL",
    cards: { who: "THIS_CARD" },
    pick: "THIS_CARD",
    ofOwner: true,
    reasons: ["EFFECT"],
  });
});

test("Radiant Typhoon Vision (20508881): conditional hand discard or discard entire hand (OTHERWISE)", () => {
  const [onDestroy, act] = effects(20508881);
  assert.equal(onDestroy.kind, "TRIGGER");
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.modes?.length, 2);
  const mode1Parts = act.does!.filter((p) => p.mode === 1);
  assert.equal(mode1Parts.length, 3);
  assert.equal(mode1Parts[0].moves?.[0]?.move, "DRAW");
  assert.equal(mode1Parts[1].link, "THEN");
  assert.equal(mode1Parts[1].moves?.[0]?.move, "DISCARD");
  assert.deepEqual(mode1Parts[1].moves?.[0]?.count, { min: 1, max: 1 });
  assert.equal(mode1Parts[2].link, "OTHERWISE");
  assert.equal(mode1Parts[2].moves?.[0]?.move, "DISCARD");
  assert.equal(mode1Parts[2].moves?.[0]?.count, "ALL");
});
