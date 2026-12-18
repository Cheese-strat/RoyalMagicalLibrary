import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CombinedAdvancor,
  NoEffectAdvancor,
  OcgcoreMessageType,
  SelectCardAdvancor,
  SummonPlaceAdvancor,
  type Advancor,
  type OcgcoreNewCardParams,
} from "koishipro-core.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { Script } from "../src/builders/scriptWriters/library/emit.js";
import { writeRules } from "../src/builders/scriptWriters/library/setup.js";
import { writeSummons } from "../src/builders/scriptWriters/library/summons.js";
import { YGOPRO_DIALECT } from "../src/builders/scriptWriters/YGOPRO/dialect.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { checkScript } from "../src/check.js";
import type { CardSchema, SummonMethod } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const context = { constants: library.constants };

const read = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);

function written(card: CardSchema): string | null {
  const result = writeYgopro(card, context);
  assert.deepEqual(result.unwritten, [], `${card.name}: ${result.unwritten.join("; ")}`);
  return result.script!;
}

function setupAndSummonsOnly(card: CardSchema): string {
  const script = new Script(card.code, card.name, YGOPRO_DIALECT);
  writeRules(script, card);
  writeSummons(script, card);
  if (card.rules.listed) YGOPRO_DIALECT.writeListed(script, card.rules.listed);
  const text = script.render();
  assertConstantsValid(card.code, text);
  return text;
}

function assertConstantsValid(code: number, script: string) {
  const body = script
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  for (const name of body.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? []) {
    assert.ok(library.constants.has(name), `${code}: missing constant ${name}`);
  }
}

function withFusion(code: number, said: Partial<SummonMethod>): CardSchema {
  const card = read(code);
  return { ...card, summons: card.summons!.map((s) => (s.method === "FUSION" ? { ...s, ...said } : s)) };
}

// ---- Card codes ----
const CREATION_RESONATOR = 5780210;
const SCHWARZSCHILD = 6930746;
const GUARDIAN_OF_ORDER = 71799173;
const SINGING_LANIUS = 31314549;
const THE_TRICKY = 14778250;
const TRAP_EATER = 13821299;
const POWER_INVADER = 18842395;
const CYBER_SHARK = 32393580;
const PARSEC = 32872833;
const GENEX_FURNACE = 53944920;
const GAIA_DRAGON = 91949988;
const ARCHFIEND_ZOMBIE_SKULL = 59969392;
const ESSEDARII = 73285669;
const CHAOS_ANGEL = 22850702;
const KEWL_TUNE_TRACK_MAKER = 42781164;
const STARDUST_SIFR = 26268488;
const DOOMZ_GRAFLAREIO = 65848113;
const DIABOLO = 31533473;
const PAIR_CYCROID = 16114248;
const THESEUS = 96334243;
const DOUBLE_DRAGON_LORDS = 65711558;
const GALLANT_BANDIT = 24203749;
const BIANCAVISO = 82159583;
const COUVERTURE = 26435595;
const LUCINA = 13597785;

// Duel fodder
const KOJIKOCY = 1184620;
const ALEXANDRITE = 43096270;
const STARDUST_DRAGON = 44508094;
const SUMMONED_SKULL = 70781052;
const ANDAL = 90582719;
const EXA_BEETLE = 44505297;
const PEARL = 71594310;
const DRAGON_CAPTURE_JAR = 50045299;

// ---- Registration parity & code generation ----

