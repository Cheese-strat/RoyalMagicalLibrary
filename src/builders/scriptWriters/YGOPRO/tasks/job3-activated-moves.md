# Parallel Job 3: Phase 2 Passive Remainders & Phase 3 Activated Effects + Core Moves (`library/effects.ts`, `library/moves.ts`)

## 1. Header & Goal

Complete the remaining Phase 2 passive effect idioms (`DOUBLE_TRIBUTE`, `EXTRA_SUMMON_COUNT`, `HAND_SYNCHRO`, `NONTUNER`, `CANNOT_SELECT_BATTLE_TARGET`, player-lock exceptions for `CANNOT_ATTACK_ANNOUNCE` & `CANNOT_BE_*_MATERIAL`, `INDESTRUCTABLE_BATTLE` filter values, `CARD_IT_TARGETS`, `ATTACHED_TO`, `DUEL`, `GRANT`, `ACTIVATE_AS_QUICK`) in [effects.ts](../../library/effects.ts), and implement **Phase 3 core activated effects and moves** (`ACTIVATE`, `IGNITION`, `QUICK`, `TRIGGER`, `FLIP`, plus [moves.ts](../../library/moves.ts) for `cost`, `target` synthesis including **`Duel.SetOperationInfo`**, `Part`/`Link` `operation` trees, Necrovalley safety, and all core non-summon moves). Keep `ScriptDialect` (`dialect.countLimit`, `dialect.auxHelper`, `dialect.chainTargets`, `dialect.writeChangeCode`) intact.

Completing this job unlocks hundreds of Normal Spells/Traps, Quick-Play Spells, Counter Traps, and `IGNITION` / `QUICK` / `TRIGGER` / `FLIP` monsters immediately in `npm run report`!

---

## 2. Strict File Ownership

| Access | Files |
| --- | --- |
| **Exclusively Owned (Edit / Create ONLY these)** | [effects.ts](../../library/effects.ts), `src/builders/scriptWriters/library/moves.ts` (new, at [moves.ts](../../library/moves.ts)), `test/ygoproActivated.test.ts` (new, at [../../../../../test/ygoproActivated.test.ts](../../../../../test/ygoproActivated.test.ts)) |
| **Read-Only Shared Reference** | [task.md](../task.md), [cardSchema.ts](../../../../lib/cardSchema.ts), [dialect.ts](../../library/dialect.ts), [emit.ts](../../library/emit.ts), [tables.ts](../../library/tables.ts), [filters.ts](../../library/filters.ts), [conditions.ts](../../library/conditions.ts), [writer.ts](../../library/writer.ts), [ygoproWriter.ts](../ygoproWriter.ts), [ygoproWriter.test.ts](../../../../../test/ygoproWriter.test.ts), [official/ygopro-scripts/](../../../../../official/ygopro-scripts), [rulings/](../../../../../rulings) |
| **Forbidden (Do NOT edit)** | `library/writer.ts`, `library/dialect.ts`, `library/emit.ts`, `library/tables.ts`, `library/setup.ts`, `library/summons.ts`, `library/filters.ts`, `library/conditions.ts`, `library/summonMoves.ts`, `library/tokenStats.ts`, `library/advanced.ts`, `YGOPRO/ygoproWriter.ts`, `YGOPRO/dialect.ts`, `YGOPRO/ygoproReader.ts`, `EdoPro/*`, `OmegaYGO/*`, `test/ygoproWriter.test.ts`, `test/scriptWritersLibrary.test.ts`, `src/pipeline.ts`, `src/cli.ts`, `src/check.ts`, `src/builders/EnglishReader/**`, `task.md` §1–§7, other jobs' rows/blocks in `task.md` §8 |

