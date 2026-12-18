import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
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
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { constantsIn } from "../src/builders/scriptWriters/library/writer.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { checkScript } from "../src/check.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const tokenStats = createTokenStatsLookup(library.db);
const writerContext = { constants: library.constants, tokenStats };

const loadExpected = (code: number): CardSchema =>
  JSON.parse(readFileSync(`test/expected/${code}.json`, "utf8")) as CardSchema;

const readCard = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);

function mustWrite(card: CardSchema): string {
  const res = writeYgopro(card, writerContext);
  assert.deepEqual(res.unwritten, [], `${card.code} (${card.name}) should write cleanly`);
  assert.equal(typeof res.script, "string", `${card.code} (${card.name}) should emit a script`);
  for (const name of constantsIn(res.script!)) {
    assert.ok(library.constants.has(name), `${card.code}: constant.lua missing ${name}`);
  }
  return res.script!;
}

// Card codes from official/ygopro-database/locales/en-US/cards.cdb
const KOJIKOCY = 1184620; // Lv 4 EARTH Warrior Normal
const ALEXANDRITE_DRAGON = 43096270; // Lv 4 LIGHT Normal
const SUMMONED_SKULL = 70781052; // Lv 6 DARK Normal
const BLUE_EYES = 89631139; // Lv 8 LIGHT Dragon Normal
const BLUE_EYES_ULTIMATE = 23995346; // Lv 12 LIGHT Dragon Fusion: "Blue-Eyes White Dragon" x3
const BLACK_LUSTER_SOLDIER = 5405694; // Lv 8 EARTH Ritual
const BLACK_LUSTER_RITUAL = 55761792; // Ritual Spell
const POLYMERIZATION = 24094653; // Fusion Spell
const EFFECT_VEILER = 97268402; // Lv 1 LIGHT Effect Tuner
const SALAMANGREAT_BALELYNX = 14812471; // Link-1 FIRE Cyberse Effect
const CHAOS_ANGEL = 22850702; // Lv 10 DARK Synchro
const SP_LITTLE_KNIGHT = 29301450; // Link-2 DARK Warrior
const NIBIRU = 27204311; // Primal Being
const TY_PHON = 93039339; // Super Starslayer TY-PHON - Sky Crisis
const MULCHARMY_FUWALOS = 42141493;
const DROLL = 94145021; // Droll & Lock Bird
const CLOWN_SOIREE = 70058649; // Clown Crew Soiree Operations (Normal Trap, modal)
const CLOWN_BIANCAVISO = 82159583; // Clown Crew monster
const VIDOLIUM = 70488851;
const CLOWN_REHEARSAL = 20448151;
const ELFNOTE_LUCINA = 13597785;
const PACKBIT = 72444406;
const ELFNOTE_POWER_PATRON = 12375297;
const ROTA = 32807846; // Reinforcement of the Army

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;
const POS_FACEUP_ATTACK = 0x1;
const POS_FACEDOWN_DEFENSE = 0x8;
const IDLE = { SUMMON: 0, SPSUMMON: 1, MSET: 3, SSET: 4, ACTIVATE: 5, TO_EP: 7 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
}

interface IdleMsg {
  player: number;
  summonableCards: IdleCard[];
  spSummonableCards: IdleCard[];
  activatableCards: IdleCard[];
  prepareResponse(type: number, option?: IdleCard): Uint8Array;
}

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE || location === SZONE || location === GRAVE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const at = (cards: IdleCard[], code: number) => cards.find((c) => c.code === code);
const fieldCards = (d: ReturnType<typeof library.wrapper.createDuel>, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number, duel: ReturnType<typeof library.wrapper.createDuel>) => Uint8Array | undefined,
  opts?: { deckCount?: number },
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      const deckN = opts?.deckCount ?? 10;
      for (let i = 0; i < deckN; i++) {
        d.newCard({ ...makeCard(KOJIKOCY, DECK, i, 0), position: POS_FACEDOWN_DEFENSE });
        d.newCard({ ...makeCard(KOJIKOCY, DECK, i, 1), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let step = 0;
      const idleAdv: Advancor = (msg) =>
        "spSummonableCards" in msg ? onIdle(msg as unknown as IdleMsg, step++, d) : undefined;
      const promptFallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        return undefined;
      };
      const advancor = CombinedAdvancor(idleAdv, ...advancors, promptFallback, SummonPlaceAdvancor(), NoEffectAdvancor());
      for (const _ of d.advance(advancor));
      return d;
    } catch (err) {
      d.endDuel();
      throw err;
    }
  };
  scriptErrors = [];
  const duel = Object.entries(scripts).reduce<() => ReturnType<typeof library.wrapper.createDuel>>(
    (next, [code, script]) => () => library.withScript(Number(code), script, next),
    exec,
  )();
  const errors = [...scriptErrors];
  return { duel, errors };
}

