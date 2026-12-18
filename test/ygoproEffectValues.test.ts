/**
 * Task 076: value checks, DYNAMIC values and player-targeted effects the writer's EFFECTS table gained. Every target card
 * the writer now writes is read from its text and its script checked for the idiom; the cards other tasks still hold
 * back (Accesscode Talker, Icejade Gymir Aegirine, Dark Ceruvim Irisfil, Number 76: Harmonizer Gradielle, Masterflare
 * Hyperion) are checked through the one effect of theirs this task owns, written alone. Then, in live koishipro-core.js
 * duels with the script the writer writes:
 * - CHANGE_BATTLE_DAMAGE of the opponent's damage, as aux.ChangeBattleDamage(1,value) (Garura, Number 28: Titanic Moth),
 *   and what ocgcore does of the same code on a monster that defends.
 * - REFLECT_BATTLE_DAMAGE given to the player (Saint Azamina).
 * - CANNOT_REMOVE given to players, checked in its target for the reason (Magician of Dark Chaos - Black Chaos).
 */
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
  type SelectCardFilter,
} from "koishipro-core.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { writeYgopro } from "../src/builders/scriptWriters/YGOPRO/ygoproWriter.js";
import type { CardSchema, EffectSchema as Effect } from "../src/lib/cardSchema.js";
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();
const context = { constants: library.constants, tokenStats: createTokenStatsLookup(library.db) };
const read = (code: number): CardSchema => konamiReader(library, code, "test", [], library.rulings);
const write = (rml: CardSchema): string => {
  const result = writeYgopro(rml, context);
  assert.deepEqual(result.unwritten, [], `${rml.code} must write: ${result.unwritten.join("; ")}`);
  assert.ok(result.script, `${rml.code} must have a script`);
  return result.script!;
};
const mustWrite = (code: number): string => write(read(code));
/** What is written of one of a card's effects, the card's others left out. */
const only = (code: number, index: number, edit: (effect: Effect) => Effect = (e) => e): string => {
  const rml = structuredClone(read(code));
  rml.effects = [edit(rml.effects![index])];
  return write(rml);
};
/**
 * The effect a card's move gives (or a card's effect) that applies this EFFECT_ code, written alone as an effect of the
 * card that works from the Monster Zone: the card's other effects and moves are other tasks'.
 */
const given = (code: number, effectCode: string, edit: (effect: Effect) => Effect = (e) => e): string => {
  const rml = structuredClone(read(code));
  const found: Effect[] = [];
  JSON.parse(JSON.stringify(rml.effects), (_k, v) => {
    if (v && typeof v === "object" && Array.isArray(v.applies) && v.applies.some((a: { effect: string }) => a.effect === effectCode)) found.push(v);
    return v;
  });
  assert.equal(found.length, 1, `${code} gives ${effectCode} once`);
  const alone = { ...found[0], from: ["MZONE"] } as Effect;
  alone.applies = alone.applies!.filter((a) => a.effect === effectCode);
  rml.effects = [edit(alone)];
  return write(rml);
};
/** The lines of a function, by its name. */
const body = (script: string, name: string): string => {
  const at = script.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `${name} is in the script`);
  const end = script.indexOf("\nend", at);
  return script.slice(at, end);
};

const ACCESSCODE_TALKER = 86066372;
const AMAZONESS_IKD = 44618916;
const AZAMINA_ILIA_SILVIA = 46396218;
const BATTERYMAN_SOLAR = 44586426;
const COCATORIUM = 94395649;
const DARK_CERUVIM_IRISFIL = 64626565;
const ANTIMATTER_DRAGON = 92517928;
const GARURA = 11765832;
const ICEJADE_GYMIR = 86682165;
const BLACK_CHAOS = 44001993;
const MASTERFLARE_HYPERION = 63101468;
const TITANIC_MOTH = 53701457;
const HARMONIZER_GRADIELLE = 92015800;
const SAINT_AZAMINA = 85065943;

const KOJIKOCY = 1184620; // Level 4 EARTH, ATK 1500: Deck filler
const SUMMONED_SKULL = 70781052; // ATK 2500
const MYSTICAL_ELF = 15025844; // ATK 800, no script
const KURIBOH = 40640057; // an Effect Monster (a Normal Monster's script is never loaded)
const COSMIC_CYCLONE = 8267140; // pay 1000 LP: banish 1 Spell/Trap on the field
const MST = 5318639; // Mystical Space Typhoon