> [!IMPORTANT]
> **Depend ONLY on frozen / current APIs of `library/emit.ts`, `library/tables.ts`, `library/dialect.ts`, `library/filters.ts`, and `library/conditions.ts`!**
> - Jobs 2, 4, and 5 are running in parallel with you. **Do NOT assume new exports added by Job 2 exist yet**, and **do NOT import from `summonMoves.ts`, `tokenStats.ts`, or `advanced.ts`**.
> - When a `CardFilter`, `Condition`, or `Value` inside an activated effect isn't yet supported by `filters.ts` / `conditions.ts` (e.g., `eventCards`, `chainLink`, `among`, `compare`), call the existing `expression` / `filterFunction` / `conditions` / `matching` functions and let `Unwritten` propagate cleanly — Job 2 will unlock them automatically on merge!
> - For constructs owned by Job 4 (`RITUAL_SUMMON`, `FUSION_SUMMON`, `SYNCHRO_SUMMON`, `XYZ_SUMMON`, `LINK_SUMMON`, `NORMAL_SUMMON`, `{ token }`, Trap Monsters) and Job 5 (`AUTO`, `modes`, `global`, `merged`, `REMEMBER`/`FORGET`/`END_EFFECT`, `BANISH` with `until`, `CHAIN_LIMIT` with `until: ["SUMMON"]`, `SUMMON_MATERIALS`), leave clean modular helper boundaries / switch cases in `library/effects.ts` & `library/moves.ts` that throw clear `unwritten(...)` messages today so integration requires only 1-line delegation!
> - Because `emit.ts` is frozen, `Script.setup` is `readonly setup: string[]` (public). For `Clone()`, `SetLabelObject`, or `Duel.RegisterEffect` handles, either use `script.effect(...)` or push directly to `script.setup` using the **Job 3 prefix `ce1`, `ce2`, ...**.

---

## 3. Status Board Protocol