test("end-to-end writeYgopro compiles flagship cards across all 5 jobs with 0 engine errors", async () => {
  const expectedTargets: Array<{ code: number; patterns: RegExp[] }> = [
    { code: CHAOS_ANGEL, patterns: [/EFFECT_MATERIAL_CHECK/, /ATTRIBUTE_LIGHT/, /ATTRIBUTE_DARK/, /AddSynchroMixProcedure/] },
    { code: SP_LITTLE_KNIGHT, patterns: [/EFFECT_MATERIAL_CHECK/, /REASON_TEMPORARY/, /CheckSubGroup/, /SelectSubGroup/] },
    { code: NIBIRU, patterns: [/s\.global_check/, /IsPlayerCanSpecialSummonMonster/, /GetSum\(Card\.GetBaseAttack\)/] },
    { code: TY_PHON, patterns: [/s\.global_check/, /AddXyzProcedure/, /EFFECT_CANNOT_SUMMON/] },
    { code: MULCHARMY_FUWALOS, patterns: [/EVENT_CHAIN_SOLVED/, /EVENT_PHASE\+PHASE_END/, /s\.global_check/] },
    { code: DROLL, patterns: [/EFFECT_CANNOT_TO_HAND/, /EFFECT_CANNOT_DRAW/, /EFFECT_FLAG_PLAYER_TARGET/] },
    { code: CLOWN_SOIREE, patterns: [/aux\.SelectFromOptions/, /e:IsCostChecked\(\)/] },
    { code: VIDOLIUM, patterns: [/CheckSubGroup/, /SelectSubGroup/, /aux\.SelectFromOptions/] },
    { code: CLOWN_REHEARSAL, patterns: [/AddRitualProc/, /aux\.bfgcost/] },
    { code: ELFNOTE_LUCINA, patterns: [/Duel\.SwapSequence/] },
    { code: PACKBIT, patterns: [/Duel\.MoveToField/, /EFFECT_CHANGE_TYPE/] },
    { code: ELFNOTE_POWER_PATRON, patterns: [/EFFECT_UPDATE_LEVEL/, /Duel\.AdjustAll\(\)/, /Duel\.SynchroSummon/] },
  ];

  for (const { code, patterns } of expectedTargets) {
    const card = loadExpected(code);
    const script = mustWrite(card);
    for (const pat of patterns) {
      assert.match(script, pat, `${code} (${card.name}) missing ${pat}`);
    }
    const chk = checkScript(library, code, script);
    assert.notEqual(chk.status, "ENGINE_ERROR", `${code} (${card.name}) checkScript error: ${chk.differences.join("; ")}`);
  }

  for (const code of [BLACK_LUSTER_RITUAL, POLYMERIZATION]) {
    const card = readCard(code);
    const script = mustWrite(card);
    const chk = checkScript(library, code, script);
    assert.notEqual(chk.status, "ENGINE_ERROR", `${code} (${card.name}) checkScript error: ${chk.differences.join("; ")}`);
  }
});

const isEffectYn = (msg: unknown, targetCode: number): msg is { code: number; prepareResponse(yes: boolean): Uint8Array } =>
  typeof msg === "object" &&
  msg !== null &&
  "code" in msg &&
  "desc" in msg &&
  "position" in msg &&
  !("chains" in msg) &&
  (msg as { code: number }).code === targetCode;