test("PROCEDURE, onlyOne, and custom Normal Summon cards register what MyCard's scripts register", () => {
  for (const code of [
    CREATION_RESONATOR,
    SCHWARZSCHILD,
    GUARDIAN_OF_ORDER,
    SINGING_LANIUS,
    THE_TRICKY,
    TRAP_EATER,
    POWER_INVADER,
    CYBER_SHARK,
    PARSEC,
  ]) {
    const script = written(read(code))!;
    assertConstantsValid(code, script);
    const check = checkScript(library, code, script);
    assert.equal(check.status, "MATCHES", `${code}: ${check.differences.join("; ")}`);
  }
  // Genex Furnace matches EDOPro (s.listed_names={68505803}); MyCard omits AddCodeList and AddSetNameMonsterList
  const furnaceScript = written(read(GENEX_FURNACE))!;
  assertConstantsValid(GENEX_FURNACE, furnaceScript);
  const furnaceCheck = checkScript(library, GENEX_FURNACE, furnaceScript);
  assert.equal(furnaceCheck.status, "DIFFERS");
  assert.deepEqual(furnaceCheck.differences, [
    "setup only in ours: aux.AddCodeList(68505803)",
    "setup only in ours: aux.AddSetNameMonsterList(2)",
  ]);
});

test("alternate Xyz, Synchro Mix, and Contact Fusion register with 0 engine errors and documented parity", () => {
  const gaia = checkScript(library, GAIA_DRAGON, written(read(GAIA_DRAGON)));
  assert.equal(gaia.status, "DIFFERS");
  assert.ok(gaia.differences.every((d) => d.includes("SINGLE_RANGE")), gaia.differences.join("; "));

  const zombie = checkScript(library, ARCHFIEND_ZOMBIE_SKULL, written(read(ARCHFIEND_ZOMBIE_SKULL)));
  assert.equal(zombie.status, "DIFFERS");
  assert.ok(!zombie.differences.some((d) => d.includes("engine reported")));

  const essedarii = checkScript(library, ESSEDARII, written(read(ESSEDARII)));
  assert.equal(essedarii.status, "DIFFERS");
  assert.ok(!essedarii.differences.some((d) => d.includes("engine reported")));
});

test("Synchro Mix, double-Tuner marker, allTypes Tuner, and alternate Xyz with alterop compile cleanly", () => {
  const chaos = setupAndSummonsOnly(read(CHAOS_ANGEL));
  assert.match(
    chaos,
    /aux\.AddSynchroMixProcedure\(c,s\.matfilter,nil,nil,aux\.NonTuner\(Card\.IsAttribute,ATTRIBUTE_LIGHT\+ATTRIBUTE_DARK\),1,99\)/,
  );
  assert.match(chaos, /c:IsTuner\(syncard\)/);

  const trackMaker = setupAndSummonsOnly(read(KEWL_TUNE_TRACK_MAKER));
  assert.match(trackMaker, /aux\.AddSynchroMixProcedure\(c,aux\.Tuner\(Card\.IsSetCard,0x1d5\),nil,nil,aux\.Tuner\(nil\),1,99\)/);
  assert.match(trackMaker, /SetCode\(21142671\)/);

  const sifr = setupAndSummonsOnly(read(STARDUST_SIFR));
  assert.match(sifr, /aux\.AddSynchroProcedure\(c,aux\.FilterBoolFunction\(Card\.IsSynchroType,TYPE_SYNCHRO\),aux\.NonTuner\(Card\.IsSynchroType,TYPE_SYNCHRO\),2\)/);

  const doomz = setupAndSummonsOnly(read(DOOMZ_GRAFLAREIO));
  assert.match(doomz, /aux\.AddXyzProcedure\(c,nil,5,3,s\.ovfilter,aux\.Stringid\(id,0\),3,s\.xyzop\)/);
  assert.match(doomz, /Duel\.GetFlagEffect\(tp,id\)==0/);
  assert.match(doomz, /Duel\.RegisterFlagEffect\(tp,id,RESET_PHASE\+PHASE_END,EFFECT_FLAG_OATH,1\)/);
});

