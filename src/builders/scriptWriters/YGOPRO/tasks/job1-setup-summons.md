# Parallel Job 1: Setup Remainders & Summon Procedures (`setup.ts`, `summons.ts`)

## 1. Header & Goal

Finish card-wide setup metadata in [setup.ts](../setup.ts) and complete all `SummonMethod` compilation in [summons.ts](../summons.ts) (including `PROCEDURE` Special Summons, custom `NORMAL`/`TRIBUTE` Summon procedures, `extraMaterials`, `AddSynchroMixProcedure`, `AddXyzProcedureLevelFree` / alternate Xyz `alterf`, Fusion remainders, and multi-kind Link group checks).

Because [ygoproWriter.ts](../ygoproWriter.ts) already invokes `writeRules(script, card)` and `writeSummons(script, card)`, completing this job immediately unlocks setup-only and summon-procedure cards in `npm run report` without editing any frozen orchestrator files.

---

## 2. Strict File Ownership

| Access | Files |
| --- | --- |
| **Exclusively Owned (Edit / Create ONLY these)** | [setup.ts](../setup.ts), [summons.ts](../summons.ts), `test/ygoproSetupSummons.test.ts` (new, at [test/ygoproSetupSummons.test.ts](../../../../../test/ygoproSetupSummons.test.ts)) |
| **Read-Only Shared Reference** | [task.md](../task.md), [cardSchema.ts](../../../../lib/cardSchema.ts), [ygoproWriter.ts](../ygoproWriter.ts), [emit.ts](../emit.ts), [tables.ts](../tables.ts), [filters.ts](../filters.ts), [conditions.ts](../conditions.ts), [ygoproWriter.test.ts](../../../../../test/ygoproWriter.test.ts), [official/ygopro-scripts/](../../../../../official/ygopro-scripts), [rulings/](../../../../../rulings) |
| **Forbidden (Do NOT edit)** | `ygoproWriter.ts`, `emit.ts`, `tables.ts`, `ygoproReader.ts`, `filters.ts`, `conditions.ts`, `effects.ts`, `moves.ts`, `summonMoves.ts`, `tokenStats.ts`, `advanced.ts`, `test/ygoproWriter.test.ts`, `src/pipeline.ts`, `src/cli.ts`, `src/check.ts`, `src/builders/EnglishReader/**`, `task.md` §1–§7, other jobs' rows/blocks in `task.md` §8 |

> [!IMPORTANT]
> **Frozen `emit.ts` & `tables.ts` rule**: `Script.setup` is `readonly setup: string[]` (public). When registering an effect in `setup.ts` or `summons.ts`, push directly to `script.setup` using the **Job 1 Lua local variable prefix `se1`, `se2`, ...** (or use `script.effect(...)` if `emit.ts` exposes it — never modify `emit.ts`). Keep any new lookup tables local inside `setup.ts` / `summons.ts` and record deduplication candidates in your `Integration & Interface Notes`.

---

## 3. Status Board Protocol

