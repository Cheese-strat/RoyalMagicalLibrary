# Parallel Job 5: Advanced YGOPro Idioms (`library/advanced.ts`)

## 1. Header & Goal

Implement [advanced.ts](../../library/advanced.ts), compiling all specialized Phase 5 YGOPro script idioms cleanly into modular, strictly typed builders ready for 1-line delegation from `library/effects.ts` / `library/moves.ts` during the post-parallel integration pass (noting any engine-specific EDOPro dialect differences under `Integration & Interface Notes`):
- Reset masks & `OWN_NEXT_TURN_END` (`writeReset`)
- `AUTO` non-chain effects (`EFFECT_DESTROY_REPLACE`, `EFFECT_DESTROY_SUBSTITUTE`, `EVENT_CHAIN_SOLVING` negation, `CHAIN_LIMIT` `until: ["SUMMON"]`, Mulcharmy 3-effect chain-solving deferral)
- Multi-mode `aux.SelectFromOptions` (`chosenOn: "ACTIVATION"` with `SetCategory`/`SetProperty`/`SetLabel`/per-mode HOPT via `e:IsCostChecked()`, plus `"RESOLUTION"`)
- `global_check` synthesis (`CardRef.happened` with `turnsAgo` & `cardTypes` bitmask, `Value.activations`, `Duel.AddCustomActivityCounter`)
- `EFFECT_MATERIAL_CHECK` synthesis (`S:P Little Knight`, `Crocodragon`, and paired `EVENT_SPSUMMON_SUCCESS` + `Duel.AdjustInstantly(c)` + `CLIENT_HINT` for `Chaos Angel`)
- Temporary banish until End Phase / Standby Phase (`REASON_TEMPORARY`, `GetFieldID`, `KeepAlive`, `aux.TurnPlayers`, `Duel.ReturnToField`, `DeleteGroup`)
- `aux.RegisterMergedDelayedEvent_ToSingleCard` / `RegisterMergedDelayedEvent` & `aux.AddThisCardInGraveAlreadyCheck`
- Memory (`REMEMBER`, `FORGET`, `END_EFFECT`) & cost-in-target `e:SetLabel(100)` handshake helpers

---

## 2. Strict File Ownership

| Access | Files |
| --- | --- |
| **Exclusively Owned (Create ONLY these)** | `src/builders/scriptWriters/library/advanced.ts` (new, at [advanced.ts](../../library/advanced.ts)), `test/ygoproAdvanced.test.ts` (new, at [../../../../../test/ygoproAdvanced.test.ts](../../../../../test/ygoproAdvanced.test.ts)) |
| **Read-Only Shared Reference** | [task.md](../task.md), [cardSchema.ts](../../../../lib/cardSchema.ts), [dialect.ts](../../library/dialect.ts), [emit.ts](../../library/emit.ts), [tables.ts](../../library/tables.ts), [filters.ts](../../library/filters.ts), [conditions.ts](../../library/conditions.ts), [writer.ts](../../library/writer.ts), [YGOPRO/dialect.ts](../dialect.ts), [ygoproWriter.test.ts](../../../../../test/ygoproWriter.test.ts), [utility.lua](../../../../../official/ygopro-scripts/utility.lua), [c10002346.lua](../../../../../official/ygopro-scripts/c10002346.lua), [c17473466.lua](../../../../../official/ygopro-scripts/c17473466.lua), [c42141493.lua](../../../../../official/ygopro-scripts/c42141493.lua), [c93172951.lua](../../../../../official/ygopro-scripts/c93172951.lua), [c36709484.lua](../../../../../official/ygopro-scripts/c36709484.lua), [c29301450.lua](../../../../../official/ygopro-scripts/c29301450.lua), [c27204311.lua](../../../../../official/ygopro-scripts/c27204311.lua), [c93039339.lua](../../../../../official/ygopro-scripts/c93039339.lua), [c57847269.lua](../../../../../official/ygopro-scripts/c57847269.lua), [c22850702.lua](../../../../../official/ygopro-scripts/c22850702.lua), [c87188910.lua](../../../../../official/ygopro-scripts/c87188910.lua), [c70088809.lua](../../../../../official/ygopro-scripts/c70088809.lua), [c6547248.lua](../../../../../official/ygopro-scripts/c6547248.lua), [c10928224.lua](../../../../../official/ygopro-scripts/c10928224.lua), [c12148078.lua](../../../../../official/ygopro-scripts/c12148078.lua) |
| **Forbidden (Do NOT edit)** | `library/writer.ts`, `library/dialect.ts`, `library/emit.ts`, `library/tables.ts`, `library/setup.ts`, `library/summons.ts`, `library/filters.ts`, `library/conditions.ts`, `library/effects.ts`, `library/moves.ts`, `library/summonMoves.ts`, `library/tokenStats.ts`, `YGOPRO/ygoproWriter.ts`, `YGOPRO/dialect.ts`, `YGOPRO/ygoproReader.ts`, `EdoPro/*`, `OmegaYGO/*`, `test/ygoproWriter.test.ts`, `test/scriptWritersLibrary.test.ts`, `src/pipeline.ts`, `src/cli.ts`, `src/check.ts`, `src/builders/EnglishReader/**`, `task.md` §1–§7, other jobs' rows/blocks in `task.md` §8 |