test("Fusion materialsRequire, Fusion Tuner role, multi-kind Link lcheck, custom Tribute, and Pendulum setup compile cleanly", () => {
  const diabolo = setupAndSummonsOnly(withFusion(DIABOLO, { withoutMaterials: true }));
  assert.match(diabolo, /aux\.AddFusionProcFunRep\(c,s\.ffilter,2,true\)/);
  assert.match(diabolo, /sg:IsExists\(Card\.IsFusionAttribute,1,c,c:GetFusionAttribute\(\)\)/);
  assert.match(diabolo, /not sg:IsExists\(Card\.IsRace,1,c,c:GetRace\(\)\)/);

  const pairCycroid = setupAndSummonsOnly(withFusion(PAIR_CYCROID, { withoutMaterials: true }));
  assert.match(pairCycroid, /sg:IsExists\(Card\.IsFusionCode,1,c,c:GetFusionCode\(\)\)/);

  const theseus = written(withFusion(THESEUS, { withoutMaterials: true }))!;
  assert.match(theseus, /aux\.AddFusionProcFunRep\(c,aux\.FilterBoolFunction\(Card\.IsFusionType,TYPE_TUNER\),2,true\)/);
  assert.equal(checkScript(library, THESEUS, theseus).status, "MATCHES");

  const lords = setupAndSummonsOnly(read(DOUBLE_DRAGON_LORDS));
  assert.match(lords, /aux\.AddLinkProcedure\(c,aux\.FilterBoolFunction\(Card\.IsLinkRace,RACE_BEASTWARRIOR\),2,2,s\.lcheck\)/);
  assert.match(lords, /c:IsLinkAttribute\(ATTRIBUTE_WIND\) and c:IsLinkSetCard\(0x137\)/);

  const bandit = setupAndSummonsOnly(read(GALLANT_BANDIT));
  assert.match(bandit, /SetCode\(EFFECT_ADD_EXTRA_TRIBUTE\)/);
  assert.match(bandit, /SetTargetRange\(LOCATION_HAND,LOCATION_MZONE\)/);
  assert.match(bandit, /SetValue\(POS_FACEUP_ATTACK\)/);

  const biancaviso = setupAndSummonsOnly(read(BIANCAVISO));
  assert.match(biancaviso, /SetCode\(EFFECT_SUMMON_PROC\)/);
  assert.match(biancaviso, /SetValue\(SUMMON_TYPE_ADVANCE\)/);
  assert.doesNotMatch(biancaviso, /EFFECT_SET_PROC/);

  const couverture = setupAndSummonsOnly(withFusion(COUVERTURE, { withoutMaterials: true }));
  assert.match(couverture, /\tc:EnableReviveLimit\(\)/);
  assert.match(couverture, /\taux\.EnablePendulumAttribute\(c,false\)/);
  assert.doesNotMatch(couverture, /EnableReviveLimitPendulumSummonable/);

  const lucina = setupAndSummonsOnly(read(LUCINA));
  assert.match(lucina, /Duel\.GetLocationCount\(tp,LOCATION_MZONE,tp,LOCATION_REASON_TOFIELD,0x4\)>0/);
  assert.match(lucina, /return 0,0x4/);
});

test("setup rules for counters, listed tables, EnableUnsummonable, and Main Deck Pendulum revive limit", () => {
  const synthetic: CardSchema = {
    code: 99999999,
    name: "Synthetic Setup Test",
    printed: {
      kind: "MONSTER",
      frame: "EFFECT",
      abilities: ["PENDULUM"],
      attribute: "LIGHT",
      race: "SPELLCASTER",
      level: 10,
      atk: 3000,
      def: 2500,
      scales: { left: 4, right: 4 },
    },
    rules: {
      mustBeProperlySummoned: true,
      cannotNormalSummon: true,
      onlyOne: { side: "BOTH", card: { archetypes: [0x10], places: ["MZONE"] } },
      counters: [0x1001],
      listed: {
        materialArchetypes: [0x8],
        countersPlaced: [0x100e],
        countersMentioned: [0x6a],
      },
    },
    summons: [{ method: "PENDULUM", from: ["HAND", "EXTRA"] }],
    effects: [{ kind: "ACTIVATE", fromProcedure: false, inSummons: false, mandatory: false, targets: false, offered: { own: [], opponent: [] } }],
    source: { readerVersion: "test", scriptHash: "" },
  };
  const out = setupAndSummonsOnly(synthetic);
  assert.match(out, /aux\.EnableReviveLimitPendulumSummonable\(c,LOCATION_HAND\+LOCATION_EXTRA\)/);
  assert.match(out, /c:EnableUnsummonable\(\)/);
  assert.match(out, /c:SetUniqueOnField\(1,1,aux\.FilterBoolFunction\(Card\.IsSetCard,0x10\),LOCATION_MZONE\)/);
  assert.match(out, /c:EnableCounterPermit\(0x1001\)/);
  assert.match(out, /s\.material_setcode=0x8/);
  assert.match(out, /s\.counter_add_list=\{0x100e\}/);
  assert.match(out, /s\.mentioned_counter=\{\[0x6a\]=true\}/);
  assert.match(out, /aux\.EnablePendulumAttribute\(c,false\)/);
});