const DECK = 0x01;
const HAND = 0x02;
const MZONE = 0x04;
const SZONE = 0x08;
const GRAVE = 0x10;
const REMOVED = 0x20;
const FACEUP_ATTACK = 0x1;
const FACEDOWN_DEFENSE = 0x8;
const IDLE = { ACTIVATE: 5, BATTLE: 6, END: 7 };
const BATTLE = { ACTIVATE: 0, ATTACK: 1, END: 3 };

const card = (code: number, location: number, player = 0, sequence = 0, position?: number): OcgcoreNewCardParams => ({
  code,
  owner: player,
  player,
  location,
  sequence,
  position: position ?? (location === MZONE ? FACEUP_ATTACK : FACEDOWN_DEFENSE),
});

interface Listed {
  code: number;
  controller?: number;
  location?: number;
  directAttack?: boolean;
}
const listed = (cards: Listed[] | undefined, code: number) => (cards ?? []).filter((c) => c.code === code);

let scriptErrors: string[] = [];
library.wrapper.setMessageHandler((_duel, message, type) => {
  if (type === OcgcoreMessageType.ScriptError) scriptErrors.push(message);
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Policy = (msg: any, turn: number) => Uint8Array | undefined;

/** A duel to the end of the given turn; the policy answers first, then the cards to select, then the defaults. */
function runDuel(scripts: Record<number, string>, cards: OcgcoreNewCardParams[], policy: Policy, turns = 1, select: SelectCardFilter[] = []) {
  const exec = () => {
    const d = library.wrapper.createDuel(1);
    for (const player of [0, 1]) d.setPlayerInfo({ player, lp: 8000, startHand: 0, drawCount: 0 });
    for (let i = 0; i < 10; i++) for (const player of [0, 1]) d.newCard(card(KOJIKOCY, DECK, player, i));
    for (const c of cards) d.newCard(c);
    d.startDuel({ rule: 5 });
    let turn = 0;
    const answer: Advancor = (msg) => policy(msg, turn);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fallback: Advancor = (msg: any) => {
      if ("chains" in msg) return msg.prepareResponse(null);
      if ("spSummonableCards" in msg) return msg.prepareResponse(IDLE.END);
      if ("attackableCards" in msg) return msg.prepareResponse(BATTLE.END);
      if ("options" in msg) return msg.prepareResponse(msg.options[0]);
      return undefined;
    };
    const advancor = CombinedAdvancor(answer, SelectCardAdvancor(...select), fallback, SummonPlaceAdvancor(), NoEffectAdvancor());
    for (const result of d.advance(advancor)) {
      for (const msg of result.messages ?? []) if (msg.constructor.name === "YGOProMsgNewTurn") turn++;
      if (turn > turns) break;
    }
    return d;
  };
  scriptErrors = [];
  let fn = exec;
  for (const [code, text] of Object.entries(scripts)) {
    const inner = fn;
    fn = () => library.withScript(Number(code), text, inner);
  }
  const duel = fn();
  const at = (player: number, location: number) =>
    (duel.queryFieldCard({ player, location, queryFlag: 0xffff }).cards ?? []).filter((c) => c?.code).map((c) => c.code);
  const lp = (player: number) => duel.queryFieldInfo().field.players[player].lp;
  return { duel, at, lp, errors: scriptErrors };
}

function check(run: ReturnType<typeof runDuel>, assertions: (run: ReturnType<typeof runDuel>) => void) {
  try {
    assert.deepEqual(run.errors, []);
    assertions(run);
  } finally {
    run.duel.endDuel();
  }
}

/** Player 1 attacks, on turn 2, with this monster; the target (if it has one) is selected by the filters. */
function attackOnTurn2(attacker: number, player: 0 | 1, seen: { attacked: boolean }): Policy {
  return (msg, turn) => {
    if (turn !== 2) return undefined;
    if ("spSummonableCards" in msg && msg.player === player && !seen.attacked) return msg.prepareResponse(IDLE.BATTLE);
    if ("attackableCards" in msg && msg.player === player && !seen.attacked && listed(msg.attackableCards, attacker).length) {
      seen.attacked = true;
      return msg.prepareResponse(BATTLE.ATTACK, listed(msg.attackableCards, attacker)[0]);
    }
    return undefined;
  };
}

// ---- CHANGE_BATTLE_DAMAGE: the damage of the player RML names ----

test("script: an effect that changes the opponent's battle damage is aux.ChangeBattleDamage(1,value)", () => {
  assert.match(mustWrite(GARURA), /SetCode\(EFFECT_CHANGE_BATTLE_DAMAGE\)[\s\S]*SetValue\(aux\.ChangeBattleDamage\(1,DOUBLE_DAMAGE\)\)/);
  const antimatter = mustWrite(ANTIMATTER_DRAGON);
  assert.match(antimatter, /SetValue\(aux\.ChangeBattleDamage\(1,HALF_DAMAGE\)\)/);
  assert.match(antimatter, /SetCondition\(s\.con\)/, "while it has material is the effect's condition, not the damage's");
});

test("script: Azamina Ilia Silvia doubles the damage the other \"Azamina\" monsters you control inflict", () => {
  const script = mustWrite(AZAMINA_ILIA_SILVIA);
  assert.match(script, /SetTargetRange\(LOCATION_MZONE,0\)/);
  assert.match(script, /SetValue\(aux\.ChangeBattleDamage\(1,DOUBLE_DAMAGE\)\)/);
  assert.match(script, /function s\.tg\(e,c\)\n\treturn c:IsSetCard\(0x1bc\) and c:IsFaceup\(\) and not c:IsCode\(46396218\)/);
});

test("script: what else Number 28: Titanic Moth's halved damage needs is the effect's condition, ANDed with its own", () => {
  const script = mustWrite(TITANIC_MOTH);
  assert.match(script, /SetCode\(EFFECT_CHANGE_BATTLE_DAMAGE\)\n\te2:SetCondition\(s\.con2\)\n\te2:SetValue\(aux\.ChangeBattleDamage\(1,HALF_DAMAGE\)\)/);
  const con2 = body(script, "s.con2");
  assert.match(con2, /s\.con\(e\) and not \(Duel\.GetAttackTarget\(\)~=nil\) and Duel\.IsExistingMatchingCard\(nil,e:GetHandlerPlayer\(\),0,LOCATION_MZONE,1,nil\)/);
});

test("script: a change of the player's own battle damage is aux.ChangeBattleDamage(0,value); of neither is no function", () => {
  const own = only(GARURA, 0, (e) => {
    e.applies![0].requires = [{ player: { which: "EVENT", is: "OWN" } }];
    return e;
  });
  assert.match(own, /aux\.ChangeBattleDamage\(0,DOUBLE_DAMAGE\)/);
  const either = only(GARURA, 0, (e) => {
    delete e.applies![0].requires;
    return e;
  });
  assert.match(either, /SetValue\(DOUBLE_DAMAGE\)/);
  assert.doesNotMatch(either, /ChangeBattleDamage/);
});

for (const defends of [false, true]) {
  test(`duel: Garura ${defends ? "attacked by Mystical Elf" : "attacking Mystical Elf"}: the damage its opponent takes`, () => {
    const seen = { attacked: false };
    // Garura (1500) against Mystical Elf (800): 700 damage, doubled to 1400 when Garura's effect applies
    const run = runDuel(
      { [GARURA]: mustWrite(GARURA) },
      defends ? [card(GARURA, MZONE, 0), card(MYSTICAL_ELF, MZONE, 1)] : [card(GARURA, MZONE, 1), card(MYSTICAL_ELF, MZONE, 0)],
      attackOnTurn2(defends ? MYSTICAL_ELF : GARURA, 1, seen),
      2,
      [{ code: defends ? GARURA : MYSTICAL_ELF }],
    );
    check(run, ({ lp }) => {
      assert.ok(seen.attacked);
      const taken = 8000 - lp(defends ? 1 : 0);
      assert.equal(8000 - lp(defends ? 0 : 1), 0, "Garura's controller takes no damage");
      if (!defends) assert.equal(taken, 1400, "700 damage, doubled");
            else assert.equal(taken, 1400, "ocgcore applies it to the battle of the monster that is attacked as well");
    });
  });
}

test("duel: Number 28: Titanic Moth attacking directly while the opponent controls a monster inflicts half its ATK", () => {
  let direct = false;
  let attacked = false;
  const run = runDuel(
    { [TITANIC_MOTH]: mustWrite(TITANIC_MOTH) },
    [card(TITANIC_MOTH, MZONE, 1), card(SUMMONED_SKULL, MZONE, 0)],
    (msg, turn) => {
      if (turn !== 2) return undefined;
      // A monster that can attack directly or a monster is asked which: yes is directly
      if (attacked && msg.constructor.name === "YGOProMsgSelectYesNo") return msg.prepareResponse(true);
      if ("spSummonableCards" in msg && msg.player === 1 && !attacked) return msg.prepareResponse(IDLE.BATTLE);
      if ("attackableCards" in msg && msg.player === 1 && !attacked && listed(msg.attackableCards, TITANIC_MOTH).length) {
        attacked = true;
        direct = Boolean(listed(msg.attackableCards, TITANIC_MOTH)[0].directAttack);
        return msg.prepareResponse(BATTLE.ATTACK, listed(msg.attackableCards, TITANIC_MOTH)[0]);
      }
      return undefined;
    },
    2,
    [{ code: SUMMONED_SKULL }],
  );
  check(run, ({ lp }) => {
    assert.ok(attacked);
    assert.ok(direct, "Moth, alone, can attack directly");
    assert.equal(lp(0), 8000 - 1200, "2400 halved");
  });
});

// ---- EFFECT_REFLECT_BATTLE_DAMAGE and EFFECT_AVOID_BATTLE_DAMAGE given to players ----

test("script: REFLECT_BATTLE_DAMAGE is a player effect of the field, TargetRange(1,0), no value", () => {
  const script = mustWrite(SAINT_AZAMINA);
  assert.match(script, /SetType\(EFFECT_TYPE_FIELD\)\n\te3:SetProperty\(EFFECT_FLAG_PLAYER_TARGET\)\n\te3:SetRange\(LOCATION_MZONE\)\n\te3:SetTargetRange\(1,0\)\n\te3:SetCode\(EFFECT_REFLECT_BATTLE_DAMAGE\)\n\tc:RegisterEffect\(e3\)/);
});

test("duel: Saint Azamina has the opponent take the battle damage you would have taken", () => {
  const seen = { attacked: false };
  // Summoned Skull (2500) attacks Saint Azamina (0 ATK): the 2500 its controller would deal is its own
  const run = runDuel(
    { [SAINT_AZAMINA]: mustWrite(SAINT_AZAMINA) },
    [card(SAINT_AZAMINA, MZONE, 0), card(SUMMONED_SKULL, MZONE, 1)],
    attackOnTurn2(SUMMONED_SKULL, 1, seen),
    2,
    [{ code: SAINT_AZAMINA }],
  );
  check(run, ({ lp }) => {
    assert.ok(seen.attacked);
    assert.equal(lp(0), 8000, "Saint Azamina's controller takes no damage");
    assert.equal(lp(1), 8000 - 2500, "the attacker's controller takes it");
  });
});

test("script: AVOID_BATTLE_DAMAGE given to a player for the battle is a player effect that resets with the Damage Step", () => {
  const script = mustWrite(AMAZONESS_IKD);
  assert.match(
    script,
    /SetType\(EFFECT_TYPE_FIELD\)\n\te1:SetProperty\(EFFECT_FLAG_PLAYER_TARGET\)\n\te1:SetTargetRange\(1,0\)\n\te1:SetCode\(EFFECT_AVOID_BATTLE_DAMAGE\)\n\te1:SetReset\(RESET_PHASE\+PHASE_DAMAGE\)/,
  );
});

for (const value of ["", "e1:SetValue(1)"]) {
  test(`duel: a player's EFFECT_AVOID_BATTLE_DAMAGE ${value ? "with SetValue(1), as the writer gives it, " : "with no value, as MyCard's Amazoness Fighter does, "}avoids the damage of a battle`, () => {
    const seen = { attacked: false };
    // A stand-in script for Kuriboh (a Normal Monster's script is never loaded), which protects its controller from battle damage while Summoned Skull attacks Kojikocy
    const script = `local s,id=GetID()
function s.initial_effect(c)
	local e1=Effect.CreateEffect(c)
	e1:SetType(EFFECT_TYPE_FIELD)
	e1:SetCode(EFFECT_AVOID_BATTLE_DAMAGE)
	e1:SetProperty(EFFECT_FLAG_PLAYER_TARGET)
	e1:SetRange(LOCATION_MZONE)
	e1:SetTargetRange(1,0)
	${value}
	c:RegisterEffect(e1)
end`;
    const run = runDuel(
      { [KURIBOH]: script },
      [card(KOJIKOCY, MZONE, 0), card(KURIBOH, MZONE, 0, 1), card(SUMMONED_SKULL, MZONE, 1)],
      attackOnTurn2(SUMMONED_SKULL, 1, seen),
      2,
      [{ code: KOJIKOCY }],
    );
    check(run, ({ lp, at }) => {
      assert.ok(seen.attacked);
      assert.ok(at(0, GRAVE).includes(KOJIKOCY), "Kojikocy was destroyed");
      assert.equal(lp(0), 8000, "its controller took no damage");
    });
  });
}

// ---- CANNOT_REMOVE given to players, its checks in its target ----

test("script: Black Chaos's \"cannot be banished by your opponent's effects\" is a player effect asked of either player's banishing", () => {
  const script = mustWrite(BLACK_CHAOS);
  assert.match(script, /SetProperty\(EFFECT_FLAG_PLAYER_TARGET\)\n\te3:SetRange\(LOCATION_MZONE\)\n\te3:SetTargetRange\(1,1\)\n\te3:SetTarget\(s\.rmlimit\)\n\te3:SetCode\(EFFECT_CANNOT_REMOVE\)\n\tc:RegisterEffect/);
  assert.equal(body(script, "s.rmlimit").split("\n")[0], "function s.rmlimit(e,c,rp,r,re)");
  assert.match(
    body(script, "s.rmlimit"),
    /return c:IsType\(TYPE_SPELL\+TYPE_TRAP\) and \(c:IsControler\(e:GetHandlerPlayer\(\)\) and c:IsLocation\(LOCATION_ONFIELD\)\) and r&REASON_EFFECT~=0 and r&REASON_REDIRECT==0 and rp==1-e:GetHandlerPlayer\(\)/,
  );
});

test("script: Icejade Gymir Aegirine's \"cannot be banished by your opponent's effects\" is asked of the monsters you control", () => {
  const script = given(ICEJADE_GYMIR, "CANNOT_REMOVE");
  const fn = script.match(/SetTarget\((s\.\w+)\)\n\te\d:SetCode\(EFFECT_CANNOT_REMOVE\)/);
  assert.ok(fn, "its target is a function");
  assert.match(body(script, fn![1]), /c:IsFaceup\(\) and \(c:IsControler\(e:GetHandlerPlayer\(\)\) and c:IsLocation\(LOCATION_MZONE\)\) and r&REASON_EFFECT~=0 and r&REASON_REDIRECT==0 and rp==1-e:GetHandlerPlayer\(\)/);
  assert.match(script, /SetTargetRange\(1,1\)/);
  assert.doesNotMatch(script, /SetValue/, "no value: ocgcore reads the target");
});

test("script: Accesscode Talker's \"cannot banish monsters with that Attribute to activate\" gives CANNOT_REMOVE to its player, by the cost's reason", () => {
  // Which Attribute is the card a move banished, another task's: here a fixed one
  const script = given(ACCESSCODE_TALKER, "CANNOT_REMOVE", (e) => {
    e.applies![0].cards = { types: ["MONSTER"], attributes: ["DARK"] };
    return e;
  });
  assert.match(script, /SetProperty\(EFFECT_FLAG_PLAYER_TARGET\)/);
  assert.match(script, /SetTargetRange\(1,0\)/);
  const fn = script.match(/SetTarget\((s\.\w+)\)\n\te\d:SetCode\(EFFECT_CANNOT_REMOVE\)/);
  assert.ok(fn, "its target is a function");
  const lines = body(script, fn![1]);
  assert.match(lines, /^function s\.\w+\(e,c,rp,r,re\)/);
  assert.match(lines, /r&REASON_COST~=0/);
  assert.match(lines, /\bre and .*re:IsActivated\(\)/, "a rule's banishing has no effect to check");
  assert.doesNotMatch(lines, /REASON_EFFECT/, "a cost is not by effect");
});

for (const chaos of [true, false]) {
  test(`duel: Cosmic Cyclone ${chaos ? "can't banish the opponent's Spell/Trap while Black Chaos protects it" : "banishes the opponent's Spell/Trap"}`, () => {
    let activated = false;
    const run = runDuel(
      { [BLACK_CHAOS]: mustWrite(BLACK_CHAOS) },
      [card(COSMIC_CYCLONE, HAND, 0), card(MST, SZONE, 1), chaos ? card(BLACK_CHAOS, MZONE, 1) : card(KOJIKOCY, MZONE, 1)],
      (msg) => {
        if ("spSummonableCards" in msg && msg.player === 0 && !activated && listed(msg.activatableCards, COSMIC_CYCLONE).length) {
          activated = true;
          return msg.prepareResponse(IDLE.ACTIVATE, listed(msg.activatableCards, COSMIC_CYCLONE)[0]);
        }
        return undefined;
      },
      1,
      [{ code: MST }],
    );
    check(run, ({ at }) => {
      // Cosmic Cyclone targets a card that IsAbleToRemove: with Black Chaos there is none, and it can't be activated
      assert.equal(activated, !chaos);
      assert.equal(at(1, REMOVED).includes(MST), !chaos);
      assert.equal(at(1, SZONE).includes(MST), chaos);
    });
  });
}

// ---- the checks of an effect on the stats are its condition ----

test("script: Dark Ceruvim Irisfil's \"during the Battle Phase\" is the condition of the ATK it gives, Rank x 100 of each Xyz Monster", () => {
  const script = given(DARK_CERUVIM_IRISFIL, "UPDATE_ATTACK");
  assert.match(script, /SetCode\(EFFECT_UPDATE_ATTACK\)/);
  const con = script.match(/SetCondition\((s\.\w+)\)/);
  assert.ok(con, "the phase is its condition");
  assert.match(body(script, con![1]), /^function s\.\w+\(e\)\n\treturn Duel\.GetCurrentPhase\(\)==PHASE_BATTLE_START or .*Duel\.IsBattlePhase\(\)/);
  const val = script.match(/SetValue\((s\.\w+)\)/);
  assert.ok(val, "its value is a function");
  assert.match(body(script, val![1]), /^function s\.\w+\(e,c\)\n\treturn \(c:GetRank\(\)\*100\)/);
});

test("script: a stat effect's checks and its effect's own condition are ANDed", () => {
  const script = given(DARK_CERUVIM_IRISFIL, "UPDATE_ATTACK", (e) => {
    e.requires = [{ atLeast: 1, of: { matching: { count: 1, from: { own: ["MZONE"] }, card: { types: ["XYZ"] }, targetable: false } } }];
    return e;
  });
  const con = script.match(/SetCondition\((s\.\w+)\)/);
  assert.ok(con);
  assert.match(body(script, con![1]), /^function s\.\w+\(e\)\n\treturn s\.\w+\(e\) and /);
});

// ---- DYNAMIC values ----

test("script: CHANGE_CODE with the code of a card the effect targeted or chose is read as the effect resolves", () => {
  const solar = mustWrite(BATTERYMAN_SOLAR);
  assert.match(solar, /SetCode\(EFFECT_CHANGE_CODE\)\n\t\t\te1:SetReset\(RESET_EVENT\+RESETS_STANDARD\+RESET_PHASE\+PHASE_END\)\n\t\t\te1:SetValue\(tc:GetCode\(\)\)/);
  const cocatorium = mustWrite(COCATORIUM);
  assert.match(cocatorium, /SetCode\(EFFECT_CHANGE_CODE\)[^]*?SetValue\(e:GetLabelObject\(\):GetCode\(\)\)/);
  assert.match(cocatorium, /SetCode\(EFFECT_CHANGE_RACE\)[^]*?SetValue\(e:GetLabelObject\(\):GetRace\(\)\)/);
  assert.match(cocatorium, /SetCode\(EFFECT_CHANGE_ATTRIBUTE\)[^]*?SetValue\(e:GetLabelObject\(\):GetAttribute\(\)\)/);
});

test("script: Masterflare Hyperion's CHANGE_CODE of a chosen card's original code is no longer what stops it", () => {
  const { unwritten } = writeYgopro(read(MASTERFLARE_HYPERION), context);
  assert.ok(unwritten.length, "another task's blockers (the choice, the copy) remain");
  assert.ok(!unwritten.some((reason) => /CHANGE_CODE/.test(reason)), unwritten.join("; "));
});

test("script: ADD_ATTRIBUTE of the Attributes of this card's Xyz Materials is read as it applies (Number 76: Harmonizer Gradielle)", () => {
  const script = given(HARMONIZER_GRADIELLE, "ADD_ATTRIBUTE");
  assert.match(script, /SetCode\(EFFECT_ADD_ATTRIBUTE\)/);
  const val = script.match(/SetValue\((s\.\w+)\)/);
  assert.ok(val, "its value is a function");
  assert.match(body(script, val![1]), /return s\.attributes\(e:GetHandler\(\):GetOverlayGroup\(\)\)/);
  const attributes = body(script, "s.attributes");
  assert.match(attributes, /local v=0\n\tfor tc in aux\.Next\(g\) do v=v\|tc:GetAttribute\(\) end\n\treturn v/);
});