You must use [task.md §8](../task.md#8-parallel-jobs-status-board-jobs-15) as your coordination status board:
1. **Re-read `task.md` §8 immediately before every edit**.
2. **Edit ONLY** the `Job 3` row in the Ownership Matrix table and the `### Job 3 Status` block. Never modify §1–§7, §4 checkboxes, or other jobs' rows/blocks.
3. **Claim on start**: Set `IN_PROGRESS` with agent/branch and timestamp.
4. **Log integration hooks**: In `### Job 3 Status` → `Integration & Interface Notes`, document exact line/hook points where post-parallel integration will plug in Job 2 (`valueExpr`, `subgroupCheck`, `COUNTEDn`), Job 4 (`summonMoves.ts`, `tokenStats`), and Job 5 (`advanced.ts`), plus any empirical ocgcore findings (such as field `FACEUP` test results) and any `ScriptDialect` quirks needed for EDOPro/Omega.
5. **On completion**: Set `DONE`, list all exported signatures from `library/effects.ts` and `library/moves.ts`, and paste your 5-section slice report (matching [task.md §6](../task.md#L654-L680)).

---

## 4. Public API & Backwards-Compatibility Contract

- In [effects.ts](../../library/effects.ts), preserve the exact entry point called by [library/writer.ts](../../library/writer.ts):
  ```ts
  export function writeEffect(script: Script, card: CardSchema, effect: EffectSchema): void;
  ```
- Export clean modular helpers from [moves.ts](../../library/moves.ts) for standalone testability and seamless Job 4/5 integration:
  - `writeCost(script: Script, card: CardSchema, effect: EffectSchema): { fnName: string; freedOwnZonesExpr?: string } | undefined`
  - `writeTarget(script: Script, card: CardSchema, effect: EffectSchema, opts?: ...): string | undefined`
  - `writeOpInfo(script: Script, card: CardSchema, effect: EffectSchema): string[]` (synthesizes `Duel.SetOperationInfo` from `effect.declares` if present, otherwise from `does`/`categories`/`targets`/`from`/`amount`!)
  - `writeOperation(script: Script, card: CardSchema, effect: EffectSchema): string | undefined`
  - `writeCoreMove(script: Script, card: CardSchema, effect: EffectSchema, move: Move, ctx: MoveContext): string[]`

---

## 5. Detailed Implementation Requirements & Verified YGOPro Idioms

### 5.1 Phase 2 Passive Remainders & `countLimit` Extensions (`library/effects.ts` & `YGOPRO/dialect.ts`)
1. **Note on `GetID()` stride `o` in `countLimit`**: Already fixed in `YGOPRO/dialect.ts` & `EdoPro/dialect.ts` via `script.dialect.countLimit(...)`. If `countLimit` needs extending for `per === "CHAIN"`, `shared === "CARD"`, numeric `shared`, `WHILE_FACE_UP`, or `effect.alsoLimit`, either handle them via `effects.ts` + a note in `Integration & Interface Notes` or check `ScriptDialect` (remember `dialect.ts` files are frozen during parallel jobs — handle `WHILE_FACE_UP` `EFFECT_FLAG_NO_TURN_RESET` in `effects.ts` and log any new `countLimit` dialect extensions under `Integration & Interface Notes`).
2. **`DOUBLE_TRIBUTE` (9 cards, verified [c17444133.lua#L3-L13](../../../../../official/ygopro-scripts/c17444133.lua#L3-L13) Kaiser Sea Horse)**:
   - `EFFECT_TYPE_SINGLE`, `noRange: true` (must apply even if face-down when Tributed by controller), `SetCode(EFFECT_DOUBLE_TRIBUTE)`.
   - `SetValue`: `function(e,c) local ec=e:GetHandler() return <applied.requires evaluated on c> and (ec:IsFaceup() or c:GetControler()==ec:GetControler()) end` (when `applied.requires` is empty/true, omit or return `(ec:IsFaceup() or c:GetControler()==ec:GetControler())`; note Phase 2 §7 flagged whether face-down counts — Kaiser Sea Horse checks `ec:IsFaceup() or c:GetControler()==ec:GetControler()` directly).
3. **`EXTRA_SUMMON_COUNT` (4 cards, verified [c10719350.lua#L8-L15](../../../../../official/ygopro-scripts/c10719350.lua#L8-L15) Fire Formation - Tensu)**:
   - Even when RML puts `to: { players: "OWN" | "OPPONENT" | "BOTH" }`, ocgcore registers `EFFECT_EXTRA_SUMMON_COUNT` as a field card-target effect: `EFFECT_TYPE_FIELD`, **no** `EFFECT_FLAG_PLAYER_TARGET`, `SetDescription(script.stringId())`, `SetRange(...)`, `SetTargetRange(own ? "LOCATION_HAND+LOCATION_MZONE" : "0", oppo ? "LOCATION_HAND+LOCATION_MZONE" : "0")`, and `SetTarget(targetFunction(script, applied.cards, "tg"))` when `applied.cards` is present.
4. **`HAND_SYNCHRO` (3 cards, verified [c42781164.lua#L8-L15,L47-L52](../../../../../official/ygopro-scripts/c42781164.lua#L8-L15))**:
   - Registered as `EFFECT_TYPE_SINGLE`, `EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE+EFFECT_FLAG_SPSUM_PARAM` (no `SetRange`/`SINGLE_RANGE`!), `SetCondition` checking `e:GetHandler():IsLocation(LOCATION_MZONE)` (combined with any `effect.requires`), `SetCode(EFFECT_HAND_SYNCHRO)`, `SetTargetRange(0, applied.value)` (where `applied.value` is number e.g. `1`), `SetTarget(s.tfilter)` translating `applied.cards` with `places` stripped and `material: "SYNCHRO"` (so `TYPE_TUNER` emits `c:IsSynchroType(TYPE_TUNER)`).
5. **`NONTUNER` (Zalen `4891376`)**:
   - `EFFECT_TYPE_SINGLE`, `SetCode(EFFECT_NONTUNER)`, `SetValue(1)` (or filter `function(e,tc,sc) ...` when `value` is a filter; never omit `SetValue`, since ocgcore treats missing value as `0`!).
6. **Remaining Player-Lock Exceptions & `Applied.to` Variants ([task.md](../task.md) §3.13)**:
   - `CANNOT_BE_FUSION_MATERIAL` / `SYNCHRO_MATERIAL` / `XYZ_MATERIAL` / `LINK_MATERIAL` with `to: { players }` ([c14283055.lua](../../../../../official/ygopro-scripts/c14283055.lua)): `EFFECT_TYPE_FIELD`, `EFFECT_FLAG_SET_AVAILABLE+EFFECT_FLAG_IGNORE_IMMUNE`, `SetTargetRange("0xff", "0xff")`, `SetTarget` for `applied.cards`, `SetValue` checking controller vs `sumtype`.
   - `CANNOT_ATTACK_ANNOUNCE` with `to: { players }` ([c5559570.lua](../../../../../official/ygopro-scripts/c5559570.lua)): `EFFECT_TYPE_FIELD`, `EFFECT_FLAG_IGNORE_IMMUNE`, `SetTargetRange(own/oppo MZONE)`, `SetTarget(...)` when monster exceptions exist.
   - `CANNOT_SELECT_BATTLE_TARGET` (Rhapsodia `24092792`): allow `SetTargetRange(0, LOCATION_MZONE)` + `SetValue(...)` (if `value` uses `COUNTED1`, Job 2's `among` upgrade will unlock it!).
   - `INDESTRUCTABLE_BATTLE` with `FILTER` value (`Gravity Controller` `23656668`).
   - `to === "CARD_IT_TARGETS"` → `EFFECT_TYPE_TARGET` (+ `SetRange`).
   - `to === "ATTACHED_TO"` → `EFFECT_TYPE_XMATERIAL` (no `SetRange`).
   - `to === "DUEL"` → `EFFECT_TYPE_FIELD` (no `SetTargetRange`).
   - `effect === "GRANT"` → `EFFECT_TYPE_FIELD+EFFECT_TYPE_GRANT` + `SetLabelObject(heldEffect)` (if `held` effect support is deferred to Job 5 / integration, support bare `GRANT` if `labelObject` exists or throw `Unwritten` with exact hook).
   - `effect === "ACTIVATE_AS_QUICK"` (`Ars Magna - "Citrinitas"`, `37279096`): `EFFECT_TYPE_FIELD`, `EFFECT_FLAG_PLAYER_TARGET`, `SetCode(id)`, `SetRange(LOCATION_SZONE)`, `SetTargetRange(1, 0)` + `SetCondition(...)`.
7. **Test Empirical Simplification Question**:
   - In a mini-duel test in `test/ygoproActivated.test.ts`, test whether ocgcore already ignores face-down monsters for an `EFFECT_TYPE_FIELD` `UPDATE_ATTACK` effect (e.g. Jurassic World) *without* `c:IsFaceup()` in `SetTarget`, and record the verified answer in `Integration & Interface Notes`!

### 5.2 Activated Effect Registration (`effects.ts`) — Phase 3
Support `ACTIVATE`, `IGNITION`, `QUICK`, `TRIGGER`, and `FLIP` (Ref [task.md](../task.md) §3.3 & §3.4):
- **`ACTIVATE`**:
  - Normal Spells, Quick-Play Spells, Normal Traps, Counter Traps, plus Continuous/Field Spells & Continuous Traps that actually have `cost`, `targets`, `does`, `categories`, `flags`, `requires`, or `legal`!
  - Emit `SetCategory`, `SetProperty`, `SetType(EFFECT_TYPE_ACTIVATE)`, `SetCode(constant("EVENT_", effect.event ?? "FREE_CHAIN"))`, optional `SetDescription`, `SetCountLimit`, `SetCondition`, `SetCost`, `SetTarget`, `SetOperation`.
  - Keep `writeEquipActivation` working and **add `Duel.SetOperationInfo(0, CATEGORY_EQUIP, g, 1, 0, 0)`** inside `Equip` targets (fixes the missing operation info flagged in Phase 2!).
- **`IGNITION`**: `SetType(EFFECT_TYPE_IGNITION)`, `SetRange(locations(from))` (no `SetCode` unless non-standard).
- **`QUICK`**: `SetType(EFFECT_TYPE_QUICK_O)` (or `_F` if `mandatory`), `SetCode(EVENT_*)`, `SetRange(...)`.
  - For field `MZONE` negation effects (`NEGATE_ACTIVATION` / `NEGATE_EFFECT`), include `not e:GetHandler():IsStatus(STATUS_BATTLE_DESTROYED)` in `condition` when appropriate, and `EFFECT_FLAG_DAMAGE_STEP + EFFECT_FLAG_DAMAGE_CAL` flags from `effect.flags`.
  - For free-chain temporary ATK/DEF buffs with `DAMAGE_STEP`, synthesize `aux.dscon` check if missing/appropriate.
- **`TRIGGER`**: `(eventOf === "SELF" ? EFFECT_TYPE_SINGLE : EFFECT_TYPE_FIELD) + (mandatory ? EFFECT_TYPE_TRIGGER_F : EFFECT_TYPE_TRIGGER_O)`. Set `SetRange` only when RML gives `effect.from`! Translate `effect.event` cleanly via `constant("EVENT_", ...)`. Map `EFFECT_FLAG_DELAY`, `EFFECT_FLAG_DAMAGE_STEP`, `EFFECT_FLAG_DAMAGE_CAL`, `EFFECT_FLAG_CARD_TARGET`, etc.
- **`FLIP`**: `EFFECT_TYPE_SINGLE + EFFECT_TYPE_FLIP` (+ `+ EFFECT_TYPE_TRIGGER_O` **only** when `!effect.mandatory`; never `+ EFFECT_TYPE_TRIGGER_F`). Add `EFFECT_FLAG_DELAY` / `EFFECT_FLAG_DAMAGE_STEP` / `CARD_TARGET` per `effect.flags` & `effect.targets`.
- Also support `effect.flags` on `ACTIVATE` / `IGNITION` / `QUICK` / `TRIGGER` / `FLIP` (previously `CONTINUOUS` threw if `flags` were set on non-`CONDITION`; keep that distinction!).
- Also handle `Continuous/Field S/T` `STAYS_ON_FIELD` / `KEEP_TARGETING` (`Call of the Haunted` / Continuous Target `c:SetCardTarget(tc)`).

### 5.3 Costs, Target Synthesis, `SetOperationInfo`, & Core Moves (`moves.ts`) — Phase 3
Follow [task.md](../task.md) §3.7, §3.8, §3.9, §3.11, §3.12, §3.17, §3.18:
1. **`cost` (`s.costN`)**:
   - Emit `if chk==0 then return ... end` + `e:SetCost(...)`.
   - Core cost moves:
     - `PAY_LP` (`Duel.CheckLPCost` / `Duel.PayLPCost`, half LP `math.floor(Duel.GetLP(tp)/2)`)
     - `DETACH` (`c:CheckRemoveOverlayCard` / `c:RemoveOverlayCard` with `REASON_COST`)
     - `DISCARD` (`THIS_CARD` → `c:IsDiscardable()`, `CHOSEN` → `IsExistingMatchingCard`/`DiscardHand` with `REASON_COST+REASON_DISCARD`)
     - `TRIBUTE` (`THIS_CARD` → `c:IsReleasable()`, field → `CheckReleaseGroup`/`SelectReleaseGroup`, hand+field → `CheckReleaseGroupEx`/`SelectReleaseGroupEx` with `use_hand=true`, `REASON_COST`)
     - `BANISH`, `TO_GRAVE`, `TO_DECK`, `TO_HAND` (use `_AsCost` checks where appropriate, `REASON_COST`)
     - `REVEAL` (`not c:IsPublic()`, `Duel.ConfirmCards(1-tp, g)` + `Duel.ShuffleHand` if whole hand/needed).
2. **`target` Synthesis (`s.tgN`)** — CRITICAL:
   - **`chkc` check** when `effect.targets`: single `1..1` target checks location + controller + filter (`+ chkc~=e:GetHandler()` if `NOT_SELF` / `except`); multi-target / multi-branch emits `if chkc then return false end`.
   - **`chk == 0` legality**: combine any `effect.legal` conditions (avoiding duplicates with cost) + synthesized checks from `effect.does` (existence via `IsExistingTarget` / `IsExistingMatchingCard`, self checks `IsAbleTo*` / `IsCanBeSpecialSummoned`, zone counts `GetLocationCount` / `GetMZoneCount(tp, freedCostGroup)` / `GetLocationCountFromEx`, multi-summon `not Duel.IsPlayerAffectedByEffect(tp, 59822133)`, `LINKED`/`CENTER` zone masks, face-down banish `(tp, POS_FACEDOWN)`, `IsPlayerCanDraw` / `IsPlayerCanDiscardDeck`, `SetTargetPlayer`/`SetTargetParam`).
   - **Synthesize `Duel.SetOperationInfo(0, category, targets, count, target_player, target_param)`** ([task.md](../task.md) §3.7):
     - Emit explicit `effect.declares` if present; otherwise synthesize from `does` + `categories`!
     - Selected targets: pass `g, #g, 0, 0` (or `e:GetHandler(), 1, 0, 0`).
     - Non-targeted `CHOSEN` from hidden/GY/banish (`DECK`, `HAND`, `EXTRA`, `GRAVE`, `REMOVED`): emit `nil, count, player, placesMask` (**mandatory** so Ash Blossom `dv & LOCATION_DECK == LOCATION_DECK` and Ghost Belle work!).
     - `DRAW`, `DAMAGE`, `GAIN_LP` (`RECOVER`): `nil, 0, player, amount`.
     - `NEGATE_ACTIVATION` / `NEGATE_EFFECT`: `eg, 1, 0, 0` (+ conditional `CATEGORY_DESTROY` if `re:GetHandler():IsDestructable() and re:GetHandler():IsRelateToEffect(re)`).
     - `GRAVE` touches on mixed-location targets (`ONFIELD+GRAVE`): emit conditional `if g:GetFirst():IsLocation(LOCATION_GRAVE) then Duel.SetOperationInfo(0, CATEGORY_LEAVE_GRAVE, ...) end`.
   - Emit `e:IsCostChecked()` guard when `cost` registers flags or for Trap-Equip / Trap-Monster setups if applicable.
3. **`operation` Tree (`s.opN`) & Core Moves**:
   - Traverse `Part` (`part`, `link`, `optional`, `requires`, `moves`):
     - `AND` → sequential without `BreakEffect()`
     - `AND_IF_YOU_DO` → inside `if <priorSucceeded> then ... end`, no `BreakEffect()`
     - `THEN` → inside `if <priorSucceeded> then Duel.BreakEffect() ... end`
     - `ALSO_AFTER_THAT` → `Duel.BreakEffect()` outside prior `if`
     - `OTHERWISE` → `else` branch
     - `optional: true` → append `and Duel.SelectYesNo(tp, script.stringId())`
   - **Chain relation guards**: Check `c:IsRelateToChain()` (`IsRelateToEffect(e)`) for `THIS_CARD`; `local tc=Duel.GetFirstTarget(); if tc and tc:IsRelateToChain()` for single target (re-checking resolution filter predicates); `local g=Duel.GetTargetsRelateToChain():Filter(...)` for multi-target; `re:GetHandler():IsRelateToChain(ev)` / `IsRelateToEffect(re)`.
   - **Necrovalley safety**: Wrap non-targeted `GRAVE` `CHOSEN` picks in `aux.NecroValleyFilter(...)` during `operation` (**never** in `chk==0`!); check `aux.NecroValleyFilter()(tc)` on `TARGET`/`THIS_CARD` in `GRAVE`; call `if aux.NecroValleyNegateCheck(g) then return end` for `ALL` touching `GRAVE`.
   - **Hidden vs Public feedback**: Always emit `Duel.Hint(HINT_SELECTMSG, tp, HINTMSG_*)`; emit `Duel.ConfirmCards(1-tp, g)` when moving/revealing from `DECK`/`HAND`/`EXTRA`/`FACEDOWN`; emit `Duel.HintSelection(g)` for non-targeted public/GY/banished choices.
   - **All Core Moves**:
     - Zone moves (`REASON_EFFECT`): `TO_HAND`, `TO_GRAVE`, `DISCARD` (`REASON_EFFECT+REASON_DISCARD`), `TO_DECK` (`SEQ_DECKSHUFFLE` / `SEQ_DECKTOP` / `SEQ_DECKBOT`), `TO_EXTRA_FACEUP`, `BANISH` (when no `until`; if `until` is set, throw `unwritten("moves: temporary BANISH (until) — Job 5")`), `DESTROY`, `TRIBUTE`, `DETACH`, `ATTACH` (`Duel.Overlay`), `EQUIP`, `TAKE_CONTROL` / `SWAP_CONTROL` (`Duel.GetControl` / `Duel.SwapControl`), `CHANGE_POSITION`.
     - Numeric/player moves: `DRAW`, `DAMAGE`, `GAIN_LP`, `PAY_LP`, `SET_LP`, `ADD_COUNTER`, `REMOVE_COUNTER`, `TOSS_COIN`, `ROLL_DIE`, `SHUFFLE_DECK`, `KEEP_DECK_ORDER` (`DisableShuffleCheck`).
     - Special Summons: `SPECIAL_SUMMON` (standard `Duel.SpecialSummon`, `together` → `Duel.SpecialSummonStep` + `SUMMONS_COMPLETE` → `Duel.SpecialSummonComplete()`, `59822133` cap, `player: "BOTH"` 2-field step, `CENTER`/`LINKED` zones, `SetMaterial(nil)` + `CompleteProcedure()` when summoned as `SYNCHRO`/`FUSION`/`RITUAL`/`XYZ`/`LINK`). Throw `unwritten` for `{ token }` (Job 4).
     - Negations: 4-part field `NEGATE_EFFECT` (`NegateRelatedChain` + `DISABLE` + `DISABLE_EFFECT` + `TRAPMONSTER`), `NEGATE_ACTIVATION` (`Duel.NegateActivation(ev)`), chain `NEGATE_EFFECT` (`Duel.NegateEffect(ev)`).
     - Effect grants / player locks: `GIVE_EFFECT`, `PLAYER_EFFECT`, `CHAIN_LIMIT` (`THIS_CHAIN_LINK` / `CHAIN_END` — throw `unwritten` for `until: ["SUMMON"]`), `KEEP_TARGETING` (`c:SetCardTarget`), `STAYS_ON_FIELD` / `PLACE` (`SZONE`/`PZONE` + `EFFECT_CHANGE_TYPE`), `SWAP_ZONES` (`SwapSequence`).

---

## 6. Target Cards & Verification Plan

Create [test/ygoproActivated.test.ts](../../../../../test/ygoproActivated.test.ts) (do **not** modify `test/ygoproWriter.test.ts`). Verify:
1. **Constants & `checkScript` Registration Parity**:
   - `14558127` (Ash Blossom & Joyous Spring — `QUICK` from hand discarding self + `NEGATE_EFFECT`)
   - `59438930` (Ghost Ogre & Snow Rabbit) / `97268402` (Effect Veiler) / `94145021` (Droll & Lock Bird — if conditions supported)
   - At least one Normal Spell, Quick-Play Spell, Normal Trap, Counter Trap, `IGNITION`, `TRIGGER` (both `SELF` and `ANY`), and `FLIP` (both mandatory and optional!) from the readable 1,721 cards
   - Passive remainders: `17444133` (Kaiser Sea Horse `DOUBLE_TRIBUTE`), `10719350` (Fire Formation - Tensu `EXTRA_SUMMON_COUNT`), `42781164` / `16509007` (`HAND_SYNCHRO`), `23656668` (Gravity Controller `INDESTRUCTABLE_BATTLE`), `4891376` (`NONTUNER`)
2. **Mandatory Live `koishipro-core.js` Mini-Duels** (0 `ScriptError`s):
   - **Normal Spell search + `SetOperationInfo` interaction**: Search spell adds from Deck to hand + opponent activates our **Ash Blossom (`14558127`)** to negate it (proving `SetOperationInfo(0, CATEGORY_TOHAND, nil, 1, tp, LOCATION_DECK)` actually satisfies ocgcore / Ash Blossom!).
   - **`IGNITION` / `QUICK` / `TRIGGER` / `FLIP`**: At least one duel each verifying cost payment, target selection, destruction/ATK change/negation, and `THEN` (`BreakEffect`) vs `AND_IF_YOU_DO`.
   - **Equip `SetOperationInfo` & Field `FACEUP` Check**: Empirically verify in a duel whether an `EFFECT_TYPE_FIELD` `UPDATE_ATTACK` without `c:IsFaceup()` skips face-down monsters on the field, and report the exact finding in `task.md` §8.
   - **Necrovalley test**: Verify `CHOSEN` GY revive/add is stopped by Necrovalley at resolution while still legal to activate when another valid non-GY choice exists!
   - **Kaiser Sea Horse / Tensu**: Prove `DOUBLE_TRIBUTE` works in a Tribute Summon duel and `EXTRA_SUMMON_COUNT` grants a second Normal Summon in a duel!
3. **Commands**:
   - `npx tsc --noEmit -p .`: **0 errors** in your owned files and `src/builders/scriptWriters/` + `test/` (ignore pre-existing errors in `EnglishReader/grammar/effects.ts`).
   - `npm test`: **100% passing**.
   - `npm run report`: Record exact before → after `written`, `MATCHES`, `DIFFERS`, **0 `ENGINE_ERROR`s**, and updated blocker counts.
