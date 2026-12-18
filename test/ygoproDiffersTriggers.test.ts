import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CombinedAdvancor,
  NoEffectAdvancor,
  OcgcoreMessageType,
  SummonPlaceAdvancor,
  type Advancor,
  type OcgcoreNewCardParams,
} from "koishipro-core.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { checkScript } from "../src/check.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const context = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };
const read = (code: number) => konamiReader(library, code, "test", [], library.rulings);

function mustWrite(code: number) {
  const card = read(code);
  const res = writeYgopro(card, context);
  assert.deepEqual(res.unwritten, [], `${card.name} (${code}): ${res.unwritten.join("; ")}`);
  assert.ok(res.script, `${card.name} (${code}) expected non-null script`);
  for (const name of res.script.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? []) {
    assert.ok(library.constants.has(name), `${code}: constant.lua missing ${name}`);
  }
  return res;
}

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const EXTRA = 0x40;

const POS_FACEUP_ATTACK = 0x1;
const POS_FACEUP_DEFENSE = 0x4;
const POS_FACEDOWN_DEFENSE = 0x8;

const IDLE = { SUMMON: 0, SPSUMMON: 1, POSCHANGE: 2, MSET: 3, SSET: 4, ACTIVATE: 5, BATTLE: 6, END: 7 };
const BATTLE = { ACTIVATE: 0, ATTACK: 1, MAIN2: 2, END: 3 };

interface IdleCard {
  code: number;
  controller: number;
  location: number;
  sequence: number;
  effectDescription?: number;
}
interface IdleMsg {
  player: number;
  summonableCards: IdleCard[];
  spSummonableCards: IdleCard[];
  activatableCards: IdleCard[];
  canBp: boolean;
  canEp: boolean;
  prepareResponse(type: number, card?: IdleCard): Uint8Array;
}
interface BattleMsg {
  player: number;
  activatableCards: IdleCard[];
  attackableCards: IdleCard[];
  toMainPhase2: boolean;
  toEndPhase: boolean;
  prepareResponse(type: number, card?: IdleCard): Uint8Array;
}

const makeCard = (code: number, location: number, sequence = 0, player = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE ? POS_FACEUP_ATTACK : POS_FACEDOWN_DEFENSE),
});