test("duel 1: full writeYgopro Chaos Angel Synchro Summons with LIGHT+DARK, banishes opponent card, and grants material-check buffs", () => {
  const script = mustWrite(loadExpected(CHAOS_ANGEL));
  const chainYes: Advancor = (msg) => {
    if (isEffectYn(msg, CHAOS_ANGEL)) return msg.prepareResponse(true);
    if ("chains" in msg) {
      const m = msg as unknown as {
        chains: Array<{ code: number; desc: number }>;
        prepareResponse(opt: { code: number; desc: number } | null): Uint8Array;
      };
      const ca = m.chains.find((c) => c.code === CHAOS_ANGEL);
      if (ca) return m.prepareResponse(ca);
    }
    return undefined;
  };
  const { duel, errors } = runDuel(
    { [CHAOS_ANGEL]: script },
    [
      makeCard(CHAOS_ANGEL, EXTRA, 0, 0),
      makeCard(ALEXANDRITE_DRAGON, MZONE, 0, 0),
      makeCard(SUMMONED_SKULL, MZONE, 1, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
    ],
    [chainYes, SelectCardAdvancor({ code: ALEXANDRITE_DRAGON }, { code: SUMMONED_SKULL }, { code: KOJIKOCY })],
    (idle, step) => {
      if (step === 0) {
        const ca = at(idle.spSummonableCards, CHAOS_ANGEL);
        assert.ok(ca, "Chaos Angel should be Synchro Summonable with LIGHT + DARK non-Tuners");
        return idle.prepareResponse(IDLE.SPSUMMON, ca);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(fieldCards(duel, MZONE, 0).some((c) => c.code === CHAOS_ANGEL), "Chaos Angel should be in MZone");
    assert.ok(fieldCards(duel, REMOVED, 1).some((c) => c.code === KOJIKOCY), "Opponent monster should be banished by Chaos Angel trigger");
  } finally {
    duel.endDuel();
  }
});

test("duel 2: full writeYgopro S:P Little Knight Link Summons using an Extra Deck monster and triggers material-checked banish", () => {
  const script = mustWrite(loadExpected(SP_LITTLE_KNIGHT));
  const chainYes: Advancor = (msg) => {
    if (isEffectYn(msg, SP_LITTLE_KNIGHT)) return msg.prepareResponse(true);
    if ("chains" in msg) {
      const m = msg as unknown as {
        chains: Array<{ code: number; desc: number }>;
        prepareResponse(opt: { code: number; desc: number } | null): Uint8Array;
      };
      const sp = m.chains.find((c) => c.code === SP_LITTLE_KNIGHT);
      if (sp) return m.prepareResponse(sp);
    }
    return undefined;
  };
  const { duel, errors } = runDuel(
    { [SP_LITTLE_KNIGHT]: script },
    [
      makeCard(SP_LITTLE_KNIGHT, EXTRA, 0, 0),
      makeCard(SALAMANGREAT_BALELYNX, MZONE, 0, 0),
      makeCard(EFFECT_VEILER, MZONE, 1, 0),
      makeCard(KOJIKOCY, MZONE, 0, 1),
    ],
    [chainYes, SelectCardAdvancor({ code: SALAMANGREAT_BALELYNX }, { code: EFFECT_VEILER }, { code: KOJIKOCY })],
    (idle, step) => {
      if (step === 0) {
        const sp = at(idle.spSummonableCards, SP_LITTLE_KNIGHT);
        assert.ok(sp, "S:P Little Knight should be Link Summonable");
        return idle.prepareResponse(IDLE.SPSUMMON, sp);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(fieldCards(duel, MZONE, 0).some((c) => c.code === SP_LITTLE_KNIGHT), "S:P Little Knight should be in MZone");
    assert.ok(fieldCards(duel, REMOVED, 1).some((c) => c.code === KOJIKOCY), "Opponent monster should be banished by S:P trigger");
  } finally {
    duel.endDuel();
  }
});

test("duel 3: full writeYgopro Black Luster Ritual activates from hand and Ritual Summons Black Luster Soldier", () => {
  const script = mustWrite(readCard(BLACK_LUSTER_RITUAL));
  const { duel, errors } = runDuel(
    { [BLACK_LUSTER_RITUAL]: script },
    [
      makeCard(BLACK_LUSTER_RITUAL, HAND, 0, 0),
      makeCard(BLACK_LUSTER_SOLDIER, HAND, 1, 0),
      makeCard(BLUE_EYES, HAND, 2, 0),
    ],
    [SelectCardAdvancor({ code: BLACK_LUSTER_SOLDIER }, { code: BLUE_EYES })],
    (idle, step) => {
      if (step === 0) {
        const rit = at(idle.activatableCards, BLACK_LUSTER_RITUAL);
        assert.ok(rit, "Black Luster Ritual should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, rit);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(fieldCards(duel, MZONE, 0).some((c) => c.code === BLACK_LUSTER_SOLDIER), "Black Luster Soldier should be Ritual Summoned");
    assert.ok(fieldCards(duel, GRAVE, 0).some((c) => c.code === BLUE_EYES), "Tributed Blue-Eyes should be in GY");
  } finally {
    duel.endDuel();
  }
});

test("duel 3b: a Fusion Monster whose RML can be Fusion Summoned with no materials is still Fusion Summoned by Polymerization with its materials", () => {
  // Blue-Eyes Ultimate Dragon: withoutMaterials from a-fusion-summon-can-use-no-materials, substitutes from named-fusion-materials-allow-substitutes
  const card = readCard(BLUE_EYES_ULTIMATE);
  assert.equal(card.summons![0].withoutMaterials, true);
  const script = mustWrite(card);
  assert.match(script, /aux\.AddFusionProcCodeRep\(c,89631139,3,true,true\)/);
  assert.equal(checkScript(library, BLUE_EYES_ULTIMATE, script).status, "MATCHES");
  const { duel, errors } = runDuel(
    { [BLUE_EYES_ULTIMATE]: script },
    [
      makeCard(POLYMERIZATION, HAND, 0, 0),
      makeCard(BLUE_EYES, HAND, 1, 0),
      makeCard(BLUE_EYES, HAND, 2, 0),
      makeCard(BLUE_EYES, HAND, 3, 0),
      makeCard(BLUE_EYES_ULTIMATE, EXTRA, 0, 0),
    ],
    [SelectCardAdvancor({ code: BLUE_EYES_ULTIMATE }, { code: BLUE_EYES }, { code: BLUE_EYES }, { code: BLUE_EYES })],
    (idle, step) => {
      if (step === 0) {
        const poly = at(idle.activatableCards, POLYMERIZATION);
        assert.ok(poly, "Polymerization should be activatable with 3 Blue-Eyes White Dragon in hand");
        return idle.prepareResponse(IDLE.ACTIVATE, poly);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(fieldCards(duel, MZONE, 0).some((c) => c.code === BLUE_EYES_ULTIMATE), "Blue-Eyes Ultimate Dragon should be Fusion Summoned");
    assert.equal(fieldCards(duel, GRAVE, 0).filter((c) => c.code === BLUE_EYES).length, 3, "its 3 materials should be in the GY");
    assert.equal(fieldCards(duel, EXTRA, 0).length, 0, "nothing left in the Extra Deck");
  } finally {
    duel.endDuel();
  }
});

test("duel 4: full writeYgopro Clown Crew Soiree Operations resolves modal Mode 2 (search Clown Crew monster)", () => {
  const script = mustWrite(loadExpected(CLOWN_SOIREE));
  const pickSecondOption: Advancor = (msg) => {
    if ("options" in msg) {
      const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
      return m.prepareResponse(m.options[m.options.length - 1]);
    }
    return undefined;
  };
  let activated = false;
  const { duel, errors } = runDuel(
    { [CLOWN_SOIREE]: script },
    [
      makeCard(CLOWN_SOIREE, SZONE, 0, 0, POS_FACEDOWN_DEFENSE),
      makeCard(CLOWN_BIANCAVISO, DECK, 0, 0, POS_FACEDOWN_DEFENSE),
    ],
    [pickSecondOption, SelectCardAdvancor({ code: CLOWN_BIANCAVISO })],
    (idle) => {
      if (idle.player === 0 && !activated) {
        const trap = at(idle.activatableCards, CLOWN_SOIREE);
        if (trap) {
          activated = true;
          return idle.prepareResponse(IDLE.ACTIVATE, trap);
        }
        return idle.prepareResponse(IDLE.TO_EP);
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(activated, "Clown Crew Soiree Operations should activate");
    assert.ok(fieldCards(duel, HAND, 0).some((c) => c.code === CLOWN_BIANCAVISO), "Mode 2 should add Clown Crew monster to hand");
  } finally {
    duel.endDuel();
  }
});

test("duel 5: full writeYgopro Droll & Lock Bird responds to opponent ROTA search and blocks a second ROTA", () => {
  const drollScript = mustWrite(loadExpected(DROLL));
  let drollActivated = false;
  let secondRotaBlocked = false;
  const chainDroll: Advancor = (msg) => {
    if ("chains" in msg) {
      const m = msg as unknown as {
        chains: Array<{ code: number; desc: number }>;
        prepareResponse(opt: { code: number; desc: number } | null): Uint8Array;
      };
      const dr = m.chains.find((c) => c.code === DROLL);
      if (dr) {
        drollActivated = true;
        return m.prepareResponse(dr);
      }
    }
    return undefined;
  };
  const { duel, errors } = runDuel(
    { [DROLL]: drollScript },
    [
      makeCard(ROTA, HAND, 0, 0),
      makeCard(ROTA, HAND, 1, 0),
      makeCard(DROLL, HAND, 0, 1),
    ],
    [chainDroll, SelectCardAdvancor({ code: KOJIKOCY })],
    (idle, step) => {
      if (step === 0) {
        const rota = at(idle.activatableCards, ROTA);
        assert.ok(rota, "First ROTA should be activatable");
        return idle.prepareResponse(IDLE.ACTIVATE, rota);
      }
      if (step === 1) {
        secondRotaBlocked = !at(idle.activatableCards, ROTA);
        return undefined;
      }
      return undefined;
    },
  );
  try {
    assert.deepEqual(errors, []);
    assert.ok(drollActivated, "Droll & Lock Bird should activate after opponent adds from Deck to Hand");
    assert.ok(fieldCards(duel, GRAVE, 1).some((c) => c.code === DROLL), "Droll should be in opponent GY after paying cost");
    assert.ok(secondRotaBlocked, "Second ROTA should be blocked by Droll's EFFECT_CANNOT_TO_HAND");
  } finally {
    duel.endDuel();
  }
});

test("all 65 test/expected/*.json fixtures sweep: >= 50 written, 0 missing constants, 0 ENGINE_ERRORs", async () => {
  const files = readdirSync("test/expected")
    .filter((f) => f.endsWith(".json"))
    .sort();
  assert.equal(files.length, 65, "expected 65 fixtures in test/expected/");

  let writtenCount = 0;
  for (const file of files) {
    const card = JSON.parse(readFileSync(`test/expected/${file}`, "utf8")) as CardSchema;
    const res = writeYgopro(card, writerContext);
    if (res.unwritten.length) continue;
    writtenCount++;
    const text = res.script ?? "";
    for (const name of constantsIn(text)) {
      assert.ok(library.constants.has(name), `${file}: missing constant ${name}`);
    }
    const chk = checkScript(library, card.code, text);
    assert.notEqual(
      chk.status,
      "ENGINE_ERROR",
      `${file} (${card.name}) ENGINE_ERROR: ${chk.differences.join("; ")}`,
    );
  }
  assert.ok(writtenCount >= 50, `Expected at least 50 written fixtures, got ${writtenCount}`);
});

test("a card picked into a Group is never read as one Card", () => {
  // Lyrilusc - Bird Call: "...with a different name from that monster" reads the picked group `g`
  const birdCall = mustWrite(readCard(45354718));
  assert.doesNotMatch(birdCall, /\bg:GetCode\(\)/);
  assert.match(birdCall, /not g:IsExists\(function\(oc\) return c:IsCode\(oc:GetCode\(\)\) end,1,nil\)/);

  // Clown Crew New Face: "the number of monsters Tributed for its Tribute Summon" can't call GetMaterial on eg
  const res = writeYgopro(readCard(6547248), writerContext);
  assert.doesNotMatch(res.script ?? "", /#?eg:GetMaterial\(\)/);

  // Purification Power Patron: "Link Summon 1 Link Monster using materials including this card" forces this card
  const patron = mustWrite(loadExpected(31822037));
  assert.doesNotMatch(patron, /:GetMaterial\(\):IsContains/);
  assert.match(patron, /IsLinkSummonable\(nil,mc\)/);
  assert.match(patron, /Duel\.LinkSummon\(tp,tc,nil,c\)/);
});

test("flags the writer gives out are never ones the card's own limits use", () => {
  // Vanquish Soul Rocks: the alternate Xyz Summon's once per turn (id) and the duel-wide summon count are two flags
  const rocks = mustWrite(readCard(77894049));
  const xyz = /Duel\.GetFlagEffect\(tp,([\w+*]+)\)==0 and Duel\.GetFlagEffect\(tp,([\w+*]+)\)>=1/.exec(rocks);
  assert.ok(xyz, rocks);
  assert.notEqual(xyz[1], xyz[2]);

  // Clown Crew Meteor: its chain tracking flags aren't its modes' once per turn flags (id, id+o)
  const meteor = mustWrite(readCard(93172951));
  const modeFlags = new Set([...meteor.matchAll(/Duel\.RegisterFlagEffect\(tp,([\w+*]+),RESET_PHASE\+PHASE_END/g)].map((m) => m[1]));
  const chainFlags = new Set([...meteor.matchAll(/Duel\.ResetFlagEffect\(tp,([\w+*]+)\)/g)].map((m) => m[1]));
  assert.ok(modeFlags.size && chainFlags.size, meteor);
  for (const flag of chainFlags) assert.ok(!modeFlags.has(flag), `${flag} is both a chain flag and a mode's limit:\n${meteor}`);
});

test("material-attribute effects check their own summon method when they don't all need the same one", () => {
  // Chaos Angel as printed: both its LIGHT and DARK effects need a Synchro Summon, so the shared regcon checks it
  const angel = loadExpected(22850702);
  const both = mustWrite(angel);
  assert.match(both, /e:GetHandler\(\):IsSummonType\(SUMMON_TYPE_SYNCHRO\) and e:GetLabelObject\(\):GetLabel\(\)~=0/);

  // One of them with no summon requirement: only the other checks Synchro, inside its own block
  const effects = structuredClone(angel.effects!);
  const gated = effects.filter((e) => JSON.stringify(e.requires ?? []).includes("originalAttributes"));
  assert.ok(gated.length >= 2);
  gated[1].requires = gated[1].requires!.filter((c) => !("is" in c));
  const mixed = mustWrite({ ...angel, effects });
  assert.doesNotMatch(mixed, /e:GetHandler\(\):IsSummonType\(SUMMON_TYPE_SYNCHRO\) and e:GetLabelObject/);
  assert.equal((mixed.match(/~=0 and c:IsSummonType\(SUMMON_TYPE_SYNCHRO\) then/g) ?? []).length, 1, mixed);
});

test("a Ritual Spell with what the Ritual procedure doesn't write isn't written as a bare procedure", () => {
  const ritual = readCard(55761792); // Black Luster Ritual
  assert.match(mustWrite(ritual), /aux\.AddRitualProcGreaterCode\(c,5405694\)/);
  // A second limit isn't the procedure's: the general way writes it (task 036), as a flag checked and counted in the cost
  const limited = structuredClone(ritual);
  limited.effects![0].limit = { count: 1, per: "TURN", shared: "NAME", counter: 0, oath: true };
  limited.effects![0].alsoLimit = { count: 1, per: "DUEL", shared: "NAME", counter: 1, oath: false };
  const script = mustWrite(limited);
  assert.doesNotMatch(script, /aux\.AddRitualProc/);
  assert.match(script, /e1:SetCountLimit\(1,id\+EFFECT_COUNT_CODE_OATH\)/);
  assert.match(script, /if chk==0 then return Duel\.GetFlagEffect\(tp,id\+o\)==0 end\n\tDuel\.RegisterFlagEffect\(tp,id\+o,0,0,1\)/);
});
