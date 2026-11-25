# Parallel Job 2: Complete Filters, Conditions, Values, CardRefs & Subgroup Checks (`library/filters.ts`, `library/conditions.ts`)

## 1. Header & Goal

Turn [filters.ts](../../library/filters.ts) and [conditions.ts](../../library/conditions.ts) into a complete, general-purpose RML expression compiler covering all remaining `CardFilter` fields (`states`, `able`, `among`, `COUNTEDn`, `relations`, `compare`, `CardNumber`, etc.), all `Condition` variants (`eventCards`, `chainLink`, Battle Phase `phase`, `player`, `compare`, `playerCan`, etc.), full `Value` expression compilation (`valueExpr`), full `CardRef` resolution (`cardRefExpr`), and `Group:CheckSubGroup` / `SelectSubGroup` predicate generation (`subgroupCheck`). Respect `ScriptDialect` (`dialect.ts`) hooks (e.g., `chainTargets`, `mentions`, `allTypes`, `rewriteMaterialCheck`).

---

## 2. Strict File Ownership

| Access | Files |
| --- | --- |
| **Exclusively Owned (Edit / Create ONLY these)** | [filters.ts](../../library/filters.ts), [conditions.ts](../../library/conditions.ts), `test/ygoproFiltersConditions.test.ts` (new, at [../../../../../test/ygoproFiltersConditions.test.ts](../../../../../test/ygoproFiltersConditions.test.ts)) |
| **Read-Only Shared Reference** | [task.md](../task.md), [cardSchema.ts](../../../../lib/cardSchema.ts), [dialect.ts](../../library/dialect.ts), [emit.ts](../../library/emit.ts), [tables.ts](../../library/tables.ts), [writer.ts](../../library/writer.ts), [ygoproWriter.ts](../ygoproWriter.ts), [YGOPRO/dialect.ts](../dialect.ts), [ygoproWriter.test.ts](../../../../../test/ygoproWriter.test.ts), [official/ygopro-scripts/](../../../../../official/ygopro-scripts) |
| **Forbidden (Do NOT edit)** | `library/writer.ts`, `library/dialect.ts`, `library/emit.ts`, `library/tables.ts`, `library/setup.ts`, `library/summons.ts`, `library/effects.ts`, `library/moves.ts`, `library/summonMoves.ts`, `library/tokenStats.ts`, `library/advanced.ts`, `YGOPRO/ygoproWriter.ts`, `YGOPRO/dialect.ts`, `YGOPRO/ygoproReader.ts`, `EdoPro/*`, `OmegaYGO/*`, `test/ygoproWriter.test.ts`, `test/scriptWritersLibrary.test.ts`, `src/pipeline.ts`, `src/cli.ts`, `src/check.ts`, `src/builders/EnglishReader/**`, `task.md` §1–§7, other jobs' rows/blocks in `task.md` §8 |

> [!IMPORTANT]
> **Frozen `emit.ts`, `tables.ts` & `dialect.ts` rule**: Keep any new filter/value/condition lookup tables local to `library/filters.ts` / `library/conditions.ts` (and list deduplication or dialect-hook candidates in `Integration & Interface Notes`). Never import from `effects.ts`, `moves.ts`, `summonMoves.ts`, or `advanced.ts` (avoid circular or cross-job compile coupling). Note that `library/filters.ts` already imports from `emit.ts`, `tables.ts`, and `dialect.ts`, and `library/conditions.ts` imports from `filters.ts`, `emit.ts`, `tables.ts` — keep `filters.ts` free of runtime-top-level cycle issues if `filters.ts` calls `conditions.ts` (lazy helper or TypeScript type-only + callback injection if needed). Keep passing `dialect: script.dialect` / `context.dialect` wherever filters or conditions evaluate dialect-aware checks.

---

## 3. Status Board Protocol