const fieldCards = (d: ReturnType<typeof runDuel>, location: number, player = 0) =>
  (d.queryFieldCard({ player, location, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

function runDuel(
  scripts: Record<number, string>,
  cards: OcgcoreNewCardParams[],
  advancors: Advancor[],
  onIdle: (idle: IdleMsg, step: number) => Uint8Array | undefined,
  onBattle?: (battle: BattleMsg, step: number) => Uint8Array | undefined,
  maxSteps = 150,
) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    try {
      for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
      for (let i = 0; i < 12; i++) {
        d.newCard({ ...makeCard(15013468, DECK, i, 0), position: POS_FACEDOWN_DEFENSE });
        d.newCard({ ...makeCard(15013468, DECK, i, 1), position: POS_FACEDOWN_DEFENSE });
      }
      for (const c of cards) d.newCard(c);
      d.startDuel({ rule: 5 });
      let idleStep = 0;
      let battleStep = 0;
      const mainAdv: Advancor = (msg) => {
        if ("spSummonableCards" in msg) return onIdle(msg as unknown as IdleMsg, idleStep++);
        if ("attackableCards" in msg) {
          if (onBattle) return onBattle(msg as unknown as BattleMsg, battleStep++);
          return (msg as unknown as BattleMsg).prepareResponse(BATTLE.END);
        }
        return undefined;
      };
      const promptFallback: Advancor = (msg) => {
        if ("places" in msg) return (msg as unknown as { defaultResponse(): Uint8Array }).defaultResponse();
        if ("options" in msg) {
          const m = msg as unknown as { options: number[]; prepareResponse(opt: number): Uint8Array };
          return m.prepareResponse(m.options[0]);
        }
        if ("chains" in msg) return (msg as unknown as { prepareResponse(opt: null): Uint8Array }).prepareResponse(null);
        return undefined;
      };
      const advancor = CombinedAdvancor(mainAdv, ...advancors, promptFallback, SummonPlaceAdvancor(), NoEffectAdvancor());
      let steps = 0;
      for (const _ of d.advance(advancor)) {
        if (++steps >= maxSteps) break;
      }
      return d;
    } catch (err) {
      d.endDuel();
      throw err;
    }
  };
  scriptErrors = [];
  let fn = exec;
  for (const [code, text] of Object.entries(scripts)) {
    const inner = fn;
    fn = () => library.withScript(Number(code), text, inner);
  }
  return fn();
}

const SLICE_CODES = [
  92998610, 62962630, 28904860, 55393975, 42410161, 72656408, 6547248, 8264361, 48815792, 2772337, 5266584, 57357130,
  26077387, 37351133, 95136979, 24269961, 21419436, 78021082,
];

test("all 18 grave/delayed/battle trigger slice cards compile cleanly with aligned bridges and expected check statuses", () => {
  const counts: Record<string, number> = {};
  for (const code of SLICE_CODES) {
    const res = mustWrite(code);
    const chk = checkScript(library, code, res.script!, res.bridge);
    assert.notEqual(chk.status, "ENGINE_ERROR", `${code} had engine error: ${chk.differences.join("; ")}`);
    assert.ok(!chk.bridge || chk.bridge.aligned, `${code} bridge misaligned`);
    counts[chk.status] = (counts[chk.status] ?? 0) + 1;
  }
  assert.equal(counts.MATCHES, 1, "Abominable Rage should MATCH");
  assert.equal(counts.EXPLAINED, 13, "13 slice cards should be EXPLAINED");
  assert.equal(counts.DIFFERS, 4, "Only Shatranga, Baldrake, Bastella, Weaver remain DIFFERS");

  // Group 1: aux.AddThisCardInGraveAlreadyCheck
  for (const code of [2772337, 5266584, 57357130, 95136979, 24269961]) {
    const lua = mustWrite(code).script!;
    assert.ok(lua.includes("aux.AddThisCardInGraveAlreadyCheck(c)"), `${code} should register AddThisCardInGraveAlreadyCheck`);
    assert.ok(lua.includes("SetLabelObject("), `${code} should bind SetLabelObject`);
  }

  // Group 2: aux.RegisterMergedDelayedEvent_ToSingleCard + CHANGE_RACE prefix
  for (const code of [72656408, 6547248, 21419436]) {
    const lua = mustWrite(code).script!;
    assert.ok(lua.includes("aux.RegisterMergedDelayedEvent_ToSingleCard(c,id,"), `${code} should emit RegisterMergedDelayedEvent_ToSingleCard`);
  }
  const weaverLua = mustWrite(78021082).script!;
  assert.ok(weaverLua.includes("SetValue(RACE_SPELLCASTER)"), "Weaver of Fairy Tails should prefix RACE_SPELLCASTER");

  // Group 3: Angelechy EVENT_MOVE -> EVENT_CUSTOM+id deferral
  for (const code of [28904860, 55393975, 42410161]) {
    const lua = mustWrite(code).script!;
    assert.ok(lua.includes("SetCode(EVENT_MOVE)"), `${code} should listen to EVENT_MOVE`);
    assert.ok(lua.includes("SetCode(EVENT_CHAIN_SOLVED)"), `${code} should raise on EVENT_CHAIN_SOLVED`);
    assert.ok(lua.includes("SetCode(EVENT_CUSTOM+id)"), `${code} should trigger on EVENT_CUSTOM+id`);
    assert.ok(lua.includes("SetRange(LOCATION_SZONE)"), `${code} should set LOCATION_SZONE range`);
  }

  // Group 4: split (BATTLE_DESTROYED, DESTROYED/LEAVE_FIELD) triggers merged cleanly
  for (const code of [92998610, 62962630, 8264361, 48815792, 26077387, 37351133]) {
    const lua = mustWrite(code).script!;
    assert.ok(!lua.includes("EVENT_BATTLE_DESTROYED"), `${code} should merge BATTLE_DESTROYED into DESTROYED/LEAVE_FIELD`);
    assert.ok(lua.includes("REASON_BATTLE"), `${code} should check REASON_BATTLE in merged trigger condition`);
  }
});

const noop = `local s,id=GetID()\nfunction s.initial_effect(c)\nend`;

const pickFirstCard = (...preferCodes: number[]): Advancor => (msg) => {
  if ("cards" in msg) {
    const m = msg as unknown as { cards: IdleCard[]; prepareResponse(selected: IdleCard[]): Uint8Array };
    const chosen = preferCodes.map((code) => m.cards.find((c) => c.code === code)).find(Boolean);
    return m.prepareResponse([chosen ?? m.cards[0]]);
  }
  return undefined;
};

function acceptTrigger(codes: number[], seen: number[]): Advancor {
  const allow = new Set(codes);
  return (msg) => {
    if ("desc" in msg && "code" in msg && "prepareResponse" in msg) {
      const m = msg as { code: number; prepareResponse(yes: boolean): Uint8Array };
      if (allow.has(m.code)) {
        seen.push(m.code);
        return m.prepareResponse(true);
      }
      return undefined;
    }
    if ("chains" in msg) {
      const m = msg as unknown as { chains: IdleCard[]; prepareResponse(idx: number | null): Uint8Array };
      const idx = m.chains.findIndex((c) => allow.has(c.code));
      if (idx >= 0) {
        seen.push(m.chains[idx].code);
        return m.prepareResponse(idx);
      }
      return undefined;
    }
    return undefined;
  };
}

test("duel 1: Angelechy Bastion placed in SZone as Continuous Spell chains into Shatranga and searches an Angelechy Trap", () => {
  const placer = `
local s,id=GetID()
function s.initial_effect(c)
  local e1=Effect.CreateEffect(c)
  e1:SetType(EFFECT_TYPE_ACTIVATE)
  e1:SetCode(EVENT_FREE_CHAIN)
  e1:SetOperation(s.op)
  c:RegisterEffect(e1)
end
function s.op(e,tp)
  local tc=Duel.GetFirstMatchingCard(Card.IsCode,tp,LOCATION_EXTRA,0,nil,28904860)
  if tc then
    Duel.MoveToField(tc,tp,tp,LOCATION_SZONE,POS_FACEUP,true)
    local e1=Effect.CreateEffect(e:GetHandler())
    e1:SetType(EFFECT_TYPE_SINGLE)
    e1:SetCode(EFFECT_CHANGE_TYPE)
    e1:SetReset(RESET_EVENT+RESETS_STANDARD-RESET_TURN_SET)
    e1:SetValue(TYPE_SPELL+TYPE_CONTINUOUS)
    tc:RegisterEffect(e1)
  end
end`;
  const triggered: number[] = [];
  const d = runDuel(
    {
      28904860: mustWrite(28904860).script!,
      42410161: mustWrite(42410161).script!,
      48340269: noop,
      75500286: placer,
    },
    [
      makeCard(75500286, HAND, 0, 0, POS_FACEUP_ATTACK),
      makeCard(28904860, EXTRA, 0, 0, POS_FACEDOWN_DEFENSE),
      makeCard(42410161, EXTRA, 1, 0, POS_FACEDOWN_DEFENSE),
      makeCard(48340269, DECK, 0, 0, POS_FACEDOWN_DEFENSE),
    ],
    [
      acceptTrigger([28904860, 42410161], triggered),
      pickFirstCard(),
    ],
    (idle, step) => {
      const act = idle.activatableCards.find((c) => c.code === 75500286);
      if (step === 0 && act) return idle.prepareResponse(IDLE.ACTIVATE, act);
      return idle.prepareResponse(IDLE.END);
    },
    undefined,
    120,
  );
  try {
    assert.deepEqual(scriptErrors, []);
    assert.ok(triggered.includes(28904860), "Bastion should trigger on SZone Continuous Spell placement");
    assert.ok(triggered.includes(42410161), "Shatranga placed by Bastion should also trigger");
    const szCodes = fieldCards(d, SZONE, 0).map((c) => c.code);
    assert.ok(szCodes.includes(28904860) && szCodes.includes(42410161), `Expected both in SZone, got ${szCodes}`);
    const handCodes = fieldCards(d, HAND, 0).map((c) => c.code);
    assert.ok(handCodes.includes(48340269), `Expected Angelechy Verdict searched to hand, got ${handCodes}`);
  } finally {
    d.endDuel();
  }
});

test("duel 2: Unchained Soul Lord of Yama ignores simultaneous destruction by Dark Hole (AddThisCardInGraveAlreadyCheck), yet triggers when already in GY", () => {
  const darkHole = `
local s,id=GetID()
function s.initial_effect(c)
  local e1=Effect.CreateEffect(c)
  e1:SetType(EFFECT_TYPE_ACTIVATE)
  e1:SetCode(EVENT_FREE_CHAIN)
  e1:SetOperation(function() Duel.Destroy(Duel.GetFieldGroup(0,LOCATION_MZONE,LOCATION_MZONE),REASON_EFFECT) end)
  c:RegisterEffect(e1)
end`;
  const scripts = {
    24269961: mustWrite(24269961).script!,
    95136979: noop,
    89631139: noop,
    53129443: darkHole,
  };

  // Case A: Yama and Blue-Eyes are destroyed simultaneously by Dark Hole -> must NOT trigger from GY
  const triggeredSimultaneous: number[] = [];
  let actedA = false;
  const dA = runDuel(
    scripts,
    [
      makeCard(53129443, HAND, 0, 0, POS_FACEUP_ATTACK),
      makeCard(24269961, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(89631139, MZONE, 1, 0, POS_FACEUP_ATTACK),
      makeCard(95136979, GRAVE, 0, 0, POS_FACEUP_ATTACK),
    ],
    [acceptTrigger([24269961], triggeredSimultaneous)],
    (idle) => {
      const act = idle.activatableCards.find((c) => c.code === 53129443);
      if (!actedA && act) {
        actedA = true;
        return idle.prepareResponse(IDLE.ACTIVATE, act);
      }
      return idle.prepareResponse(IDLE.END);
    },
    undefined,
    60,
  );
  try {
    assert.deepEqual(scriptErrors, []);
    assert.ok(!triggeredSimultaneous.includes(24269961), "Yama destroyed by same Dark Hole must not trigger from GY");
  } finally {
    dA.endDuel();
  }

  // Case B: Yama is already in GY when Dark Hole destroys Blue-Eyes -> triggers, banishes itself, and Summons Shara
  const triggeredFromGy: number[] = [];
  let actedB = false;
  const dB = runDuel(
    scripts,
    [
      makeCard(53129443, HAND, 0, 0, POS_FACEUP_ATTACK),
      makeCard(24269961, GRAVE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(89631139, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(95136979, GRAVE, 1, 0, POS_FACEUP_ATTACK),
    ],
    [
      (msg) => {
        // Decline Yama's optional "then you can destroy 1 card you control" SelectYesNo after triggering once
        if (triggeredFromGy.length > 0 && "desc" in msg && "code" in msg && "prepareResponse" in msg) {
          const m = msg as { code: number; prepareResponse(yes: boolean): Uint8Array };
          if (m.code === 24269961) return m.prepareResponse(false);
        }
        return undefined;
      },
      acceptTrigger([24269961], triggeredFromGy),
      pickFirstCard(95136979),
    ],
    (idle) => {
      const act = idle.activatableCards.find((c) => c.code === 53129443);
      if (!actedB && act) {
        actedB = true;
        return idle.prepareResponse(IDLE.ACTIVATE, act);
      }
      return idle.prepareResponse(IDLE.END);
    },
    undefined,
    60,
  );
  try {
    assert.deepEqual(scriptErrors, []);
    assert.ok(triggeredFromGy.includes(24269961), "Yama already in GY should trigger when Dark Hole destroys a monster");
    assert.ok(
      fieldCards(dB, MZONE, 0).some((c) => c.code === 95136979),
      "Yama should banish itself and Special Summon Shara from GY",
    );
  } finally {
    dB.endDuel();
  }
});

test("duel 3: Unchained Soul of Abominable Rage targets a monster Special Summoned in CL1 even after CL2 also Special Summons (RegisterMergedDelayedEvent_ToSingleCard)", () => {
  const qpSummon = (targetCode: number) => `
local s,id=GetID()
function s.initial_effect(c)
  local e1=Effect.CreateEffect(c)
  e1:SetType(EFFECT_TYPE_ACTIVATE)
  e1:SetCode(EVENT_FREE_CHAIN)
  e1:SetOperation(s.op)
  c:RegisterEffect(e1)
end
function s.op(e,tp)
  local tc=Duel.GetFirstMatchingCard(Card.IsCode,tp,LOCATION_DECK,0,nil,${targetCode})
  if tc then Duel.SpecialSummon(tc,0,tp,tp,false,false,POS_FACEUP) end
end`;
  let cl1Started = false;
  let chainsBuilt = false;
  const raged: number[] = [];
  const d = runDuel(
    {
      21419436: mustWrite(21419436).script!,
      89631139: noop,
      15013468: noop,
      95136979: noop,
      402416: qpSummon(89631139), // Quick-Play CL1 Summons Blue-Eyes
      904185: qpSummon(15013468), // Quick-Play CL2 Summons Kojikocy
    },
    [
      makeCard(21419436, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(95136979, MZONE, 1, 0, POS_FACEUP_ATTACK), // Fiend (Unchained Oni of Shara) to destroy
      makeCard(402416, HAND, 0, 1, POS_FACEUP_ATTACK),
      makeCard(904185, SZONE, 0, 1, POS_FACEDOWN_DEFENSE),
      makeCard(89631139, DECK, 0, 1, POS_FACEDOWN_DEFENSE),
      makeCard(15013468, DECK, 1, 1, POS_FACEDOWN_DEFENSE),
    ],
    [
      (msg) => {
        if ("chains" in msg) {
          const m = msg as unknown as { player: number; chains: IdleCard[]; prepareResponse(idx: number | null): Uint8Array };
          if (m.player === 1 && cl1Started && !chainsBuilt) {
            const cl2 = m.chains.findIndex((c) => c.code === 904185);
            if (cl2 >= 0) {
              chainsBuilt = true;
              return m.prepareResponse(cl2);
            }
          }
          return undefined;
        }
        return undefined;
      },
      acceptTrigger([21419436], raged),
      // Choose Blue-Eyes (summoned in CL1!) as Rage's target, proving merged delayed event retained CL1's summon,
      // and destroy 95136979 as own Fiend
      pickFirstCard(89631139, 95136979),
    ],
    (idle, step) => {
      if (idle.player === 0 && step === 0) return idle.prepareResponse(IDLE.END);
      const act = idle.activatableCards.find((c) => c.code === 402416);
      if (idle.player === 1 && !cl1Started && act) {
        cl1Started = true;
        return idle.prepareResponse(IDLE.ACTIVATE, act);
      }
      return idle.prepareResponse(IDLE.END);
    },
    undefined,
    120,
  );
  try {
    assert.deepEqual(scriptErrors, []);
    assert.ok(chainsBuilt, "Opponent should chain CL2 summon to CL1 summon");
    assert.ok(raged.includes(21419436), "Abominable Rage should activate on merged EVENT_CUSTOM");
    assert.ok(fieldCards(d, MZONE, 1).some((c) => c.code === 89631139), "Blue-Eyes summoned in CL1 should be on field");
    assert.ok(
      !fieldCards(d, MZONE, 0).some((c) => c.code === 95136979),
      "Abominable Rage should destroy own Fiend to negate CL1-summoned Blue-Eyes",
    );
  } finally {
    d.endDuel();
  }
});

test("duel 4: Weaver of Fairy Tails sets RACE_SPELLCASTER on a monster named Prince of Fairies (no nil SetValue bug)", () => {
  const renameToPrince = `
local s,id=GetID()
function s.initial_effect(c)
  local e1=Effect.CreateEffect(c)
  e1:SetType(EFFECT_TYPE_SINGLE)
  e1:SetProperty(EFFECT_FLAG_SINGLE_RANGE)
  e1:SetRange(LOCATION_MZONE)
  e1:SetCode(EFFECT_CHANGE_CODE)
  e1:SetValue(19144623)
  c:RegisterEffect(e1)
end`;
  const d = runDuel(
    {
      78021082: mustWrite(78021082).script!,
      57357130: renameToPrince, // Cyberse Effect Monster (0x1000000) renamed to 19144623 ("Prince of Fairies")
    },
    [
      makeCard(78021082, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(57357130, MZONE, 1, 0, POS_FACEUP_ATTACK),
    ],
    [],
    (idle) => idle.prepareResponse(IDLE.END),
    undefined,
    15,
  );
  try {
    assert.deepEqual(scriptErrors, []);
    const prince = fieldCards(d, MZONE, 0).find((c) => c.code === 19144623 || c.alias === 19144623 || c.code === 57357130) as { code?: number; race?: number } | undefined;
    assert.ok(prince, "Monster renamed to Prince of Fairies should be on field");
    assert.equal(prince.race, 0x2, `Expected Prince of Fairies to become RACE_SPELLCASTER (0x2), got ${prince.race}`);
  } finally {
    d.endDuel();
  }
});

test("duel 5: merged Aloof Lupine (EVENT_DESTROYED) and Sky Striker Ace - Roze (EVENT_LEAVE_FIELD+DAMAGE_STEP+DAMAGE_CAL) fire on battle destruction", () => {
  const lupineTriggered: number[] = [];
  let lupineAttacked = false;
  const dA = runDuel(
    {
      92998610: mustWrite(92998610).script!,
      89631139: noop,
      15013468: noop,
    },
    [
      makeCard(92998610, MZONE, 0, 0, POS_FACEUP_ATTACK),
      makeCard(15013468, REMOVED, 0, 0, POS_FACEUP_ATTACK),
      makeCard(89631139, MZONE, 0, 1, POS_FACEUP_ATTACK),
    ],
    [
      acceptTrigger([92998610], lupineTriggered),
      pickFirstCard(),
    ],
    (idle) => {
      if (idle.player === 1 && !lupineAttacked && idle.canBp) return idle.prepareResponse(IDLE.BATTLE);
      return idle.prepareResponse(IDLE.END);
    },
    (battle) => {
      if (battle.player === 1 && !lupineAttacked && battle.attackableCards.length) {
        lupineAttacked = true;
        return battle.prepareResponse(BATTLE.ATTACK, battle.attackableCards[0]);
      }
      return battle.prepareResponse(BATTLE.END);
    },
    120,
  );
  try {
    assert.deepEqual(scriptErrors, []);
    assert.ok(lupineTriggered.includes(92998610), "Merged Aloof Lupine should trigger on battle destruction");
    assert.ok(
      fieldCards(dA, HAND, 0).some((c) => c.code === 15013468),
      "Aloof Lupine should return banished monster to hand",
    );
  } finally {
    dA.endDuel();
  }

  // Roze in GY when opponent's Normal Pendulum Monster in EMZ is destroyed by battle and goes face-up to Extra Deck
  const rozeTriggered: number[] = [];
  let attacked = false;
  const dB = runDuel(
    {
      37351133: mustWrite(37351133).script!,
      89631139: noop,
      7868571: noop,
    },
    [
      makeCard(89631139, MZONE, 0, 1, POS_FACEUP_ATTACK), // Turn 2 attacker
      makeCard(37351133, GRAVE, 0, 1, POS_FACEUP_ATTACK), // Roze in attacker's GY
      makeCard(7868571, MZONE, 5, 0, POS_FACEUP_ATTACK), // Normal Pendulum in opponent's EMZ
    ],
    [acceptTrigger([37351133], rozeTriggered), pickFirstCard()],
    (idle) => {
      if (idle.player === 1 && !attacked && idle.canBp) return idle.prepareResponse(IDLE.BATTLE);
      return idle.prepareResponse(IDLE.END);
    },
    (battle) => {
      if (battle.player === 1 && !attacked && battle.attackableCards.length) {
        attacked = true;
        return battle.prepareResponse(BATTLE.ATTACK, battle.attackableCards[0]);
      }
      return battle.prepareResponse(BATTLE.END);
    },
    120,
  );
  try {
    assert.deepEqual(scriptErrors, []);
    assert.ok(rozeTriggered.includes(37351133), "Merged Roze (EVENT_LEAVE_FIELD) should trigger when EMZ Pendulum goes to Extra Deck by battle");
    assert.ok(
      fieldCards(dB, MZONE, 1).some((c) => c.code === 37351133),
      "Roze should Special Summon itself from GY",
    );
  } finally {
    dB.endDuel();
  }
});