You must use [task.md §8](../task.md#8-parallel-jobs-status-board-jobs-15) as your coordination status board:
1. **Re-read `task.md` §8 immediately before every edit** so concurrent edits from Jobs 2–5 are never overwritten.
2. **Edit ONLY** the `Job 1` row in the Ownership Matrix table and the `### Job 1 Status` block. Never modify §1–§7, §4 checkboxes, or Jobs 2–5.
3. **Claim on start**: Change `NOT_STARTED` → `IN_PROGRESS`, filling in your agent/branch name and timestamp.
4. **Never cross file boundaries**: If you encounter a filter/condition gap (`compare`, etc.) that `filters.ts`/`conditions.ts` currently throws `Unwritten` for, let `Unwritten` propagate cleanly and note it under `Integration & Interface Notes` (do **not** edit `filters.ts` or `conditions.ts`). Similarly, log any new `tables.ts` / `EnglishReader` / ruling notes in `Integration & Interface Notes`.
5. **On completion**: Update state to `DONE` (or `BLOCKED`), fill `Exported Interfaces` with exact signatures, and paste your concise 5-section slice report (per [task.md §6](../task.md#L654-L680)) into `### Job 1 Status`.

---

## 4. Public API & Backwards-Compatibility Contract

Preserve exact existing exported signatures already called by [ygoproWriter.ts](../ygoproWriter.ts#L40-L41):
- In [setup.ts](../setup.ts):
  ```ts
  export function writeRules(script: Script, card: CardSchema): void;
  ```
- In [summons.ts](../summons.ts):
  ```ts
  export function writeSummons(script: Script, card: CardSchema): void;
  ```

Keep behavior strictly faithful to existing Phase 1/2 tests: if an `Unwritten` construct cannot be compiled exactly (zero guessing), call `unwritten(...)`.

---

## 5. Detailed Implementation Requirements & Verified YGOPro Idioms

Consult [task.md](../task.md) §3.1, §3.2, and §3.5 alongside [constant.lua](../../../../../official/ygopro-scripts/constant.lua) and [procedure.lua](../../../../../official/ygopro-scripts/procedure.lua).

### 5.1 Setup Remainders (`setup.ts`)
1. **`rules.onlyOne`** (10 cards currently stopped):
   - Emit `c:SetUniqueOnField(s, o, codeOrFilter[, location])` ([cardSchema.ts#L195-L210](../../../../lib/cardSchema.ts#L195-L210), [c10817524.lua](../../../../../official/ygopro-scripts/c10817524.lua)).
   - Map `side`: `OWN` → `1,0`, `OPPONENT` → `0,1`, `BOTH` → `1,1`.
   - When `onlyOne.card` is absent, pass `id`; when `onlyOne.card` is present (archetype / filter uniqueness), emit `filterFunction(script, onlyOne.card, {}, "uqfilter")` (or `s.uqfilter`) and optional `locations(places)` when restricting location.
2. **`rules.summonLimit`** (1+ cards):
   - Standard single-per-turn name limit: `c:SetSPSummonOnce(id)` ([c10796448.lua](../../../../../official/ygopro-scripts/c10796448.lua)), adding `Duel.EnableGlobalFlag(GLOBALFLAG_SPSUMMON_ONCE)` only if appropriate for YGOPro registration checks.
   - If `summonLimit` cannot be expressed solely by `SetSPSummonOnce(id)` (e.g., flag-based summon limit shared across Fusion & `PROCEDURE` summons like Artmage Non-Finito [c74631897.lua](../../../../../official/ygopro-scripts/c74631897.lua)), either synthesize the paired `Duel.GetFlagEffect` / `EVENT_SPSUMMON_SUCCESS` flag registration or throw a specific `unwritten(...)` explaining the exact limit form.
3. **`rules.counters`**:
   - Emit `c:EnableCounterPermit(counter[, location])` and `c:SetCounterLimit(counter, max)` using hex/literal counter codes.
4. **`rules.listed` remainders**:
   - `listed.materialArchetypes`: `s.material_setcode = ...` (scalar `0x...` for 1, `{0x..., ...}` for multiple; check `not c:IsStatus(STATUS_COPYING_EFFECT)` guard conventions in `official/ygopro-scripts/`).
   - `listed.countersPlaced` / `listed.countersMentioned`: `s.counter_add_list = {...}` and `s.mentioned_counter = { [0x...] = true }` (see `official/ygopro-scripts/` usage).
5. **`rules.cannotNormalSummon` for Main Deck non-Special Summon Monsters**:
   - When `printed.kind === "MONSTER"`, not `RITUAL`, not in `EXTRA_DECK_FRAMES`, and not `SPECIAL_SUMMON_ONLY`, emit `c:EnableUnsummonable()` (see [setup.ts#L53-L64](../setup.ts#L53-L64)).
6. **Pendulum Remainders**:
   - **Pendulum revive limit** (2 cards, e.g., Patissciel Couverture `26435595`): Replace the `unwritten(...)` in [setup.ts#L47-L51](../setup.ts#L47-L51) with `aux.EnableReviveLimitPendulumSummonable(c, locations(pendulum.from))` — verify the exact parameter order and behavior in [procedure.lua](../../../../../official/ygopro-scripts/procedure.lua)!
   - **Extra Deck Pendulums**: Ensure `c:EnableReviveLimit()` / `aux.EnableReviveLimitPendulumSummonable` and `aux.EnablePendulumAttribute(c[, false])` cooperate cleanly when `EXTRA_DECK_FRAMES.includes(monster.frame)`.
   - **Custom Pendulum `ACTIVATE`**: When `card.effects?.some((effect) => effect.kind === "ACTIVATE")` on a Pendulum Monster, pass `aux.EnablePendulumAttribute(c, false)` instead of throwing `unwritten(...)`.

### 5.2 Summon Procedures (`summons.ts`)
1. **`PROCEDURE` Special Summons (51 cards!)**:
   - Register `EFFECT_TYPE_FIELD`, `SetCode(EFFECT_SPSUMMON_PROC)`, `SetRange(locations(summon.from))`.
   - **Flag rule**: Check `summon.kind` ([c5780210.lua#L6-L7](../../../../../official/ygopro-scripts/c5780210.lua#L6-L7) vs [rulings/general/summoning-and-equip-conditions-are-not-effects.json](../../../../../rulings/general/summoning-and-equip-conditions-are-not-effects.json)):
     - When `summon.kind === "UNCLASSIFIED"`, emit `EFFECT_FLAG_UNCOPYABLE`.
     - When `summon.kind === "CONDITION"`, emit `EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE`.
     - When summoning to opponent's field (`player === "OPPONENT"`) or with forced position, add `+EFFECT_FLAG_SPSUM_PARAM` and `SetTargetRange(pos, side)`.
   - **Mandatory guard**: Always emit `if c==nil then return true end` as the first statement of `spcon(e, c)`.
   - **Zero-cost condition procedures** (e.g., Creation Resonator [c5780210.lua#L15-L19](../../../../../official/ygopro-scripts/c5780210.lua#L15-L19), Dream Cicada `5068132`): Translate `summon.requires` using `conditions(summon.requires, { script, tp: "c:GetControler()" })` (from [conditions.ts](../conditions.ts)) plus free-zone check `Duel.GetLocationCount(tp, LOCATION_MZONE[, tp, LOCATION_REASON_TOFIELD, zoneMask]) > 0` (or `Duel.GetLocationCountFromEx(tp, tp, nil, c) > 0` when `from` includes `EXTRA`). If `conditions()` throws `Unwritten` on a condition Job 2 owns (e.g., `compare`), allow `Unwritten` to propagate cleanly!
   - **Zone-restricted procedures** (e.g., Elfnote Lucina [c13597785.lua](../../../../../official/ygopro-scripts/c13597785.lua) `CENTER` MMZ `0x4`): Set `SetValue(s.spval)` returning `0, zoneMask` and check zone availability in `spcon`.
   - **Procedure `limit`**: Emit `SetCountLimit(limit.count, code)` respecting `GetID()` stride `o` (`id`, `id+o*counter`, `+EFFECT_COUNT_CODE_OATH` when `limit.oath`).
   - **Costed / Cancelable `PROCEDURE` (`cost`, `sptg`, `spop`)** (e.g., Vidolium [c70488851.lua](../../../../../official/ygopro-scripts/c70488851.lua), Artmage Non-Finito [c74631897.lua](../../../../../official/ygopro-scripts/c74631897.lua)): Implement cancelable selection (`SelectUnselect` / `SelectReleaseGroupEx`), `sg:KeepAlive()`, `e:SetLabelObject(sg)`, `REASON_SPSUMMON` (+ `+REASON_DISCARD` / `+REASON_COST` / `EFFECT_EXTRA_RELEASE`), and `g:DeleteGroup()`.
   - **Contact Fusion**: `PROCEDURE` from `EXTRA` using materials sent via `aux.AddContactFusionProcedure(c, filter, self_loc, oppo_loc, mat_operation)` ([procedure.lua](../../../../../official/ygopro-scripts/procedure.lua)).
2. **Custom `NORMAL` / `TRIBUTE` Summon Procedures (7 cards) & `extraMaterials`**:
   - Implement custom `NORMAL`/`TRIBUTE` entries (`otcon`, `ottg`/`otop`): `EFFECT_TYPE_SINGLE`, `EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE`, `SetCode(EFFECT_SUMMON_PROC)` (or `EFFECT_LIMIT_SUMMON_PROC`), `SetValue(SUMMON_TYPE_ADVANCE)` ([c82159583.lua](../../../../../official/ygopro-scripts/c82159583.lua), [c24203749.lua](../../../../../official/ygopro-scripts/c24203749.lua)), plus `EFFECT_SET_PROC` when face-down Set is not disallowed by `positions: ["FACEUP"]`.
   - Handle `summon.extraMaterials`: `EFFECT_TYPE_SINGLE`, `EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE`, `SetCode(EFFECT_ADD_EXTRA_TRIBUTE)`, `SetTargetRange(...)`, `SetTarget(...)` excluding `e:GetHandler()`, `SetValue(POS_FACEUP_ATTACK)` (or `+POS_FACEDOWN_DEFENSE`).
3. **`aux.AddSynchroMixProcedure` (6 cards) & Double-Tuner Marker**:
   - Compile Synchro summons where the 1st material is not strictly `TUNER` (Chaos Angel [c22850702.lua](../../../../../official/ygopro-scripts/c22850702.lua)) or remaining materials accept Tuners (`Kewl Tune Track Maker` [c42781164.lua#L5](../../../../../official/ygopro-scripts/c42781164.lua#L5)) into `aux.AddSynchroMixProcedure(c, f1, f2, f3, f4, minc, maxc[, gc])`.
   - If 2+ Tuner slots exist, register the double-Tuner `CONDITION` marker (`SetType(EFFECT_TYPE_SINGLE)`, `SetProperty(EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE)`, `SetCode(21142671)` — [c42781164.lua#L41-L45](../../../../../official/ygopro-scripts/c42781164.lua#L41-L45)).
4. **Xyz Remainders**:
   - `aux.AddXyzProcedureLevelFree(c, f, gf, minc, maxc[, alterf, alterdesc, alterop])` for non-uniform Levels / group requirements (`materialsRequire`).
   - Alternate Xyz (`alterf`, `aux.Stringid`, `alterop(e, tp, chk, tc)`) when a card has multiple `XYZ` entries (e.g., Super Starslayer TY-PHON [c93039339.lua](../../../../../official/ygopro-scripts/c93039339.lua)).
5. **Fusion & Link Remainders**:
   - Fusion `materialsRequire` (3 cards, e.g., Clown Crew Diabolo [c31533473.lua](../../../../../official/ygopro-scripts/c31533473.lua)): build 5-arg `s.ffilter(c, fc, sub, mg, sg)` checking group constraints against `sg` (excluding `c`), Fusion materials with `role` (`TUNER`), and unconstrained "any monster" Fusion materials (`aux.TRUE`).
   - Link multi-kind material matching (`lcheck(g, lc)`, 1 card): compile `g:IsExists` matching across multiple restricted material slots (respecting distinct card assignment when slots overlap or intersect).

---

## 6. Target Cards & Verification Plan

Create [test/ygoproSetupSummons.test.ts](../../../../../test/ygoproSetupSummons.test.ts) (do **not** modify `test/ygoproWriter.test.ts`), reusing the duel helper pattern shown there. Include:
1. **Constant Check**: Every emitted constant in all newly written scripts exists in `library.constants`.
2. **Registration Parity (`checkScript`)** against `official/ygopro-scripts/`:
   - `5780210` (Creation Resonator — `PROCEDURE`)
   - `5068132` (Dream Cicada — `PROCEDURE` + `limit` with `oath`)
   - `onlyOne` cards (e.g. from `npm run report`)
   - `24203749` (The Great Gallant Bandit — summon rules portion) / `22850702` / `31533473` (test `writeRules` / `writeSummons` directly if effects are still Phase 3/5!)
   - Pendulum revive-limit (`26435595` Patissciel Couverture summon/setup)
3. **Live `koishipro-core.js` Mini-Duels** (mandatory):
   - **Creation Resonator (`5780210`)**: Offered to Special Summon from hand when controlling a Level 8 Synchro Monster (e.g., Stardust Dragon / Red Dragon Archfiend), NOT offered without one, and summons cleanly with 0 ScriptErrors.
   - **Chaos Angel (`22850702`)** summon procedure: Synchro Summoned using a LIGHT/DARK non-Tuner monster in place of a Tuner.
   - **`onlyOne` (`SetUniqueOnField`)**: Verify a second copy cannot be summoned/controlled when one is face-up on the field.
   - **Custom Tribute / Alternate Xyz / Fusion `materialsRequire` (`31533473` or `24203749` summon proc)**: Prove the summon procedure is offered for valid materials/tributes and rejected for invalid ones in a real duel.
4. **Workspace Checks**:
   - `npm run check`: **0 errors** in your owned files and `src/builders/scriptWriters/YGOPRO/` + `test/` (ignore pre-existing errors in `EnglishReader/grammar/effects.ts`).
   - `npm test`: **100% passing** (existing tests + all new `test/ygoproSetupSummons.test.ts` tests).
   - `npm run report`: Record the delta in written/matching cards and blocker counts (`PROCEDURE`, `onlyOne`, `AddSynchroMixProcedure`, etc.) with **0 `ENGINE_ERROR`s**.
