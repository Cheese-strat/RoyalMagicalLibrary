# Parallel Job 4: Summon Moves & Token Stats Lookup (`library/summonMoves.ts`, `library/tokenStats.ts`)

## 1. Header & Goal

Build two self-contained, standalone modules under `src/builders/scriptWriters/library/`:
1. [tokenStats.ts](../../library/tokenStats.ts): Looks up a Token's printed stats (`code`, `atk`, `def`, `level`, `race`, `attribute`, `type`, `setcodes`) from `cards.cdb` (`Database`), preserving `?` stats (`-2`).
2. [summonMoves.ts](../../library/summonMoves.ts): Compiles **all action-based summon moves** (`RITUAL_SUMMON`, `FUSION_SUMMON`, `SYNCHRO_SUMMON`, `XYZ_SUMMON`, `LINK_SUMMON`, `NORMAL_SUMMON`), **Token Special Summons** (`{ token: code }`), and **Trap Monster summons** into verified YGOPro Lua blocks + `chk==0` / `SetOperationInfo` snippets (noting any future EDOPro dialect hooks needed).

Both modules export clean, frozen-signature TypeScript interfaces so post-parallel integration simply wires `createTokenStatsLookup(library.db)` into `WriterContext` (`library/writer.ts`) and adds 1-line switch delegations from `library/moves.ts` / `library/effects.ts`.

---

## 2. Strict File Ownership

| Access | Files |
| --- | --- |
| **Exclusively Owned (Create ONLY these)** | `src/builders/scriptWriters/library/summonMoves.ts` (new, at [summonMoves.ts](../../library/summonMoves.ts)), `src/builders/scriptWriters/library/tokenStats.ts` (new, at [tokenStats.ts](../../library/tokenStats.ts)), `test/ygoproSummonMoves.test.ts` (new, at [../../../../../test/ygoproSummonMoves.test.ts](../../../../../test/ygoproSummonMoves.test.ts)) |
| **Read-Only Shared Reference** | [task.md](../task.md), [cardSchema.ts](../../../../lib/cardSchema.ts), [dialect.ts](../../library/dialect.ts), [emit.ts](../../library/emit.ts), [tables.ts](../../library/tables.ts), [filters.ts](../../library/filters.ts), [conditions.ts](../../library/conditions.ts), [writer.ts](../../library/writer.ts), [YGOPRO/dialect.ts](../dialect.ts), [library.ts](../../../../lib/library.ts), [ygoproWriter.test.ts](../../../../../test/ygoproWriter.test.ts), [procedure.lua](../../../../../official/ygopro-scripts/procedure.lua), [utility.lua](../../../../../official/ygopro-scripts/utility.lua), [c20448151.lua](../../../../../official/ygopro-scripts/c20448151.lua), [c74631897.lua](../../../../../official/ygopro-scripts/c74631897.lua), [c82159583.lua](../../../../../official/ygopro-scripts/c82159583.lua), [c27204311.lua](../../../../../official/ygopro-scripts/c27204311.lua), [c10632284.lua](../../../../../official/ygopro-scripts/c10632284.lua) |
| **Forbidden (Do NOT edit)** | `library/writer.ts`, `library/dialect.ts`, `library/emit.ts`, `library/tables.ts`, `library/setup.ts`, `library/summons.ts`, `library/filters.ts`, `library/conditions.ts`, `library/effects.ts`, `library/moves.ts`, `library/advanced.ts`, `YGOPRO/ygoproWriter.ts`, `YGOPRO/dialect.ts`, `YGOPRO/ygoproReader.ts`, `EdoPro/*`, `OmegaYGO/*`, `test/ygoproWriter.test.ts`, `test/scriptWritersLibrary.test.ts`, `src/pipeline.ts`, `src/cli.ts`, `src/check.ts`, `src/builders/EnglishReader/**`, `task.md` §1–§7, other jobs' rows/blocks in `task.md` §8 |