> [!IMPORTANT]
> **Depend ONLY on frozen / current exports of `library/emit.ts`, `library/tables.ts`, `library/filters.ts`, and `library/conditions.ts`!**
> Do **not** import from `library/effects.ts`, `library/moves.ts`, `library/summonMoves.ts`, or `library/tokenStats.ts`. Wherever `advanced.ts` needs to emit inner move statements (e.g., inside `repop`, `EVENT_CHAIN_SOLVING`, or `EVENT_PHASE+PHASE_END`), accept an optional callback hook `renderMoveLines?: (move: Move, tp: string) => string[]` (plus built-in fallbacks for standard self-contained idioms like `DETACH`, `DESTROY`, `DRAW`, `NEGATE_EFFECT`) so `advanced.ts` works standalone in tests today AND plugs cleanly into `library/moves.ts` during integration!
> In tests (`test/ygoproAdvanced.test.ts`), construct `new Script(code, name, YGOPRO_DIALECT)`. Because `emit.ts` is frozen, `Script.setup` is `readonly setup: string[]` (public): push effect registrations requiring handles (`SetLabelObject`, `Duel.RegisterEffect`, `s.global_check`) to `script.setup` using **Job 5 prefixes `ge1..` / `ae1..` / `me1..`**.

---

## 3. Status Board Protocol