// ---- Live koishipro-core.js mini-duels ----

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, MSET: 3, ACTIVATE: 5 };

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}

interface Idle {
  summonableCards: IdleCard[];
  spSummonableCards: IdleCard[];
  msetableCards: IdleCard[];
  activatableCards: IdleCard[];
  prepareResponse(type: number, option: IdleCard): Uint8Array;
}

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

function duel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  choose: (idle: Idle, turn: number) => Uint8Array | undefined,
  picks: Parameters<typeof SelectCardAdvancor> = [],
) {
  const run = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 1 });
      for (const player of [0, 1])
        for (let i = 0; i < 10; i++) d.newCard({ ...makeCard(KOJIKOCY, DECK, i, player), position: POS_FACEDOWN_DEFENSE });
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let idles = 0;
      const idle: Advancor = (message) => ("spSummonableCards" in message ? choose(message as unknown as Idle, idles++) : undefined);
      const advancor = CombinedAdvancor(idle, SelectCardAdvancor(...picks), SummonPlaceAdvancor(), NoEffectAdvancor());
      for (const _ of d.advance(advancor));
      return d;
    } catch (error) {
      d.endDuel();
      throw error;
    }
  };
  scriptErrors = [];
  let withScripts = run;
  for (const [code, text] of Object.entries(scripts)) {
    const inner = withScripts;
    withScripts = () => library.withScript(Number(code), text, inner);
  }
  const d = withScripts();
  return { duel: d, errors: scriptErrors };
}

const at = (cards: IdleCard[], code: number) => cards.find((c) => c.code === code);
const onField = (d: ReturnType<typeof duel>["duel"], code: number, player = 0) => {
  const field = d.queryFieldCard({ player, location: MZONE, queryFlag: 0x1 });
  return (field.cards ?? []).some((c) => c?.code === code);
};

test("in a duel, Creation Resonator can Special Summon from hand only with a Level 8 Synchro", () => {
  const script = written(read(CREATION_RESONATOR))!;
  const noSynchro = duel(
    { [CREATION_RESONATOR]: script },
    [makeCard(KOJIKOCY, MZONE, 0), makeCard(CREATION_RESONATOR, HAND, 0)],
    (idle) => {
      assert.equal(!!at(idle.spSummonableCards, CREATION_RESONATOR), false);
      return undefined;
    },
  );
  noSynchro.duel.endDuel();
  assert.deepEqual(noSynchro.errors, []);

  let offered = false;
  const withSynchro = duel(
    { [CREATION_RESONATOR]: script },
    [makeCard(STARDUST_DRAGON, MZONE, 0), makeCard(CREATION_RESONATOR, HAND, 0)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      const res = at(idle.spSummonableCards, CREATION_RESONATOR);
      offered = !!res;
      return res && idle.prepareResponse(IDLE.SPSUMMON, res);
    },
  );
  try {
    assert.deepEqual(withSynchro.errors, []);
    assert.ok(offered);
    assert.ok(onField(withSynchro.duel, CREATION_RESONATOR));
  } finally {
    withSynchro.duel.endDuel();
  }
});