> [!IMPORTANT]
> **Depend ONLY on existing frozen exports of `library/emit.ts`, `library/tables.ts`, `library/filters.ts`, and `library/conditions.ts`!**
> Do **not** edit `library/writer.ts`, `src/pipeline.ts`, `library/emit.ts`, `library/effects.ts`, or `library/moves.ts`.
> Note on `library/emit.ts`: `Script` takes `(code, name, YGOPRO_DIALECT)` in tests, and `Script.setup` is `readonly setup: string[]` (public). `writeRitualSpellEffect` can push to `script.setup` using **Job 4 prefix `sm1`, `sm2`, ...** (or `script.effect(...)`), and `tokenStats.ts` takes `sql.js`'s `Database` directly so integration can wire `WriterContext.tokenStats = createTokenStatsLookup(library.db)` in 2 lines.

---

## 3. Status Board Protocol

You must use [task.md §8](../task.md#8-parallel-jobs-status-board-jobs-15) as your coordination status board:
1. **Re-read `task.md` §8 immediately before every edit**.
2. **Edit ONLY** the `Job 4` row in the Ownership Matrix table and the `### Job 4 Status` block. Never modify §1–§7, §4 checkboxes, or other jobs' rows/blocks.
3. **Claim on start**: Set `IN_PROGRESS` with agent/branch and timestamp.
4. **On completion**: Set `DONE`, verify and list all exported TypeScript types & signatures under `Exported Interfaces`, add wiring instructions (`WriterContext.tokenStats` + `moves.ts`/`effects.ts` call sites + any `ScriptDialect` notes) under `Integration & Interface Notes`, and paste your 5-section slice report (per [task.md §6](../task.md#L654-L680)).

---

## 4. Public API Contract (Required Exact Exports)

### `src/builders/scriptWriters/library/tokenStats.ts`
```ts
import type { Database } from "sql.js";

export interface TokenStats {
  code: number;
  atk: number;      // cards.cdb raw integer (-2 means '?' printed ATK)
  def: number;      // cards.cdb raw integer (-2 means '?' printed DEF)
  level: number;
  race: number;     // RACE_* bitmask
  attribute: number;// ATTRIBUTE_* bitmask
  type: number;     // TYPE_* bitmask
  setcodes: number[];
}

export type TokenStatsLookup = (code: number) => TokenStats | undefined;

/** Builds a cached or prepared Token stats lookup reading `datas` rows from cards.cdb. */
export function createTokenStatsLookup(db: Database): TokenStatsLookup;
```

### `src/builders/scriptWriters/library/summonMoves.ts`
```ts
export interface SummonMoveResult {
  chkLines: string[];     // boolean expression lines / statements for chk==0 legality
  opInfoLines: string[];  // Duel.SetOperationInfo(...) lines for target
  opLines: string[];      // resolution Lua lines for operation
  categories: string[];   // CATEGORY_* names (e.g. ["SPECIAL_SUMMON", "FUSION_SUMMON"])
  flags?: string[];       // additional EFFECT_FLAG_* names if required
}

export function writeRitualSummon(script: Script, move: Move, opts?: { tp?: string }): SummonMoveResult;

/** Standalone Ritual Spell EFFECT_TYPE_ACTIVATE using aux.AddRitualProc*2(pause=true) when standard, or full custom writeRitualSummon. */
export function writeRitualSpellEffect(script: Script, card: CardSchema, effect: EffectSchema): void;

export function writeFusionSummon(script: Script, move: Move, opts?: { tp?: string }): SummonMoveResult;

export function writeExtraDeckSummon(script: Script, move: Move, opts?: { tp?: string }): SummonMoveResult;

export function writeNormalSummon(script: Script, move: Move, opts?: { tp?: string }): SummonMoveResult;

export function writeTokenSummon(
  script: Script,
  move: Move,
  lookup: TokenStatsLookup,
  opts?: { tp?: string; dynamicAtk?: string; dynamicDef?: string },
): SummonMoveResult;

export function writeTrapMonsterSummon(
  script: Script,
  card: CardSchema,
  move: Move,
  lookup: TokenStatsLookup,
): SummonMoveResult;
```

---

## 5. Detailed Implementation Requirements & Verified YGOPro Idioms

Consult [task.md](../task.md) (§3.6, §3.11) and [procedure.lua](../../../../../official/ygopro-scripts/procedure.lua):

1. **`tokenStats.ts`**:
   - Query `SELECT id, atk, def, level, race, attribute, type, setcode & 65535, (setcode >> 16) & 65535, (setcode >> 32) & 65535, (setcode >> 48) & 65535 FROM datas WHERE id = ?`.
   - Beware 64-bit `setcode` splitting in SQLite (follow [cli.ts#L91-L95](../../../../cli.ts#L91-L95)) and Level encoding (`level & 0xff`, in case Pendulum scale bits exist in upper bytes).
   - Preserve raw `-2` in `atk`/`def` when printed as `?`, and document cleanly how `writeTokenSummon` converts `-2` for `Duel.IsPlayerCanSpecialSummonMonster`.

2. **`writeRitualSummon` & `writeRitualSpellEffect`** (19 Ritual Spells + 24 `RITUAL_SUMMON` moves):
   - Check [procedure.lua](../../../../../official/ygopro-scripts/procedure.lua) (`AddRitualProcGreater2`, `AddRitualProcEqual2`, `AddRitualProcGreaterCode`, `AddRitualProcEqualCode`) and Clown Crew Rehearsal [c20448151.lua](../../../../../official/ygopro-scripts/c20448151.lua).
   - When standard Ritual Spell (`GREATER` vs `EQUAL`, hand/GY/etc.), `aux.AddRitualProcGreater2(c, filter, sumLoc, graveFilter, matFilter, true)` (`pause=true`!) returns the `Effect` so `SetCost`/`SetCountLimit` can be attached before pushing `c:RegisterEffect(...)`.
   - When inline `writeRitualSummon` is needed (fixed `levelTotal`, custom Tribute sources/destinations like GY/Extra/banish, multi-part effects): implement `Duel.GetRitualMaterial(tp)`, custom `aux.GCheckAdditional = aux.RitualCheckAdditional(...)` (reset to `nil` immediately after!), `Duel.ReleaseRitualMaterial(mat)` (or custom move), `Duel.BreakEffect()`, `Duel.SpecialSummon(tc, SUMMON_TYPE_RITUAL, tp, tp, false, true, POS_FACEUP)`, `tc:CompleteProcedure()`.
   - Include `CATEGORY_SPECIAL_SUMMON` + `Duel.SetOperationInfo(0, CATEGORY_SPECIAL_SUMMON, nil, 1, tp, sumPlaces)` (+ `CATEGORY_RELEASE` / `GRAVE_ACTION` if applicable).

3. **`writeFusionSummon`** (19 `FUSION_SUMMON` moves):
   - Check [procedure.lua](../../../../../official/ygopro-scripts/procedure.lua) and Artmage Non-Finito [c74631897.lua](../../../../../official/ygopro-scripts/c74631897.lua).
   - Support standard full YGOPro 2-branch pattern:
     - `Duel.GetFusionMaterial(tp)` filtered to field/hand (and Extra/GY/Banish fusion material extensions if `move.to` / material filter specifies non-default locations).
     - `res = Duel.IsExistingMatchingCard(s.filter2, tp, LOCATION_EXTRA, 0, 1, nil, e, tp, mg1, nil, chkf)`
     - Check `Duel.GetChainMaterial(tp)` (`ce` branch) when `!res`: `local ce=Duel.GetChainMaterial(tp); if ce~=nil then local fgroup=ce:GetTarget(); local mg2=fgroup(ce,e,tp); local mf=ce:GetValue(); res=Duel.IsExistingMatchingCard(s.filter2, tp, LOCATION_EXTRA, 0, 1, nil, e, tp, mg2, mf, chkf) end`.
     - In resolution: re-check `chkf=tp`, re-filter `mg1`, check `ce`, `Duel.SelectFusionMaterial(tp, tc, mg1, nil, chkf)`, `tc:SetMaterial(mat1)`, `Duel.SendtoGrave(mat1, REASON_EFFECT+REASON_MATERIAL+REASON_FUSION)` (or banish/shuffle per `move`), `Duel.BreakEffect()`, `Duel.SpecialSummon(tc, SUMMON_TYPE_FUSION, tp, tp, false, false, POS_FACEUP)` (or `mf` call), `tc:CompleteProcedure()`.
     - Note `CATEGORY_SPECIAL_SUMMON+CATEGORY_FUSION_SUMMON` and `Duel.SetOperationInfo(0, CATEGORY_SPECIAL_SUMMON, nil, 1, tp, LOCATION_EXTRA)`.

4. **`writeExtraDeckSummon` (`SYNCHRO_SUMMON`, `XYZ_SUMMON`, `LINK_SUMMON`)**:
   - **Check**: `Duel.IsExistingMatchingCard(s.filter, tp, LOCATION_EXTRA, 0, 1, nil, ...)` using `c:IsSynchroSummonable(nil)` / `c:IsXyzSummonable(nil)` / `c:IsLinkSummonable(nil)` (plus forced/specified material groups when given).
   - **Op**: `Duel.Hint(HINT_SELECTMSG, tp, HINTMSG_SPSUMMON)`, select `tc`, call `Duel.SynchroSummon(tp, tc, nil)` / `Duel.XyzSummon(tp, tc, nil)` / `Duel.LinkSummon(tp, tc, nil)`.
   - `SetOperationInfo(0, CATEGORY_SPECIAL_SUMMON, nil, 1, tp, LOCATION_EXTRA)`.

5. **`writeNormalSummon` (`NORMAL_SUMMON`, 3 moves)**:
   - Support [c82159583.lua](../../../../../official/ygopro-scripts/c82159583.lua) (`Biancaviso`) and `a-tribute-set-is-a-tribute-summon`:
     - If `move.position` allows Sets (empty or includes `"FACEDOWN_DEFENSE"`): check `c:IsSummonable(true, nil) or c:IsMSetable(true, nil)`, and on resolution offer `Duel.SelectPosition(tp, tc, POS_FACEUP_ATTACK+POS_FACEDOWN_DEFENSE)` when both hold, dispatching `Duel.Summon(tp, tc, true, nil)` vs `Duel.MSet(tp, tc, true, nil)`.
     - If `move.position` is `["FACEUP"]` (or `"FACEUP_ATTACK"`): check only `IsSummonable(true, nil)` and call `Duel.Summon(tp, tc, true, nil)`.
   - Category: `CATEGORY_SUMMON`, `Duel.SetOperationInfo(0, CATEGORY_SUMMON, nil, 1, 0, 0)` (or `tp, LOCATION_HAND` if hand-only).

6. **`writeTokenSummon` (`{ token: code }`, e.g., Nibiru [c27204311.lua](../../../../../official/ygopro-scripts/c27204311.lua))**:
   - Look up `stats = lookup(tokenCode)` (throw `unwritten` if undefined!).
   - Derive `atkExpr` / `defExpr` cleanly: use `opts?.dynamicAtk ?? (stats.atk < 0 ? "0" : String(stats.atk))` (or `math.max(atk, 0)` in `IsPlayerCanSpecialSummonMonster`).
   - Emit `targetPlayer = move.player === "OPPONENT" ? "1-tp" : tp`, `Duel.GetLocationCount(targetPlayer, LOCATION_MZONE, tp) > 0` (3rd param `tp` is critical for opponent's field!), `Duel.IsPlayerCanSpecialSummonMonster(tp, tokenCode, setcodeHex, TYPES_TOKEN_MONSTER, ...)`.
   - In `operation`: `local token=Duel.CreateToken(tp, tokenCode)`, register dynamic `EFFECT_SET_ATTACK` / `EFFECT_SET_DEFENSE` (`EFFECT_TYPE_SINGLE`, `SetReset(RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD)`) **before** `Duel.SpecialSummon(token, 0, tp, targetPlayer, false, false, pos)` (or `SpecialSummonStep` + `Complete`).
   - `CATEGORY_SPECIAL_SUMMON+CATEGORY_TOKEN` + `Duel.SetOperationInfo(0, CATEGORY_TOKEN, nil, count, 0, 0)` + `Duel.SetOperationInfo(0, CATEGORY_SPECIAL_SUMMON, nil, count, 0, 0)`.

7. **`writeTrapMonsterSummon`** ([c10632284.lua](../../../../../official/ygopro-scripts/c10632284.lua)):
   - Check `e:IsCostChecked()`, `Duel.GetLocationCount(tp, LOCATION_MZONE) > 0`, and `Duel.IsPlayerCanSpecialSummonMonster(tp, id, setcode, TYPES_EFFECT_TRAP_MONSTER (or TYPES_NORMAL_TRAP_MONSTER), atk, def, lv, race, attr)`.
   - In `operation`: `c:AddMonsterAttribute(TYPE_EFFECT+TYPE_TRAP...)` **before** `Duel.SpecialSummon(c, 0, tp, tp, true, false, POS_FACEUP)`.

---

## 6. Verification Plan

Create [test/ygoproSummonMoves.test.ts](../../../../../test/ygoproSummonMoves.test.ts) (do **not** modify `test/ygoproWriter.test.ts`) wrapping your generated results into test Lua scripts using `Script`:
1. **Constant Verification**: Assert every emitted constant in every test script exists in `library.constants`.
2. **Registration Parity (`checkScript`)**:
   - Standard Ritual Spell (e.g., `Black Luster Ritual` `55761792`) vs `writeRitualSpellEffect`.
   - Standard Fusion Spell (`Polymerization` `24094653` or Fusion Spell in `official/ygopro-scripts/`) vs `writeFusionSummon`.
3. **Mandatory Live `koishipro-core.js` Mini-Duels** (all 5 scenarios must run with **0 `ScriptError`s**):
   1. **Ritual Summon**: Activate Ritual Spell, Tribute monster(s) from hand/field, Ritual Summon Black Luster Soldier with `SUMMON_TYPE_RITUAL`, verify on field and properly summoned (`CompleteProcedure`).
   2. **Fusion Summon**: Activate Fusion Spell, send materials to GY, Fusion Summon Fusionist from Extra Deck with `SUMMON_TYPE_FUSION`.
   3. **Extra Deck Summon (`SYNCHRO_SUMMON` / `LINK_SUMMON`)**: Activate quick/ignition test effect that immediately Synchro Summons Scrap Archfiend or Link Summons LANphorhynchus during resolution.
   4. **Normal Summon**: Activate test effect calling `writeNormalSummon` to Normal Summon (and test Tribute Set option when allowed vs restricted when `FACEUP`).
   5. **Token Summon**: Verify `createTokenStatsLookup(library.db)` reads both fixed tokens and `?` tokens (`27204312`), summons Primal Being Token onto **opponent's** field (`1-tp`) with dynamic ATK/DEF (`math.max(..., 0)` + `SET_ATTACK`/`SET_DEFENSE`), and queries exact ATK/DEF on field!
4. **Commands**:
   - `npx tsc --noEmit -p .`: **0 errors** in your owned files and `src/builders/scriptWriters/` + `test/` (ignore pre-existing errors in `EnglishReader/grammar/effects.ts`).
   - `npm test`: **100% passing**.