You must use [task.md §8](../task.md#8-parallel-jobs-status-board-jobs-15) as your coordination status board:
1. **Re-read `task.md` §8 immediately before every edit**.
2. **Edit ONLY** the `Job 5` row in the Ownership Matrix table and the `### Job 5 Status` block. Never modify §1–§7, §4 checkboxes, or other jobs' rows/blocks.
3. **Claim on start**: Set `IN_PROGRESS` with agent/branch and timestamp.
4. **On completion**: Set `DONE`, fill `Exported Interfaces` with exact TypeScript types/signatures, document callback integration points for `effects.ts`/`moves.ts` in `Integration & Interface Notes`, and paste your 5-section slice report (per [task.md §6](../task.md#L654-L680)).

---

## 4. Public API Contract (Required Exact Exports in `advanced.ts`)

```ts
export function writeReset(
  until: string[] | undefined,
  times: number | undefined,
  opts: { onCard: boolean; tp?: string },
): { expr?: string; lines?: (effectVar: string) => string[] };

export function writeAutoEffect(
  script: Script,
  card: CardSchema,
  effect: EffectSchema,
  opts?: { renderMoveLines?: (move: Move, tp: string) => string[]; tp?: string },
): void;

export interface ModeBranch {
  mode: number;           // 1-based mode integer passed as element 3 to aux.SelectFromOptions
  descExpr: string;       // e.g. script.stringId() or "aux.Stringid(id,0)"
  legalExpr: string;      // Lua boolean expression for option availability b1/b2...
  categories?: string[];  // e.g. ["TOHAND", "SEARCH"]
  property?: string;      // e.g. "EFFECT_FLAG_CARD_TARGET" or "0"
  limitCounter?: number;  // per-mode HOPT offset k -> id+o*k (0 -> id)
  tgLines: string[];      // target selection + SetOperationInfo lines for this mode
  opLines: string[];      // resolution lines for this mode
}

export function writeModesTargetAndOp(
  script: Script,
  chosenOn: "ACTIVATION" | "RESOLUTION",
  branches: ModeBranch[],
  opts?: {
    hasTargetsElsewhere?: boolean;
    extraActivationValues?: string; // e.g., Biancaviso ct stored via e:SetLabel(op, ...)
  },
): { targetFn: string; opFn: string };

export type GlobalCheckSpec =
  | { kind: "happened"; idOffset: number; events: string[]; filterFn?: string; countThreshold?: number; turnsAgo?: number }
  | { kind: "cardTypes"; arrayKey?: number; events: string[]; resetOnDraw?: boolean }
  | { kind: "activations"; idOffset: number; types?: string[]; filterFn?: string; filterCardExpr?: string }
  | { kind: "activityCounter"; activity: string; filterFn: string };

export function writeGlobalCheck(
  script: Script,
  spec: GlobalCheckSpec,
): { readExpr: (tp: string) => string };

export interface MaterialCheckSpec {
  targetEffectVar: string;
  mode: "COUNT_OR_MASK" | "SPAWN_CONTINUOUS_ON_SUMMON";
  filterFn?: string;         // e.g. Chaos Angel LIGHT / DARK checks or Crocodragon non-Tuner count
  onSummonSuccessLines?: string[];
  clientHintDesc?: string;   // e.g. script.stringId()
}

export function writeMaterialCheck(
  script: Script,
  spec: MaterialCheckSpec,
): { labelOwnerVar: string };

export function writeTempBanish(
  script: Script,
  spec: {
    groupVar: string;        // Lua expression holding cards to banish, e.g. "g"
    phase?: string;          // default "END" -> EVENT_PHASE+PHASE_END
    tp?: string;             // default "tp"
    flagOffset?: number;     // default 0 -> id
    onReturnFail?: string;
  },
): string[];

export function writeMergedEvent(
  script: Script,
  merged: { events: string[]; perCard: boolean },
): string; // returns custom event code / registration setup & event expression

export function writeGraveAlreadyCheck(script: Script): string; // returns label-object helper variable name

export function writeMemoryMove(
  script: Script,
  move: Move,
  opts?: { tp?: string; labelVar?: string },
): string[];
```

---

## 5. Detailed Implementation Requirements & Verified YGOPro Idioms

Consult [task.md](../task.md) §3.4, §3.9, §3.10, §3.14, §3.15, §3.16, §3.18, §3.19:

1. **Reset Masks (`writeReset`)** ([task.md](../task.md) §3.14):
   - Map `LEAVES_FIELD_OR_FLIPS` → `RESET_EVENT+RESETS_STANDARD`, `LEAVES_FIELD` → `RESET_EVENT+RESETS_STANDARD-RESET_TURN_SET`, `LEAVES_FIELD_EXCEPT_TO_FIELD` → `RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD`, `RESETS_REDIRECT` → `RESET_EVENT+RESETS_REDIRECT`, `+RESET_DISABLE`, `END_PHASE` / `STANDBY_PHASE` / etc. → `RESET_PHASE+PHASE_*`, `CHAIN_END` → `RESET_CHAIN`, `RESET_SELF_TURN`, `RESET_OPPO_TURN`.
   - When `until` contains `OWN_NEXT_TURN_END` (Fydraulis Harmonia [c70088809.lua#L95-L99](../../../../../official/ygopro-scripts/c70088809.lua#L95-L99)): return `lines` generating the runtime turn-player branch (`if Duel.GetTurnPlayer()==tp then <eff>:SetReset(RESET_PHASE+PHASE_END+RESET_SELF_TURN,2) else <eff>:SetReset(RESET_PHASE+PHASE_END+RESET_SELF_TURN,1) end`).

2. **`AUTO` Non-Chain Effects (`writeAutoEffect`)**:
   - **`EFFECT_DESTROY_REPLACE` (14 events!) & `EFFECT_DESTROY_SUBSTITUTE`** ([c10002346.lua](../../../../../official/ygopro-scripts/c10002346.lua)):
     - `EFFECT_TYPE_CONTINUOUS+EFFECT_TYPE_SINGLE` (or `+EFFECT_TYPE_FIELD` when `eventOf === "ANY"`), `SetCode(EFFECT_DESTROY_REPLACE)` (or `EFFECT_DESTROY_SUBSTITUTE` + `SetValue`).
     - In `reptg(e,tp,eg,ep,ev,re,r,rp,chk)`: enforce `not c:IsReason(REASON_REPLACE)` and `not c:IsStatus(STATUS_DESTROY_CONFIRMED)`; on field replacements check `eg:IsExists(s.repfilter, 1, nil, tp)` and prompt `Duel.SelectEffectYesNo(tp, c, 96)` when optional (plus `EFFECT_FLAG_NO_TURN_RESET` + `SetCountLimit(1)` if `WHILE_FACE_UP`).
     - In `repop(e,tp,eg,ep,ev,re,r,rp)`: perform replacement move (`c:RemoveOverlayCard(...)`, banish, destroy another card, etc.).
   - **`EVENT_CHAIN_SOLVING` non-chain negation** (Nervedo [c17473466.lua](../../../../../official/ygopro-scripts/c17473466.lua)): `Duel.IsChainDisablable(ev) and not Duel.IsChainDisabled(ev)`, optional `Duel.SelectYesNo`, `Duel.Hint(HINT_CARD,0,id)`, `Duel.NegateEffect(ev)`, OPT player flag (`Duel.GetFlagEffect`/`Duel.RegisterFlagEffect` per §3.4).
   - **`CHAIN_LIMIT` with `until: ["SUMMON"]`** (Past Lull [c36709484.lua](../../../../../official/ygopro-scripts/c36709484.lua), Meteor [c93172951.lua](../../../../../official/ygopro-scripts/c93172951.lua)): handle `Duel.GetCurrentChain()==0` (`SetChainLimitTillChainEnd`) vs `Duel.GetCurrentChain()==1` (delayed `EVENT_CHAIN_END` + `EVENT_CHAINING`/`EVENT_BREAK_EFFECT` `RESET_CHAIN` cleanup).
   - **Mulcharmy / Maxx "C" 3-effect chain-solving deferral** ([c42141493.lua](../../../../../official/ygopro-scripts/c42141493.lua)):
     1. `EVENT_SPSUMMON_SUCCESS` (`EFFECT_FLAG_DELAY`) with `not Duel.IsChainSolving()` → immediate move (e.g., `Duel.Draw`).
     2. `EVENT_SPSUMMON_SUCCESS` with `Duel.IsChainSolving()` → `Duel.RegisterFlagEffect(tp, id+o*k, RESET_CHAIN, 0, 1)`.
     3. `EVENT_CHAIN_SOLVED` when `Duel.GetFlagEffect(tp, id+o*k) > 0` → move + `Duel.ResetFlagEffect(tp, id+o*k)`.

3. **Modes (`writeModesTargetAndOp`)** ([task.md](../task.md) §3.10):
   - Use `aux.SelectFromOptions(tp, {b1, desc1, m1}, {b2, desc2, m2}, ...)` (**never** `Duel.SelectOption`), passing exact mode integers as element 3.
   - **`chosenOn === "ACTIVATION"`**:
     - `if chk==0 then return b1 or b2 ... end` (include `(not e:IsCostChecked() or Duel.GetFlagEffect(tp, id+o*k)==0)` on per-mode HOPT branches!).
     - Select `local op=aux.SelectFromOptions(...)` and store `e:SetLabel(op)` (or `op, ...`).
     - In each `if op == m then ...`: under `if e:IsCostChecked() then`, dynamically set `e:SetCategory(...)`, `e:SetProperty(...)`, and `Duel.RegisterFlagEffect(...)`, then emit target selection + `SetOperationInfo`.
     - In `s.opN`: branch on `local op=e:GetLabel()`.
   - **`chosenOn === "RESOLUTION"`**:
     - `s.tgN`: `if chk==0 then return b1 or b2 ... end` without locking `op` in `e:SetLabel` (sets union/generic `SetOperationInfo` if given).
     - `s.opN`: recompute `b1, b2...` at resolution and call `aux.SelectFromOptions(...)` inside `operation`.

4. **Global Checks (`writeGlobalCheck`)** ([task.md](../task.md) §3.15):
   - Always guard setup with `if not s.global_check then s.global_check=true ... end` registering continuous effect on `Duel.RegisterEffect(ge1, 0)`.
   - Implement `happened` (`Duel.RegisterFlagEffect(p, id+o*offset, RESET_PHASE+PHASE_END, 0, (turnsAgo ?? 0) + 1)` like TY-PHON [c93039339.lua](../../../../../official/ygopro-scripts/c93039339.lua) / Nibiru [c27204311.lua](../../../../../official/ygopro-scripts/c27204311.lua)), `cardTypes` bitmask (`s[0]=s[0]|tc:GetType()` reset at `EVENT_PHASE_START+PHASE_DRAW` like Matinee Operatics [c57847269.lua](../../../../../official/ygopro-scripts/c57847269.lua)), `activations` counter (Mulcharmy), and `Duel.AddCustomActivityCounter(id, ACTIVITY_*, s.filter)`.

5. **Material Checks (`writeMaterialCheck`)** ([task.md](../task.md) §3.16):
   - Mode `COUNT_OR_MASK` (S:P Little Knight [c29301450.lua](../../../../../official/ygopro-scripts/c29301450.lua), Crocodragon [c87188910.lua](../../../../../official/ygopro-scripts/c87188910.lua)): `EFFECT_MATERIAL_CHECK` (`EFFECT_TYPE_SINGLE`, `SetCode(EFFECT_MATERIAL_CHECK)`) + `SetLabelObject(targetEffectVar)` setting label on summon.
   - Mode `SPAWN_CONTINUOUS_ON_SUMMON` (Chaos Angel [c22850702.lua](../../../../../official/ygopro-scripts/c22850702.lua)): pair `EFFECT_MATERIAL_CHECK` (`me1`) with `EVENT_SPSUMMON_SUCCESS` `EFFECT_TYPE_SINGLE+EFFECT_TYPE_CONTINUOUS` (`me2`, `EFFECT_FLAG_CANNOT_DISABLE`, `me2:SetLabelObject(me1)`) registering continuous effects, `CLIENT_HINT` flag, and `Duel.AdjustInstantly(c)`.

6. **Temporary Banish (`writeTempBanish`)** ([c29301450.lua#L87-L137](../../../../../official/ygopro-scripts/c29301450.lua#L87-L137)):
   - `Duel.Remove(groupVar, 0, REASON_EFFECT+REASON_TEMPORARY)` (position `0`!), capture `og=Duel.GetOperatedGroup():Filter(Card.IsLocation,nil,LOCATION_REMOVED)`, `local fid=c:GetFieldID()`, `tc:RegisterFlagEffect(id+offset, RESET_EVENT+RESETS_STANDARD+RESET_PHASE+PHASE_..., 0, 1, fid)`, `og:KeepAlive()`, register `EVENT_PHASE+PHASE_...` (`SetCountLimit(1)`, `SetLabel(fid)`, `SetLabelObject(og)`):
     - `retcon`: clean up (`og:DeleteGroup(); e:Reset(); return false`) when no card still has `GetFlagEffectLabel(...)==fid`.
     - `retop`: loop `for p in aux.TurnPlayers() do` handling `ft = Duel.GetLocationCount(p, LOCATION_MZONE)` + `Select(p, ft, ft, nil)` if `#tg > ft`, `Duel.ReturnToField(tc)`, then `e:GetLabelObject():DeleteGroup()`.

7. **Merged Events, Grave Already Check, & Memory (`writeMergedEvent`, `writeGraveAlreadyCheck`, `writeMemoryMove`)**:
   - `aux.RegisterMergedDelayedEvent_ToSingleCard(c, id, {...})` vs `aux.RegisterMergedDelayedEvent(c, id, ...)` ([c6547248.lua](../../../../../official/ygopro-scripts/c6547248.lua)).
   - `aux.AddThisCardInGraveAlreadyCheck(c)` ([c10928224.lua](../../../../../official/ygopro-scripts/c10928224.lua)).
   - `REMEMBER` (`SetLabel` variadic, `SetLabelObject` + `KeepAlive`, `RegisterFlagEffect`), `FORGET` (`ResetFlagEffect`, `DeleteGroup`), `END_EFFECT` (`e:Reset()`), plus cost-in-target `e:SetLabel(100)` helper ([c12148078.lua](../../../../../official/ygopro-scripts/c12148078.lua)).

---

## 6. Verification Plan

Create [test/ygoproAdvanced.test.ts](../../../../../test/ygoproAdvanced.test.ts) (do **not** modify `test/ygoproWriter.test.ts`), wrapping each builder into a standalone `Script`:
1. **Constant Check**: Every emitted constant in all generated scripts exists in `library.constants`.
2. **Mandatory Live `koishipro-core.js` Mini-Duels** (all 6 scenarios must execute with **0 `ScriptError`s**):
   1. **Destruction Replacement (`EFFECT_DESTROY_REPLACE`)**: Monster with replacement saves itself (or ally) from destruction effect while skipping `REASON_REPLACE`.
   2. **Multi-Mode `aux.SelectFromOptions` (`ACTIVATION` + Per-Mode HOPT + `e:IsCostChecked()`)**: Card uses Mode 1 on first activation, then on second activation Mode 1 is unavailable and only Mode 2 is selectable.
   3. **Temporary Banish (`writeTempBanish`)**: Effect banishes a monster until End Phase (`REASON_TEMPORARY`); advance duel into End Phase and assert monster returns to `MZONE` with 0 `ScriptError`s and `DeleteGroup()` called.
   4. **Material Check (`writeMaterialCheck` Chaos Angel style)**: Synchro Summon using a LIGHT material and assert `CLIENT_HINT` + continuous immunity/effect apply immediately (`AdjustInstantly`).
   5. **`global_check` Counter (`writeGlobalCheck`)**: Summon threshold / activation counter increments on summons and unlocks a conditional effect once threshold is met.
   6. **Mulcharmy 3-Effect Chain-Solving Deferral**: Verify immediate draw when opponent Special Summons at Chain Link 0, and deferred draw on `EVENT_CHAIN_SOLVED` when opponent Special Summons inside a resolving chain.
3. **Commands**:
   - `npx tsc --noEmit -p .`: **0 errors** in your owned files and `src/builders/scriptWriters/` + `test/` (ignore pre-existing errors in `EnglishReader/grammar/effects.ts`).
   - `npm test`: **100% passing**.