test("in a duel, Guardian of Order enforces SetUniqueOnField after its Special Summon", () => {
  const script = written(read(GUARDIAN_OF_ORDER))!;
  let offeredTurn0 = false;
  let offeredTurn1: boolean | undefined;
  const { duel: d, errors } = duel(
    { [GUARDIAN_OF_ORDER]: script },
    [
      makeCard(ALEXANDRITE, MZONE, 0),
      makeCard(ALEXANDRITE, MZONE, 1),
      makeCard(GUARDIAN_OF_ORDER, HAND, 0),
      makeCard(GUARDIAN_OF_ORDER, HAND, 1),
    ],
    (idle, turn) => {
      const g = at(idle.spSummonableCards, GUARDIAN_OF_ORDER);
      if (turn === 0) {
        offeredTurn0 = !!g;
        return g && idle.prepareResponse(IDLE.SPSUMMON, g);
      }
      if (turn === 1) offeredTurn1 = !!g;
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.equal(offeredTurn0, true);
    assert.equal(offeredTurn1, false, "second copy was offered despite SetUniqueOnField");
    assert.ok(onField(d, GUARDIAN_OF_ORDER));
  } finally {
    d.endDuel();
  }
});

test("in a duel, The Tricky discards another card in hand to Special Summon and excludes itself", () => {
  const script = written(read(THE_TRICKY))!;
  const alone = duel({ [THE_TRICKY]: script }, [makeCard(THE_TRICKY, HAND, 0)], (idle) => {
    assert.equal(!!at(idle.spSummonableCards, THE_TRICKY), false);
    return undefined;
  });
  alone.duel.endDuel();
  assert.deepEqual(alone.errors, []);

  const withCost = duel(
    { [THE_TRICKY]: script },
    [makeCard(THE_TRICKY, HAND, 0), makeCard(KOJIKOCY, HAND, 1)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      const t = at(idle.spSummonableCards, THE_TRICKY);
      return t && idle.prepareResponse(IDLE.SPSUMMON, t);
    },
    [{ code: KOJIKOCY }],
  );
  try {
    assert.deepEqual(withCost.errors, []);
    assert.ok(onField(withCost.duel, THE_TRICKY));
  } finally {
    withCost.duel.endDuel();
  }
});

test("in a duel, Trap Eater sends opponent's face-up Trap to GY to Special Summon", () => {
  const script = written(read(TRAP_EATER))!;
  const { duel: d, errors } = duel(
    { [TRAP_EATER]: script },
    [makeCard(DRAGON_CAPTURE_JAR, SZONE, 0, 1, POS_FACEUP_ATTACK), makeCard(TRAP_EATER, HAND, 0)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      const te = at(idle.spSummonableCards, TRAP_EATER);
      assert.ok(te);
      return idle.prepareResponse(IDLE.SPSUMMON, te);
    },
    [{ code: DRAGON_CAPTURE_JAR }],
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(onField(d, TRAP_EATER));
  } finally {
    d.endDuel();
  }
});

test("in a duel, Power Invader Normal Summons without Tribute only when opponent controls 2+ monsters", () => {
  const script = written(read(POWER_INVADER))!;
  const oneOpp = duel(
    { [POWER_INVADER]: script },
    [makeCard(KOJIKOCY, MZONE, 0, 1), makeCard(POWER_INVADER, HAND, 0)],
    (idle) => {
      assert.equal(!!at(idle.summonableCards, POWER_INVADER), false);
      return undefined;
    },
  );
  oneOpp.duel.endDuel();
  assert.deepEqual(oneOpp.errors, []);

  const twoOpp = duel(
    { [POWER_INVADER]: script },
    [makeCard(KOJIKOCY, MZONE, 0, 1), makeCard(KOJIKOCY, MZONE, 1, 1), makeCard(POWER_INVADER, HAND, 0)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      const pi = at(idle.summonableCards, POWER_INVADER);
      assert.ok(pi);
      return idle.prepareResponse(IDLE.SUMMON, pi);
    },
  );
  try {
    assert.deepEqual(twoOpp.errors, []);
    assert.ok(onField(twoOpp.duel, POWER_INVADER));
  } finally {
    twoOpp.duel.endDuel();
  }
});

test("in a duel, Gaia Dragon Xyz Summons onto a face-up Rank 6 Xyz Monster", () => {
  const script = written(read(GAIA_DRAGON))!;
  const { duel: d, errors } = duel(
    { [GAIA_DRAGON]: script },
    [makeCard(EXA_BEETLE, MZONE, 0), makeCard(GAIA_DRAGON, EXTRA, 0)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      const gd = at(idle.spSummonableCards, GAIA_DRAGON);
      assert.ok(gd);
      return idle.prepareResponse(IDLE.SPSUMMON, gd);
    },
    [{ code: EXA_BEETLE }],
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(onField(d, GAIA_DRAGON));
  } finally {
    d.endDuel();
  }
});

test("in a duel, Gladiator Beast Essedarii Contact Fusions from field to Extra Deck", () => {
  const script = written(read(ESSEDARII))!;
  const { duel: d, errors } = duel(
    { [ESSEDARII]: script },
    [makeCard(ANDAL, MZONE, 0), makeCard(ANDAL, MZONE, 1), makeCard(ESSEDARII, EXTRA, 0)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      const es = at(idle.spSummonableCards, ESSEDARII);
      assert.ok(es);
      return idle.prepareResponse(IDLE.SPSUMMON, es);
    },
    [{ code: ANDAL }, { code: ANDAL }],
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(onField(d, ESSEDARII));
  } finally {
    d.endDuel();
  }
});

test("in a duel, Chaos Angel Synchro Mix Summons with non-Tuner DARK and LIGHT monsters", () => {
  const script = setupAndSummonsOnly(read(CHAOS_ANGEL));
  const { duel: d, errors } = duel(
    { [CHAOS_ANGEL]: script },
    [makeCard(SUMMONED_SKULL, MZONE, 0), makeCard(ALEXANDRITE, MZONE, 1), makeCard(CHAOS_ANGEL, EXTRA, 0)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      const ca = at(idle.spSummonableCards, CHAOS_ANGEL);
      assert.ok(ca);
      return idle.prepareResponse(IDLE.SPSUMMON, ca);
    },
    [{ code: SUMMONED_SKULL }, { code: ALEXANDRITE }],
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(onField(d, CHAOS_ANGEL));
  } finally {
    d.endDuel();
  }
});

test("in a duel, The Great Gallant Bandit Tribute Summons using hand and opponent field while controlling no monsters", () => {
  const script = setupAndSummonsOnly(read(GALLANT_BANDIT));
  const { duel: d, errors } = duel(
    { [GALLANT_BANDIT]: script },
    [makeCard(KOJIKOCY, MZONE, 0, 1), makeCard(ALEXANDRITE, HAND, 0), makeCard(GALLANT_BANDIT, HAND, 1)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      const gb = at(idle.summonableCards, GALLANT_BANDIT);
      assert.ok(gb);
      return idle.prepareResponse(IDLE.SUMMON, gb);
    },
    [{ code: KOJIKOCY }, { code: ALEXANDRITE }],
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(onField(d, GALLANT_BANDIT));
  } finally {
    d.endDuel();
  }
});

test("in a duel, Clown Crew Biancaviso Tribute Summons face-up with 1 Extra Deck monster instead of 2 Tributes", () => {
  const script = setupAndSummonsOnly(read(BIANCAVISO));
  const { duel: d, errors } = duel(
    { [BIANCAVISO]: script },
    [makeCard(PEARL, MZONE, 0), makeCard(BIANCAVISO, HAND, 0)],
    (idle, turn) => {
      if (turn > 0) return undefined;
      assert.equal(!!at(idle.msetableCards, BIANCAVISO), false, "BIANCAVISO allowed face-down Set despite positions:[FACEUP]");
      const bv = at(idle.summonableCards, BIANCAVISO);
      assert.ok(bv);
      return idle.prepareResponse(IDLE.SUMMON, bv);
    },
    [{ code: PEARL }],
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(onField(d, BIANCAVISO));
  } finally {
    d.endDuel();
  }
});
