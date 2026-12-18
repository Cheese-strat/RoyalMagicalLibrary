/**
 * The YGOPro writer's bridge decisions (notes/rml-pipeline.md, "Step 3" and `Q-P1`): where ocgcore needs an encoding
 * that no words on a card say, the writer makes a choice, and each choice is named here. The writer tags what it emits
 * with a decision's id (Script.bridge, library/emit.ts), writeYgopro returns the tags as its `bridge` side-table, and
 * src/check.ts cites them as `bridge:<id>`: a difference from MyCard's script that only a bridge decision makes is
 * explained, not a worklist item. Nothing of this is in RML or in the `.lua`.
 *
 * A decision has a source of its own: the database entry or engine behaviour it follows, and the test that plays it
 * out (notes/rml-pipeline.md, "The bridge has a source too").
 */

export interface BridgeDecision {
  id: BridgeId;
  /** What the writer emits and why, in a sentence or two. */
  reason: string;
  /** What shows it is right: the duel test that plays it out, the engine code or constant it follows, the README section. */
  source: string;
}

export type BridgeId =
  | "ocgcore-categories"
  | "single-range-from-location"
  | "equip-limit-uncopyable"
  | "faceup-field-target"
  | "race-attribute-all-declare"
  | "setname-monster-list"
  | "link-max-default"
  | "link-material-type-check"
  | "link-negated-type-filter"
  | "fusion-rep-max"
  | "global-check-listener"
  | "material-check-on-summon"
  | "activate-as-quick-adjust"
  | "while-face-up-flag"
  | "bfgcost-helper"
  | "chainreg-helper"
  | "condition-effect-flags"
  | "explicit-damage-step-flags"
  | "grave-already-check";