You must use [task.md §8](../task.md#8-parallel-jobs-status-board-jobs-15) as your coordination status board:
1. **Re-read `task.md` §8 immediately before every edit** so concurrent edits from other agents are never overwritten.
2. **Edit ONLY** the `Job 2` row in the Ownership Matrix table and the `### Job 2 Status` block. Never modify §1–§7, §4 checkboxes, or other jobs' rows/blocks.
3. **Claim on start**: Change `NOT_STARTED` → `IN_PROGRESS`, filling in your agent/branch name and timestamp.
4. **Interface stability guarantee**: Jobs 1 & 3 compile directly against your current exports **while you work**. Never break or remove any existing parameter or return type!
5. **On completion**: Update state to `DONE` (or `BLOCKED`), document every exported function/interface in `Exported Interfaces` (noting any optional context fields added), and paste your concise 5-section slice report (matching [task.md §6](../task.md#L654-L680)) into `### Job 2 Status`.

---

## 4. Public API & Backwards-Compatibility Contract

### Must Preserve Exactly (Zero Breaking Changes)
- In [filters.ts](../../library/filters.ts):
  - `export type { Check, Term }`
  - `export interface FilterContext` *(any new fields such as `ev?: string`, `re?: string`, `e?: string`, `counted?: Need[]`, `refMap?: ...`, `relationArgs?: ...` MUST be optional!)*
  - `export function filterTerms(filter: CardFilter, context: FilterContext): Term[]`
  - `export function expression(filter: CardFilter, context: FilterContext): string`
  - `export function filterFunction(script: Script, filter: CardFilter, context: Omit<FilterContext, "card">, prefix: string): string`
  - `export function targetFunction(script: Script, filter: CardFilter, prefix: string, params?: string): string`
  - `export const isAny: (filter: CardFilter) => boolean`
- In [conditions.ts](../../library/conditions.ts):
  - `export interface CheckedEffect`
  - `export interface ConditionContext` *(any new fields such as `ev?: string`, `re?: string`, `rp?: string`, `ep?: string`, `eg?: string`, `counted?: Need[]`, `refMap?: ...`, `globalHook?: ...` MUST be optional!)*
  - `export function player(side: Side, tp: string): string`
  - `export function conditions(list: Condition[], context: ConditionContext): string`
  - `export function condition(c: Condition, context: ConditionContext): string`
  - `export function matching(need: Need, context: ConditionContext): { group: { filter: string; own: string; opponent: string }; exclude: string }`

### New Exports to Add (Consumed in Post-Parallel Integration by Jobs 3, 4, 5)
- In [filters.ts](../../library/filters.ts):
  ```ts
  export interface SubgroupContext {
    tp: string;
    self?: string;
    params?: string;
    ev?: string;
    re?: string;
  }

  /**
   * Emits a `CheckSubGroup` / `SelectSubGroup` predicate (`aux.dncheck`, `aux.dabcheck`,
   * `aux.drccheck`, `aux.dlvcheck`, `aux.drkcheck`, `aux.dlkcheck`, `aux.gfcheck`,
   * `aux.gffcheck`, `aux.mzctcheck`, `aux.mzctcheckrel`, or a generated `s.gcheck` function).
   */
  export function subgroupCheck(script: Script, pickRequires: Condition[], ctx: SubgroupContext): string;
  ```
- In [conditions.ts](../../library/conditions.ts):
  ```ts
  /** Compiles any RML Value expression (counts, arithmetic, sums, card numbers, labels, etc.) to Lua. */
  export function valueExpr(value: Value, ctx: ConditionContext): string;

  /** Resolves a CardRef to a Lua card or group expression and indicates whether it evaluates to a Group. */
  export function cardRefExpr(ref: CardRef, ctx: ConditionContext): { expr: string; isGroup: boolean };

  /** Compiles a Comparison ("EQUAL" | "NOT_EQUAL" | "LESS" | "AT_MOST" | "MORE" | "AT_LEAST"). */
  export function compareExpr(left: string, op: Comparison, right: string): string;
  ```

---

## 5. Detailed Implementation Requirements & Verified YGOPro Idioms

Consult [cardSchema.ts#L407-L465](../../../../lib/cardSchema.ts#L407-L465), [cardSchema.ts#L875-L1229](../../../../lib/cardSchema.ts#L875-L1229), and [task.md](../task.md) (§3.7, §3.16, §3.17, §3.22).

### 5.1 Complete `filters.ts`
1. **All missing `CardFilter.states`**:
   - `LINKED_TO_THIS`: `(e:GetHandler():GetLinkedGroup():IsContains(c))` (or using `context.self`!) — note `MEDICURIUS` `4063756` in `test/expected`.
   - `LINKED`: `(c:GetLinkedGroupCount()>0 or Duel.GetLinkedGroup(0,1,1):IsContains(c))` (verify exact YGOPro linked check in `official/ygopro-scripts/`).
   - `NEGATED`: `c:IsDisabled()`
   - `REVEALED`: `c:IsPublic()`
   - `FORBIDDEN`: `c:IsForbidden()`
   - `IN_BATTLE`: `c:IsRelateToBattle()`
   - `GEMINI_STATUS`: `c:IsDualState()`
   - `STILL_ON_CHAIN`: `c:IsRelateToChain()` (modern YGOPro standard)
   - `IMMUNE_TO_THIS`: `c:IsImmuneToEffect(e)`
   - `ONLY_ONE_ALLOWS`: `c:CheckUniqueOnField(tp)` (uses `context.tp`)
   - `LEAVES_FREE_MZONE`: `Duel.GetMZoneCount(tp,c)>0` (uses `context.tp`)
   - `HAS_FUSION_MATERIALS`: verify usage across `cards/` / `official/ygopro-scripts/` (`IsCanBeFusionMaterial` / `aux.Filter` if used).
2. **All missing `CardFilter` fields**:
   - `exactTypes`: `c:GetType()==<TYPE_mask>`
   - `originalTypes`: `c:GetOriginalType()&(<TYPE_mask>)~=0`
   - `fusionTypes`: `c:IsFusionType(<TYPE_mask>)`
   - `fusionArchetypes`: `c:IsFusionSetCard(<hex...>)`
   - `mentions`: `aux.IsCodeListed(c, <codes>)` (multiple codes joined with `or`)
   - `mentionedBy`: resolve `CardRef`, e.g. `aux.IsCodeListed(ec, c:GetCode())`
   - `listsAsMaterial`: `aux.IsMaterialListCode(c, <codes>)`
   - `wasIn`: `c:IsPreviousLocation(<LOCATION_mask>)`
   - `wasPositions`: `c:IsPreviousPosition(<POS_mask>)`
   - `wasController`: `c:IsPreviousControler(<tp / 1-tp>)`
   - `summonedFrom`: `c:IsSummonLocation(<LOCATION_mask>)`
   - `summonedByPlayer`: `c:IsSummonPlayer(<tp / 1-tp>)`
   - `reasons`: `c:IsReason(<REASON_mask>)`
   - `reasonPlayer`: `c:GetReasonPlayer()==<tp / 1-tp>`
   - `statuses`: `c:IsStatus(<STATUS_mask>)` (join multiple with `or`)
   - `hasEffects`: `c:IsHasEffect(<EFFECT_*>)`
   - `flags`: `{ flag, set }` checking `c:GetFlagEffect(code)>0` vs `==0`
   - `counters`: `c:GetCounter(counter)>0` (or per counter check)
   - `detachable`: `c:CheckRemoveOverlayCard(tp, count, reasonMask)`
   - `needs`: nested `Need` checks inside filter (when `viewOf: "CHECKED_CARD"` use `c:GetControler()`)
   - `relations`: e.g. `{ property: "ORIGINAL_ATTRIBUTE", differsFrom }` (`c:GetOriginalAttribute()~=tc:GetOriginalAttribute()`) and `{ property: "ORIGINAL_LEVEL", differsFrom }` using helper args or `refMap`
   - `except`: exclude checks (`c~=...` or `not grp:IsContains(c)`)
   - `among` (**4 blockers**, including Rhapsodia `24092792` [task.md §3.22 #4](../task.md#L553)):
     - When `among` references `{ ref: "COUNTEDn" }`, look up the N-th (1-based) `{ atLeast, of: { matching } }` entry from `context.counted` (fallback `unwritten(...)` if not supplied!) and emit its filter on `c` directly!
     - Also support `{ ref: "TARGET" }`, `{ who: "EVENT_CARDS" }`, `{ who: "THIS_CARD" }`, `{ who: "MEMORY" }`, etc. (`grp:IsContains(c)` or `c==tc`).
   - `compare`: arbitrary `{ value, is, to }` using `valueExpr` & `compareExpr` (`CHECKED_CARD` maps to `context.card`).
3. **All missing `CardNumber`s & Dynamic `Value` in `Range` / `names`**:
   - Support `ORIGINAL_ATTACK` (`GetBaseAttack`? Wait: check `cardSchema.ts` — `cardSchema.ts#L891-L894` defines `BASE_ATTACK`/`BASE_DEFENSE`/`PRINTED_ATTACK`/`PRINTED_DEFENSE`: `GetBaseAttack`, `GetBaseDefense`, `GetTextAttack`, `GetTextDefense`! Verify `GetTextAttack`/`GetTextDefense` in `official/ygopro-scripts/`!), `MATERIALS` (`GetOverlayCount`), `BATTLED` (`GetBattledGroupCount`), `ATTACKS_DECLARED` (`GetAttackAnnouncedCount`), `ATTACKS` (`GetAttackedCount`).
   - Support dynamic `Value` (not just `number` literals!) inside `Range` (`min`, `max`, `is`, `not`) and `CardFilter.names` using `valueExpr` (e.g., `c:IsCode(e:GetLabel())`, `c:IsLevel(lv)`).
4. **Complete `CardFilter.able` mapping** ([cardSchema.ts#L941-L945](../../../../lib/cardSchema.ts#L941-L945)):
   - `HAND` → `IsAbleToHand()` (`HAND_AS_COST` → `IsAbleToHandAsCost()`)
   - `GRAVE` → `IsAbleToGrave()` (`GRAVE_AS_COST` → `IsAbleToGraveAsCost()`)
   - `REMOVE` / `REMOVE_AS_COST` / `REMOVE_FACEDOWN` (`IsAbleToRemove(tp, POS_FACEDOWN)`)
   - `DECK` / `EXTRA` (`IsAbleToDeck()`, `IsAbleToDeckAsCost()`, `IsAbleToExtra()`, `IsAbleToExtraAsCost()`)
   - `DISCARD` (`IsDiscardable()`) / `DISCARD_AS_COST` (`IsDiscardable(REASON_COST)`)
   - `TRIBUTE` (`IsReleasable()`) / `TRIBUTE_BY_EFFECT` (`IsReleasableByEffect()`)
   - `SET` (`IsSSetable()` / `IsMSetable(...)`)
   - `TARGET` (`IsCanBeEffectTarget(e)`)
   - `NEGATE` (`aux.NegateAnyFilter` / `not c:IsDisabled()`)
   - `CHANGE_POSITION` (`IsCanChangePosition()`)
   - `BE_MATERIAL` / `FUSION_MATERIAL` / `SYNCHRO_MATERIAL` / `XYZ_MATERIAL` / `LINK_MATERIAL`
   - `SPECIAL_SUMMON` variants: decode `SPECIAL_SUMMON`, `_AS_FUSION`/`_SYNCHRO`/`_XYZ`/`_LINK`/`_RITUAL`, `_IGNORING_CONDITIONS`, `_IGNORING_REVIVE_LIMIT`, `_IN_FACEUP_DEFENSE`/`_FACEDOWN_DEFENSE`/`_FACEUP_ATTACK`, `_TO_OPPONENT` into exact `c:IsCanBeSpecialSummoned(e, sumtype, tp, nocheck, nolimit, pos, targetp)`.
5. **`subgroupCheck(script, pickRequires, ctx)`**:
   - Recognize exact `utility.lua` built-in subgroup checks first (`aux.dncheck`, `aux.dabcheck`, `aux.drccheck`, `aux.dlvcheck`, `aux.drkcheck`, `aux.dlkcheck`, `aux.gfcheck`, `aux.gffcheck`, `aux.mzctcheck`, `aux.mzctcheckrel`), and fall back to generating `function s.gcheck(g[, tp, ...]) return ... end` for arbitrary `Condition[]` on `g`!

### 5.2 Complete `conditions.ts`
1. **`valueExpr(value, ctx)`** covering every branch of `Value` ([cardSchema.ts#L408-L464](../../../../lib/cardSchema.ts#L408-L464)):
   - `number`, `countOf` (`cards`, `matching`, `among`, `different` → `g:GetClassCount(getter)` for `NAME`/`ORIGINAL_NAME`/`TYPE`/`ATTRIBUTE`/`RACE`/`LEVEL`/`RANK`/`PLACE`, `cardTypes`, `freeZones` using `Duel.GetLocationCount`/`Duel.GetLocationCountFromEx`, `moved` → `Duel.GetOperatedGroup():FilterCount(...)`, `result`), `number` + `of`, `counters` + `on`, `code` (`GetCode` vs `GetOriginalCode`), `fieldId` (`GetFieldID`), `turn` (`Duel.GetTurnCount()`), `chainLinks` (`Duel.GetCurrentChain()`), `lifePoints` (`Duel.GetLP(...)`), `holds` (`cond and 1 or 0`), binary arithmetic `add`/`subtract`/`multiply`/`divide` (`math.floor`/`math.ceil`), `smallest`/`largest` (`math.min`/`math.max`), `when` ternary, `sum` (`g:GetSum(...)`), `memory` (effect label / flag label / flag count), and `activations` (calling optional `ctx.activationsHook` or throwing clear `Unwritten` if unbound).
2. **`cardRefExpr(ref, ctx)`** covering `Who`, `ref` strings (`TARGET` → `Duel.GetFirstTarget()` or `Duel.GetTargetsRelateToChain()`, `CHOSENn`, `ALLn`, `COUNTEDn`), `plus`/`minus`, `HIGHEST`/`LOWEST` (`GetMaxGroup` / `GetMinGroup`), `SUMMON_MATERIALS` (single/role check `NON_TUNER`: `GetMaterial()` + `Filter` / `GetMaterialCount()-1`), `MATERIALS_OF` (`GetOverlayGroup()`), `all`, `deckTop` (`Duel.GetDecktopGroup`).
3. **All missing `Condition` variants** ([cardSchema.ts#L1107-L1209](../../../../lib/cardSchema.ts#L1107-L1209)):
   - `eventCards` (**80 occurrences**): `eg:IsExists(filter, count, nil)`
   - `chainLink` (**52 occurrences**): `link: "PREVIOUS"` (`if ev < 2` / `te=Duel.GetChainInfo(ev-1, CHAININFO_TRIGGERING_EFFECT)`), `exists` (`ev>0`), `categories` (`re:IsHasCategory`), `declares`, `declaredFrom` (`local ex,tg,tc,p,loc=Duel.GetOperationInfo(ev,CATEGORY_*); return ex and (loc&places)~=0`), `declaredCards`, `types` (`re:IsActiveType`), `effectTypes` (`re:IsHasType`), `flags` (`re:IsHasProperty`), `activated` (`re:IsHasType(EFFECT_TYPE_ACTIVATE)` / `re:IsActivated()`), `from` (`re:GetActivateLocation()`), `negatable` (`Duel.IsChainNegatable(ev)` / `Duel.IsChainDisablable(ev)`), `card` (`filter` on `re:GetHandler()`).
   - `phase`: add Battle Phase & convenience phases (`BATTLE` → `Duel.IsBattlePhase()`, `BATTLE_START` → `PHASE_BATTLE_START`, `BATTLE_STEP` → `PHASE_BATTLE_STEP`, `DAMAGE` → `PHASE_DAMAGE`, `DAMAGE_CAL` → `PHASE_DAMAGE_CAL`, `MAIN` → `Duel.IsMainPhase()`).
   - `damageCalculated`, `canEnterBattlePhase` (`Duel.IsAbleToEnterBP()`), `player` (**26 occurrences**: `REASON` → `rp==...`, `EVENT` → `ep==...`), `compare`, `contains` (`g:IsContains(c)`), `exists`, `same`, `stillOnChain`, `reasons`, `fieldSpell` (`Duel.IsEnvironment`), `oneOfEach`, `chainLinks`, `chainNamesUnique` (`Duel.CheckChainUniqueness()`), `sameEffect`, `playerAffectedBy` (`Duel.IsPlayerAffectedByEffect`), `canDraw` (`Duel.IsPlayerCanDraw`), `canPayLP` (`Duel.CheckLPCost`), `playerCan`, `necroValley`, `costChecked` (`e:IsCostChecked()`), `effectIs`, `mode`, `optional`.

---

## 6. Verification Plan

Create [test/ygoproFiltersConditions.test.ts](../../../../../test/ygoproFiltersConditions.test.ts) (do **not** modify `test/ygoproWriter.test.ts`) containing:
1. **Unit & Lua Syntax / Constant Checks**: Verify output of `expression`, `conditions`, `valueExpr`, `cardRefExpr`, and `subgroupCheck` for all new variants (`LINKED_TO_THIS`, `able`, `among` + `COUNTED1`, `eventCards`, `chainLink.declaredFrom`, `Battle` phases, `compare`, `freeZones`, `sum`, `aux.dncheck`/`aux.gffcheck`), checking every uppercase token against `library.constants`.
2. **Live `koishipro-core.js` Duel Execution Tests** (mandatory): Wrap generated filter/condition/value Lua snippets inside minimal standalone Lua scripts and execute them in `library.wrapper.createDuel` to verify **zero `ScriptError`s** and exact runtime truthiness:
   - **`chainLink.declaredFrom`** (Ash Blossom-style response to a Spell adding from Deck via `Duel.GetOperationInfo`).
   - **`eventCards`** (`eg:IsExists(...)` firing/not firing on Summon/TO_GRAVE).
   - **`LINKED_TO_THIS`** (Link monster checking whether a zone is pointed to by its link arrows).
   - **`subgroupCheck`** (`aux.dncheck` / `s.gcheck` rejecting duplicate names and accepting distinct names in `CheckSubGroup`).
   - **`valueExpr` + `compare`** (`freeZones`, `countOf.matching`, `sum`, arithmetic).
3. **Commands**:
   - `npx tsc --noEmit -p .`: **0 errors** in your owned files and `src/builders/scriptWriters/` + `test/` (ignore pre-existing errors in `EnglishReader/grammar/effects.ts`).
   - `npm test`: **100% passing**.