export const BRIDGE_DECISIONS: Record<BridgeId, BridgeDecision> = {
  "ocgcore-categories": {
    id: "ocgcore-categories",
    reason:
      "An activated effect's SetCategory declares everything its resolution does, as ocgcore's constant.lua defines the " +
      "categories, worked out from RML's moves (library/categories.ts). Tagged are the flags its declaration rules give " +
      "beyond each move's own category, which MyCard's volunteer scripts often leave out: where a move takes cards from " +
      "(SEARCH, DECKDES, GRAVE_SPSUMMON, GRAVE_ACTION, LEAVE_GRAVE), what the effects it gives apply (DISABLE, ATKCHANGE, " +
      "DEFCHANGE), a Normal Summon that can be a Set (MSET), a return to the Extra Deck (TOEXTRA, not TODECK) and a change " +
      "to face-down Defense Position (POSITION, not MSET), while EQUIP is emitted only when equipping THIS_CARD itself " +
      "(constant.lua:718: do not use for effects that equip other cards, which Learning Elf and Armament Reincarnation filter by). " +
      "A move's own category (TOHAND for an add to the hand) isn't tagged: MyCard's script lacking it is a move to look at.",
    source:
      "src/builders/scriptWriters/README.md, \"Categories are the writer's (task 047)\" (the three retired rulings and their " +
      "examples); constant.lua's CATEGORY_* comments; test/ygoproOtherMoves.test.ts \"DECLARE CODE sets CATEGORY_ANNOUNCE " +
      "and TargetParam\" (MyCard's Tip of the Tinying Tongue reads a declared category in a duel)",
  },
  "single-range-from-location": {
    id: "single-range-from-location",
    reason:
      "An effect RML says applies to this card from a place (`from`) is a SINGLE effect with EFFECT_FLAG_SINGLE_RANGE and " +
      "that SetRange, so ocgcore applies it only while the card is there; MyCard's scripts often write a monster's SINGLE " +
      "effect with neither, which ocgcore applies wherever the card is.",
    source:
      "notes/rml-pipeline.md, the check's atom table (\"Range +MZONE, Property +SINGLE_RANGE: Bridge: a SINGLE effect with " +
      "a from\"); library/effects.ts buildAppliedSets, and EFFECTS' `noRange` for the codes ocgcore reads elsewhere " +
      "(DOUBLE_TRIBUTE, EQUIP_LIMIT: test/ygoproWriter.test.ts \"its equip limit has no range\")",
  },
  "equip-limit-uncopyable": {
    id: "equip-limit-uncopyable",
    reason:
      "An Equip Spell's \"Equip only to\" is a rule of the card, not an effect (a CONDITION effect in RML): its " +
      "EFFECT_EQUIP_LIMIT is written with EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE, so negating the card's " +
      "effects or copying them doesn't touch it. MyCard's aux.AddEquipProcedure-era scripts give it neither flag.",
    source:
      "ruling summoning-and-equip-conditions-are-not-effects (konamiReader.ts equipSpell); test/ygoproWriter.test.ts \"in a " +
      "duel, our Dark Energy equips a face-up Fiend\"",
  },
  "faceup-field-target": {
    id: "faceup-field-target",
    reason:
      "Face-up checks ocgcore would make anyway are kept as RML says them: a field effect's target function checks " +
      "IsFaceup where MyCard's often uses aux.TargetBoolFunction without it (ocgcore applies a field effect to face-up " +
      "cards only), and a change of ATK, DEF, Level, Attribute, Type or name a resolution gives a card is applied only if " +
      "it is still face-up and not immune (`if tc:IsFaceup() and not tc:IsImmuneToEffect(e) then`). Both are in " +
      "functions, which the check doesn't compare; the field targets' differences are a ruling's " +
      "(a-face-down-card-shows-only-its-kind).",
    source:
      "test/ygoproActivated.test.ts \"duel 6 (empirical check): ocgcore skips face-down monsters on field UPDATE_ATTACK " +
      "even without Card.IsFaceup in SetTarget\"; library/effects.ts buildAppliedSets and library/moves.ts GIVE_EFFECT " +
      "(needsFaceupGuard); src/builders/scriptWriters/README.md, \"Where our scripts differ from MyCard's\"",
  },
  "race-attribute-all-declare": {
    id: "race-attribute-all-declare",
    reason:
      "Declaring a Type or an Attribute offers every one ocgcore has: Duel.AnnounceRace(tp,1,RACE_ALL) and " +
      "Duel.AnnounceAttribute(tp,1,ATTRIBUTE_ALL), with what the card's text rules out taken away. It is in the target " +
      "function, which the check doesn't compare.",
    source:
      "library/moves.ts ANNOUNCE and writeDeclare; test/ygoproOtherMoves.test.ts \"DECLARE: Crowley declares 1 Attribute " +
      "once and becomes it\" and \"DECLARE: Spiritual Art Familiars declares a Type, then an Attribute\"",
  },
  "setname-monster-list": {
    id: "setname-monster-list",
    reason:
      "When a card mentions a specific monster by name, YGOPro's aux.AddSetNameMonsterList records that monster's database " +
      "setcodes (listed.mentionsMonsterArchetypes, matching EDOPro's Card.ListsCodeWithArchetype) so cards checking " +
      "aux.IsSetNameMonsterListed can match it. MyCard's volunteer scripts add aux.AddSetNameMonsterList only for the few " +
      "archetypes with existing IsSetNameMonsterListed consumers (Elemental HERO, Destiny HERO, Toon, Yubel), omitting it " +
      "elsewhere with no effect on duels that do not query those setcodes.",
    source:
      "official/ygopro-scripts/utility.lua (Auxiliary.AddSetNameMonsterList / Auxiliary.IsSetNameMonsterListed); " +
      "src/lib/cardSchema.ts (Listed.mentionsMonsterArchetypes); src/builders/scriptWriters/README.md; " +
      "test/ygoproDiffersLists.test.ts",
  },
  "link-max-default": {
    id: "link-max-default",
    reason:
      "When a Link Monster's materials have no upper count limit (\"2+ monsters\"), the writer passes nil for max so " +
      "procedure.lua defaults max to the monster's Link Rating (if max==nil then max=c:GetLink() end). MyCard's scripts " +
      "sometimes pass 99 instead; because every Link Material contributes at least 1 Link Rating, max=Link Rating and " +
      "max=99 accept the exact same material sets in ocgcore.",
    source:
      "official/ygopro-scripts/procedure.lua (Auxiliary.AddLinkProcedure: if max==nil then max=c:GetLink() end); " +
      "src/builders/scriptWriters/README.md, \"The setup and the Summons\"; test/ygoproDiffersSummons.test.ts",
  },
  "link-material-type-check": {
    id: "link-material-type-check",
    reason:
      "Link Material type checks use Card.IsLinkType consistently (matching Card.IsFusionType / Card.IsSynchroType / " +
      "Card.IsXyzType in YGOPRO/dialect.ts MATERIAL_METHODS), whereas some MyCard scripts (e.g. S:P Little Knight) " +
      "check Card.IsType instead.",
    source:
      "src/builders/scriptWriters/YGOPRO/dialect.ts (MATERIAL_METHODS.LINK.IsType = \"IsLinkType\"); " +
      "test/ygoproDiffersSummons.test.ts",
  },
  "link-negated-type-filter": {
    id: "link-negated-type-filter",
    reason:
      "A negated single-type Link Material filter (\"non-Link Monsters\", \"non-Token monsters\") is emitted as a named " +
      "helper function (`return not c:IsLinkType(...)`) rather than inline `aux.NOT(aux.FilterBoolFunction(Card.IsLinkType,...))`; " +
      "both predicates are identical in ocgcore.",
    source:
      "src/builders/scriptWriters/YGOPRO/dialect.ts (materialFilterFunction); " +
      "test/ygoproDiffersSummons.test.ts",
  },
  "fusion-rep-max": {
    id: "fusion-rep-max",
    reason:
      "Open-ended repeated Fusion Materials (\"1+ Dragon monsters\") use MANY=99 as the upper bound in " +
      "aux.AddFusionProc*Rep, whereas some MyCard scripts pass 127; both exceed any reachable material count in a duel.",
    source:
      "src/builders/scriptWriters/library/summons.ts (MANY = 99); test/ygoproDiffersSummons.test.ts",
  },
  "global-check-listener": {
    id: "global-check-listener",
    reason:
      "Conditions that ask what was activated or happened earlier in the duel (activations, happened, happenedTo, " +
      "activated) use one uniform guarded duel-wide EVENT_* continuous listener (if not s.global_check then ... " +
      "Duel.RegisterEffect(e,0)), rather than Duel.AddCustomActivityCounter, aux.EnableMulcharmyGlobalCheck, " +
      "Card.IsStatus(STATUS_SPSUMMON_TURN), or per-card SINGLE+CONTINUOUS listeners with LabelObject. This supports " +
      "arbitrary filters, phases, locations, multiple checks per card, and exact turnsAgo tracking with " +
      "RESET_EVENT+RESETS_STANDARD+RESET_OVERLAY+RESET_MSCHANGE.",
    source:
      "src/builders/scriptWriters/README.md, \"advanced.ts (Job 5)\" (task 038); library/advanced.ts " +
      "writeGlobalCheck / registerGlobalEventEffects; test/ygoproGlobalChecks.test.ts and " +
      "test/ygoproDiffersTrackers.test.ts",
  },
  "material-check-on-summon": {
    id: "material-check-on-summon",
    reason:
      "Effects gated on a monster's Summon materials (SUMMON_MATERIALS) register an EFFECT_MATERIAL_CHECK effect that " +
      "inspects the materials at Summon time while they are still on the field, rather than checking c:GetMaterial() " +
      "after they have moved to the GY where on-field Levels, Types (e.g. Tuner), Archetypes, and Names have reset.",
    source:
      "library/effects.ts (writeEffects, writeApplying, writeActivatedEffect) and library/advanced.ts " +
      "(writeMaterialCheck, writeSimpleContinuousAuto); test/ygoproDiffersTrackers.test.ts",
  },
  "activate-as-quick-adjust": {
    id: "activate-as-quick-adjust",
    reason:
      "ACTIVATE_AS_QUICK (e.g. Ars Magna \"Citrinitas\") is self-contained: it registers a card-targeted field marker " +
      "(SetTargetRange(LOCATION_MZONE,0) + SetTarget + SetCode(id)) and a FIELD|CONTINUOUS EVENT_ADJUST listener that " +
      "dynamically switches qualifying monsters' Ignition Effects between EFFECT_TYPE_IGNITION and EFFECT_TYPE_QUICK_O " +
      "(EVENT_FREE_CHAIN), instead of hardcoding aux.IsCanBeQuickEffect(..., 37279096) conditions and duplicate QUICK_O " +
      "clones into every \"Ars Magna\" monster's script.",
    source:
      "library/effects.ts (activateAsQuick, writeActivatedEffect); YGOPRO/dialect.ts (activateAsQuick); " +
      "test/ygoproEffectCodes.test.ts and test/ygoproDiffersExtraEffects.test.ts",
  },
  "while-face-up-flag": {
    id: "while-face-up-flag",
    reason:
      "When an activated effect has both a WHILE_FACE_UP limit (\"Once, while this card is face-up on the field\") and " +
      "another limit occupying ocgcore's single SetCountLimit slot (e.g. HOPT alsoLimit on Ars Magna \"Citrinitas\" and " +
      "Baronne de Fleur), the writer puts the turn limit in SetCountLimit and enforces WHILE_FACE_UP via a " +
      "RESET_EVENT+RESETS_STANDARD card flag checked and registered in SetCost, rather than setting " +
      "EFFECT_FLAG_NO_TURN_RESET and checking/registering the flag in SetCondition or SetTarget.",
    source:
      "library/effects.ts (activatedLimits, writeActivatedEffect); library/moves.ts (writeCost); " +
      "test/ygoproLimits.test.ts and test/ygoproDiffersExtraEffects.test.ts",
  },
  "bfgcost-helper": {
    id: "bfgcost-helper",
    reason:
      "When an activated effect's sole cost is banishing this card itself, the writer emits YGOPro's built-in aux.bfgcost " +
      "(IsAbleToRemoveAsCost + Duel.Remove(c,POS_FACEUP,REASON_COST)), which is identical to a hand-written 3-line " +
      "s.cost function.",
    source:
      "official/ygopro-scripts/utility.lua (Auxiliary.bfgcost); library/moves.ts (writeCost); " +
      "library/effects.ts (writeActivatedEffect); test/ygoproDiffersExtraEffects.test.ts",
  },
  "chainreg-helper": {
    id: "chainreg-helper",
    reason:
      "When a CHAIN_SOLVED AUTO effect requires this card to have been face-up when the chain link was activated, the " +
      "companion EVENT_CHAINING listener uses YGOPro's built-in aux.chainreg helper rather than a custom s.regop " +
      "function registering a RESET_EVENT+RESETS_STANDARD-RESET_TURN_SET+RESET_CHAIN flag.",
    source:
      "official/ygopro-scripts/utility.lua (Auxiliary.chainreg); library/advanced.ts (writeSimpleContinuousAuto); " +
      "test/ygoproDiffersExtraEffects.test.ts",
  },
  "condition-effect-flags": {
    id: "condition-effect-flags",
    reason:
      "RML CONDITION effects (such as TRAP_ACT_IN_HAND, TRAP_ACT_IN_SET_TURN, QP_ACT_IN_SET_TURN, and method-specific " +
      "Summon-once EVENT_SPSUMMON_SUCCESS restrictions like Accel Synchron) are rules of the card rather than effects, " +
      "so the writer emits EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE from RML. MyCard's volunteer scripts " +
      "frequently omit one or both flags on hand/set-turn Trap activation conditions and Summon-restriction listeners " +
      "where negation or copying rarely applies.",
    source:
      "rulings/general/summoning-and-equip-conditions-are-not-effects.json; library/effects.ts (buildAppliedSets, " +
      "writeConditionEvent); test/ygoproDiffersProperties.test.ts",
  },
  "explicit-damage-step-flags": {
    id: "explicit-damage-step-flags",
    reason:
      "The writer emits EFFECT_FLAG_DAMAGE_STEP (and EFFECT_FLAG_DAMAGE_CAL) whenever RML marks an effect as legal in " +
      "the Damage Step or Damage Calculation, even where ocgcore already permits activation without those flags: " +
      "Counter Traps (TYPE_COUNTER, Spell Speed 3), triggers on inherently Damage-Step battle events " +
      "(EVENT_BATTLE_START, EVENT_PRE_DAMAGE_CALCULATE, EVENT_BATTLED, EVENT_BATTLE_DESTROYING, EVENT_BATTLE_DESTROYED), " +
      "and optional SINGLE|TRIGGER_O effects on the card's own move/destruction (effect.cpp:is_activateable). MyCard's " +
      "scripts routinely omit these redundant flags while ocgcore behaves identically either way.",
    source:
      "rulings/general/own-move-triggers-activate-in-the-damage-step.json; library/effects.ts (writeActivatedEffect); " +
      "test/ygoproDiffersProperties.test.ts",
  },
  "grave-already-check": {
    id: "grave-already-check",
    reason:
      "GY EVENT_TYPE_FIELD triggers for simultaneous move/summon/destruction events register aux.AddThisCardInGraveAlreadyCheck(c) " +
      "first in s.initial_effect and bind e:SetLabelObject(e0) to ignore events caused by the same effect/Material summon " +
      "that sent this card to the GY. MyCard adds this helper on modern scripts (e.g. Promethean Princess, Salamangreat " +
      "Bastella/Weasel, Unchained Shara/Yama) while older scripts omit it.",
    source:
      "official/ygopro-scripts/utility.lua (Auxiliary.AddThisCardInGraveAlreadyCheck); library/advanced.ts " +
      "(writeGraveAlreadyCheck); library/effects.ts (writeActivatedEffect); test/ygoproDiffersTriggers.test.ts",
  },
};

/** A bridge decision by its id. */
export const bridgeDecision = (id: BridgeId): BridgeDecision => BRIDGE_DECISIONS[id];
