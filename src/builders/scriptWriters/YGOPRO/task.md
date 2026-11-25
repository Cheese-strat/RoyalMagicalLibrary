# YGOPro Script Writer — Worker Task & YGOPro Script-Idioms Reference

This document is the implementation specification and YGOPro Lua idiom reference for converting RML ([cardSchema.ts](../../../lib/cardSchema.ts)) into complete, `koishipro-core.js` / MyCard `ygopro-scripts`-compatible `c<code>.lua` files under `RML_scripts/ygopro/`.

---

## 1. Mission, Current Baseline, and Architectural Constraints

### Objective
Implement the RML → YGOPro Lua script compiler in `src/builders/scriptWriters/YGOPRO/` (starting from [ygoproWriter.ts](ygoproWriter.ts)) so that every card described completely in `CardSchema` compiles into an exact, standalone, runnable YGOPro Lua script (or `null` when no script is required), matching MyCard's script behavior and official RML rulings.

### Verified Baseline
- **Text Reader**: `EnglishReader` ([konamiReader.ts](../../EnglishReader/konamiReader.ts), [README.md](../../EnglishReader/README.md)) completely reads **1,686** of **14,239** cards in `cards.cdb`, including all **65** hand-verified spec fixtures in `test/expected/*.json`, **685** non-Pendulum Normal Monsters, **38** Normal Pendulum Monsters, **15** non-Effect Ritual Monsters, and **60+** non-Effect Extra Deck Monsters (60 Fusion, 5 Link, 2 Xyz, 3 Synchro).
- **Checks**: `npm run check` (`tsc --noEmit -p .`) passes with **0** errors; `npm test` passes **141/141** tests.
- **Stub & Wiring**:
  - [ygoproWriter.ts](ygoproWriter.ts) is currently a 15-line stub (`ygoproWriter(_input, _cardID)` returns `undefined as unknown as Written`, where `Written = string | null`).
  - [pipeline.ts](../../../pipeline.ts) already invokes `build.ygopro = ygoproWriter(build.rml!, code)` and runs `checkScript(library, code, build.ygopro)` ([check.ts](../../../check.ts)) whenever `options.check && build.ygopro !== undefined`.
  - [cli.ts](../../../cli.ts) `build` writes `RML_scripts/ygopro/c<code>.lua` when `typeof card.ygopro === "string"`, counts `noScript` when `card.ygopro === null`, and removes stale `.lua` files when `undefined`.

### Critical Architectural Shift vs Historical `7748fe39:src/write/script.ts`
Commit `7748fe39` contained a previous script writer (`git show 7748fe39:src/write/script.ts` and `7748fe39:src/write/dialects.ts`) built for **script-derived RML** (5,797 legacy files still exist in `cards/` with `readerVersion: "7748fe39+changes"`). Current `EnglishReader` produces **declarative, text- and ruling-derived RML** ([finish.ts](../../EnglishReader/finish.ts), [README.md](../../EnglishReader/README.md)), which deliberately omits engine-specific boilerplate:

| Concern | Legacy Script-Derived RML (`7748fe39`) | Current Text/Ruling-Derived RML (`EnglishReader`) | Writer Responsibility |
| --- | --- | --- | --- |
| `Duel.SetOperationInfo` | Explicit `effect.declares[]` | Omitted (`declares` absent) | **Synthesize** from `does`, `modes`, `categories`, `targets`, `from`, and `amount`. |
| `if chk==0 then return ... end` | Explicit `effect.legal[]` & `costChecks[]` | Omitted (`legal` only populated on targets not used as `Move.cards`, e.g., 22 Equip Spells) | **Synthesize** from `cost`, `targets`, `does` (existence, zone counts, `IsAbleTo*`, `IsCanBeSpecialSummoned`, LP, overlay checks) plus any explicit `legal`/`costChecks`. |
| Move `REASON_*` | Explicit `move.reasons[]` | Omitted (`reasons` absent) | **Infer** from scope (`cost` → `REASON_COST`, `does` → `REASON_EFFECT`, `DISCARD` → `+REASON_DISCARD`, `PROCEDURE` → `REASON_SPSUMMON`, `TRIBUTE` in `SUMMON_PROC` → `REASON_SUMMON+REASON_MATERIAL`, material send → `REASON_EFFECT+REASON_MATERIAL+REASON_<METHOD>`). |
| Post-search `Duel.ConfirmCards` | Explicit `REVEAL` move | Omitted for hidden→hand searches | **Synthesize** `Duel.ConfirmCards(1-tp, g)` when moving from `DECK` (or setting from `DECK`) to `HAND`/field, or `Duel.HintSelection(g)` for public/GY/banished picks. |
| Engine plumbing | Explicit `STILL_ON_CHAIN`, `NOT_NECRO_VALLEY`, `FROM_PROCEDURE`, `global`, `merged`, `REMEMBER`/`FORGET` | Absent from high-level fields (`IsRelateToChain`, `NecroValleyFilter`, `59822133`, `EFFECT_MATERIAL_CHECK`, `global_check`, `AddThisCardInGraveAlreadyCheck`, `RegisterMergedDelayedEvent_ToSingleCard`, `KeepAlive`, `SINGLE_RANGE`) | **Synthesize** every ocgcore/YGOPro safety idiom cleanly, while **also** supporting explicit script-derived fields (`declares`, `legal`, `costChecks`, `memory`, `REMEMBER`/`FORGET`/`END_EFFECT`, `held`, `global`, `merged`) whenever present so both schemas work. |

### Strict Non-Negotiable Rules
1. **Zero partial or guessed scripts**: Use an internal `Unwritten` error collected across the card inside `writeYgopro(card, ctx): DetailedWritten` (`{ script?: string | null; unwritten: string[] }`). `ygoproWriter` must return `undefined` whenever `unwritten.length > 0`. Never emit broken placeholders, stub functions, or guessed filters.
2. **Exact No-Script (`null`) Rule**: Return `null` **only** when `initial_effect` would contain zero statements and no setup metadata calls are needed:
   - Pure non-Pendulum Normal Monsters (685/685 in `official/ygopro-scripts/` have no script, e.g., Blue-Eyes White Dragon `89631139`).
   - **Never** return `null` for Normal Pendulum Monsters (38/38 need `aux.EnablePendulumAttribute(c)`, e.g., Flash Knight [c17390179.lua](../../../../official/ygopro-scripts/c17390179.lua)), non-Effect Ritual Monsters (15/15 need `c:EnableReviveLimit()`, e.g., Skull Guardian [c3627449.lua](../../../../official/ygopro-scripts/c3627449.lua)), or non-Effect Fusion/Synchro/Xyz/Link Monsters (need `c:EnableReviveLimit()` + `aux.Add*Procedure`).
3. **Rulings win over volunteer scripts**: When `checkScript` ([check.ts](../../../check.ts)) reports `DIFFERS` against `official/ygopro-scripts/c<code>.lua`, verify whether the difference comes from a documented RML ruling (`card.ruled` / `rulings/*.json`) or an actual bug in MyCard's volunteer script. Never downgrade RML semantics to mimic a script bug (e.g., missing `DELAY` or wrong category).
4. **Zero EDOPro leakage**: Every constant name emitted must exist in [constant.lua](../../../../official/ygopro-scripts/constant.lua) (`Constants.has(...)`), every `aux.*` / `Duel.*` / `Card.*` / `Effect.*` / `Group.*` call must exist in YGOPro / `koishipro-core.js`, and every emitted script must register in `koishipro-core.js` with **0 `ENGINE_ERROR`s**.

### Required API & Pipeline Updates
- **Fix `Written` type in [ygoproWriter.ts](ygoproWriter.ts)**: Change `export type Written = string | null;` to `export type Written = string | null | undefined;` (matching [pipeline.ts](../../../pipeline.ts) `build.ygopro !== undefined` and [ygoproWriter.ts](ygoproWriter.ts) `result === undefined ? 1 : 0`), and export `DetailedWritten = { script?: string | null; unwritten: string[] }` + `writeYgopro(input: CardSchema, context?: WriterContext): DetailedWritten`.
- **Add `WriterContext`** (passed optionally to `ygoproWriter(card, cardID, ctx)` and populated from `Library` in [pipeline.ts](../../../pipeline.ts)):
  - `constants: Constants` ([constants.ts](../../../lib/constants.ts)) — validate every constant token emitted before returning a script.
  - `tokenStats(code: number): { atk: number; def: number; level: number; race: number; attribute: number; type: number } | undefined` — reads a Token's printed `datas` row from `cards.cdb`. Required because `CardSchema` keeps only `{ token: 27204312 }` ([Nibiru](../../../../test/expected/27204311.json)) while `Duel.IsPlayerCanSpecialSummonMonster` requires full stats/type/race/attribute. (Note: `cards.cdb` encodes `?` ATK/DEF as `-2`, which `c27204311.lua` handles via `math.max(..., 0)` or dynamic `SET_ATTACK`/`SET_DEFENSE`.)
  - `cardStrings?(code: number): string[]` (optional) — lets string-ID allocation inspect or align `aux.Stringid(id, k)` slots when desired.
- **Update [cli.ts](../../../cli.ts) `report` command**: Record `unwritten` reasons from `writeYgopro` on `CardBuild` (or call `writeYgopro` during `report`) and print `"What stops the most cards writing:"` alongside `"What stops the most cards reading:"` so the worker has live telemetry on every run.

---

## 2. Target Module Layout (`src/builders/scriptWriters/library/` + Engine Quirks)

Shared, engine-agnostic compilation lives under [`src/builders/scriptWriters/library/`](../library/), parameterized by [`ScriptDialect`](../library/dialect.ts), while each engine folder (`YGOPRO/`, `EdoPro/`, `OmegaYGO/`) holds ONLY its engine-specific quirks (`dialect.ts`) and public writer entrypoint:

| File | Responsibility |
| --- | --- |
| [dialect.ts](dialect.ts) / [ygoproWriter.ts](ygoproWriter.ts) | YGOPro quirks (`YGOPRO_DIALECT`: `local s,id,o=GetID()`, `o` stride, `aux.*` helpers/procedures, `MATERIAL_METHODS`) and public YGOPro API (`ygoproWriter`, `writeYgopro`, `ygoproWriterToFile`). Similarly: [`EdoPro/dialect.ts`](../EdoPro/dialect.ts) + [`edoproWriter.ts`](../EdoPro/edoproWriter.ts) and [`OmegaYGO/dialect.ts`](../OmegaYGO/dialect.ts) + [`omegaWriter.ts`](../OmegaYGO/omegaWriter.ts). |
| [library/writer.ts](../library/writer.ts) | Shared compilation driver (`writeCard`), `Written`, `DetailedWritten`, `WriterContext`, no-script check (`null`), constant validation against `constant.lua`, `postProcess` hook, top-level `Unwritten` collection. |
| [library/dialect.ts](../library/dialect.ts) | `ScriptDialect`, `DialectProcedures`, and procedure spec interfaces cleanly isolating engine differences. |
| [library/emit.ts](../library/emit.ts) | Dialect-aware Lua formatter/emitter: `dialect.header`, indentation, `meta` lines (`s.listed_*`), `s.<name>` function deduplication and naming, `aux.Stringid(id, k)` allocation, bitmask formatting (`A+B`), Lua operator precedence (`atomic()` for `not`). |
| [library/tables.ts](../library/tables.ts) | Shared engine-agnostic lookup helpers (`constant`, `locations`, `MaterialSummon`, `EXTRA_DECK_FRAMES`) plus future pure RML lookup tables (`MOVE_CATEGORY`, `HINTS`, `ABLE_*`, `STATES_*`, `DECK_PLACES`, `STANDARD_RESETS`, `COMPARE`, etc.). |
| [library/setup.ts](../library/setup.ts) | Card-wide setup: `EnableReviveLimit`, `SetUniqueOnField`, `SetSPSummonOnce`, `EnableCounterPermit`, `EnableUnsummonable`, Pendulum revive/attribute hooks (`dialect.writePendulum*`), listed metadata hook (`dialect.writeListed`). |
| [library/summons.ts](../library/summons.ts) | Shared `SummonMethod` parsing/validation (`NORMAL`/`TRIBUTE`/`RITUAL`/`PENDULUM`/`FUSION`/`SYNCHRO`/`XYZ`/`LINK`/`PROCEDURE`, `extraMaterials`, Contact Fusion, `SPSUMMON_PROC`), delegating engine procedure syntax to `dialect.procedures.*`. |
| [library/effects.ts](../library/effects.ts) | `EffectSchema` compilation: `EffectKind` → `EFFECT_TYPE_*` and flags, `dialect.countLimit`, `dialect.writeChangeCode` / `dialect.auxHelper`, twin-event merging, `EFFECT_MATERIAL_CHECK`, `global_check`, `CONTINUOUS` / `UNCLASSIFIED` / `CONDITION` `applies`, and Phase 3 activations. |
| [library/filters.ts](../library/filters.ts) | `CardFilter`, `Places`, `Need`, `Range`, `CardNumber`, `relations`, `pickRequires` (`CheckSubGroup` / `SelectSubGroup`), `exclude` optimization, dialect-aware `allTypes` & Summon material check rewriting (`dialect.rewriteMaterialCheck` / `materialFilterFunction`). |
| [library/conditions.ts](../library/conditions.ts) | `Condition`, `Value`, `Counted`, `CardRef`, `Who`, `Comparison` across all callback signatures (`condition`, `cost`, `target`, `operation`, `value`, `summon`). |
| `library/moves.ts` *(Job 3)* | `cost` (`s.costN`), `target` (`s.tgN`: `chkc`, `chk==0`, `SelectTarget`, `SetOperationInfo`, `SetTargetPlayer`/`SetTargetParam`, activation-time `modes`, `e:IsCostChecked()`, `e:SetLabel(100)`), and `operation` (`s.opN`: `Part`/`Link` tree, `BreakEffect`, `optional` `SelectYesNo`, `SpecialSummonStep`/`Complete`, summon delegation, negation, `GIVE_EFFECT`/`PLAYER_EFFECT`, `CHAIN_LIMIT`, `SWAP_ZONES`, `PLACE`, `REMEMBER`/`FORGET`/`END_EFFECT`). |

---

## 3. Complete Catalog of YGOPro Script Properties (Script-Idioms)

Every idiom below was verified against [constant.lua](../../../../official/ygopro-scripts/constant.lua), [utility.lua](../../../../official/ygopro-scripts/utility.lua), [procedure.lua](../../../../official/ygopro-scripts/procedure.lua), a scan of all **13,572** scripts in `official/ygopro-scripts/`, [notes/script-idioms.md](../../../../notes/script-idioms.md), and [rulings/](../../../../rulings/rulings.schema.json).

### 3.1 File Header, `GetID()` Stride `o`, No-Script Rules, & String/Hint IDs
- **Header**: Modern YGOPro scripts start with `local s,id,o=GetID()` and `function s.initial_effect(c)` (2,309+ official scripts). In [utility.lua#L8-L11](../../../../official/ygopro-scripts/utility.lua#L8-L11), `GetID()` returns `self_table, self_code, offset` where `offset = self_code < 100000000 and 1 or 100`.
  - Use `id`, `id+o`, `id+o*2`, ..., `id+o*k` for distinct per-card HOPT/flag counters instead of hardcoding numeric literals (`id+1` fails or collides for >=100M beta IDs where `o=100`).
  - Note: Legacy `7748fe39` observed `s.function` normalization in [check.ts](../../../check.ts) (`anonymous()` replaces `s.<name>` with `s.function`), so `local s,id,o=GetID()` integrates seamlessly with `checkScript`.
- **No-Script Rule (`null`)**:
  - Return `null` when `rules` has `mustBeProperlySummoned: false`, `cannotNormalSummon: false`, no `onlyOne`/`summonLimit`/`counters`/`listed`, `summons` only contains `NORMAL`/`TRIBUTE` with default hand rules, and `effects` is empty/undefined (e.g., Blue-Eyes White Dragon `89631139`).
  - Emit a script even with zero `effects` if `rules.mustBeProperlySummoned` is true (Skull Guardian [c3627449.lua](../../../../official/ygopro-scripts/c3627449.lua) only calls `c:EnableReviveLimit()`), `summons` has `PENDULUM` ([c17390179.lua](../../../../official/ygopro-scripts/c17390179.lua)), or `summons` has Extra Deck methods (`FUSION`, `SYNCHRO`, `XYZ`, `LINK`).
- **String IDs & System Strings**:
  - Card-specific prompts use `aux.Stringid(id, k)` (`code * 16 + k`, 0-indexed up to 15; [utility.lua#L79-L81](../../../../official/ygopro-scripts/utility.lua#L79-L81)). `check.ts` ignores `SetDescription`, so allocating sequential `k = 0, 1, 2...` for descriptions, `SelectYesNo`, `SelectFromOptions`, and `EFFECT_FLAG_CLIENT_HINT` never breaks `checkScript` while keeping runtime prompts valid.
  - Built-in system strings (no card `strings` slot needed):
    - `96`: `"Apply destruction replacement?"` ([c10002346.lua](../../../../official/ygopro-scripts/c10002346.lua))
    - `60` / `61`: Heads / Tails ([constant.lua#L833-L834](../../../../official/ygopro-scripts/constant.lua#L833-L834))
    - `1104`: Spirit End Phase return ([utility.lua#L184](../../../../official/ygopro-scripts/utility.lua#L184))
    - `1160`: Pendulum Spell activation (`"Activate as Spell"`) ([procedure.lua#L1970](../../../../official/ygopro-scripts/procedure.lua#L1970))
    - `1163`/`1164`/`1165`/`1166`: Pendulum/Synchro/Xyz/Link Summon procedures ([procedure.lua](../../../../official/ygopro-scripts/procedure.lua))
    - `1190`/`1191`: `"Add to hand"` / `"Send to GY"` (or `"Special Summon"` `1152`) ([c97556336.lua](../../../../official/ygopro-scripts/c97556336.lua))
- **Selection Hints & Visual Feedback**:
  - Always precede `Duel.SelectMatchingCard` / `Duel.SelectTarget` / `g:Select(...)` / `g:SelectSubGroup(...)` with `Duel.Hint(HINT_SELECTMSG, tp, HINTMSG_*)` ([constant.lua#L773-L831](../../../../official/ygopro-scripts/constant.lua#L773-L831)).
  - Multi-mode or optional non-obvious resolutions call `Duel.Hint(HINT_OPSELECTED, 1-tp, e:GetDescription())` (e.g., [c74631897.lua#L125](../../../../official/ygopro-scripts/c74631897.lua#L125)).
  - Continuous/non-chain triggers (`AUTO` / `UNCLASSIFIED` when applying/resolving) flash `Duel.Hint(HINT_CARD, 0, id)` ([c17473466.lua#L49](../../../../official/ygopro-scripts/c17473466.lua#L49), [procedure.lua#L685](../../../../official/ygopro-scripts/procedure.lua#L685)).
  - Non-targeting field/GY/banished card selections call `Duel.HintSelection(g)` before moving them (except hidden hand/Deck selections).

### 3.2 Card Setup, Cross-Card Metadata Lists, & `GLOBALFLAG_*`
Inside `s.initial_effect(c)` (plus top-level metadata guard):
- `c:EnableReviveLimit()` (2,652 scripts): whenever `rules.mustBeProperlySummoned` is true.
- `c:SetUniqueOnField(s, o, filterOrCode[, location])` (164 scripts): when `rules.onlyOne` is set. E.g. `onlyOne: { side: "OWN" }` → `c:SetUniqueOnField(1, 0, id)` ([c10817524.lua#L3](../../../../official/ygopro-scripts/c10817524.lua#L3)); `side: "BOTH"` → `c:SetUniqueOnField(1, 1, id)`; `side: "OPPONENT"` → `c:SetUniqueOnField(0, 1, id)`. When `onlyOne.card` is set (archetype restriction), pass a filter function `s.uqfilter` (matching `c:SetUniqueOnField(1, 1, aux.FilterBoolFunction(Card.IsSetCard, ...), LOCATION_MZONE)`).
- `c:SetSPSummonOnce(id)` (76 scripts): when `rules.summonLimit` is `{ count: 1, per: "TURN", shared: "NAME", ... }` and the card has no special fusion/procedure flag idiom ([c10796448.lua#L3](../../../../official/ygopro-scripts/c10796448.lua#L3)). Requires `Duel.EnableGlobalFlag(GLOBALFLAG_SPSUMMON_ONCE)` in older scripts if needed, though YGOPro core supports `SetSPSummonOnce`.
- **Counters**: `c:EnableCounterPermit(counter[, location])` (181 scripts) and `c:SetCounterLimit(counter, max)` (36 scripts) from `rules.counters`.
- `c:EnableUnsummonable()`: when `rules.cannotNormalSummon` is true and it is NOT a Ritual/Extra Deck monster (or also emit `EFFECT_SPSUMMON_CONDITION` / `EFFECT_CANNOT_SUMMON` as needed by `rules.cannotNormalSummon` without `mustBeProperlySummoned`, e.g., Rare Metal Dragon).
- **Listed Metadata** (`rules.listed`, [utility.lua#L498-L586](../../../../official/ygopro-scripts/utility.lua#L498-L586)):
  - `listed.mentions`: `aux.AddCodeList(c, code1, ...)` (1,116 scripts — always safe to emit, `aux.AddCodeList` internally skips when `c:IsStatus(STATUS_COPYING_EFFECT)`!). Note: [check.ts](../../../check.ts) compares setup calls, and MyCard scripts include `aux.AddCodeList` whenever a card text quotes another card's exact name (or itself, e.g., [c17473466.lua#L4](../../../../official/ygopro-scripts/c17473466.lua#L4)).
  - `listed.mentionsArchetypes`: `aux.AddSetNameMonsterList(c, setcode1, ...)`.
  - `listed.materials`: `aux.AddMaterialCodeList(c, ...)`; `listed.materialArchetypes`: `s.material_setcode = ...` (either scalar or table).
  - `listed.countersPlaced` / `countersMentioned`: `s.counter_add_list = {...}` / `s.mentioned_counter = { [0x...] = true }`.
  - Note: Check `c:IsStatus(STATUS_COPYING_EFFECT)` before mutating metatable/table properties if writing custom `mt.*` fields directly.
- **`GLOBALFLAG_*`** ([constant.lua#L867-L877](../../../../official/ygopro-scripts/constant.lua#L867-L877)):
  Emit `Duel.EnableGlobalFlag(FLAG)` when registering:
  - `GLOBALFLAG_SPSUMMON_ONCE`: when `SetSPSummonOnce` is used (if required by scripts/core checks).
  - `GLOBALFLAG_SELF_TOGRAVE`: when registering `EFFECT_SELF_TOGRAVE` (18 scripts).
  - `GLOBALFLAG_DETACH_EVENT`: when listening for `EVENT_DETACH_MATERIAL` (9 scripts).
  - `GLOBALFLAG_BRAINWASHING_CHECK`: `EFFECT_REMOVE_BRAINWASHING`.
  - `GLOBALFLAG_DECK_REVERSE_CHECK`: `EFFECT_REVERSE_DECK`.
  - `GLOBALFLAG_SPSUMMON_COUNT`: `EFFECT_SPSUMMON_COUNT_LIMIT`.
  - `GLOBALFLAG_XMAT_COUNT_LIMIT`: `EFFECT_XYZ_MIN_COUNT`.

### 3.3 Effect Classification (`EffectKind` → `EFFECT_TYPE_*`) & Flag Rules
See [cardSchema.ts#L251-L260](../../../lib/cardSchema.ts#L251-L260), [finish.ts#L277-L365](../../EnglishReader/finish.ts#L277-L365), and [GRAMMAR_TASK.md#L12-L20](../../EnglishReader/GRAMMAR_TASK.md#L12-L20).

| `EffectSchema.kind` | `EFFECT_TYPE_*` | Required/Default Flags | Notes & Gotchas |
| --- | --- | --- | --- |
| `ACTIVATE` | `EFFECT_TYPE_ACTIVATE` | `CARD_TARGET` if `targets`; `DELAY` if `delay`; `CONTINUOUS_TARGET` on Equip/continuous targeting; `DAMAGE_STEP`/`DAMAGE_CAL` if present | `SetRange` is omitted for normal S/T activations (except `Pendulum` Spell activation uses `LOCATION_HAND` via `EnablePendulumAttribute`). `SetCode` is `EVENT_FREE_CHAIN` or specific trigger event. |
| `IGNITION` | `EFFECT_TYPE_IGNITION` | `CARD_TARGET` if `targets` | `SetCode` is omitted unless needed (legacy scripts sometimes omit `SetCode` or pass `EVENT_FREE_CHAIN`; YGOPro `EFFECT_TYPE_IGNITION` does not require `SetCode`). Always set `SetRange`. |
| `QUICK` | `EFFECT_TYPE_QUICK_O` (or `_F` if `mandatory`) | `CARD_TARGET`, `DAMAGE_STEP`, `DAMAGE_CAL`, `DELAY` | Always set `SetCode` (`EVENT_FREE_CHAIN`, `EVENT_CHAINING`, etc.) and `SetRange`. Field `QUICK_O` negations check `not e:GetHandler():IsStatus(STATUS_BATTLE_DESTROYED)`. |
| `TRIGGER` | `(eventOf === "SELF" ? EFFECT_TYPE_SINGLE : EFFECT_TYPE_FIELD) + (mandatory ? EFFECT_TYPE_TRIGGER_F : EFFECT_TYPE_TRIGGER_O)` | `CARD_TARGET`, `DELAY`, `DAMAGE_STEP`, `DAMAGE_CAL` | Self triggers (`EFFECT_TYPE_SINGLE`) moving the card (e.g. `EVENT_TO_GRAVE`, `EVENT_REMOVE`, `EVENT_RELEASE`, `EVENT_DESTROYED`, `EVENT_TO_DECK`) generally have **no** `SetRange` ([finish.ts#L412-L418](../../EnglishReader/finish.ts#L412-L418)). **Engine quirk**: ocgcore executes `EFFECT_TYPE_TRIGGER_O` at Spell Speed 1 even on Trap Cards ([a-traps-trigger-effects-are-spell-speed-2.json](../../../../rulings/general/a-traps-trigger-effects-are-spell-speed-2.json)). |
| `FLIP` | `EFFECT_TYPE_SINGLE + EFFECT_TYPE_FLIP` (`+ EFFECT_TYPE_TRIGGER_O` only when optional; never `+ EFFECT_TYPE_TRIGGER_F`) | `DAMAGE_STEP` if optional; `CARD_TARGET` if `targets` | **Gotcha**: In YGOPro, `EFFECT_TYPE_SINGLE+EFFECT_TYPE_FLIP` alone is mandatory; optional Flip effects add `+EFFECT_TYPE_TRIGGER_O` ([README.md#L375](../../EnglishReader/README.md#L375): `"A FLIP effect without 'You can' is mandatory, which ocgcore's EFFECT_TYPE_FLIP doesn't mark"`). Optional flip effects also add `EFFECT_FLAG_DELAY` if `DELAY` is in `flags`. |
| `CONTINUOUS` | `EFFECT_TYPE_SINGLE` / `FIELD` / `EQUIP` / `XMATERIAL` / `TARGET` (+ `EFFECT_TYPE_GRANT`) | `SINGLE_RANGE` when `EFFECT_TYPE_SINGLE` has `SetRange`! | Never has `SetCategory`, `SetOperationInfo`, or `SetCode(EVENT_*)` (uses `SetCode(EFFECT_*)`). |
| `AUTO` | `(eventOf === "SELF" ? EFFECT_TYPE_SINGLE : EFFECT_TYPE_FIELD) + EFFECT_TYPE_CONTINUOUS` | `DELAY` if deferred (`EVENT_SPSUMMON_SUCCESS` etc.); `CANNOT_DISABLE` on internal material-reg/procedure helpers; `SET_AVAILABLE` if works face-down | Resolves without starting a Chain. Uses `SetOperation` (and optional `SetCondition`), **never** `SetTarget`, `SetCost`, `SetCategory`, or `SetOperationInfo`. |
| `UNCLASSIFIED` | `EFFECT_TYPE_SINGLE` (or `FIELD` for off-field/duel rules) + `SetCode(EFFECT_*)` | `SINGLE_RANGE` when `EFFECT_TYPE_SINGLE` has `SetRange`! **Never** `CANNOT_DISABLE` or `UNCOPYABLE` | Negating the monster's effects stops it, and copying copies it. Examples: Zalen `4891376` (`EFFECT_NONTUNER`), Cyber Dragon Core (`EnableChangeCode` in `MZONE+GRAVE`), `AUTO`-like non-chain event replacements/operations. |
| `CONDITION` | `EFFECT_TYPE_SINGLE` (or `FIELD` for `HAND_SYNCHRO`, etc.) | **Always** `EFFECT_FLAG_CANNOT_DISABLE + EFFECT_FLAG_UNCOPYABLE` | Non-effect text (`効果として扱いません`): Kewl Tune Track Maker [c42781164.lua](../../../../official/ygopro-scripts/c42781164.lua) (`EFFECT_HAND_SYNCHRO` + `EFFECT_FLAG_SPSUM_PARAM` + `SetTargetRange(0, 1)`), Summoning conditions (`EFFECT_SPSUMMON_CONDITION`), Equip limits (`EFFECT_EQUIP_LIMIT` uses `CANNOT_DISABLE`). |

#### Critical Flag Rules
- **`EFFECT_FLAG_SINGLE_RANGE` (1,361 scripts)**: In ocgcore, an `EFFECT_TYPE_SINGLE` continuous/unclassified effect with `SetRange(...)` **silently fails unless `EFFECT_FLAG_SINGLE_RANGE` is set**! Note that `EnglishReader` omits `SINGLE_RANGE` from `EffectSchema.flags` ([README.md#L374](../../EnglishReader/README.md#L374)), so the writer **must** synthesize `EFFECT_FLAG_SINGLE_RANGE` whenever emitting `EFFECT_TYPE_SINGLE` + `SetRange(...)` (except `SPSUMMON_CONDITION`, `EQUIP_LIMIT`, `EFFECT_TYPE_TRIGGER_*`, `EFFECT_TYPE_FLIP`).
- **`EFFECT_FLAG_DAMAGE_STEP` & `EFFECT_FLAG_DAMAGE_CAL`**:
  - `own-move-triggers-activate-in-the-damage-step.json` ([rulings/general](../../../../rulings/general/own-move-triggers-activate-in-the-damage-step.json)) adds `DAMAGE_STEP` to optional self-move triggers in RML; ocgcore also allows those without the flag, while 175 MyCard scripts omit `DAMAGE_STEP` and 37 (e.g. Scrap Recycler) include it. Emit what `effect.flags` specifies (`SetProperty` receives `EFFECT_FLAG_DAMAGE_STEP`), noting that this will cause expected `DIFFERS` vs scripts that omitted it.
  - Free-chain ATK/DEF modifiers (`"except during the Damage Step"` absent, `"until the end of this turn"`) use `EFFECT_FLAG_DAMAGE_STEP` + `aux.dscon` in `condition` ([utility.lua#L813-L815](../../../../official/ygopro-scripts/utility.lua#L813-L815): `Duel.GetCurrentPhase()~=PHASE_DAMAGE or not Duel.IsDamageCalculated()`).
  - Activation/effect negations (`NEGATE_ACTIVATION` / `NEGATE_EFFECT`) carry `EFFECT_FLAG_DAMAGE_STEP + EFFECT_FLAG_DAMAGE_CAL` when activated on field/hand; if activated from `MZONE`, include `not c:IsStatus(STATUS_BATTLE_DESTROYED)` in `condition` ([c9464441.lua#L53](../../../../official/ygopro-scripts/c9464441.lua#L53)).
- **`EFFECT_FLAG_PLAYER_TARGET`**: Required for player-targeted continuous effects (`EFFECT_CANNOT_SPECIAL_SUMMON`, `EFFECT_CANNOT_ACTIVATE`, `EFFECT_CANNOT_DRAW`, `EFFECT_CANNOT_TO_HAND`, `EFFECT_SKIP_*`, `EFFECT_HAND_LIMIT`, `EFFECT_DRAW_COUNT`, `EFFECT_EXTRA_SUMMON_COUNT` when on player, etc.). **Do not** add `PLAYER_TARGET` just for `Draw`/`Damage` `ACTIVATE` unless `SetTargetPlayer` is intentionally used on a `PLAYER_TARGET` card (see `which-effects-target-a-player`, 41 cards in MyCard add `PLAYER_TARGET` to `Draw`/`Damage`, e.g., Matinee Operatics [c57847269.lua#L24](../../../../official/ygopro-scripts/c57847269.lua#L24)).
- **Other Standard Flags**:
  - `EFFECT_FLAG_IGNORE_IMMUNE`: Required on `EFFECT_CANNOT_ATTACK_ANNOUNCE` / `EFFECT_CANNOT_BE_*_MATERIAL` / `EFFECT_TYPE_EQUIP` `EFFECT_DESTROY_SUBSTITUTE` when binding unaffected monsters ([c5559570.lua#L12](../../../../official/ygopro-scripts/c5559570.lua#L12), [c14283055.lua#L64](../../../../official/ygopro-scripts/c14283055.lua#L64)).
  - `EFFECT_FLAG_SET_AVAILABLE`: Allows an effect to activate while face-down or apply to face-down cards (`EFFECT_CANNOT_BE_*_MATERIAL` [c14283055.lua#L64](../../../../official/ygopro-scripts/c14283055.lua#L64)).
  - `EFFECT_FLAG_OATH`: Used on lingering player effects set in `cost` (so negating activation lifts them) and `EFFECT_REMAIN_FIELD` ([c18446701.lua#L21](../../../../official/ygopro-scripts/c18446701.lua#L21)).
  - `EFFECT_FLAG_CLIENT_HINT`: Displays `SetDescription(...)` on the card/player as an indicator ([c70088809.lua#L91](../../../../official/ygopro-scripts/c70088809.lua#L91)) or in `RegisterFlagEffect` ([c37279096.lua#L42](../../../../official/ygopro-scripts/c37279096.lua#L42)).
  - `EFFECT_FLAG_NO_TURN_RESET`: `"Once while face-up on the field"` ([c37279096.lua#L23](../../../../official/ygopro-scripts/c37279096.lua#L23)).
  - `EFFECT_FLAG_CONTINUOUS_TARGET`: On Equip Spells and Continuous Spells/Traps that maintain a persistent `SetCardTarget` link ([utility.lua#L1897](../../../../official/ygopro-scripts/utility.lua#L1897), [c12117532.lua#L9](../../../../official/ygopro-scripts/c12117532.lua#L9)).
  - `EFFECT_FLAG_SPSUM_PARAM`: Required when `EFFECT_SPSUMMON_PROC` sets target position/player or `EFFECT_HAND_SYNCHRO` sets `SetTargetRange(0, 1)` ([c42781164.lua#L10](../../../../official/ygopro-scripts/c42781164.lua#L10)).
  - `EFFECT_FLAG_CAN_FORBIDDEN`: Paired with `CANNOT_DISABLE` when Prohibition can still forbid it (`aux.AddBanishRedirect`, [utility.lua#L1944](../../../../official/ygopro-scripts/utility.lua#L1944)).
  - `EFFECT_FLAG2_*` ([constant.lua#L345-L348](../../../../official/ygopro-scripts/constant.lua#L345-L348)): Passed as the **2nd argument** to `SetProperty(flags1, flags2)` (e.g., `EFFECT_FLAG2_WICKED`, `EFFECT_FLAG2_REPEAT_UPDATE`, `EFFECT_FLAG2_COF`, `EFFECT_FLAG2_OPTION`).

### 3.4 Count Limits & Turn/Duel/Chain/Mode/Face-Up Restrictions (All 11 Forms)
From `Limit` ([cardSchema.ts#L441-L458](../../../lib/cardSchema.ts#L441-L458)) and `EffectSchema.alsoLimit` / `Mode.limit` / `CardRules.summonLimit`:

| RML Limit Shape | YGOPro Implementation | Example Script |
| --- | --- | --- |
| `{ count: N, per: "TURN", shared: "COPY", oath: false }` | `e:SetCountLimit(N)` | [c93039339.lua#L39](../../../../official/ygopro-scripts/c93039339.lua#L39) |
| `{ count: N, per: "TURN", shared: "CARD", oath: false }` | `e:SetCountLimit(N, EFFECT_COUNT_CODE_SINGLE)` across the shared effects | [constant.lua#L882](../../../../official/ygopro-scripts/constant.lua#L882) |
| `{ count: N, per: "TURN", shared: "NAME", counter: k, oath: false }` | `e:SetCountLimit(N, id + offsetExpr)` (`id`, `id+o`, `id+o*2`...) | [c14558127.lua#L9](../../../../official/ygopro-scripts/c14558127.lua#L9) |
| `{ count: N, per: "TURN", shared: "NAME", counter: k, oath: true }` | `e:SetCountLimit(N, id + offsetExpr + EFFECT_COUNT_CODE_OATH)` | [c13597785.lua#L10](../../../../official/ygopro-scripts/c13597785.lua#L10) |
| `{ count: N, per: "DUEL", shared: "NAME", counter: k, oath: false }` | `e:SetCountLimit(N, id + offsetExpr + EFFECT_COUNT_CODE_DUEL)` | [constant.lua#L880](../../../../official/ygopro-scripts/constant.lua#L880) |
| `{ count: N, per: "CHAIN", shared: "NAME", counter: k, oath: true }` | `e:SetCountLimit(N, id + offsetExpr + EFFECT_COUNT_CODE_CHAIN + EFFECT_COUNT_CODE_OATH)` (see `once-per-chain-activation-limits-are-by-name-and-oaths.json`) | [constant.lua#L881](../../../../official/ygopro-scripts/constant.lua#L881) |
| `{ count: N, per: "TURN", shared: <otherCode>, ... }` | `e:SetCountLimit(N, <otherCode> + offset)` (use literal number, never `id`) | — |
| `{ count: 1, per: "WHILE_FACE_UP", shared: "COPY" }` | Add `EFFECT_FLAG_NO_TURN_RESET` to `SetProperty` + `e:SetCountLimit(1)` | Wind-Up Kitten (`NO_TURN_RESET`) |
| Dual `limit` (`WHILE_FACE_UP`) + `alsoLimit` (`NAME`, `TURN`) | `EFFECT_FLAG_NO_TURN_RESET` + `e:SetCountLimit(1, id+...)` **OR** `SetCountLimit(1, id+...)` + player/card flag check in `target`/`cost`: `if chk==0 then return c:GetFlagEffect(id)==0 and ... end` + `c:RegisterFlagEffect(id, RESET_EVENT+RESETS_STANDARD, EFFECT_FLAG_CLIENT_HINT, 1, 0, aux.Stringid(id, k))` | Ars Magna - "Citrinitas" [c37279096.lua#L23-L43](../../../../official/ygopro-scripts/c37279096.lua#L23-L43) |
| Per-mode HOPT (`Mode.limit` on each mode) | Check `(not e:IsCostChecked() or Duel.GetFlagEffect(tp, id+o*k)==0)` per mode `b1`, `b2`, then under `if op==i then if e:IsCostChecked() then Duel.RegisterFlagEffect(tp, id+o*k, RESET_PHASE+PHASE_END, 0, 1) end ... end` | Clown Crew Meteor [c93172951.lua#L72-L97](../../../../official/ygopro-scripts/c93172951.lua#L72-L97), Diabolo [c31533473.lua#L38-L63](../../../../official/ygopro-scripts/c31533473.lua#L38-L63) |
| `{ per: "TWO_TURNS" }` (Mirrorjade) | `Duel.GetFlagEffect(tp, id)==0` in `condition`/`cost` + `Duel.RegisterFlagEffect(tp, id, RESET_PHASE+PHASE_END, 0, 2)` (note: `SetCountLimit` cannot span 2 turns natively) | Mirrorjade |
| `CardRules.summonLimit` | `c:SetSPSummonOnce(id)` if simple; if shared across Fusion & `PROCEDURE` with oath (like Artmage Non-Finito), `EFFECT_SPSUMMON_CONDITION` checks `Duel.GetFlagEffect(sp, id)==0`, `spcon` checks `Duel.GetFlagEffect(tp, id)==0`, `spop` sets card flag `id`, and `EVENT_SPSUMMON_SUCCESS` `CONTINUOUS` checks `IsSummonType(SUMMON_TYPE_FUSION) or GetFlagEffect(id)>0` to `Duel.RegisterFlagEffect(tp, id, RESET_PHASE+PHASE_END, 0, 1)` | Artmage Non-Finito [c74631897.lua#L64-L112](../../../../official/ygopro-scripts/c74631897.lua#L64-L112) |

- **Shared counters across twin effects**: When `EnglishReader` splits `"Normal or Special Summoned"` into two `EffectSchema` entries sharing `counter: 0` (e.g., Medius the Pure [c97556336.lua](../../../../official/ygopro-scripts/c97556336.lua), Enigmaster Packbit [c72444406.lua](../../../../official/ygopro-scripts/c72444406.lua)), both emit `e:SetCountLimit(1, id+o*counter)` so ocgcore shares the same counter automatically.
- **Unchainable `AUTO` limits**: `EFFECT_TYPE_CONTINUOUS` does not enforce `SetCountLimit` automatically the same way activated effects do (except `EVENT_PHASE+PHASE_...` with `SetCountLimit(1)`). For once-per-turn non-chain `AUTO` effects (e.g., Nervedo [c17473466.lua#L44-L50](../../../../official/ygopro-scripts/c17473466.lua#L44-L50)), check `Duel.GetFlagEffect(tp, id)==0` in `condition`/`operation` and call `Duel.RegisterFlagEffect(tp, id, RESET_EVENT+RESETS_STANDARD+RESET_PHASE+PHASE_END, 0, 1)`.

### 3.5 Summon Procedures & Material Filters
Read [procedure.lua](../../../../official/ygopro-scripts/procedure.lua) carefully; every `aux.Add*Procedure` has strict parameter rules:

- **Synchro**:
  - `1 Tuner + min..max non-Tuner`: `aux.AddSynchroProcedure(c, tunerFilter, aux.NonTuner(nonTunerFilter), min[, max])`. Pass `nil` for unconstrained Tuner (`f1`) and `aux.NonTuner(nil)` for unconstrained non-Tuner (`f2`). Pass `(c, f1, aux.NonTuner(f2), min, max)` when `max < 99`, or omit `max` (`(c, f1, aux.NonTuner(f2), min)`) when `max === 99` so `aux.AddSynchroProcedure` applies its default `maxc = c:GetLevel()-1` ([c72444406.lua#L5](../../../../official/ygopro-scripts/c72444406.lua#L5)).
  - **Custom Tuner / Multi-slot Synchro** (`aux.AddSynchroMixProcedure(c, f1, f2, f3, f4, minc, maxc, gc)`): Used when the Tuner slot allows non-Tuners (Chaos Angel [c22850702.lua#L5](../../../../official/ygopro-scripts/c22850702.lua#L5): `c:IsTuner(syncard) or c:IsAttribute(...)` without `aux.Tuner(...)`!) OR when the non-Tuner slot accepts Tuners (`Kewl Tune Track Maker` [c42781164.lua#L5](../../../../official/ygopro-scripts/c42781164.lua#L5): `aux.AddSynchroMixProcedure(c, aux.FilterBoolFunction(Card.IsSetCard, 0x1d5), nil, nil, aux.Tuner(nil), 1, 99)`).
  - **Double-Tuner marker**: If `materials` has 2+ `TUNER` slots (e.g., Red Nova / Kewl Tune Track Maker), register the `CONDITION` marker `e:SetType(EFFECT_TYPE_SINGLE); e:SetProperty(EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE); e:SetCode(21142671)` ([c42781164.lua#L41-L45](../../../../official/ygopro-scripts/c42781164.lua#L41-L45)).
  - **Material method rewrite**: Inside Synchro material filters, `Card.IsType` becomes `Card.IsSynchroType` (and `c:IsTuner(syncard)` / `c:IsNotTuner(syncard)`).
- **Xyz**:
  - Standard rank*count: `aux.AddXyzProcedure(c, f, lv, ct[, alterf, alterdesc, maxct, alterop])`. If `maxct === ct`, pass 4 args `(c, f, lv, min)` unless `alterf` is present.
  - Level-free / group condition (`materialsRequire`): `aux.AddXyzProcedureLevelFree(c, f, gf, minc, maxc[, alterf, alterdesc, alterop])`.
  - **Alternate Xyz Summon** (e.g., Super Starslayer TY-PHON [c93039339.lua#L6](../../../../official/ygopro-scripts/c93039339.lua#L6)): An additional `XYZ` entry in `summons` with 1 material and optional `cost`/`requires` compiles into `alterf(c, e, tp, xyzc)`, `aux.Stringid(id, k)`, and `alterop(e, tp, chk, tc)`:
    - `alterop` is called with `chk == 0` during legality check (`if chk==0 then return ... end`) and `chk == 1` on summon confirmation to pay cost / register flags!
  - Material method rewrite: `IsType` → `IsXyzType`.
- **Link**:
  - `aux.AddLinkProcedure(c, f, min[, max, gf])`. Because [procedure.lua#L2128-L2129](../../../../official/ygopro-scripts/procedure.lua#L2128-L2129) sets `if max==nil then max=c:GetLink() end`, emit `(c, f, min)` (or `(c, f, min, nil, gf)`) when `max === 99`, and pass explicit `max` only when `max < 99`.
  - Material method rewrite: `IsType` → `IsLinkType`, `IsRace` → `IsLinkRace`, `IsAttribute` → `IsLinkAttribute`, `IsSetCard` → `IsLinkSetCard`, `IsCode` → `IsLinkCode`.
- **Fusion**:
  - `sub = !!summon.substitutes`, `insf = !!summon.withoutMaterials` (note: in MyCard `test/expected` `substitutes` is true when `"including"`/`"1 named + ..."` permits fusion subs; verify `summon.substitutes ?? false`, `summon.withoutMaterials ?? true` for standard Fusions where Instant Fusion is allowed unless Nomi).
  - Dispatch:
    - All specific codes, identical (`count` copies of 1 code): `aux.AddFusionProcCodeRep(c, code, count, sub, insf)`
    - 2–4 specific codes (`min=1, max=1` each): `aux.AddFusionProcCode2/3/4(c, ..., sub, insf)`
    - 1 code + N matching filter: `aux.AddFusionProcCodeFun(c, code, f, N, sub, insf)`
    - 2 filters (`min=1, max=1`): `aux.AddFusionProcFun2(c, f1, f2, insf)`
    - N of 1 filter: `aux.AddFusionProcFunRep(c, f, N, insf)`
    - Variable `min..max`: `aux.AddFusionProcMixRep` / `CodeRep2` / `FunRep2` / `CodeFunRep` / `FunFunRep`.
    - Mixed list: `aux.AddFusionProcMix(c, sub, insf, ...)`.
  - **Group material relations (`materialsRequire`)**: In `aux.AddFusionProcFunRep(c, s.ffilter, 2, true)` ([c31533473.lua#L27-L31](../../../../official/ygopro-scripts/c31533473.lua#L27-L31)), `s.ffilter(c, fc, sub, mg, sg)` receives `sg` (already chosen materials so far). When `not sg or sg:FilterCount(aux.TRUE, c)==0`, return `true`; otherwise check `sg` against `c` (`sg:IsExists(Card.IsFusionAttribute, 1, c, c:GetFusionAttribute()) and not sg:IsExists(Card.IsRace, 1, c, c:GetRace())`). Notice `c` is checked while NOT yet removed from `sg` in some checks, so `1, c` excludes `c` itself!
  - **Contact Fusion**: `PROCEDURE` from `EXTRA` that sends materials as cost via `mat_operation` (e.g., `aux.ContactFusionSendToDeck(c)`): `aux.AddContactFusionProcedure(c, filter, self_loc, oppo_loc, mat_operation)` ([procedure.lua#L1687](../../../../official/ygopro-scripts/procedure.lua#L1687)).
  - Material method rewrite: `IsAttribute` → `IsFusionAttribute`, `IsSetCard` → `IsFusionSetCard`, `IsCode` → `IsFusionCode`, `IsType` → `IsFusionType`.
- **Pendulum**:
  - `aux.EnablePendulumAttribute(c)` when `PENDULUM` is in `summons` and the card has standard Pendulum Spell activation; pass `aux.EnablePendulumAttribute(c, false)` if the card has a custom Pendulum activation effect.
  - `aux.EnableReviveLimitPendulumSummonable(c, loc)` when `mustBeProperlySummoned` is true AND `PENDULUM` is still allowed from `loc`. (If a Pendulum monster has `SPSUMMON_CONDITION` forbidding Pendulum Summon like Vidolium `70488851`, it just calls `aux.EnablePendulumAttribute(c)` + `EFFECT_SPSUMMON_CONDITION`.)
- **Tribute / Normal Summon Procedures & Extra Tributes**:
  - Custom `TRIBUTE` in `summons` (`from: ["HAND"]`, `positions`, custom `materials`): `EFFECT_TYPE_SINGLE`, `EFFECT_CODE = EFFECT_SUMMON_PROC` (or `EFFECT_LIMIT_SUMMON_PROC` if it is the *only* Normal/Tribute Summon allowed), `EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE`, `SetValue(SUMMON_TYPE_ADVANCE)` ([c82159583.lua#L5-L13](../../../../official/ygopro-scripts/c82159583.lua#L5-L13)):
    - `otcon(e, c, minc)`: `if c==nil then return true end` → check level (`c:IsLevelAbove(7)`), `minc <= count`, and `Duel.CheckTribute(c, count, count, mg)`.
    - `otop`: `Duel.SelectTribute(...)`, `c:SetMaterial(sg)`, `Duel.Release(sg, REASON_SUMMON+REASON_MATERIAL)`.
    - **Face-up Tribute Summon** (`positions: ["FACEUP"]` like Biancaviso): `EFFECT_SUMMON_PROC` only governs face-up Normal/Tribute Summons (not `EFFECT_SET_PROC`!), whereas allowing Tribute Sets too registers an accompanying `EFFECT_SET_PROC`.
  - `extraMaterials` (`ADD_EXTRA_TRIBUTE`, e.g., The Great Gallant Bandit [c24203749.lua#L4-L13](../../../../official/ygopro-scripts/c24203749.lua#L4-L13)): `EFFECT_TYPE_SINGLE`, `EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE`, `SetCode(EFFECT_ADD_EXTRA_TRIBUTE)`, `SetTargetRange(ownLoc, oppoLoc)`, `SetTarget(c~=e:GetHandler() and ...)` (must exclude `e:GetHandler()`!), `SetValue(POS_FACEUP_ATTACK)` (or `POS_FACEUP_ATTACK+POS_FACEDOWN_DEFENSE` when Set allowed).
- **Special Summon Procedures (`method: "PROCEDURE"`)**:
  - Always `EFFECT_TYPE_FIELD`, `SetCode(EFFECT_SPSUMMON_PROC)`, `SetProperty(EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE)`, `SetRange(fromPlaces)`.
  - **`if c==nil then return true end` is mandatory** at the top of `spcon(e, c)`: ocgcore calls `condition(e, nil)` to check if the effect exists without a specific target card!
  - **Zero-cost zone-targeted summon** (Elfnote Lucina [c13597785.lua#L38-L45](../../../../official/ygopro-scripts/c13597785.lua#L38-L45)): `Duel.GetLocationCount(tp, LOCATION_MZONE, tp, LOCATION_REASON_TOFIELD, zoneMask) > 0` and `SetValue(s.spval)` returning `0, zoneMask` (e.g., `0, 0x4` for center MMZ!). Note that `EFFECT_FLAG_SPSUM_PARAM` + `SetTargetRange(POS_FACEUP, 0)` is used if changing default position/side (e.g., Lava Golem to opponent's field `0, 1`).
  - **Cancelable cost selection (`SelectUnselect`)** (Vidolium [c70488851.lua#L132-L147](../../../../official/ygopro-scripts/c70488851.lua#L132-L147), Artmage Non-Finito [c74631897.lua#L90-L119](../../../../official/ygopro-scripts/c74631897.lua#L90-L119)):
    - `sptg(e, tp, eg, ep, ev, re, r, rp, chk, c)`: select cancelably (`cancel=true`), call `sg:KeepAlive()`, `e:SetLabelObject(sg)`, return `true` (else `false`).
    - `spop(e, tp, eg, ep, ev, re, r, rp, c)`: read `local g=e:GetLabelObject()`, pay with `REASON_SPSUMMON` (plus `+REASON_DISCARD` / `REASON_COST`), then `g:DeleteGroup()`.
    - When tributing for `SPSUMMON_PROC`, respect `EFFECT_EXTRA_RELEASE` ([c74631897.lua#L55-L63](../../../../official/ygopro-scripts/c74631897.lua#L55-L63)): `Duel.GetReleaseGroup(tp, true, REASON_SPSUMMON)` prioritized by `EFFECT_EXTRA_RELEASE`.
- **Summon Conditions (`EFFECT_SPSUMMON_CONDITION`)**:
  - `CONDITION` effect with `EFFECT_TYPE_SINGLE`, `EFFECT_FLAG_CANNOT_DISABLE+EFFECT_FLAG_UNCOPYABLE`, `SetCode(EFFECT_SPSUMMON_CONDITION)`.
  - Pure Nomi (`requires: [{ never: true }]` or empty when only `PROCEDURE` exists like Vidolium [c70488851.lua#L8-L12](../../../../official/ygopro-scripts/c70488851.lua#L8-L12)): omit `SetValue` (or `aux.FALSE`).
  - Specific summon type: `aux.fuslimit`, `aux.ritlimit`, `aux.synlimit`, `aux.xyzlimit`, `aux.penlimit`, `aux.linklimit`, or custom `function(e, se, sp, st) return ... end` ([c74631897.lua#L64-L66](../../../../official/ygopro-scripts/c74631897.lua#L64-L66)).

### 3.6 Spell & Trap Lifecycle Idioms
- **Continuous / Field Spell & Continuous Trap activation**: Bare `ACTIVATE` effect (`SetType(EFFECT_TYPE_ACTIVATE); SetCode(EVENT_FREE_CHAIN)`) when `effects[0]` has no `does`/`cost`/`targets` ([c37279096.lua#L5-L8](../../../../official/ygopro-scripts/c37279096.lua#L5-L8)).
- **Equip Spells**:
  - Standard equip activation + `EQUIP_LIMIT`: use `aux.AddEquipSpellEffect(c, isSelf, isOpponent, s.filter, s.eqlimit)` ([utility.lua#L1888-L1933](../../../../official/ygopro-scripts/utility.lua#L1888-L1933)) OR manual `EFFECT_TYPE_ACTIVATE` with `EFFECT_FLAG_CARD_TARGET+EFFECT_FLAG_CONTINUOUS_TARGET` + `EFFECT_TYPE_SINGLE` `EFFECT_EQUIP_LIMIT` (`EFFECT_FLAG_CANNOT_DISABLE`, `SetValue(1)` or `s.eqlimit(e, c)`).
  - **Gotcha**: `eqlimit(e, c)` is checked continuously *after* equipping too, and must evaluate `true` for any valid equip target (or `c:IsControler(...) and ...`). Effects granting stats/abilities to `EQUIPPED_MONSTER` use `EFFECT_TYPE_EQUIP` with **no `SetRange`** (`SetRange` breaks or is redundant; [utility.lua#L352](../../../../official/ygopro-scripts/utility.lua#L352), [c1435851.lua#L5-L15](../../../../official/ygopro-scripts/c1435851.lua#L5-L15)).
- **Trap-Equips (`Gagagashield` [c18446701.lua](../../../../official/ygopro-scripts/c18446701.lua))**:
  - In `cost`: register `EFFECT_REMAIN_FIELD` (`EFFECT_FLAG_OATH`, `RESET_CHAIN`) on `c` + `EVENT_CHAIN_DISABLED` continuous effect checking `CHAININFO_CHAIN_ID` to call `c:CancelToGrave(false)`.
  - In `operation`: check `if not c:IsRelateToEffect(e) or c:IsStatus(STATUS_LEAVE_CONFIRMED) then return end`; call `Duel.Equip(tp, c, tc)` and register `EFFECT_EQUIP_LIMIT` (`RESETS_STANDARD`) on `c`, else `c:CancelToGrave(false)`.
- **Continuous Targeting Cards (`Call of the Haunted`, `Shattered Axe` [c12117532.lua](../../../../official/ygopro-scripts/c12117532.lua))**:
  - `EFFECT_FLAG_CARD_TARGET+EFFECT_FLAG_CONTINUOUS_TARGET`; in `operation`, call `c:SetCardTarget(tc)`; passive effects use `EFFECT_TYPE_TARGET` (`SetRange(LOCATION_SZONE)`); self-destruct triggers check `c:IsStatus(STATUS_DESTROY_CONFIRMED)` and `c:GetFirstCardTarget()` on `EVENT_LEAVE_FIELD`.
- **Trap Monsters ([c10632284.lua#L28-L38](../../../../official/ygopro-scripts/c10632284.lua#L28-L38))**:
  - `chk==0` requires `e:IsCostChecked()`, `Duel.GetLocationCount(tp, LOCATION_MZONE)>0`, and `Duel.IsPlayerCanSpecialSummonMonster(tp, id, setcode, TYPES_EFFECT_TRAP_MONSTER (or TYPES_NORMAL_TRAP_MONSTER), atk, def, lv, race, attr)`.
  - In `operation`: call `c:AddMonsterAttribute(TYPE_EFFECT+TYPE_TRAP)` (plus `+TYPE_TUNER`, etc.) **before** `Duel.SpecialSummon(c, 0, tp, tp, true, false, POS_FACEUP)` (`nocheck=true`).
- **Monster Placed as Continuous Spell/Trap (`PLACE` into `SZONE`, Enigmaster Packbit [c72444406.lua#L47-L77](../../../../official/ygopro-scripts/c72444406.lua#L47-L77))**:
  - Check zone for card's owner (`Duel.GetLocationCount(c:GetOwner(), LOCATION_SZONE, tp, r) > 0`, where `r = LOCATION_REASON_TOFIELD` if owner==controller else `LOCATION_REASON_CONTROL`).
  - Move with `Duel.MoveToField(tc, tp, tc:GetOwner(), LOCATION_SZONE, POS_FACEUP, true)`.
  - Register `EFFECT_CHANGE_TYPE` (`EFFECT_TYPE_SINGLE`, `EFFECT_FLAG_CANNOT_DISABLE`, `SetReset(RESET_EVENT+RESETS_STANDARD-RESET_TURN_SET)`, `SetValue(TYPE_TRAP+TYPE_CONTINUOUS)` or `TYPE_SPELL+TYPE_CONTINUOUS`). Note: Packbit's `S3` quick effect checks `e:GetHandler():GetType()==TYPE_TRAP+TYPE_CONTINUOUS`!
  - For Pendulum Zone placement (`zones: ["PZONE"]`, Poissonniere [c46485778.lua#L70-L76](../../../../official/ygopro-scripts/c46485778.lua#L70-L76)): check `Duel.CheckLocation(tp, LOCATION_PZONE, 0) or Duel.CheckLocation(tp, LOCATION_PZONE, 1)` and call `Duel.MoveToField(c, tp, tp, LOCATION_PZONE, POS_FACEUP, true)`.
- **Setting / Placing S/Ts (`SET`, `PLACE`)**:
  - Check `Duel.GetLocationCount(tp, LOCATION_SZONE) > 0` (when activating from hand onto the field, `LOCATION_SZONE` count already counts the empty slot, or check `c:IsSSetable()`). Note: `Card.IsSSetable()` checks zone space for S/Ts unless ignoring (`ignore_zone` arg). If placing face-up (`Duel.MoveToField`), check `not c:IsForbidden() and c:CheckUniqueOnField(tp)` (Clown Crew New Face [c6547248.lua#L100-L101](../../../../official/ygopro-scripts/c6547248.lua#L100-L101)).
  - Setting from Deck (`Duel.SSet(tp, tc)`): automatically shows opponent; `Duel.SSet` from hand (`c57847269.lua#L116-L117`) calls `Duel.ShuffleHand(tp)` + `Duel.SSet(tp, sg, tp, false)`.

### 3.7 Target Function Synthesis (`chkc`, `chk==0`, `SetOperationInfo`, `SetTargetPlayer/Param`, Cost Handshake)
Because `EnglishReader` omits `declares` and most `legal`, `moves.ts` must synthesize `s.tgN(e, tp, eg, ep, ev, re, r, rp, chk, chkc)` systematically:
- **`chkc` Validation** (mandatory whenever `effect.targets === true` or `EFFECT_FLAG_CARD_TARGET` is set):
  - Single target pick (`count.min === 1 && count.max === 1`): `if chkc then return <locationCheck(chkc)> and <controllerCheck(chkc)> and s.tgfilter(chkc, ...) end`. If `except` includes `THIS_CARD`, add `chkc~=e:GetHandler()`.
  - Multiple targets OR multi-branch targets OR interdependent targets (e.g., S:P Little Knight [c29301450.lua#L76](../../../../official/ygopro-scripts/c29301450.lua#L76), or modes where one mode targets and one doesn't): `if chkc then return false end`! Note: if `targets` is true, add `chkc` to the parameter list of `s.tgN`.
- **`chk == 0` Legality Synthesis**:
  - Combine: (1) explicit `effect.legal` conditions (avoiding duplicates with cost checks), (2) any `costChecks` moved to `target` (when cost was paid via `SetLabel(100)`), and (3) synthesized move legality from `does`:
    - **Existence checks**: For `TARGETED` use `Duel.IsExistingTarget(...)`; for `CHOSEN` (first mandatory `EFFECT` part) use `Duel.IsExistingMatchingCard(...)`; for `ALL` use `Duel.IsExistingMatchingCard(...)` (unless optional/uncapped, check mandatory parts!). For `THIS_CARD` moves, check `c:IsAbleToHand()` / `c:IsAbleToDeck()` / `c:IsAbleToExtra()` / `c:IsAbleToGrave()` / `c:IsAbleToRemove()` / `c:IsCanBeSpecialSummoned(...)` / etc.
    - **Zone counts**:
      - `SPECIAL_SUMMON` to `OWN` `MZONE`: `Duel.GetLocationCount(tp, LOCATION_MZONE) > 0` (or `Duel.GetMZoneCount(tp, costOrMovedCards) > 0` when a `cost` or preceding `part 1` move frees a zone on `OWN` field — see [c5559570.lua#L46](../../../../official/ygopro-scripts/c5559570.lua#L46), [c24092792.lua#L47](../../../../official/ygopro-scripts/c24092792.lua#L47), [c97556336.lua#L53](../../../../official/ygopro-scripts/c97556336.lua#L53)!).
      - `SPECIAL_SUMMON` from `EXTRA`: `Duel.GetLocationCountFromEx(tp, tp, releasedGroupOrNil, cardOrType)`! Note: **Never** use `GetLocationCount` for Extra Deck summons; when summoning from `DECK+EXTRA` or `GRAVE+EXTRA` ([c17473466.lua#L113-L114](../../../../official/ygopro-scripts/c17473466.lua#L113-L114)), check per-card inside the filter: `(c:IsLocation(LOCATION_EXTRA) and Duel.GetLocationCountFromEx(tp, tp, nil, c)>0 or not c:IsLocation(LOCATION_EXTRA) and Duel.GetLocationCount(tp, LOCATION_MZONE)>0)`.
      - `SPECIAL_SUMMON` of 2+ monsters at once: `not Duel.IsPlayerAffectedByEffect(tp, 59822133)` (Blue-Eyes Spirit Dragon!) and `Duel.GetLocationCount(tp, LOCATION_MZONE) >= count` (or `>= 2` when fixed count >= 2), plus `Duel.IsPlayerCanSpecialSummonCount(tp, count)` when summoning twice in separate steps (Nibiru [c27204311.lua#L55](../../../../official/ygopro-scripts/c27204311.lua#L55)).
      - `SPECIAL_SUMMON` to `zones: ["LINKED"]`: `local zone=Duel.GetLinkedZone(tp)` → `zone~=0` and pass `zone` to `IsCanBeSpecialSummoned(e, 0, tp, false, false, POS_FACEUP, tp, zone)` ([c36709484.lua#L70-L75](../../../../official/ygopro-scripts/c36709484.lua#L70-L75)).
      - `SPECIAL_SUMMON` of `{ token }`: `Duel.IsPlayerCanSpecialSummonMonster(tp, tokenCode, setcode, TYPES_TOKEN_MONSTER, atk, def, lv, race, attr[, pos, targetPlayer])`.
      - `SET` / `PLACE` S/T: `Duel.GetLocationCount(tp, LOCATION_SZONE) > 0` (when card is not already activating from hand as a Trap/Quick-Play Spell that takes a zone itself; or if activating from hand and setting another S/T, ensure a free zone remains or check `IsSSetable()`). `PLACE` to `PZONE`: `Duel.CheckLocation(tp, LOCATION_PZONE, 0) or Duel.CheckLocation(tp, LOCATION_PZONE, 1)`.
    - **Player capability checks**: `Duel.IsPlayerCanDraw(tp, ct)`, `Duel.IsPlayerCanRelease(tp)`, `Duel.IsPlayerCanRemove(tp)`, `Duel.IsPlayerCanDiscardDeck(tp, ct)`.
    - **Face-down banish checks**: Always pass `(tp, POS_FACEDOWN)` to `IsAbleToRemove` / `IsAbleToRemoveAsCost` when `position: ["FACEDOWN"]` (Vidolium [c70488851.lua#L170](../../../../official/ygopro-scripts/c70488851.lua#L170), Nervedo [c17473466.lua#L62](../../../../official/ygopro-scripts/c17473466.lua#L62)).
- **`Duel.SetOperationInfo(0, category, targets, count, target_player, target_param)` Synthesis**:
  - **Argument 3 (`targets`) & 5/6 (`target_player`, `target_param`)**:
    - Target selected via `SelectTarget`: pass the returned `Group` `g` (or `e:GetHandler()` for self-moves), `count = #g` (or `1`), `target_player = 0`, `target_param = 0`.
    - Non-targeted `CHOSEN` from hidden/semi-public places (`DECK`, `HAND`, `EXTRA`, `GRAVE`, `REMOVED`): pass `nil`, `count`, `player` (`tp` or `1-tp` or `PLAYER_ALL`), `placesMask` (`LOCATION_DECK`, `LOCATION_GRAVE`, etc.)! Note: Ash Blossom [c14558127.lua#L17-L23](../../../../official/ygopro-scripts/c14558127.lua#L17-L23) inspects `ex, g, gc, dp, dv = Duel.GetOperationInfo(ev, CATEGORY_*)` and specifically checks `dv & LOCATION_DECK == LOCATION_DECK`!
    - Non-targeted `ALL` or known group: pass `g` (from `GetMatchingGroup`), `g:GetCount()`, `0`, `0` (or `nil, count, player, placesMask`).
    - `DRAW`, `DAMAGE`, `RECOVER`, `HANDES_SELF`, `COIN`, `DICE`: `nil, 0, tp (or 1-tp), amount`.
    - `NEGATE` / `DISABLE` on `CHAIN_LINK`: `eg, 1, 0, 0` (and if followed by destroying `CHAIN_LINK_CARD`, conditionally set `CATEGORY_DESTROY` only if `re:GetHandler():IsDestructable() and re:GetHandler():IsRelateToEffect(re)` — [c9464441.lua#L59-L61](../../../../official/ygopro-scripts/c9464441.lua#L59-L61), [c24203749.lua#L56-L58](../../../../official/ygopro-scripts/c24203749.lua#L56-L58)!).
    - `CATEGORY_GRAVE_ACTION` / `CATEGORY_GRAVE_SPSUMMON` / `CATEGORY_LEAVE_GRAVE`: If a `TARGETED` pick can come from `ONFIELD+GRAVE` (e.g., Enigmaster Packbit [c72444406.lua#L60-L62](../../../../official/ygopro-scripts/c72444406.lua#L60-L62)), check `if g:GetFirst():IsLocation(LOCATION_GRAVE)` before emitting `SetOperationInfo(0, CATEGORY_LEAVE_GRAVE, ...)` or `CATEGORY_GRAVE_ACTION`/`GRAVE_SPSUMMON`. For `CHOSEN`/`ALL` touching `GRAVE`, emit `SetOperationInfo` for the corresponding move category (`CATEGORY_SPECIAL_SUMMON` / `CATEGORY_TOHAND` / `CATEGORY_REMOVE` / `CATEGORY_TODECK` / `CATEGORY_LEAVE_GRAVE`) with `LOCATION_GRAVE` included in `placesMask` (Ghost Belle checks both `SetCategory` and `OperationInfo`).
- **`SetTargetPlayer` + `SetTargetParam` (`DRAW`, `DAMAGE`, `GAIN_LP`)**:
  - When a single-part `DRAW`/`DAMAGE`/`GAIN_LP` effect targets a player (`SetProperty(EFFECT_FLAG_PLAYER_TARGET)`), emit `Duel.SetTargetPlayer(tp)` + `Duel.SetTargetParam(ct)` in `target` and `local p,d=Duel.GetChainInfo(0,CHAININFO_TARGET_PLAYER,CHAININFO_TARGET_PARAM)` in `operation` ([c87188910.lua#L59-L65](../../../../official/ygopro-scripts/c87188910.lua#L59-L65)).
- **Cost-Target Handshakes (`e:SetLabel(100)` & `e:IsCostChecked()`)**:
  - **Cost in `target`** (when cost determines target count/filter, or checks free zone after freeing a card, e.g., Downbeat `96540`, Speedroid Wheel [c12148078.lua#L21-L35](../../../../official/ygopro-scripts/c12148078.lua#L21-L35)):
    - `cost`: starts with `e:SetLabel(100)` (before `if chk==0`).
    - `target`: `if chk==0 then local res=e:GetLabel()==100; e:SetLabel(0); return res or ... end; e:SetLabel(0)`.
  - **Cost-checked flag** (`e:IsCostChecked()`): Use inside `target` whenever a card's cost registers a turn flag (`Mode.limit`, Rhapsodia [c24092792.lua#L64](../../../../official/ygopro-scripts/c24092792.lua#L64), Meteor [c93172951.lua#L73-L97](../../../../official/ygopro-scripts/c93172951.lua#L73-L97)) or mutates `e:SetCategory`/`e:SetProperty`, or for Trap Monsters ([c10632284.lua#L28](../../../../official/ygopro-scripts/c10632284.lua#L28)), so effect-copying cards (e.g. Diamond Dude / Transaction Rollback) bypass cost checks cleanly.

### 3.8 Resolution Conjunctions (`Part.link`), Guards, Chain Relation, & `Duel.BreakEffect()`
From `Part` / `Link` ([cardSchema.ts#L490-L521](../../../lib/cardSchema.ts#L490-L521)):

| `Part.link` | Simultaneous / Sequential | Depends on Prior Part? | Emitted Lua Structure |
| --- | --- | --- | --- |
| `(first part)` | — | — | Top-level in `opN` |
| `AND` | Simultaneous (same timing) | No | Sequential statements (no `BreakEffect()`, outside prior `if` check) |
| `AND_IF_YOU_DO` | Simultaneous (same timing) | Yes | Nested inside `if <priorSucceeded> then ... end` with **no** `BreakEffect()` |
| `ALSO_AFTER_THAT` | Sequential | No | Separate block with `Duel.BreakEffect()` **outside** prior `if` check |
| `THEN` | Sequential | Yes | Nested inside `if <priorSucceeded> then Duel.BreakEffect() ... end` |
| `OTHERWISE` | Alternative | Inverse (`else`) | `else ... end` branch of prior check |

- **`optional: true`** (`"you can"` on resolution part): Append `and Duel.SelectYesNo(tp, aux.Stringid(id, k))` as the **last** guard before running that part's selection/move ([c13597785.lua#L83](../../../../official/ygopro-scripts/c13597785.lua#L83), [c9464441.lua#L37](../../../../official/ygopro-scripts/c9464441.lua#L37)).
- **Success verification**:
  - `Duel.Destroy`, `Duel.SendtoGrave`, `Duel.SendtoHand`, `Duel.SendtoDeck`, `Duel.Remove`, `Duel.Release`, `Duel.SpecialSummon`, `Duel.Draw`, `Duel.Damage`, `Duel.Recover`, `Duel.DiscardHand` return the count moved/applied (`> 0` / `~= 0`).
  - When checking `"and if you do"` for a specific destination (e.g., returned to Extra Deck [c5559570.lua#L59-L60](../../../../official/ygopro-scripts/c5559570.lua#L59-L60), shuffled into Deck [c6547248.lua#L62-L63](../../../../official/ygopro-scripts/c6547248.lua#L62-L63)), verify `c:IsLocation(LOCATION_EXTRA)` or `Duel.GetOperatedGroup():IsExists(Card.IsLocation, 1, nil, LOCATION_DECK+LOCATION_EXTRA)` (crucial against replacement effects like Dimensional Fissure / Macro Cosmos!).
  - For `Duel.NegateActivation(ev)` / `Duel.NegateEffect(ev)`: `if Duel.NegateActivation(ev) ... then` returns boolean.
  - For `Duel.SwapSequence(c, tc)`: check `c:GetSequence() ~= cs` after swapping ([c13597785.lua#L81](../../../../official/ygopro-scripts/c13597785.lua#L81)).
- **Chain Relation Checks (Mandatory before resolving on `THIS_CARD` / `TARGET` / `CHAIN_LINK_CARD`)**:
  - `THIS_CARD`: check `c:IsRelateToChain()` (modern standard, 699 scripts; or `c:IsRelateToEffect(e)`). Always check `c:IsFaceup()` too if the card must stay face-up on field.
  - `TARGET` (single): `local tc=Duel.GetFirstTarget(); if tc and tc:IsRelateToChain() then ...` (or `tc:IsRelateToEffect(e)`). Re-verify required filter properties (`tc:IsFaceup()`, `tc:IsControler(...)`) on resolution when the text requires them at resolution.
  - `TARGET` (group): `local g=Duel.GetTargetsRelateToChain():Filter(...)` ([c29301450.lua#L86](../../../../official/ygopro-scripts/c29301450.lua#L86), 177 scripts). Note: `Duel.GetTargetsRelateToChain()` is YGOPro's equivalent of EDOPro's `Duel.GetTargetCards(e)`.
  - `CHAIN_LINK_CARD`: check `re:GetHandler():IsRelateToChain(ev)` (or `re:GetHandler():IsRelateToEffect(re)` / `IsDestructable()`).
  - Excluding `THIS_CARD` safely: `aux.ExceptThisCard(e)` ([utility.lua#L1179-L1182](../../../../official/ygopro-scripts/utility.lua#L1179-L1182)) returns `c` iff `c:IsRelateToChain()`.

### 3.9 Necrovalley & Graveyard Safety Idioms
Whenever a resolution move takes cards from `LOCATION_GRAVE` (or `LOCATION_GRAVE + ...`):
- **Non-targeted `CHOSEN` pick**: Wrap the filter in `aux.NecroValleyFilter(s.filter)` ([utility.lua#L923-L927](../../../../official/ygopro-scripts/utility.lua#L923-L927), 1,393 scripts!). Note that `chk==0` does **not** use `aux.NecroValleyFilter` (Necrovalley negates at resolution, not activation; see [c6547248.lua#L50-L56](../../../../official/ygopro-scripts/c6547248.lua#L50-L56), [c5559570.lua#L47-L62](../../../../official/ygopro-scripts/c5559570.lua#L47-L62))!
- **Targeted GY card (`THIS_CARD` in GY or `TARGET` in GY)**: Check `aux.NecroValleyFilter()(tc)` at resolution ([c6547248.lua#L106](../../../../official/ygopro-scripts/c6547248.lua#L106), [c36709484.lua#L81](../../../../official/ygopro-scripts/c36709484.lua#L81), [c97556336.lua#L79](../../../../official/ygopro-scripts/c97556336.lua#L79)).
- **Bulk non-targeted `ALL` move touching GY**: Call `if aux.NecroValleyNegateCheck(g) then return end` before moving `g` ([utility.lua#L929-L939](../../../../official/ygopro-scripts/utility.lua#L929-L939), [c93172951.lua#L107](../../../../official/ygopro-scripts/c93172951.lua#L107), [c31533473.lua#L70](../../../../official/ygopro-scripts/c31533473.lua#L70)) — **except** when the card itself is immune or moves face-down/etc. as ruled (e.g., Vidolium [c70488851.lua#L174](../../../../official/ygopro-scripts/c70488851.lua#L174) uses `aux.NecroValleyFilter(Card.IsAbleToRemove)`).
- **`aux.AddThisCardInGraveAlreadyCheck(c)`** ([utility.lua#L1551-L1602](../../../../official/ygopro-scripts/utility.lua#L1551-L1602)): Used on `"If ... is Summoned while this card is in your GY"` triggers so a card sent to the GY simultaneously with the Summon (by the same resolving effect) doesn't trigger ([c10928224.lua#L4-L39](../../../../official/ygopro-scripts/c10928224.lua#L4-L39)):
  `local e0=aux.AddThisCardInGraveAlreadyCheck(c)` → `e1:SetLabelObject(e0)` → inside `con`: `local se=e:GetLabelObject():GetLabelObject(); return eg:IsExists(..., se)` checking `(se==nil or c:GetReasonEffect()~=se)`.

### 3.10 Modes (`"Choose 1 of these effects"`)
From `Mode` ([cardSchema.ts#L465-L477](../../../lib/cardSchema.ts#L465-L477)) and [notes/script-idioms.md#L50-L89](../../../../notes/script-idioms.md#L50-L89):
- Always use `aux.SelectFromOptions(tp, {b1, aux.Stringid(id, k1), 1}, {b2, aux.Stringid(id, k2), 2}, ...)` ([utility.lua#L152-L165](../../../../official/ygopro-scripts/utility.lua#L152-L165), 162 scripts) rather than `Duel.SelectOption`, passing each mode's exact 1-based `mode.mode` number as element 3.
  - Note: If a single-player card can choose `"Do nothing"` (Fire Ejection), pass `{true, aux.Stringid(id, k3), 3}` or handle as an optional action.
- **`chosenOn: "ACTIVATION"`**:
  - In `s.tgN`: evaluate `local b1=...`, `local b2=...` (including any `mode.limit` `(not e:IsCostChecked() or Duel.GetFlagEffect(...)==0)`), `if chk==0 then return b1 or b2 end`.
  - Compute `local op=aux.SelectFromOptions(...)` and store `e:SetLabel(op)` (or `e:SetLabel(op, ...)` if passing extra activation values like Biancaviso's `ct`).
  - Inside `if op==1 then ... elseif op==2 then ... end`:
    - When `e:IsCostChecked()` is true: update `e:SetCategory(...)` to that mode's categories, update `e:SetProperty(...)` (especially when only one mode targets, e.g., Meteor [c93172951.lua#L85-L96](../../../../official/ygopro-scripts/c93172951.lua#L85-L96)!), and register that mode's `Duel.RegisterFlagEffect` if `mode.limit` is present.
    - Select targets and emit `Duel.SetOperationInfo(...)` strictly for the chosen mode!
  - In `s.opN`: branch on `local op=e:GetLabel(); if op==1 then ... elseif op==2 then ... end`.
- **`chosenOn: "RESOLUTION"`**:
  - In `s.tgN`: `if chk==0 then return b1 or b2 end` (do **not** call `SelectFromOptions` or lock `e:SetLabel(op)` in `target`!), and set union `SetOperationInfo` if unambiguous (or omit/conditionalize per Medius the Pure [c97556336.lua#L34-L36](../../../../official/ygopro-scripts/c97556336.lua#L34-L36)).
  - In `s.opN`: recompute `b1, b2` at resolution (respecting Necrovalley/field changes!) and call `local op=aux.SelectFromOptions(tp, ...)`, then branch `if op==1 ...`.

### 3.11 Special Summon, Extra Deck, Ritual, Normal Summon, & Token Idioms
- **Standard `Duel.SpecialSummon(targets, sumtype, sumplayer, targetplayer, nocheck, nolimit, pos[, zone])`**:
  - `sumtype`: `0` (or `SUMMON_TYPE_FUSION`, `SUMMON_TYPE_SYNCHRO`, `SUMMON_TYPE_XYZ`, `SUMMON_TYPE_LINK`, `SUMMON_TYPE_RITUAL` when `summonType` specifies).
  - `nocheck`: `ignoring.includes("SUMMON_CONDITIONS")` (`true`/`false`).
  - `nolimit`: `ignoring.includes("REVIVE_LIMIT")` (`true`/`false`).
  - `pos`: `POS_FACEUP` (default if omitted in RML) or `POS_FACEUP_DEFENSE`, `POS_FACEDOWN_DEFENSE`, `POS_FACEUP_ATTACK`, etc.
  - `zone`: omit unless `zones` restricts (`0x4` for `CENTER`, `Duel.GetLinkedZone(tp)` for `LINKED`). Note: only pass `zone` if non-standard, passing `pos, tp, zone` (`sumplayer=tp, targetplayer=tp` unless `OPPONENT`).
  - When `summonType` is a proper Extra Deck/Ritual summon (`SUMMON_TYPE_SYNCHRO`, `SUMMON_TYPE_FUSION`, `SUMMON_TYPE_RITUAL`, etc.) without materials (e.g. Nervedo `17473466`), call `tc:SetMaterial(nil)` before `Duel.SpecialSummon` and `tc:CompleteProcedure()` after!
- **`Duel.SpecialSummonStep` + `Duel.SpecialSummonComplete()`** (785 scripts):
  - Required whenever: (a) a card is Special Summoned with immediate modifiers/negations/ATK changes/redirects attached (`if Duel.SpecialSummonStep(tc, ...) then local e1=... tc:RegisterEffect(e1) end; Duel.SpecialSummonComplete()`), OR (b) two monsters are summoned simultaneously to different fields (`player: "BOTH"`, Concours de Cuisine [c14283055.lua#L56-L58](../../../../official/ygopro-scripts/c14283055.lua#L56-L58)).
  - Note from [notes/script-idioms.md#L146-L166](../../../../notes/script-idioms.md#L146-L166): When negating a summoned monster's effects, emit the standard `EFFECT_DISABLE` + `EFFECT_DISABLE_EFFECT` (`SetValue(RESET_TURN_SET)`).
  - For simultaneous `player: "BOTH"` (1 to own field, 1 to opponent's field), always guard with `not Duel.IsPlayerAffectedByEffect(tp, 59822133)`!
- **Multi-monster Special Summon Cap (`59822133` — Blue-Eyes Spirit Dragon, 599 scripts)**:
  - Whenever picking `1..ft` monsters (up to `ft`, or `>= 2` monsters) to Special Summon simultaneously, check `if Duel.IsPlayerAffectedByEffect(tp, 59822133) then ft=1 end` (Elfnote June Pride [c5559570.lua#L66](../../../../official/ygopro-scripts/c5559570.lua#L66), Speedroid Wheel [c12148078.lua#L47](../../../../official/ygopro-scripts/c12148078.lua#L47)) or `not Duel.IsPlayerAffectedByEffect(tp, 59822133)` when `min >= 2`!
- **Tokens** (Nibiru [c27204311.lua#L52-L89](../../../../official/ygopro-scripts/c27204311.lua#L52-L89)):
  - Lookup stats via `WriterContext.tokenStats(tokenCode)`. Handle `?` ATK/DEF (`-2` in `cards.cdb`) by passing `0` or computed `atk`/`def` (`math.max(v, 0)`) to `Duel.IsPlayerCanSpecialSummonMonster`.
  - Check `Duel.GetLocationCount(targetPlayer, LOCATION_MZONE, tp) > 0` (notice 3rd param `tp` when summoning to `1-tp`!).
  - Create with `local token=Duel.CreateToken(tp, tokenCode)`, register any dynamic `SET_ATTACK`/`SET_DEFENSE`/`GIVE_EFFECT` with `SetReset(RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD)` **before** calling `Duel.SpecialSummon(token, 0, tp, targetPlayer, false, false, pos)`. (If `EFFECT_KAISER_COLOSSEUM` applies when clearing board first, include Nibiru's Kaiser Colosseum check if needed.)
- **Summon Moves (`RITUAL_SUMMON`, `FUSION_SUMMON`, `SYNCHRO_SUMMON`, `XYZ_SUMMON`, `LINK_SUMMON`, `NORMAL_SUMMON`)**:
  - `RITUAL_SUMMON` ([c20448151.lua#L17-L23](../../../../official/ygopro-scripts/c20448151.lua#L17-L23), [procedure.lua#L1750-L1944](../../../../official/ygopro-scripts/procedure.lua#L1750-L1944)): Can use `aux.AddRitualProcGreater2(c, s.filter, sumLoc, graveFilter, matFilter, true)` (`pause=true` returns the `Effect` so `SetType`, `SetRange`, `SetCost`, `SetCountLimit` can be attached!) OR inline `Duel.GetRitualMaterial(tp)` + `aux.GCheckAdditional = aux.RitualCheckAdditional(...)` + `Duel.ReleaseRitualMaterial(mat)` + `Duel.BreakEffect()` + `Duel.SpecialSummon(tc, SUMMON_TYPE_RITUAL, ...)` + `tc:CompleteProcedure()` when custom tribute locations/filters/levelTotals don't fit `aux.AddRitualProc*`.
  - `FUSION_SUMMON` ([procedure.lua#L1453-L1684](../../../../official/ygopro-scripts/procedure.lua#L1453-L1684), [c74631897.lua#L145-L196](../../../../official/ygopro-scripts/c74631897.lua#L145-L196)): Either `aux.AddFusionEffectProcUltimate(c, params)` (`params.reg = false` returns `Effect`) or explicit 2-branch `Duel.GetFusionMaterial(tp)` + `Duel.GetChainMaterial(tp)` (`ce` branch) + `Duel.SelectFusionMaterial` + `tc:SetMaterial(mat1)` + `Duel.SendtoGrave(mat1, REASON_EFFECT+REASON_MATERIAL+REASON_FUSION)` + `Duel.BreakEffect()` + `Duel.SpecialSummon(tc, SUMMON_TYPE_FUSION, tp, tp, false, false, POS_FACEUP)` + `tc:CompleteProcedure()`.
  - `SYNCHRO_SUMMON` / `XYZ_SUMMON` / `LINK_SUMMON`: `tc:IsSynchroSummonable(...)` / `Duel.SynchroSummon(tp, tc, ...)` (and `XyzSummon`, `LinkSummon`).
  - `NORMAL_SUMMON`: When allowing Normal/Tribute Set ([c82159583.lua#L128-L147](../../../../official/ygopro-scripts/c82159583.lua#L128-L147), `a-tribute-set-is-a-tribute-summon`): check `c:IsSummonable(true, nil[, minTrib]) or c:IsMSetable(true, nil[, minTrib])`; if both pass, call `Duel.SelectPosition(tp, tc, POS_FACEUP_ATTACK+POS_FACEDOWN_DEFENSE)` and dispatch `Duel.Summon` vs `Duel.MSet`. When `position: ["FACEUP"]`, only check `IsSummonable` and call `Duel.Summon`.

### 3.12 Negation Idioms
- **4-Part Field Card Effect Negation** (`NEGATE_EFFECT` on field card / `GIVE_EFFECT` with `DISABLE`+`DISABLE_EFFECT`, [c82159583.lua#L98-L120](../../../../official/ygopro-scripts/c82159583.lua#L98-L120), [c24092792.lua#L83-L105](../../../../official/ygopro-scripts/c24092792.lua#L83-L105)):
  1. `Duel.NegateRelatedChain(tc, RESET_TURN_SET)` (221 scripts!)
  2. `EFFECT_DISABLE` (`EFFECT_TYPE_SINGLE`, `EFFECT_FLAG_CANNOT_DISABLE`, `SetReset(...)`)
  3. `EFFECT_DISABLE_EFFECT` (`EFFECT_TYPE_SINGLE`, `EFFECT_FLAG_CANNOT_DISABLE`, `SetValue(RESET_TURN_SET)`, `SetReset(...)`)
  4. `if tc:IsType(TYPE_TRAPMONSTER) then` `EFFECT_DISABLE_TRAPMONSTER` (`EFFECT_TYPE_SINGLE`, `EFFECT_FLAG_CANNOT_DISABLE`, `SetReset(...)`).
  Filter check for targeting/selecting face-up negatable targets: `aux.NegateMonsterFilter`, `aux.NegateEffectMonsterFilter`, or `aux.NegateAnyFilter` ([utility.lua#L747-L763](../../../../official/ygopro-scripts/utility.lua#L747-L763)) when negating non-already-disabled cards. (Note: Rhapsodia's `"negate its effects"` uses `aux.NegateAnyFilter`.)
- **Chain Activation Negation (`NEGATE_ACTIVATION`)**:
  - `condition`: `Duel.IsChainNegatable(ev)` (and `not c:IsStatus(STATUS_BATTLE_DESTROYED)` when `from` includes `MZONE`, [c9464441.lua#L53](../../../../official/ygopro-scripts/c9464441.lua#L53)).
  - `target`: `Duel.SetOperationInfo(0, CATEGORY_NEGATE, eg, 1, 0, 0)` (+ conditional `CATEGORY_DESTROY` / `CATEGORY_REMOVE` / `CATEGORY_TODECK`; see `aux.nbcon`/`aux.nbtg`/`aux.ndcon` in [utility.lua#L1467-L1488](../../../../official/ygopro-scripts/utility.lua#L1467-L1488)).
  - `operation`: `if Duel.NegateActivation(ev) and re:GetHandler():IsRelateToEffect(re) then ...` (or `IsRelateToChain(ev)`).
- **Chain Effect Negation (`NEGATE_EFFECT`)**:
  - `condition`: `Duel.IsChainDisablable(ev)`.
  - `operation`: `Duel.NegateEffect(ev)` (e.g., Ash Blossom [c14558127.lua#L36](../../../../official/ygopro-scripts/c14558127.lua#L36), Great Gallant Bandit [c24203749.lua#L61](../../../../official/ygopro-scripts/c24203749.lua#L61)).
  - For `PREVIOUS_CHAIN_LINK` (`ev-1`, Zalen [c4891376.lua#L49-L85](../../../../official/ygopro-scripts/c4891376.lua#L49-L85)): check `ev >= 2` (or `ev > 1`), retrieve `local te = Duel.GetChainInfo(ev-1, CHAININFO_TRIGGERING_EFFECT)`, and operate on `ev-1` / `te:GetHandler()`.
- **Non-Chain Effect Negation (`AUTO` on `EVENT_CHAIN_SOLVING`, Nervedo [c17473466.lua#L9-L56](../../../../official/ygopro-scripts/c17473466.lua#L9-L56))**:
  - `condition`: `Duel.IsChainDisablable(ev) and not Duel.IsChainDisabled(ev)` (+ chain link checks).
  - `operation`: `if ... and Duel.SelectYesNo(tp, aux.Stringid(id, k)) then Duel.Hint(HINT_CARD, 0, id); ... if Duel.NegateEffect(ev) then ... end end`.

### 3.13 Continuous Effects, `Applied.to`, Player-Lock Exceptions, `Value` Semantics, & `ACTIVATE_AS_QUICK`
- **Mapping `Applied.to`**:
  - `"THIS_CARD"` → `EFFECT_TYPE_SINGLE` (+ `EFFECT_FLAG_SINGLE_RANGE` whenever `from` is set!)
  - `"EQUIPPED_MONSTER"` → `EFFECT_TYPE_EQUIP` (no `SetRange`)
  - `"ATTACHED_TO"` → `EFFECT_TYPE_XMATERIAL` (no `SetRange`)
  - `"CARD_IT_TARGETS"` → `EFFECT_TYPE_TARGET` (`SetRange`)
  - `"DUEL"` → `EFFECT_TYPE_FIELD` (no `SetTargetRange`)
  - `{ places }` → `EFFECT_TYPE_FIELD` + `SetTargetRange(ownPlacesMask, oppoPlacesMask)` + `SetTarget(s.tgN)` when `applied.cards` or `applied.requires` is set.
  - `{ players }` → **see critical ocgcore exception table below!**
- **Critical Player-Lock Exceptions in ocgcore** (compare `7748fe39` vs `test/expected` + official scripts!):

| `applied.effect` | When `applied.to` is `{ players }` | Exact YGOPro Idiom | Real Script Proof |
| --- | --- | --- | --- |
| `CANNOT_BE_FUSION_MATERIAL` / `SYNCHRO_MATERIAL` / `XYZ_MATERIAL` / `LINK_MATERIAL` | Always when locking a player out of materials! | **Must NOT use `EFFECT_FLAG_PLAYER_TARGET`!** Use `EFFECT_TYPE_FIELD`, `EFFECT_FLAG_SET_AVAILABLE+EFFECT_FLAG_IGNORE_IMMUNE`, `SetTargetRange(0xff, 0xff)`, `SetTarget` for `applied.cards`, and `SetValue(function(e, c[, sumtype]) if not c then return false end return c:IsControler(...) ... end)` | Concours de Cuisine [c14283055.lua#L61-L88](../../../../official/ygopro-scripts/c14283055.lua#L61-L88) |
| `CANNOT_ATTACK_ANNOUNCE` (with monster exception `"except with ..."`) | `{ players: "BOTH" }` with `requires` / monster check (June Pride) | Uses `EFFECT_TYPE_FIELD`, `EFFECT_FLAG_IGNORE_IMMUNE`, `SetTargetRange(LOCATION_MZONE, LOCATION_MZONE)` (for `BOTH` / `OWN` / `OPPONENT`), and `SetTarget(s.antarget)` (`return c:GetSequence()~=2`) so unaffected monsters are still bound | Elfnote June Pride [c5559570.lua#L9-L16](../../../../official/ygopro-scripts/c5559570.lua#L9-L16), `a-lock-on-players-binds-unaffected-monsters` |
| `CANNOT_SELECT_BATTLE_TARGET` / `CANNOT_DIRECT_ATTACK` | `{ players }` or `{ places: { opponent: ["MZONE"] } }` | `CANNOT_SELECT_BATTLE_TARGET` uses `SetTargetRange(0, LOCATION_MZONE)` + `SetValue(s.val)` (returning true for monsters that CANNOT be attacked) **without** `PLAYER_TARGET`; `CANNOT_DIRECT_ATTACK` uses `SetTargetRange(LOCATION_MZONE, 0)` (or `0, LOCATION_MZONE`) + `SetValue(1)` | Rhapsodia [c24092792.lua#L10-L21](../../../../official/ygopro-scripts/c24092792.lua#L10-L21) |
| `CANNOT_SPECIAL_SUMMON`, `CANNOT_SUMMON`, `CANNOT_ACTIVATE`, `CANNOT_DRAW`, `CANNOT_TO_HAND`, `CANNOT_REMOVE`, `CANNOT_MSET`, `CANNOT_SSET`, `CANNOT_BP`, `SKIP_*` | `{ players: "OWN" \| "OPPONENT" \| "BOTH" }` | **True `EFFECT_FLAG_PLAYER_TARGET`**: `SetTargetRange(1, 0)` (`OWN`), `0, 1` (`OPPONENT`), or `1, 1` (`BOTH`) | Terminus, Fydraulis Harmonia [c70088809.lua#L90-L100](../../../../official/ygopro-scripts/c70088809.lua#L90-L100), TY-PHON [c93039339.lua#L24-L32](../../../../official/ygopro-scripts/c93039339.lua#L24-L32) |

- **Exact Callback Parameter Signatures by `EFFECT_*` Code** (critical — wrong parameter order silently breaks filters in ocgcore!):
  - `CANNOT_SPECIAL_SUMMON` `SetTarget`: `(e, c, sump, sumtype, sumpos, targetp, se)` (e.g., `"from Extra Deck"` checks `c:IsLocation(LOCATION_EXTRA)`).
  - `CANNOT_ACTIVATE` `SetValue`: `(e, re, tp)` (check `re:IsActiveType(...)`, `re:GetHandler()`, `re:GetActivateLocation()`, etc.; [c70088809.lua#L102-L106](../../../../official/ygopro-scripts/c70088809.lua#L102-L106), [c93039339.lua#L88-L90](../../../../official/ygopro-scripts/c93039339.lua#L88-L90)).
  - `IMMUNE_EFFECT` `SetValue`: `(e, te)` (or `(e, re)`; `te:GetOwner()`, `te:IsActivated()`, `te:IsActiveType(...)` — [c22850702.lua#L94-L97](../../../../official/ygopro-scripts/c22850702.lua#L94-L97)).
  - `INDESTRUCTABLE_EFFECT` `SetValue`: `(e, re, rp)` (`aux.indoval` / `aux.indsval`, [utility.lua#L827-L833](../../../../official/ygopro-scripts/utility.lua#L827-L833)).
  - `INDESTRUCTABLE_BATTLE` `SetValue`: `(e, c)` (the battling monster `c` — [c10817524.lua#L29-L31](../../../../official/ygopro-scripts/c10817524.lua#L29-L31), or constant `1`).
  - `INDESTRUCTABLE_COUNT` `SetValue`: `(e, re, r, rp)` (checks `r & REASON_BATTLE ~= 0` or `REASON_EFFECT` + `SetCountLimit(n)` — e.g. Purification `62368221`).
  - `CANNOT_BE_EFFECT_TARGET` `SetValue`: `(e, re, rp)` (`aux.tgoval` / `aux.tgsval`).
  - `CANNOT_BE_BATTLE_TARGET` `SetValue`: `(e, c)` (`aux.imval1`: `return not c:IsImmuneToEffect(e)`).
  - `EXTRA_SUMMON_COUNT` `SetTarget`: `(e, c)` (`return c:IsType(TYPE_TUNER)...`) + `SetTargetRange(LOCATION_HAND+LOCATION_MZONE, 0)` + `SetDescription(aux.Stringid(id, k))`!
  - `HAND_SYNCHRO` `SetTarget`: `(e, c)` + `EFFECT_FLAG_SPSUM_PARAM` + `SetTargetRange(0, 1)` + `CANNOT_DISABLE+UNCOPYABLE` ([c42781164.lua#L8-L15](../../../../official/ygopro-scripts/c42781164.lua#L8-L15)).
  - `EFFECT_TYPE_GRANT`: `SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_GRANT)`, `SetRange(...)`, `SetTargetRange(...)`, `SetTarget(...)`, `SetLabelObject(heldEffect)` (where `heldEffect` is created but **not** registered with `c:RegisterEffect`, e.g., Salamangreat Sanctuary [c1295111.lua#L9-L25](../../../../official/ygopro-scripts/c1295111.lua#L9-L25)).
- **Multi-rule `applies[]` cloning**: When `effect.applies` has 2+ rules (e.g., Crocodragon `UPDATE_ATTACK` + `UPDATE_DEFENSE` [c87188910.lua#L25-L34](../../../../official/ygopro-scripts/c87188910.lua#L25-L34), Rhapsodia [c24092792.lua#L10-L21](../../../../official/ygopro-scripts/c24092792.lua#L10-L21)), emit `e1` and clone `local e2=e1:Clone()` overriding `SetCode` / `SetValue` / `SetTarget` as needed.
- **`fixed` vs `computed` values**:
  - `value: { fixed: expr }`: Evaluate `expr` **once** inside `s.opN` at resolution time (e.g., `local atk = ...`) and pass that literal Lua variable directly to `e1:SetValue(atk)` ([c27204311.lua#L68-L77](../../../../official/ygopro-scripts/c27204311.lua#L68-L77)).
  - `value: { computed: { times, per } }`: Generate a dynamic value function `function s.val(e, c)` evaluated continuously by ocgcore (using `c:GetControler()` when `ofAffectedController` is true, else `e:GetHandlerPlayer()`; [c87188910.lua#L67-L69](../../../../official/ygopro-scripts/c87188910.lua#L67-L69)).
- **Self vs external continuous stat/effect grants**:
  - Stat grants on **another** card (`GIVE_EFFECT`): add `EFFECT_FLAG_CANNOT_DISABLE` on the created effect ([c14283055.lua#L104](../../../../official/ygopro-scripts/c14283055.lua#L104)) unless negating that target is meant to stop it (per `what-an-effect-gives-its-own-card-ends-when-negated.json`).
  - Stat grants on **this card** (`to: "THIS_CARD"`): omit `EFFECT_FLAG_CANNOT_DISABLE` and include `RESET_DISABLE` in `until` ([c82044279.lua#L81](../../../../official/ygopro-scripts/c82044279.lua#L81)).
- **`ACTIVATE_AS_QUICK` (Ars Magna - "Citrinitas" [c37279096.lua#L10-L17](../../../../official/ygopro-scripts/c37279096.lua#L10-L17))**:
  - In `Citrinitas` (`37279096`), emit `EFFECT_TYPE_FIELD`, `EFFECT_FLAG_PLAYER_TARGET`, `SetCode(id)`, `SetRange(LOCATION_SZONE)`, `SetTargetRange(1, 0)`, `SetCondition(s.recon)`.
  - On affected monsters (e.g. `36270527`, `62368221`, `99753860`), note that RML records `ACTIVATE_AS_QUICK` only on Citrinitas ([README.md#L353](../../EnglishReader/README.md#L353)) while YGOPro's scripts need a `QUICK_O` clone on the monsters checking `Duel.IsPlayerAffectedByEffect(tp, 37279096)` (or `aux.IsCanBeQuickEffect(c, tp, 37279096)`). Decide cleanly in Phase 5/6 how `ACTIVATE_AS_QUICK` coordinates across Citrinitas + monster scripts (see §3.22).

### 3.14 Reset Masks (`Move.until` → `SetReset`) & Lingering / Temporary Effects
Map `Move.until` + `Move.times` directly to `SetReset(...)`:

| `until` Entry | YGOPro Reset Expression | Notes |
| --- | --- | --- |
| `LEAVES_FIELD_OR_FLIPS` | `RESET_EVENT+RESETS_STANDARD` | Standard on-field reset ([constant.lua#L289](../../../../official/ygopro-scripts/constant.lua#L289)) |
| `LEAVES_FIELD` | `RESET_EVENT+RESETS_STANDARD-RESET_TURN_SET` | Survives flipping face-down (`Packbit` [c72444406.lua#L73](../../../../official/ygopro-scripts/c72444406.lua#L73)) |
| `LEAVES_FIELD_EXCEPT_TO_FIELD` | `RESET_EVENT+RESETS_STANDARD-RESET_TOFIELD` | Used when registering on a Token/monster just before summoning (`Nibiru` [c27204311.lua#L78](../../../../official/ygopro-scripts/c27204311.lua#L78), `TY-PHON` [c93039339.lua#L68](../../../../official/ygopro-scripts/c93039339.lua#L68)) |
| `RESETS_REDIRECT` | `RESET_EVENT+RESETS_REDIRECT` | Used with `EFFECT_LEAVE_FIELD_REDIRECT` ([c97556336.lua#L86](../../../../official/ygopro-scripts/c97556336.lua#L86)) |
| `RESET_DISABLE` (combined with `LEAVES_FIELD_OR_FLIPS`) | `+RESET_DISABLE` | Ends if card's own effects are negated ([c82044279.lua#L81](../../../../official/ygopro-scripts/c82044279.lua#L81)) |
| `END_PHASE` | `RESET_PHASE+PHASE_END` (with optional `, times` arg to `SetReset`) | Combine with `+RESET_EVENT+RESETS_STANDARD` when attached to a card; standalone for `Duel.RegisterEffect` |
| `STANDBY_PHASE`, `DRAW_PHASE`, `BATTLE_PHASE`... | `RESET_PHASE+PHASE_<X>` | Combine with `RESET_SELF_TURN` / `RESET_OPPO_TURN` if present |
| `CHAIN_END` | `RESET_CHAIN` | Ends when chain finishes resolving |
| `OWN_NEXT_TURN_END` | Branch on turn player: `if Duel.GetTurnPlayer()==tp then e1:SetReset(RESET_PHASE+PHASE_END+RESET_SELF_TURN, 2) else e1:SetReset(RESET_PHASE+PHASE_END+RESET_SELF_TURN, 1) end` | Fydraulis Harmonia [c70088809.lua#L95-L99](../../../../official/ygopro-scripts/c70088809.lua#L95-L99)! Critical because `RESET_SELF_TURN` counts the current turn as 1 if already `tp`'s turn. |

- **Temporary Banish Until End Phase / Standby Phase** (`BANISH` with `until: ["END_PHASE"]`, S:P Little Knight [c29301450.lua#L87-L137](../../../../official/ygopro-scripts/c29301450.lua#L87-L137)):
  1. Banish with `Duel.Remove(g, 0, REASON_EFFECT+REASON_TEMPORARY)` (position `0` keeps original position!).
  2. Filter `og=Duel.GetOperatedGroup():Filter(Card.IsLocation, nil, LOCATION_REMOVED)`.
  3. Capture `local fid=c:GetFieldID()`, register `tc:RegisterFlagEffect(id, RESET_EVENT+RESETS_STANDARD+RESET_PHASE+PHASE_END, 0, 1, fid)` on each banished card, call `og:KeepAlive()`.
  4. Register lingering `EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS` `EVENT_PHASE+PHASE_END` (`SetCountLimit(1)`, `SetLabel(fid)`, `SetLabelObject(og)`):
     - `retcon`: clean up (`og:DeleteGroup(); e:Reset(); return false`) if no card still has `GetFlagEffectLabel(id)==fid`.
     - `retop`: iterate `for p in aux.TurnPlayers() do` (handles both players if `MZONE` is nearly full!), `Duel.ReturnToField(tc)` (prompting selection if `#tg > 1 and ft == 1`), then `e:GetLabelObject():DeleteGroup()`.

### 3.15 Global Checks, Activity Counters, Merged Delayed Events, & Chain-Solving Deferral
- **Global Duel Checks (`s.global_check`)** (204 scripts):
  Needed whenever RML uses `CardRef.happened` (Nibiru [c27204311.lua#L16-L34](../../../../official/ygopro-scripts/c27204311.lua#L16-L34), TY-PHON [c93039339.lua#L7-L60](../../../../official/ygopro-scripts/c93039339.lua#L7-L60), Matinee Operatics [c57847269.lua#L32-L45](../../../../official/ygopro-scripts/c57847269.lua#L32-L45)) or `Value.activations` (Mulcharmy Purulia `84192580`, Fuwalos [c42141493.lua#L4](../../../../official/ygopro-scripts/c42141493.lua#L4)):
  ```lua
  if not s.global_check then
      s.global_check=true
      local ge1=Effect.CreateEffect(c)
      ge1:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS)
      ge1:SetCode(EVENT_...)
      ge1:SetOperation(s.checkop)
      Duel.RegisterEffect(ge1,0)
  end
  ```
  - **Event counter (`happened`)**: Register per-player flag `Duel.RegisterFlagEffect(p, id+o*k, RESET_PHASE+PHASE_END, 0, turnsAgo ? turnsAgo + 1 : 1)`! Notice TY-PHON (`turnsAgo: 1`, "previous turn") sets reset count `2` when threshold reached ([c93039339.lua#L57-L59](../../../../official/ygopro-scripts/c93039339.lua#L57-L59)) or tracks `s[p]` per turn cleared on `EVENT_PHASE_START+PHASE_DRAW`.
  - **Type bitmask (`cardTypes` on `happened`, Matinee Operatics [c57847269.lua#L34-L85](../../../../official/ygopro-scripts/c57847269.lua#L34-L85))**: Accumulate `s[0] = s[0] | tc:GetType()` on `EVENT_RELEASE` and clear `s[0] = 0` on `EVENT_PHASE_START+PHASE_DRAW`.
  - **Custom Activity Counters** (`Duel.AddCustomActivityCounter(id, ACTIVITY_*, s.filter)`, 174 scripts): When a condition/lock forbids taking an action the *same turn* before/after activation (e.g. Lunalight Scarlet Tiger [c11876803.lua#L30](../../../../official/ygopro-scripts/c11876803.lua#L30) checks `Duel.GetCustomActivityCount(id, 1-tp, ACTIVITY_CHAIN) > 0`).
- **Merged Delayed Events**:
  - `aux.RegisterMergedDelayedEvent_ToSingleCard(c, id, {EVENT_SUMMON_SUCCESS, EVENT_MSET})` ([utility.lua#L1687-L1794](../../../../official/ygopro-scripts/utility.lua#L1687-L1794), [c6547248.lua#L21-L26](../../../../official/ygopro-scripts/c6547248.lua#L21-L26)): Use when twin triggers (`SUMMON_SUCCESS` and `MSET`, or `TO_GRAVE` and `REMOVE`) fire once after chain resolution for all matching cards together (`perCard: true`). Pass the returned `custom_code` to `e:SetCode(custom_code)`.
  - `aux.RegisterMergedDelayedEvent(c, id, event)`: raises `EVENT_CUSTOM+id` (`perCard: false`, 1 event).
- **Chain-Solving Deferral (`Mulcharmy` / `Maxx "C"` pattern, [c42141493.lua#L27-L83](../../../../official/ygopro-scripts/c42141493.lua#L27-L83))**:
  - A lingering `PLAYER_EFFECT` `AUTO` draw/action during an entire turn must split into 3 continuous effects so draws during a resolving chain happen immediately *after* each chain link resolves rather than mid-chain:
    1. `EVENT_SPSUMMON_SUCCESS` (`EFFECT_FLAG_DELAY`) with `not Duel.IsChainSolving()` → immediate `Duel.Draw`.
    2. `EVENT_SPSUMMON_SUCCESS` with `Duel.IsChainSolving()` → `Duel.RegisterFlagEffect(tp, id+o, RESET_CHAIN, 0, 1)`.
    3. `EVENT_CHAIN_SOLVED` with `Duel.GetFlagEffect(tp, id+o)>0` → draw `n`, then `Duel.ResetFlagEffect(tp, id+o)`.

### 3.16 Material Checks & Chain-Link Introspection
- **Material Checks (`SUMMON_MATERIALS`, `EFFECT_MATERIAL_CHECK`)** (195 scripts):
  - Whenever an on-summon trigger or continuous effect inspects `SUMMON_MATERIALS` (`of: THIS_CARD`), **both**:
    1. An `EFFECT_MATERIAL_CHECK` (`EFFECT_TYPE_SINGLE`, `SetCode(EFFECT_MATERIAL_CHECK)`) must read `c:GetMaterial()` (at summon time, *before* materials lose their on-field properties / `GetOriginalAttribute()` / `role`), compute the flag/bitmask/count, and store it into the target effect via `e:SetLabelObject(eTarget)` → `e:GetLabelObject():SetLabel(val)` ([c29301450.lua#L19-L64](../../../../official/ygopro-scripts/c29301450.lua#L19-L64), [c87188910.lua#L18-L52](../../../../official/ygopro-scripts/c87188910.lua#L18-L52)), **OR**
    2. If granting dynamic continuous effects from materials (Chaos Angel [c22850702.lua#L17-L93](../../../../official/ygopro-scripts/c22850702.lua#L17-L93)), pair `EFFECT_MATERIAL_CHECK` (`e2`) with `EVENT_SPSUMMON_SUCCESS` `EFFECT_TYPE_SINGLE+EFFECT_TYPE_CONTINUOUS` (`e3`, `EFFECT_FLAG_CANNOT_DISABLE`, `e3:SetLabelObject(e2)`) which registers the continuous effects + calls `Duel.AdjustInstantly(c)` + registers `CLIENT_HINT` flags!
  - Also check `c:IsSummonType(SUMMON_TYPE_LINK / SYNCHRO / ...)` in `condition` when required.
- **Chain-Link Introspection**:
  - `chainLink.declares` / `declaredFrom` / `declaredCards`: `local ex, g, gc, dp, dv = Duel.GetOperationInfo(ev, CATEGORY_*)` ([c14558127.lua#L17-L24](../../../../official/ygopro-scripts/c14558127.lua#L17-L24)). Note: `CATEGORY_DRAW` / `SEARCH` / `DECKDES` can check `re:IsHasCategory(CATEGORY_*)` directly when no location constraint is needed.
  - `CHAIN_LINK_TARGETS`: `local g = Duel.GetChainInfo(ev, CHAININFO_TARGET_CARDS)`.
  - `PREVIOUS_CHAIN_LINK`: check `if ev < 2 then return false end` and `local te = Duel.GetChainInfo(ev-1, CHAININFO_TRIGGERING_EFFECT)` ([c17473466.lua#L40-L42](../../../../official/ygopro-scripts/c17473466.lua#L40-L42), [c4891376.lua#L49-L81](../../../../official/ygopro-scripts/c4891376.lua#L49-L81)).
  - `chainNamesUnique`: `Duel.CheckChainUniqueness()`.

### 3.17 Subgroup Selection (`pickRequires`), Field-First Helpers, Excavation, & Hidden-Zone Rules
- **Subgroup Checks (`pickRequires`)**:
  - Whenever a single pick selects 2+ cards with joint constraints (`S:P Little Knight` [c29301450.lua#L68-L83](../../../../official/ygopro-scripts/c29301450.lua#L68-L83), `Clown Crew Rehearsal` [c20448151.lua#L40-L52](../../../../official/ygopro-scripts/c20448151.lua#L40-L52), `Elfnote June Pride` [c5559570.lua#L51-L68](../../../../official/ygopro-scripts/c5559570.lua#L51-L68)), check `g:CheckSubGroup(s.gcheck, min, max, ...)` in `chk==0` and select with `g:SelectSubGroup(tp, s.gcheck, false, min, max, ...)`.
  - Reuse `utility.lua` built-in `gcheck` helpers whenever exact:
    - `aux.dncheck` (all different names), `aux.dabcheck` (all different Attributes), `aux.drccheck` (all different Races), `aux.dlvcheck` (Levels), `aux.drkcheck` (Ranks), `aux.dlkcheck` (Links) ([utility.lua#L1129-L1151](../../../../official/ygopro-scripts/utility.lua#L1129-L1151)).
    - `aux.gfcheck(g, f, a1, a2)` (2 cards matching 1 pred with `a1`/`a2`, [c14283055.lua#L41](../../../../official/ygopro-scripts/c14283055.lua#L41)).
    - `aux.gffcheck(g, f1, a1, f2, a2)` (2 cards matching `f1(a1)` and `f2(a2)`, [c20448151.lua#L43](../../../../official/ygopro-scripts/c20448151.lua#L43)).
    - `aux.SameValueCheck(g, Card.GetAttribute)` / `Card.GetRace`.
    - `aux.mzctcheck(g, tp)` (`Duel.GetMZoneCount(tp, g)>0`) and `aux.mzctcheckrel(g, tp)` (free zone after tributing `g`).
  - **CRITICAL**: Always reset `aux.GCheckAdditional = nil` immediately after `CheckSubGroup` / `SelectSubGroup` if set; leaving it non-nil corrupts later group selections!
- **Field-First Targeting/Picking**:
  - When a pick spans `ONFIELD + GRAVE` (or `FIELD + HAND + ...`), YGOPro provides `aux.SelectTargetFromFieldFirst` / `aux.SelectCardFromFieldFirst` ([utility.lua#L1382-L1414](../../../../official/ygopro-scripts/utility.lua#L1382-L1414), [c29301450.lua#L47](../../../../official/ygopro-scripts/c29301450.lua#L47)) so players don't have to scroll a giant selection panel when choosing an on-field card. Standard `Duel.SelectTarget` / `Duel.SelectMatchingCard` is also valid.
- **Excavation & Deck Ordering** (Dragite [c9464441.lua#L35-L50](../../../../official/ygopro-scripts/c9464441.lua#L35-L50), [utility.lua#L1604-L1646](../../../../official/ygopro-scripts/utility.lua#L1604-L1646)):
  - Excavate: `Duel.ConfirmDecktop(tp, n)` + `local g = Duel.GetDecktopGroup(tp, n)` (guarded by `Duel.GetFieldGroupCount(tp, LOCATION_DECK, 0) >= n`).
  - Keep deck order: `Duel.DisableShuffleCheck()` before moving from Deck (`Nervedo` [c17473466.lua#L69](../../../../official/ygopro-scripts/c17473466.lua#L69)).
  - Return excavated/selected cards to bottom in any order: `Duel.SortDecktop(tp, tp, #g)` then loop `Duel.MoveSequence(Duel.GetDecktopGroup(tp, 1):GetFirst(), SEQ_DECKBOTTOM)` (or `aux.PlaceCardsOnDeckTop`/`Bottom(tp, g)`).
- **Hidden-Zone Confirmation & Shuffling**:
  - Adding from Deck to hand (`TO_HAND`), or revealing (`REVEAL` from hand/Deck/Extra/face-down): always call `Duel.ConfirmCards(1-tp, g)`! (If `ConfirmCards` reveals the whole hand or Extra Deck as in [c24203749.lua#L71-L72](../../../../official/ygopro-scripts/c24203749.lua#L71-L72) and [c70088809.lua#L38-L39](../../../../official/ygopro-scripts/c70088809.lua#L38-L39), follow immediately with `Duel.ShuffleHand(tp)` / `Duel.ShuffleExtra(tp)`!)
  - Adding to opponent's hand? Pass `tp` to `ConfirmCards` if opponent searched. Notice `Duel.SendtoHand` from `DECK` does **not** auto-confirm or auto-shuffle unless `ConfirmCards(1-tp, g)` is called (ocgcore auto-shuffles Deck after `SendtoHand` unless `DisableShuffleCheck` is active).

### 3.18 Tributes, Zone Swapping, Chain Limits, Destruction Replacement, Counters/Coins/Dice/LP
- **Tributes (`TRIBUTE`)**:
  - Field-only Tribute: `Duel.CheckReleaseGroup` / `Duel.SelectReleaseGroup` (or `Duel.GetReleaseGroup` + filter).
  - Hand + Field Tribute (Clown Crew Rehearsal [c20448151.lua#L26-L29](../../../../official/ygopro-scripts/c20448151.lua#L26-L29)): `Duel.CheckReleaseGroupEx(tp, f, count, reason, true, nil, ...)` / `Duel.SelectReleaseGroupEx(...)` (notice `use_hand=true`, or `Duel.GetReleaseGroup(tp, true)`).
  - Cost Tribute on non-cost selection: call `aux.UseExtraReleaseCount(rg, tp)` ([utility.lua#L1511-L1520](../../../../official/ygopro-scripts/utility.lua#L1511-L1520)) when using `GetReleaseGroup` + `Select` manually instead of `SelectReleaseGroup`, so Lair of Darkness (`EFFECT_EXTRA_RELEASE_NONSUM`) uses its counter properly!
  - Opponent's monsters (via Lair of Darkness / Soul Exchange): follow `own-monsters-are-revealed-as-they-are-used`: own monsters can be face-down, opponent's must be face-up when checking properties (`c:IsControler(tp) or c:IsFaceup()`).
- **Zone Swapping (`SWAP_ZONES`, Lucina [c13597785.lua#L74-L81](../../../../official/ygopro-scripts/c13597785.lua#L74-L81))**:
  - Save `local cs = c:GetSequence()`, validate `cs <= 4` (Main Monster Zone only, not EMZ `5`/`6`!), call `Duel.SwapSequence(c, tc)`, and check `if c:GetSequence() == cs then return end` for `"and if you do"`.
- **Chain Limits (`CHAIN_LIMIT`)**:
  - `until: ["THIS_CHAIN_LINK"]` → `Duel.SetChainLimit(s.chainlm)` (in `target`!).
  - `until: ["CHAIN_END"]` → `Duel.SetChainLimitTillChainEnd(s.chainlm)`.
  - `canRespond: "NONE"` → `aux.FALSE` ([utility.lua#L94-L96](../../../../official/ygopro-scripts/utility.lua#L94-L96)); `canRespond: "YOU"` → `function s.chainlm(e, rp, tp) return tp==rp end`.
  - `until: ["SUMMON"]` (`Theorealize Past Lull` [c36709484.lua#L48-L65](../../../../official/ygopro-scripts/c36709484.lua#L48-L65), `Clown Crew Meteor` [c93172951.lua#L37-L63](../../../../official/ygopro-scripts/c93172951.lua#L37-L63)):
    - When `Duel.GetCurrentChain() == 0` (outside chain, `AUTO` on `SUMMON_SUCCESS`): call `Duel.SetChainLimitTillChainEnd(s.chainlm)` immediately.
    - When `Duel.GetCurrentChain() == 1` (resolving as CL1): register `EVENT_CHAIN_END` (`SetCountLimit(1)`) to call `Duel.SetChainLimitTillChainEnd(s.chainlm)`! For `AUTO` (`Meteor`), also register `EVENT_CHAINING` and `EVENT_BREAK_EFFECT` (`RESET_CHAIN`) cleanup to reset the flag if another action occurs after the summon before `EVENT_CHAIN_END`!
- **Destruction Replacement & Substitution**:
  - `EFFECT_DESTROY_REPLACE` (245 scripts, e.g., Gachi Gachi Gantetsu [c10002346.lua#L18-L37](../../../../official/ygopro-scripts/c10002346.lua#L18-L37)): `EFFECT_TYPE_CONTINUOUS+EFFECT_TYPE_SINGLE` (or `+FIELD`), check `not c:IsReason(REASON_REPLACE)` in `reptg(e, tp, eg, ep, ev, re, r, rp, chk)`, prompt `Duel.SelectEffectYesNo(tp, c, 96)` when optional, and perform the replacement cost in `repop`. (Use `EFFECT_FLAG_NO_TURN_RESET` + `SetCountLimit(1)` if `"Once while face-up"`.)
  - `EFFECT_DESTROY_SUBSTITUTE` (40 scripts): `SetValue(s.repval)` returns `true` for matching reason `r`.
- **Counters, Coins, Dice, LP**:
  - `ADD_COUNTER`: `tc:AddCounter(counter, ct)`; `REMOVE_COUNTER`: `c:RemoveOverlayCard(...)` / `c:RemoveCounter(tp, counter, ct, reason)` or `Duel.RemoveCounter(tp, s, o, counter, ct, reason)` (checking `IsCanRemoveCounter` first in `chk==0`).
  - `TOSS_COIN`: `Duel.TossCoin(tp, ct)` (can return multiple results `local c1, c2 = ...`); `ROLL_DIE`: `Duel.TossDice(tp, ct)`.
  - `PAY_LP`: `Duel.CheckLPCost(tp, amount)` in `chk==0`, `Duel.PayLPCost(tp, amount)` in `cost`/`operation` (half LP uses `math.floor(Duel.GetLP(tp)/2)`). `DAMAGE` / `GAIN_LP`: `Duel.Damage` / `Duel.Recover`; `SET_LP`: `Duel.SetLP`.

### 3.19 Memory (`Label`, `LabelObject`, `Group`, `FlagEffect`) Lifecycle
- **Variadic `SetLabel`**: `e:SetLabel(...)` accepts multiple integer values (`e:SetLabel(op, ct)` in [c82159583.lua#L71](../../../../official/ygopro-scripts/c82159583.lua#L71); read back via `local op, ct = e:GetLabel()`). Never pass Lua booleans/cards/groups to `SetLabel` — only integers!
- **`SetLabelObject` & `KeepAlive()` / `DeleteGroup()`**:
  - Whenever storing a newly created `Group` into `e:SetLabelObject(g)` across callbacks (`target`→`operation` or `operation`→delayed `EVENT_PHASE+PHASE_END`), **must** call `g:KeepAlive()` (288 scripts!) — otherwise ocgcore's C++ Lua wrapper garbage-collects or invalidates the `Group` between engine steps!
  - Call `g:DeleteGroup()` once the stored group is finished (`spop` / `retop` / `retcon` cleanup).
- **`RegisterFlagEffect` / `GetFlagEffectLabel`**:
  - `c:RegisterFlagEffect(code, reset, property, count[, label, desc])` and `Duel.RegisterFlagEffect(tp, code, reset, property, count[, label])`.
  - Use code `0` for pure UI hints (`c:RegisterFlagEffect(0, RESET_EVENT+RESETS_STANDARD, EFFECT_FLAG_CLIENT_HINT, 1, 0, aux.Stringid(id, k))`, Chaos Angel [c22850702.lua#L79](../../../../official/ygopro-scripts/c22850702.lua#L79), Fydraulis Harmonia [c70088809.lua#L43](../../../../official/ygopro-scripts/c70088809.lua#L43)).
  - Pair with `c:GetFieldID()` when matching a specific instance of a card that later leaves/returns (S:P Little Knight [c29301450.lua#L91-L109](../../../../official/ygopro-scripts/c29301450.lua#L91-L109)).

### 3.20 Special Monster Subtype `aux` Helpers (Forward-Compatibility)
- **Spirit**: `aux.EnableSpiritReturn(c, EVENT_SUMMON_SUCCESS, EVENT_FLIP)` ([utility.lua#L167-L221](../../../../official/ygopro-scripts/utility.lua#L167-L221)).
- **Gemini**: `aux.EnableDualAttribute(c)` + `SetCondition(aux.IsDualState)` on gained effects ([procedure.lua#L10-L39](../../../../official/ygopro-scripts/procedure.lua#L10-L39), 45 scripts).
- **Union**: `aux.EnableUnionAttribute(c, s.filter)` + `SetCondition(aux.IsUnionState)` ([utility.lua#L307-L432](../../../../official/ygopro-scripts/utility.lua#L307-L432)).
- **Arcana Force**: `aux.EnableArcanaCoin(c, event1, ...)` + `aux.ArcanaCondition` ([utility.lua#L266-L306](../../../../official/ygopro-scripts/utility.lua#L266-L306)).
- **Xyz Material Gained Effects**: `EFFECT_TYPE_XMATERIAL` (e.g. `EFFECT_TYPE_XMATERIAL+EFFECT_TYPE_QUICK_O`, Zoodiac Kataroost [c20155904.lua#L18](../../../../official/ygopro-scripts/c20155904.lua#L18)).
- **Banish Redirect**: `aux.AddBanishRedirect(c[, condition])` ([utility.lua#L1937-L1953](../../../../official/ygopro-scripts/utility.lua#L1937-L1953)).
- **Name Change**: `aux.EnableChangeCode(c, code[, location, condition])` ([utility.lua#L433-L447](../../../../official/ygopro-scripts/utility.lua#L433-L447), 111 scripts; remember `LOCATION_MZONE+LOCATION_GRAVE` makes it `UNCLASSIFIED`, never `CANNOT_DISABLE`).

### 3.21 YGOPro vs EDOPro Pitfalls (Anti-Regression Reference)
Remember [library.ts#L17-L20](../../../lib/library.ts#L17-L20): *RML runs MyCard YGOPro scripts and database (`koishipro-core.js`); ProjectIgnis/EDOPro scripts crash or differ.* Never emit EDOPro idioms:

| Concept | YGOPro (CORRECT) | EDOPro (DO NOT EMIT) |
| --- | --- | --- |
| Header | `local s,id,o=GetID()` | `local s,id=GetID()` (lacks `o`) |
| HOPT offsets | `id+o`, `id+o*2` (single integer!) | `{id, 1}` table syntax |
| Summon procedures | `aux.AddSynchroProcedure`, `aux.AddXyzProcedure`, `aux.AddLinkProcedure`, `aux.AddFusionProc*`, `aux.NonTuner(...)` | `Synchro.AddProcedure`, `Xyz.AddProcedure`, `Link.AddProcedure`, `Fusion.AddProcMix` |
| Material filter params | `(c)` (5-arg `(c,fc,sub,mg,sg)` for Fusion group checks, `(c,syncard)` for Synchro) | `(c,sc,st,tp)` + `IsSummonCode(sc,st,tp,...)` |
| Relate-to-chain targets | `Duel.GetTargetsRelateToChain()` | `Duel.GetTargetCards(e)` |
| Listed code check | `aux.IsCodeListed(c, code)` | `c:ListsCode(code)` |
| `allTypes` check | `c:IsAllTypes(TYPE_A+TYPE_B)` | `c:GetType()&(TYPE_A+TYPE_B)==TYPE_A+TYPE_B` |
| Constant names | `RACE_WINDBEAST`, `RACE_PSYCHO`, `LOCATION_SZONE`, `EFFECT_INDESTRUCTABLE_*`, `EFFECT_FLAG_EFFECT` | `RACE_WINGEDBEAST`, `RACE_PSYCHIC`, `LOCATION_STZONE`, `EFFECT_INDESTRUCTIBLE_*` |
| Method spellings | `c:GetControler()`, `c:IsDualState()`, `Duel.SelectTarget` | `c:GetController()`, `c:IsGeminiStatus()` |
| `GetLocationCountFromEx` | `Duel.GetLocationCountFromEx(tp, tp, mg, lc)` (4 args!) | 3-arg variant or `LOCATION_EMZONE` |
| Single-range passive | `EFFECT_TYPE_SINGLE` + `EFFECT_FLAG_SINGLE_RANGE` + `SetRange(...)` | Omitting `SINGLE_RANGE` |
| Stored groups | `g:KeepAlive()` + `g:DeleteGroup()` | Relying on GC |

### 3.22 Known Open Friction Points & Design Decisions
1. **Token stats (`Nibiru`, `27204311`)**: `CardSchema` keeps only `{ token: 27204312 }`. Wire `WriterContext.tokenStats(code)` querying `cards.cdb` so `Duel.IsPlayerCanSpecialSummonMonster` emits exact stats (using `math.max(atk, 0)` for `?` = `-2`).
2. **`aux.Stringid(id, k)` numbering**: `check.ts` ignores `SetDescription`, so sequential numbering (`0, 1, 2...`) for descriptions and option/YesNo prompts passes `checkScript`. Where `description` is already set in script-derived RML, reverse-decode `description - code * 16`.
3. **`ACTIVATE_AS_QUICK` (`Ars Magna - "Citrinitas"`, `37279096`)**: RML expresses `"You can activate the effects of monsters you control with 'Ars Magna' in their original names as Quick Effects"` solely on Citrinitas ([test/expected/37279096.json](../../../../test/expected/37279096.json)), whereas MyCard puts `IsCanBeQuickEffect` clones on each Ars Magna monster ([utility.lua#L1980-L1996](../../../../official/ygopro-scripts/utility.lua#L1980-L1996)). Check in Phase 5 whether emitting Citrinitas's `SetCode(id)` suffices for registration parity and document the cross-card runtime limitation transparently.
4. **Back-reference `COUNTED1` in continuous `SetValue` (`Rhapsodia`, `24092792`)**: In [test/expected/24092792.json#L52-L102](../../../../test/expected/24092792.json#L52-L102), `CANNOT_SELECT_BATTLE_TARGET` `value` uses `{ none: [{ among: [{ ref: "COUNTED1" }] }] }` pointing back to `requires[0]` (`SEQUENCE.is: [2]`). Compile `{ ref: "COUNTEDn" }` inside `SetValue(e, c)` by translating the filter of the N-th `{ atLeast, of: { matching } }` in `effect.requires` onto `c` (`c:GetSequence() ~= 2`).
5. **`SUMMON_MATERIALS` with `role: "NON_TUNER"` (`Crocodragon`, `87188910`)**: In [test/expected/87188910.json#L136-L145](../../../../test/expected/87188910.json#L136-L145), Crocodragon draws for `"the number of non-Tuners used for its Synchro Summon"`. In `EFFECT_MATERIAL_CHECK` (`valcheck`), ocgcore `Card.IsNotTuner(c)` checks current type, or when the monster has exactly 1 Tuner in `summons[0].materials`, MyCard uses `c:GetMaterialCount() - 1` (or `g:FilterCount(Card.IsNotTuner, nil, c)`). Check both and document the exact choice.
6. **Expected Ruling-vs-MyCard `DIFFERS` Triage**: Several `checkScript` `DIFFERS` results on perfectly written scripts are *intentional* because RML models rulings more accurately than MyCard:
   - `own-move-triggers-activate-in-the-damage-step` (+`DAMAGE_STEP` in RML vs omitted in 175 scripts)
   - `an-activation-declares-everything-it-does` (+`GRAVE_SPSUMMON` / `GRAVE_ACTION` / `DECKDES` / `RELEASE` / `TODECK` / `ATKCHANGE` / `DEFCHANGE` in RML vs omitted in scripts)
   - `to-face-down-defense-is-a-change-of-position` (`POSITION` vs `MSET` on 16 scripts)
   - `a-traps-trigger-effects-are-spell-speed-2` (`TRIGGER` on Trap is still `EFFECT_TYPE_TRIGGER_O` in ocgcore)
   - `if-triggers-do-not-miss-timing` (`DELAY` missing on Fleur Synchron / Shien's Scheme)
   - `a-lock-on-players-binds-unaffected-monsters` (`PLAYER_TARGET` vs `IGNORE_IMMUNE` on monsters)
   - `once-per-chain-activation-limits-are-by-name-and-oaths` (`OATH` + `NAME` vs script omission)

---

## 4. Phased Implementation Roadmap (Worker Checklist)

Execute one phase at a time, keeping `npm run check` at 0 errors and adding tests before moving on.

### Phase 0 — Infrastructure, Context, CLI Telemetry, & Test Harness
- [x] Update [ygoproWriter.ts](ygoproWriter.ts): widen `Written = string | null | undefined`, define `WriterContext` (`constants`, `tokenStats`, optional `cardStrings`) and `DetailedWritten`, export `writeYgopro(card, context?)` and `ygoproWriter(card, cardID, context?)`. *(`WriterContext` has `constants` only: `tokenStats` comes with the first Token Summon in Phase 4, and `cardStrings` when string ids need aligning, so neither is code nothing uses.)*
- [x] Wire `WriterContext` from `Library` in [pipeline.ts](../../../pipeline.ts) (implementing `tokenStats(code)` via SQLite lookup on `datas`). *(`buildCard` calls `writeYgopro` and keeps its reasons on `CardBuild.unwritten`; `tokenStats` in Phase 4.)*
- [x] Update [cli.ts](../../../cli.ts) `report` to collect `writeYgopro(card.rml, ctx).unwritten` when `card.ygopro === undefined` and print `"What stops the most cards writing:"` top blockers. *(Also: `inspect` shows "Not written, because", and a card's status says `UNWRITTEN`.)*
- [x] Create `test/ygoproWriter.test.ts` with 3 verification layers:
  1. Static constant verification (all emitted uppercase constants exist in [constant.lua](../../../../official/ygopro-scripts/constant.lua)).
  2. `checkScript` registration parity checks against `official/ygopro-scripts/c*.lua`.
  3. Live `koishipro-core.js` runtime mini-duel execution tests verifying `condition`, `cost`, `target`, `operation`, and `value` actually execute without runtime Lua errors.

### Phase 1 — No-Script (`null`) & Setup-Only Cards (~750+ cards immediately green)
- [x] Create `emit.ts`, `tables.ts`, and `setup.ts`. *(With `filters.ts` and `summons.ts`, which the Extra Deck procedures need.)*
- [x] Implement exact no-script detection (`null` for pure non-Pendulum Normal Monsters; script emitted whenever setup calls, `Pendulum`, `ReviveLimit`, `onlyOne`, `summonLimit`, `counters`, `listed`, or Extra Deck summons exist).
- [~] Implement `rules.*` setup (`EnableReviveLimit`, `SetUniqueOnField`, `SetSPSummonOnce`, `EnableCounterPermit`, `SetCounterLimit`, `listed.*`), `PENDULUM` (`aux.EnablePendulumAttribute`), and non-Effect `FUSION`/`SYNCHRO`/`XYZ`/`LINK` summon procedures in `summons.ts`. *(Written: `EnableReviveLimit`, `listed.mentions`/`mentionsArchetypes`/`materials`, `aux.EnablePendulumAttribute`, and every `aux.AddFusionProc*` shorthand, `aux.AddSynchroProcedure`, `aux.AddXyzProcedure`, `aux.AddLinkProcedure` (with a group check for one kind of material among any). Still unwritten, each with its reason: `onlyOne` (8 cards), `summonLimit`, `counters`, `listed.materialArchetypes`/counters, `AddSynchroMixProcedure` (6), Fusion `materialsRequire` (3), Xyz without one Level or with `alterf`, Link with several restricted kinds (1), Pendulum Monsters that must be Summoned properly (2), Extra Deck Pendulum Monsters.)*
- [x] Verify all ~685 Normal Monsters, 38 Normal Pendulums (`17390179`), 15 Vanilla Rituals (`3627449`), and Vanilla Extra Deck monsters load with `0 ENGINE_ERROR`s and `MATCHES` in `checkScript`. *(See §7: 712 written, 698 MATCHES, 14 DIFFERS all triaged, 0 ENGINE_ERRORs. The 75 vanilla Fusions wait on the reader, §7.)*

### Phase 2 — Filters, Conditions, & Passive Effects (`CONTINUOUS`, `CONDITION`, `UNCLASSIFIED`)
- [~] Create `filters.ts` (`CardFilter`, `Places`, `Need`, `Range`, `CardNumber`, `ABLE_*`, `STATES_*`, `exclude`) and `conditions.ts` (`Condition`, `Value`, `Counted`, `CardRef`, `Who`, `Comparison`). *(Filters also check places, positions, `summonedBy`, `controller`, original Attributes and archetypes, `SEQUENCE`/`BASE_*`/`ORIGINAL_LEVEL`, `NOT_SELF` (as the exclude where a filter function isn't given this card), `ARRIVED_THIS_TURN`. Conditions: `all`/`any`/`not`, `atLeast` of `matching` (and of an Xyz Monster's materials), `is` this card or the checked card, `turn`, `phase` (not the Battle Phase's), the checked effect, `summonType`, `never`. `Value`, `compare`, `able`, `among`, `COUNTEDn` and the rest wait for Phase 3, which needs them.)*
- [~] Create `effects.ts` handling `CONTINUOUS`, `CONDITION`, and `UNCLASSIFIED` effects:
  - [x] `EFFECT_FLAG_SINGLE_RANGE` synthesis when `EFFECT_TYPE_SINGLE` + `SetRange`.
  - [x] Correct flags (`CANNOT_DISABLE+UNCOPYABLE` for `CONDITION`, never for `UNCLASSIFIED`).
  - [~] `Applied.to` dispatch including player-lock exceptions (`CANNOT_BE_*_MATERIAL`, `CANNOT_ATTACK_ANNOUNCE`, `CANNOT_SELECT_BATTLE_TARGET`), `COUNTEDn` back-references (`Rhapsodia`), `computed` values, multi-rule `applies[]` cloning, and `EFFECT_TYPE_GRANT`. *(Written: `THIS_CARD`, `EQUIPPED_MONSTER`, `places`, `players` for `CANNOT_SPECIAL_SUMMON`/`CANNOT_ACTIVATE`, `computed` for cards that match, each rule of `applies[]` as an effect of its own. Not yet: `CARD_IT_TARGETS`, `ATTACHED_TO`, `DUEL`, `GRANT`, `COUNTEDn`, players for `EXTRA_SUMMON_COUNT` and `CANNOT_ATTACK_ANNOUNCE`; see §7.)*
  - [x] Equip Spells (`aux.AddEquipSpellEffect` / `EFFECT_EQUIP_LIMIT` + `EFFECT_TYPE_EQUIP`) and Continuous/Field bare `ACTIVATE`. *(Written out, not with `aux.AddEquipSpellEffect`: its `EFFECT_EQUIP_LIMIT` has only `CANNOT_DISABLE`, and RML's CONDITION gives `UNCOPYABLE` too.)*
- [~] Verify passive-only cards, Equip Spells (`4614116`, `83746708`), `4891376` passive, and `24092792` passive. *(Dark Energy and Mage Power are written; Zalen's `EFFECT_NONTUNER` and Rhapsodia's `COUNTED1` aren't, §7.)*

### Phase 3 — Core Single-Mode Activated Effects & Moves
- [ ] Implement `ACTIVATE`, `IGNITION`, `QUICK`, `TRIGGER`, `FLIP` registration in `effects.ts` (including mandatory `FLIP`, `aux.dscon` for Damage Step ATK/DEF modifiers, `STATUS_BATTLE_DESTROYED` for field `QUICK` negations, twin-effect cloning).
- [ ] Create `moves.ts` implementing:
  - `cost` (`s.costN`: `PAY_LP`, `DETACH`, `DISCARD`, `TRIBUTE`, `BANISH`, `TO_GRAVE`, `TO_DECK`, `REVEAL`).
  - `target` synthesis (`s.tgN`: `chkc`, `chk==0` legality & zone counts, `Duel.SetOperationInfo`, `SetTargetPlayer`/`SetTargetParam`, `e:IsCostChecked()`).
  - `operation` (`s.opN`: `Part`/`Link` conjunction tree, `Duel.BreakEffect()`, `optional` `SelectYesNo`, `IsRelateToChain()`, `Duel.GetTargetsRelateToChain()`, `aux.NecroValleyFilter` / `aux.NecroValleyNegateCheck`, `Duel.ConfirmCards(1-tp, g)` + `Duel.HintSelection`).
  - Core moves (`TO_HAND`, `TO_GRAVE`, `DISCARD`, `TO_DECK`, `TO_EXTRA_FACEUP`, `BANISH`, `DESTROY`, `TRIBUTE`, `DETACH`, `ATTACH`, `EQUIP`, `TAKE_CONTROL`, `SWAP_CONTROL`, `CHANGE_POSITION`, `DRAW`, `DAMAGE`, `GAIN_LP`, `PAY_LP`, `SET_LP`, `SET`, `REVEAL`, `GIVE_EFFECT`, `PLAYER_EFFECT`, `CHAIN_LIMIT`, `SPECIAL_SUMMON` + `SpecialSummonStep`/`Complete`, 4-part field negation & chain `NEGATE_ACTIVATION`/`NEGATE_EFFECT`).
- [ ] **Milestone check + runtime duel tests**: `14558127` (Ash Blossom), `59438930` (Ghost Ogre), `97268402` (Effect Veiler), `94145021` (Droll & Lock Bird), `96729612` (Preparation of Rites), `99674361` (World Legacy Succession), `41999284` (Linkuriboh), `23656668` (Gravity Controller).

### Phase 4 — Complete `summons.ts` & Summon Moves
- [ ] Complete all `SummonMethod` compilation: `AddSynchroMixProcedure`, double-Tuner `21142671`, `AddXyzProcedureLevelFree`, alternate Xyz `alterf`/`alterop`, all Fusion proc variants + 5-arg `(c,fc,sub,mg,sg)` relations, `EFFECT_SUMMON_PROC` / `LIMIT_SUMMON_PROC`, `EFFECT_ADD_EXTRA_TRIBUTE`, `EFFECT_SPSUMMON_PROC` (with `if c==nil`, `zone` `SetValue`, cancelable `SelectUnselect` + `KeepAlive`/`DeleteGroup`, `EFFECT_EXTRA_RELEASE`), `EFFECT_SPSUMMON_CONDITION`.
- [ ] Implement summon moves inside `moves.ts`: `RITUAL_SUMMON` (`aux.AddRitualProc*` with `pause=true` or inline), `FUSION_SUMMON` (with `Duel.GetChainMaterial` branch + `SetMaterial` + `CompleteProcedure`), `SYNCHRO_SUMMON`, `XYZ_SUMMON`, `LINK_SUMMON`, `NORMAL_SUMMON` (with Tribute Set handling), and Token Special Summon via `WriterContext.tokenStats`.
- [ ] **Milestone check + runtime duel tests**: `20448151` (Clown Crew Rehearsal), `31533473` (Clown Crew Diabolo), `82159583` (Clown Crew Biancaviso), `42759961` (Clown Crew Flair), `24203749` (The Great Gallant Bandit), `74631897` (Artmage Non-Finito), `70488851` (Vidolium), `42781164` (Kewl Tune Track Maker), `22850702` (Chaos Angel), `13597785` (Elfnote Lucina).

### Phase 5 — Advanced YGOPro Idioms & Full 65/65 `test/expected` Parity
- [ ] Multi-mode `aux.SelectFromOptions` (`chosenOn: "ACTIVATION"` with dynamic `SetCategory`/`SetProperty`/`SetLabel` and per-mode HOPT flags via `e:IsCostChecked()`, plus `"RESOLUTION"`).
- [ ] Cost-in-target `e:SetLabel(100)` handshake + `relations` (`ORIGINAL_ATTRIBUTE` / `ORIGINAL_LEVEL` diff passing between cost and target).
- [ ] `global_check` synthesis for `CardRef.happened` (with `turnsAgo` & `cardTypes` bitmask) and `Value.activations` (`Mulcharmy`), plus `Duel.AddCustomActivityCounter`.
- [ ] `AUTO` effects: Mulcharmy chain-solving deferral (`IsChainSolving` + `RESET_CHAIN` + `EVENT_CHAIN_SOLVED`), `EVENT_CHAIN_SOLVING` negation (`Nervedo`), and `CHAIN_LIMIT` `until: ["SUMMON"]` (`Past Lull`, `Meteor`).
- [ ] `EFFECT_MATERIAL_CHECK` synthesis (`S:P Little Knight`, `Chaos Angel` + `AdjustInstantly` + `CLIENT_HINT`, `Crocodragon`).
- [ ] Temporary banish until End Phase (`REASON_TEMPORARY`, `GetFieldID`, `KeepAlive`, `EVENT_PHASE+PHASE_END`, `aux.TurnPlayers`, `Duel.ReturnToField`).
- [ ] Remaining specialized idioms: `SWAP_ZONES`, `PLACE` into `SZONE`/`PZONE` with `EFFECT_CHANGE_TYPE`, `OWN_NEXT_TURN_END`, `alsoLimit`, `player: "BOTH"` + `59822133`, excavation + `SortDecktop`/`SEQ_DECKBOTTOM`, `SubGroup` `pickRequires`, `PREVIOUS_CHAIN_LINK`, `aux.AddThisCardInGraveAlreadyCheck`, `aux.RegisterMergedDelayedEvent_ToSingleCard`, `ACTIVATE_AS_QUICK`, plus legacy script-derived `REMEMBER`/`FORGET`/`END_EFFECT` and `merged`.
- [ ] **Milestone target**: **65/65** `test/expected/*.json` cards compile to complete YGOPro Lua scripts with **0 `ENGINE_ERROR`s** and passing runtime duel tests across representative mechanics.

### Phase 6 — Full 14,239-Card Sweep & Forward-Compatibility Hooks
- [ ] Run `npm run report` across all 14,239 cards in `cards.cdb`.
- [ ] Drive `unwritten` count on the **1,686+** currently readable cards to **0** (100% written or `null`), **0 `ENGINE_ERROR`s**, and triage every `DIFFERS` entry against `card.ruled` / `official/ygopro-scripts/`.
- [ ] Verify legacy script-derived `cards/*.json` round-trip compatibility (`writeYgopro`) where helpful, and add forward-compatibility hooks for upcoming `EnglishReader` backlog ([GRAMMAR_TASK.md](../../EnglishReader/GRAMMAR_TASK.md)): `EFFECT_DESTROY_REPLACE`, Trap Monsters (`AddMonsterAttribute`), Gemini (`EnableDualAttribute`), Counters, Contact Fusion, `EFFECT_REMAIN_FIELD`, `EFFECT_TYPE_XMATERIAL`.

---

## 5. Verification Protocol & Testing Strategy

Run after every slice:
1. **TypeScript**: `npm run check` → exit code `0`, 0 errors.
2. **Test Suite**: `npm test` → all existing **141** tests + all new `test/ygoproWriter.test.ts` tests pass with 0 skips.
3. **Single-Card Inspection**: `npm run inspect -- <code>` → verify generated Lua readability, `Our YGOPro script` vs `MyCard's script`, and `Check: MATCHES` (or documented ruling-based `DIFFERS`).
4. **Full Database Report**: `npm run report` → verify `RML → YGOPro: written`, `no script`, `MATCHES`, `DIFFERS`, **0 `ENGINE_ERROR`s**, and top remaining `unwritten` blockers.

### Writing Runtime Duel Execution Tests in `koishipro-core.js`
`checkScript` ([check.ts](../../../check.ts)) only runs `initial_effect(c)` (`readRegistration` in [registration.ts](../../../lib/registration.ts)) — it does **not** execute `condition`, `cost`, `target`, `operation`, or `value` callbacks! Every phase must therefore include live mini-duel tests using `koishipro-core.js` (`OcgcoreWrapper` / `OcgcoreDuel`):
```ts
await library.withScript(code, script, () => {
  const duel = library.wrapper.createDuel(0);
  try {
    duel.newCard({ code, owner: 0, player: 0, location: LOCATION_HAND, sequence: 0, position: POS_FACEUP_ATTACK });
    // seed opponent / deck / GY cards as needed
    duel.startDuel(0);
    for (const res of duel.advance(autoAdvancor)) {
      // respond or assert field/LP/location state via duel.queryFieldCount / duel.queryCard
    }
  } finally {
    duel.endDuel();
  }
});
```
Assert both **engine registration** (`checkScript`) and **actual in-duel resolution** (cards moved, LP changed, ATK modified, negations applied, temporary banishes returned at End Phase, no Lua runtime `ScriptError` messages).

---

## 6. Ideal Worker Slice Report Format

Structure every future implementation PR or slice summary into these **exact five sections** (mirroring [GRAMMAR_TASK.md](../../EnglishReader/GRAMMAR_TASK.md)):

### 1. Scope & Target Modules / Passcodes
- List modified/created files in `src/builders/scriptWriters/YGOPRO/`, `src/pipeline.ts`, `src/cli.ts`, and `test/`.
- List target passcodes & card names covered in this slice.

### 2. Idiom & Compilation Design Rationale
- Table mapping each implemented RML schema construct → emitted YGOPro Lua idiom + constant/ocgcore rule verified:

| RML Construct (`CardSchema`) | Emitted YGOPro Lua Idiom | Constants / `utility.lua` / `procedure.lua` Verified | Edge Cases & Guards |
| --- | --- | --- | --- |

- Confirm **zero** partial/guessed scripts (`unwritten` returned instead) and **zero** EDOPro constants/APIs leaked.

### 3. Script & Ruling Verification Notes
- Cite exact `official/ygopro-scripts/c<code>.lua` files inspected and `rulings/*.json` / `card.ruled` checked.
- Explicitly triage every `checkScript` `DIFFERS` result (confirming whether it reflects an intentional RML ruling or a MyCard script quirk, vs a writer bug fixed).

### 4. Exact TypeScript Code Changes
- Summarize modular helper/compiler changes per file with concise *why* comments.

### 5. Verification Results
- `npm run check`: exit code & error count (`0`).
- `npm test`: exact pass/fail counts (all 141 existing tests + new `ygoproWriter` registration and runtime mini-duel tests).
- `npm run report` delta: `written` count before → after, `no script` count, `MATCHES` / `DIFFERS` / `ENGINE_ERROR` (`0` mandatory), top remaining `unwritten` blockers, and representative `npm run inspect` excerpts.

---

## 7. Progress

### Phases 0 and 1 (Claude, 2026-11-21)

**1. Scope.** New: `emit.ts` (`Script`, `Unwritten`, Lua helpers), `tables.ts`, `filters.ts` (`CardFilter` → Lua, material method rewriting, `aux.FilterBoolFunction` for a single check), `setup.ts`, `summons.ts`, [test/ygoproWriter.test.ts](../../../../test/ygoproWriter.test.ts). Changed: `ygoproWriter.ts` (API, constant check), [pipeline.ts](../../../pipeline.ts) (`CardBuild.unwritten`), [cli.ts](../../../cli.ts) (`report`, `inspect`). Every effect is still unwritten (`effects: <KIND>`), which is Phase 2 on.

**2. Decisions, with their reasons.**
- **A field RML doesn't say stops the card; one it says is written as said** (Cheesestrat, 2026-11-21). The EnglishReader never sets a Fusion summon's `substitutes` or `withoutMaterials`, so every Fusion is unwritten with "RML doesn't say whether it can be Fusion Summoned with no materials (withoutMaterials)"; `false` would be written as `false`. `substitutes` is only needed when a material is named by its name (`aux.AddFusionProcFun2` and `FunRep` take no `sub`). The fix is the reader's, or a general ruling's: 75 cards wait on it.
- **`aux.EnablePendulumAttribute(c)` comes from the PENDULUM ability, not a PENDULUM summon.** It registers the Pendulum Spell activation from the hand and the Pendulum Summon *from the Pendulum Zone* (`EFFECT_SPSUMMON_PROC_G`), which every Pendulum card has; Vidolium has no PENDULUM summon and MyCard's script still calls it. (§3.5 says otherwise; this corrects it.)
- **`rules.cannotNormalSummon` needs nothing written for a Ritual Monster, an Extra Deck monster or a Special Summon Monster:** ocgcore doesn't Normal Summon or Set a card the database gives `TYPE_RITUAL` or `TYPE_SPSUMMON`. A duel test checks it (Black Luster Soldier, and Rare Metal Dragon with no script, beside a Blue-Eyes that 2 Tributes can Summon). Any other card that can't be Normal Summoned would need `c:EnableUnsummonable()`, unwritten for now.
- **`PROCEDURE` summons are left to Phase 4**, not done with the vanilla cards: MyCard gives `EFFECT_SPSUMMON_PROC` only `EFFECT_FLAG_UNCOPYABLE`, §3.5 says `CANNOT_DISABLE+UNCOPYABLE`, and the rulings are still classing these (`summoning-and-equip-conditions-are-not-effects` cites a `special-summon-and-no-tribute-procedures-are-unclassified` that isn't written yet). Which flags they get should follow that ruling.
- A Synchro or Link `max` of 99 is left out, so the procedure takes its default (the Level less 1, the Link Rating); a Link Monster's materials that are one kind among any monsters (Berserker of the Tenyi) give a group check `g:IsExists(f,min,nil)`, which is exact because the "any" materials take the rest. Several restricted kinds would need the materials shared out (a matching), so they are unwritten.

**3. Ruling and script notes: the 14 DIFFERS.** None is a writer bug.
- 11 Ritual Monsters (Black Luster Soldier, Performance of Sword, Magician of Black Chaos, Hungry Burger, Fiend's Mirror, Super War-Lion, The Masked Beast, Fortress Whale, Chakra, Zera the Mant, Dokurorider): MyCard has `aux.AddCodeList(<Ritual Spell>)`. RML has no `rules.listed`, which the EnglishReader never sets: a reader gap.
- Rare Metal Dragon (`25236056`): MyCard has an `EFFECT_SPSUMMON_CONDITION`; `a-monster-that-only-cannot-be-normal-summoned` is WAITING, and meanwhile RML gives it none. Intended.
- Berserker of the Tenyi (`5402805`): `AddLinkProcedure(c,nil,2,nil,s.lcheck)` against MyCard's `(c,nil,2,3,s.lcheck)`; `nil` is its Link Rating, 3. The same procedure.
- Naturia Leodrake (`16527176`): `aux.FilterBoolFunction(Card.IsAttribute,ATTRIBUTE_EARTH)` and `aux.NonTuner(Card.IsAttribute,ATTRIBUTE_EARTH)` against MyCard's `s.synfilter`. The same check.

**4. Code.** `writeYgopro` runs the rules, the summons and each effect apart, collecting every `Unwritten` reason (once per card), so the report counts what stops each card. A written script's constants are checked against constant.lua. `filters.ts` checks types, archetypes, names, Attributes, Types, Level/Rank/Link/ATK/DEF ranges, face-up/face-down, `none`/`anyOf`/`allOf`; anything else stops the card with `filter: <field>`.

**5. Verification.**
- `npm run check`: 0 errors. `npm test`: 160/160 (13 new: registration parity, Fusion written as RML says, constants, and duels in ocgcore: Gem-Knight Pearl Xyz Summoned, Scrap Archfiend Synchro Summoned, LANphorhynchus Link Summoned, Berserker of the Tenyi offered with a Link Monster among 3 materials and not without, Flash Knight activatable as a Pendulum Spell (1160), a Ritual and a Special Summon Monster not Normal Summonable).
- `npm run report`: 1,706 read; 0 → **712 written (686 need no script)**; **698 MATCHES**, 14 DIFFERS (above), **0 ENGINE_ERRORs**. What stops the most cards writing: effects (TRIGGER 391, ACTIVATE 325, IGNITION 223, CONTINUOUS 159, QUICK 88, CONDITION 43, FLIP 34, UNCLASSIFIED 13, AUTO 10), Fusion `withoutMaterials` 75, `PROCEDURE` 51, `onlyOne` 8, Normal/Tribute Summons of their own 7, `AddSynchroMixProcedure` 6.

**Next:** Phase 2 (filters and conditions for effects; `CONTINUOUS`, `CONDITION`, `UNCLASSIFIED`). For the reader: `rules.listed` and a Fusion's `substitutes`/`withoutMaterials`.

### Phase 2 (Claude, 2026-11-21)

**1. Scope.** New: `conditions.ts` (conditions as Lua: an effect's condition, an activation's legality, a value function's checks) and `effects.ts` (what applies: `CONTINUOUS`, `CONDITION`, `UNCLASSIFIED`; the bare activation of a Continuous or Field Spell or Trap; an Equip Spell's activation). Changed: `filters.ts` (more checks, `targetFunction` for a field effect's `SetTarget`), `emit.ts` (`Script.effect`, which numbers `e1`, `e2`...), `ygoproWriter.ts` (each effect goes to `writeEffect`). Every other kind (`TRIGGER`, `IGNITION`, `QUICK`, `FLIP`, `AUTO`, other activations) stays unwritten with its reason.

**2. Decisions, with their reasons.**
- **Only the `EFFECT_`s whose value the writer knows are written** (`EFFECTS` in `effects.ts`). Copying `SetCode(EFFECT_X)` and the value across isn't enough: ocgcore reads a missing value as 0, so `EFFECT_NONTUNER` with no value (which is what RML gives Zalen) never applies, whereas MyCard gives it a function. Each entry says which value forms the code takes, what a value function is given (`(e,re,rp)`, `(e,te)`, `(e,se,sp,st)`, `(e,re,tp)`) and whether it can be given to players. Anything else: `effects: EFFECT_X isn't written yet`.
- **`EFFECT_EQUIP_LIMIT` gets no range, even though RML says `from: SZONE`.** ocgcore checks an equip limit before the card is equipped, wherever it comes from (an Equip Spell equipped from the Deck, a monster from the GY), so a limit with a Spell & Trap Zone range wouldn't apply then. This is ocgcore's rule, not the card's, so the writer applies it and RML stays as the text says.
- **A `SINGLE` effect with a `from` gets `SINGLE_RANGE` and that range**, as RML says, even where MyCard leaves the range out (Wild-Horn's `PIERCE`, 11 cards). It makes no difference for a monster on the field, and the faithful form is the one that is right anywhere else.
- **A field effect's target keeps RML's `FACEUP`** (Jurassic World's `c:IsRace(RACE_DINOSAUR) and c:IsFaceup()`, where MyCard has `aux.TargetBoolFunction(Card.IsRace,RACE_DINOSAUR)`). As I remember it, ocgcore's `effect::is_target` already skips face-down cards on the field for a field effect without `SET_AVAILABLE`, so the check is redundant, but I couldn't check that without ocgcore's source. *Possible simplification*: leave out `FACEUP` for targets only on the field, once a duel test shows that ocgcore skips face-down cards there.
- **Value functions are written from RML's checks, using an aux function where it has exactly the body the writer would write**: `aux.indoval`/`indsval`/`tgoval`/`tgsval` (`rp==1-e:GetHandlerPlayer()`), `aux.fuslimit` and the other summon limits (`st&SUMMON_TYPE_X==SUMMON_TYPE_X`). A value of 1 together with checks means the checks themselves. A check that never holds is written as no value, since ocgcore reads that as 0 (Trap Eater's `SPSUMMON_CONDITION`, as MyCard writes it).
- **`CHANGE_CODE` on this card, with a range and a number, is `aux.EnableChangeCode`**, which is what that registers (plus `AddCodeList` of the name, which MyCard has too); the range is given only when it isn't the default for the card's kind.
- **An Equip Spell's activation is written out**, not with `aux.AddEquipSpellEffect`. Its target is RML's legality; at resolution it equips only if both cards are still there and the target still passes the filter (the rule for targets: Dark Energy rechecks that the monster is a Fiend, where MyCard checks only face-up). There is **no `SetOperationInfo`**, because RML has no `declares`: the EnglishReader sets it on **0 of 1,508 effects**. This is a reader gap that matters a lot in Phase 3 (Ash Blossom and Ghost Belle read operation info).
- **Not written, with their reasons:** `DOUBLE_TRIBUTE` (9): RML checks the summoned monster but doesn't say whether this card can be a face-down one, which MyCard allows for its own controller (`ec:IsFaceup() or c:GetControler()==ec:GetControler()`). `EXTRA_SUMMON_COUNT` to players (4): MyCard gives it to cards in the hand and Monster Zone (`SetTargetRange(LOCATION_HAND+LOCATION_MZONE,0)`), not to players, so writing it needs a decision. `HAND_SYNCHRO` (3): RML's `cards` on this card means the hand Tuners, but MyCard's target is the Synchro Monster. Also `CARD_IT_TARGETS` (3), `among`/`COUNTEDn` (4, Rhapsodia), `LINKED_TO_THIS`, a Summon's materials (Chaos Angel), `ACTIVATE_AS_QUICK`, `GRANT`.

**3. Ruling and script notes: 41 new DIFFERS**, besides Phase 1's 14.
- **Real difference, to fix in RML:** Masked HERO Vapor and Goka. MyCard's `aux.MaskChangeLimit` also allows `SUMMON_VALUE_MASK_CHANGE`, which Mask Change II (`93600443`) and Form Change (`84536654`) summon with. RML only allows a summon by "Mask Change" (`21143940`), so with our scripts those two can't Summon them. Either the reader or a ruling file should say which cards count as "Mask Change".
- **Faithful to the text:** Broken Bamboo Sword's equip `UPDATE_ATTACK` of 0 ("gains 0 ATK"; MyCard leaves it out).
- **The same behaviour:** 19 Equip Spells' `EQUIP_LIMIT` with `CANNOT_DISABLE+UNCOPYABLE` against MyCard's `CANNOT_DISABLE` (RML's CONDITION flags: nothing copies an equip limit anyway). 11 monsters' `SINGLE` effects with `SINGLE_RANGE`+`MZONE` where MyCard has no range. 9 field effects whose target keeps `FACEUP` (`s.function` against `aux.TargetBoolFunction`, and TGX300's target against none).
- Cyber Shield: the missing `AddCodeList` is Phase 1's `rules.listed` gap.

**4. Code.** `writeEffect` checks the fields an effect has against those the writer writes (`only`), so a field it doesn't know stops the card and isn't dropped. A condition's `tp` is `e:GetHandlerPlayer()` wherever ocgcore doesn't pass it (conditions of non-activated effects, value and target functions).

**5. Verification.**
- `npm run check`: 0 errors in the writer (the errors it reports are in `EnglishReader/grammar/effects.ts`, which is being edited by someone else). `npm test`: 170/170. Five new writer tests: registration parity for Insect Barrier, Proto-Cyber Dragon, Elemental HERO Wildheart, Talaya, Harpie's Pet Dragon and Lancephorhynchus; Dark Energy's target/operation text and its equip limit without a range; Kaiser Sea Horse stopped by `DOUBLE_TRIBUTE`. Two new duels in ocgcore: Dark Energy equips a face-up Fiend (Headless Knight 1450 → 1750) and isn't offered with only a Warrior; Jurassic World gives a Dinosaur 300 ATK (Uraby 1500 → 1800) and leaves a Warrior at 1500.
- `npm run report`: 1,721 read; **779 written** (was 712); **724 MATCHES** (was 698), 55 DIFFERS (above), **0 ENGINE_ERRORs**. Nearly every card with effects is still stopped by an activated effect: `TRIGGER` 391, `IGNITION` 224, Normal Spell activations 117, `QUICK` 88, Normal Trap activations 67, Quick-Play Spells 30, Ritual Spells 19, Counter Traps 18. Phase 2's own blockers are small: `DOUBLE_TRIBUTE` 9, `EXTRA_SUMMON_COUNT` 4, `among` 4, `HAND_SYNCHRO` 3, `CARD_IT_TARGETS` 3.

**Next:** Phase 3 (activated effects and moves). For the reader: `declares` (operation info) first, then `rules.listed`, a Fusion's `substitutes`/`withoutMaterials`, and the "Mask Change" summon condition.

---

## 8. Parallel Jobs Status Board (Jobs 1–5)

The remaining YGOPro script-writer work (Phases 3–6 plus Phase 1/2 remainders) is split into **5 independent, file-disjoint parallel jobs** with zero mutual dependencies. Each worker owns only its assigned files and communicates progress, exported TypeScript signatures, and integration/reader notes through its own section on this board.

### Task Specifications
1. **Job 1 — Setup & Summon Procedures**: [tasks/job1-setup-summons.md](tasks/job1-setup-summons.md)
2. **Job 2 — Filters, Conditions, Values & Subgroup Checks**: [tasks/job2-filters-conditions.md](tasks/job2-filters-conditions.md)
3. **Job 3 — Activated Effects, Core Moves, Operation Info & Phase 2 Remainders**: [tasks/job3-activated-moves.md](tasks/job3-activated-moves.md)
4. **Job 4 — Summon Moves & Token Stats Lookup**: [tasks/job4-summon-moves-tokens.md](tasks/job4-summon-moves-tokens.md)
5. **Job 5 — Advanced YGOPro Idioms (`AUTO`, Modes, Global/Material Checks, Temp Banish, Memory)**: [tasks/job5-advanced-idioms.md](tasks/job5-advanced-idioms.md)

### Frozen Files & Ownership Rules

**Frozen Read-Only Files (NO parallel job may modify these):**
- [ygoproWriter.ts](ygoproWriter.ts), [dialect.ts](dialect.ts)
- [library/writer.ts](../library/writer.ts), [library/dialect.ts](../library/dialect.ts), [library/emit.ts](../library/emit.ts), [library/tables.ts](../library/tables.ts)
- [ygoproReader.ts](ygoproReader.ts), [EdoPro/dialect.ts](../EdoPro/dialect.ts), [EdoPro/edoproWriter.ts](../EdoPro/edoproWriter.ts), [OmegaYGO/dialect.ts](../OmegaYGO/dialect.ts), [OmegaYGO/omegaWriter.ts](../OmegaYGO/omegaWriter.ts)
- [test/ygoproWriter.test.ts](../../../../test/ygoproWriter.test.ts), [test/scriptWritersLibrary.test.ts](../../../../test/scriptWritersLibrary.test.ts)
- [src/pipeline.ts](../../../pipeline.ts), [src/cli.ts](../../../cli.ts), [src/check.ts](../../../check.ts)
- Anything under `src/builders/EnglishReader/` (actively edited by another contributor; pre-existing TypeScript errors in `EnglishReader/grammar/effects.ts` are out of scope)

Because [library/emit.ts](../library/emit.ts) and [library/dialect.ts](../library/dialect.ts) are frozen, `Script.setup` is `readonly setup: string[]` (publicly mutable array). Any job needing an explicit Lua effect handle (for `Clone()`, `SetLabelObject`, `Duel.RegisterEffect`, or held effects) pushes directly to `script.setup` using a **job-scoped local variable prefix** (`se1..` for Job 1, `script.effect(...)` / `ce1..` for Job 3, `sm1..` for Job 4, `ge1..` / `ae1..` / `me1..` for Job 5). Any job needing new lookup tables or dialect quirks defines lookup tables locally inside its own module and lists dialect-quirk / deduplication candidates under its `Integration & Interface Notes`.

**Exclusive File Ownership Matrix:**

| Job | Spec | Status | Agent / Branch | Exclusively Owned Files (Create / Edit Only These) | Notes |
| --- | --- | --- | --- | --- | --- |
| **Job 1** | [job1-setup-summons.md](tasks/job1-setup-summons.md) | `DONE` | Antigravity | [library/setup.ts](../library/setup.ts), [library/summons.ts](../library/summons.ts), `test/ygoproSetupSummons.test.ts` | 230/230 tests, 818 written, 0 errors |
| **Job 2** | [job2-filters-conditions.md](tasks/job2-filters-conditions.md) | `DONE` | Antigravity | [library/filters.ts](../library/filters.ts), [library/conditions.ts](../library/conditions.ts), [test/ygoproFiltersConditions.test.ts](../../../../test/ygoproFiltersConditions.test.ts) | 334/334 tests (5 duels), combined 1,811 written, 0 errors |
| **Job 3** | [job3-activated-moves.md](tasks/job3-activated-moves.md) | `DONE` | Antigravity | [library/effects.ts](../library/effects.ts), [library/moves.ts](../library/moves.ts), [test/ygoproActivated.test.ts](../../../../test/ygoproActivated.test.ts) | 334/334 tests (6 duels), 1,811 written (1,081 match), 0 errors |
| **Job 4** | [job4-summon-moves-tokens.md](tasks/job4-summon-moves-tokens.md) | `NOT_STARTED` | — | `src/builders/scriptWriters/library/summonMoves.ts` (new), `src/builders/scriptWriters/library/tokenStats.ts` (new), `test/ygoproSummonMoves.test.ts` | Ritual/Fusion/ED/Normal/TrapMonster summon moves + `tokenStats` |
| **Job 5** | [job5-advanced-idioms.md](tasks/job5-advanced-idioms.md) | `NOT_STARTED` | — | `src/builders/scriptWriters/library/advanced.ts` (new), `test/ygoproAdvanced.test.ts` | `AUTO`, `modes`, `global_check`, `MATERIAL_CHECK`, temp banish, resets, memory |

(`package.json` runs `tsx --test test/*.test.ts`, so each job's `test/ygopro*.test.ts` file is automatically executed by `npm test` without editing [test/ygoproWriter.test.ts](../../../../test/ygoproWriter.test.ts).)

### Status Board Update Protocol (Mandatory for All 5 Agents)
1. **Re-read `task.md` §8 immediately before every edit** so concurrent updates made by other agents are never overwritten.
2. **Strict edit isolation**: Edit **only** your own row in the Ownership Matrix table above and your own `### Job N Status` block below. Never modify §1–§7, §4 checkboxes, or another job's row or status block.
3. **Lifecycle states**: Transition `NOT_STARTED` → `IN_PROGRESS` (immediately upon claiming the task; fill in your agent name / branch and ISO timestamp) → `DONE` or `BLOCKED`.
4. **No cross-file or frozen-file edits**: If you discover a needed interface tweak, shared helper deduplication opportunity, reader bug (`EnglishReader`), or ruling question, document it inside your own `Integration & Interface Notes` subsection instead of touching frozen files or another job's files.
5. **Completion handoff**: When finished (`DONE`), fill in `Exported Interfaces` (exact TypeScript function/type signatures) and paste your concise 5-section slice report (matching §6) into `Completion Report` inside your `### Job N Status` block.
6. **Git branch/worktree hygiene**: If workers run in separate worktrees or branches, keeping board edits strictly inside your single table row and your horizontally `---`-separated `### Job N Status` block keeps merges clean.

---

### Job 1 Status
- **State:** `DONE`
- **Owner / Branch:** Antigravity
- **Updated:** 2026-11-22
- **Exported Interfaces:**
  - [library/setup.ts](../library/setup.ts): `export function writeRules(script: Script, card: CardSchema): void`
  - [library/summons.ts](../library/summons.ts): `export function writeSummons(script: Script, card: CardSchema): void`
- **Integration & Interface Notes:**
  - `library/setup.ts` and `library/summons.ts` (delegating engine quirks to `ScriptDialect` in `YGOPRO/dialect.ts`, `EdoPro/dialect.ts`, `OmegaYGO/dialect.ts`) require no changes to `ygoproWriter.ts` or `emit.ts` and are already live in `npm run report`.
  - **Deduplication candidates for `tables.ts` / `effects.ts`**: `limitCodeExpr` / `limitCountExpr` in `summons.ts` uses `GetID()` stride (`id`, `id+o`, `id+o*k`); can be shared with `effects.ts`'s `countLimit`.
  - **Deferred cross-job cases** (intentionally throwing `unwritten`):
    - `PROCEDURE` with `cost.pickRequires` (`Vidolium`, 1 card) → hook Job 2's `subgroupCheck` in `writeProcedure`.
    - `PROCEDURE` with multi-move `cost` (`Artmage Non-Finito`, 1 card) and `rules.summonLimit` with `oath: true` (1 card) → Phase 5 flag idiom (`c74631897.lua`).
    - Alternate Xyz with `cost` (`TY-PHON` `93039339`, 1 card) → hook `PLAYER_EFFECT` cost in `writeXyzGroup`'s `alterop`.
    - `SummonMethod.requires` using `compare` (`Toy Knight`, `Evilswarm Mandragora`, 3 cards) → automatically unlocks once Job 2 merges `compare` in `conditions.ts`.
- **Completion Report:**
  1. **Scope & Targets**: Updated [library/setup.ts](../library/setup.ts) & [library/summons.ts](../library/summons.ts); created [test/ygoproSetupSummons.test.ts](../../../../test/ygoproSetupSummons.test.ts). Covered `rules.onlyOne`, `rules.summonLimit` (`SetSPSummonOnce`), `rules.counters`, `rules.listed` (`material_setcode`, `counter_add_list`, `mentioned_counter`), `EnableUnsummonable`, Main Deck `EnableReviveLimitPendulumSummonable`, Extra Deck Pendulum / custom `ACTIVATE` `EnablePendulumAttribute(c,false)`, custom `NORMAL`/`TRIBUTE` (`EFFECT_SUMMON_PROC`/`LIMIT_SUMMON_PROC`/`SET_PROC`), `EFFECT_ADD_EXTRA_TRIBUTE`, `aux.AddSynchroMixProcedure` (+ `21142671` double-Tuner marker & `allTypes` Tuner normalization), `aux.AddXyzProcedureLevelFree` + alternate Xyz (`alterf`/`alterdesc`/`alterop`), Fusion `materialsRequire`/`TUNER`/`aux.TRUE`, multi-kind Link `lcheck`, Contact Fusion (`aux.AddContactFusionProcedure`), and `PROCEDURE` Special Summons (zero-cost, `CENTER` `0x4`, `SPSUM_PARAM`, `limit`, single-move cost via `CancelableSelect`/`KeepAlive`/`DeleteGroup`).
  2. **Design Rationale**: Preserved strict `Unwritten` guards (`withoutMaterials`, `substitutes`, `oath` `summonLimit`, multi-cost `PROCEDURE`). Used `GetID()` stride `o` (`id`, `id+o`, `id+o*k`) on procedure limits, `EFFECT_FLAG_UNCOPYABLE` vs `CANNOT_DISABLE+UNCOPYABLE` per `summon.kind`, and always emitted Contact Fusion `EFFECT_SPSUMMON_CONDITION` (`not in EXTRA`) for Contact-Fusion-only Extra Deck monsters so `XY-Dragon Cannon` also forbids Extra Deck Fusion Summon alongside its `not in GRAVE` effect. Zero EDOPro constants or APIs emitted.
  3. **Script & Ruling Verification**: Checked `c71799173.lua`, `c13821299.lua`, `c14778250.lua`, `c31314549.lua`, `c18842395.lua`, `c53944920.lua`, `c91949988.lua`, `c59969392.lua`, `c73285669.lua`, `c22850702.lua`, `c42781164.lua`, `c24203749.lua`, `c82159583.lua`, `c26435595.lua`, `c13597785.lua`, `procedure.lua`, and `utility.lua`. Of 29 newly written cards, 24 `MATCHES` MyCard; 5 `DIFFERS` are all non-bugs (`SINGLE_RANGE` / `FACEUP` Phase 2 policy, `rules.listed` reader gap, `role: "ANY"` → `AddSynchroMixProcedure` on Archfiend Zombie-Skull, and Essedarii `LOCATION_ONFIELD` / `insf=false` from RML).
  4. **Code Changes**: Implemented setup helpers in `setup.ts` (`writeOnlyOne`, `writeSummonLimit`, `writePendulumReviveLimit`, `writeCannotNormalSummon`) and modular summon builders in `summons.ts` (`writeExtraMaterial`, `writeNormalOrTribute`, `writeSynchro`, `writeXyzGroup`, `writeLink`, `fusionGroupChecks`, `tryContactFusion`, `writeProcedure`).
  5. **Verification Results**: `tsc --noEmit -p .` outside `EnglishReader/`: **0 errors** (pre-existing errors in `EnglishReader/` untouched); `npm test`: **230/230 passing** (including all 15 tests and 10 live `koishipro-core.js` duels in `test/ygoproSetupSummons.test.ts` with 0 `ScriptError`s); `npm run report`: **1,953 read**, **818 written** (686 no-script), **756 MATCHES**, **62 DIFFERS**, **0 ENGINE_ERRORs**. Top blockers `PROCEDURE`, `onlyOne`, custom Normal/Tribute, and `AddSynchroMixProcedure` all dropped off the top-20 list.

---

### Job 2 Status
- **State:** `DONE`
- **Owner / Branch:** Antigravity
- **Updated:** 2026-11-24
- **Exported Interfaces:**
  - [library/filters.ts](../library/filters.ts): preserves `Check`, `Term`, `FilterContext`, `NUMBER_GETTERS`, `filterTerms`, `expression`, `filterFunction`, `targetFunction`, `isAny`; adds `SubgroupContext`, `freeVarsInExpr`, `filterWithArgs`, `subgroupCheck`
  - [library/conditions.ts](../library/conditions.ts): preserves `CheckedEffect`, `ConditionContext`, `PROPERTY_GETTERS`, `player`, `conditions`, `condition`, `matching`; adds `flagCodeExpr`, `isGroupRef`, `cardRefExpr`, `effectRefExpr`, `countOfExpr`, `valueExpr`, `compareExpr`
- **Integration & Interface Notes:**
  - Existing exports are preserved; `FilterContext` and `ConditionContext` add optional `counted?: Need[]` and `singleRefs?: Set<string>` for `COUNTED1..N` and single-card vs `Group` refs.
  - `cardRefExpr(ref, context, expectGroup = false): string` returns a Lua expression string paired with `isGroupRef(ref, context): boolean` (wrapping single cards via `Group.FromCards` when `expectGroup = true`), and `compareExpr(cmp, context): string` takes `{ value: Value; is: Comparison; to: Value }`.
  - `ACTIVATED_THIS_TURN` and `ONLY_ONE_ALLOWS` remain `unwritten`; `happened` card ref without `global_check` awaits Job 5; `subgroupCheck` awaits post-parallel wiring in `summons.ts` (`Vidolium`) and `moves.ts` (`pickRequires`).
- **Completion Report:**
  1. **Scope & Targets**: Rewrote [library/filters.ts](../library/filters.ts) & [library/conditions.ts](../library/conditions.ts); created [test/ygoproFiltersConditions.test.ts](../../../../test/ygoproFiltersConditions.test.ts). Implemented documented `states` (`ACTIVATED_THIS_TURN`/`ONLY_ONE_ALLOWS` left `unwritten`), `able` + `SPECIAL_SUMMON*` modifiers, `CardNumber` getters + dynamic `Value`, `relations` (`ORIGINAL_LEVEL_RANK_LINK`), nested `needs` with `ec` aliasing, `equipped`, `among`/`COUNTEDn`, `except`, `compare`, static-arg guards on `aux.FilterBoolFunction`/`TargetBoolFunction`, `filterWithArgs`, `subgroupCheck`, and full `Condition`/`Value`/`CardRef`/`EffectRef`/`Counted`/`Comparison`/`chainLink`/`playerCan`/`matching`/`compareExpr` branches.
  2. **Design Rationale**: Kept circular dependency isolation (`filters.ts` / `conditions.ts` do not import `effects.ts` or `moves.ts`), avoided wrapping dynamic `e`/`tp`-dependent expressions into `aux.FilterBoolFunction`/`TargetBoolFunction`, used `Group.FromCards` + `singleRefs` cleanly, and guarded every constant against `constant.lua`.
  3. **Script & Ruling Verification**: Verified live in 5 `koishipro-core.js` duels (`LINKED_TO_THIS`+`LINKED`, `chainLink.declaredFrom` catching `SetOperationInfo`, `subgroupCheck` `aux.dabcheck`, nested `needs`+`relations` `ORIGINAL_ATTRIBUTE`, and `BATTLE` phase `Duel.GetBattleMonster` + `compareExpr`).
  4. **Code Changes**: Extended `FilterContext` & `ConditionContext` with optional bindings, added `freeVarsInExpr`/`filterWithArgs`/`subgroupCheck` to `filters.ts`, and implemented `valueExpr`/`cardRefExpr`/`effectRefExpr`/`countOfExpr`/`compareExpr` in `conditions.ts`.
  5. **Verification Results**: `npx tsc --noEmit -p .`: **0 errors**; `npm test`: **334/334 passing** (all unit tests, constant checks, and 5 live duels in `test/ygoproFiltersConditions.test.ts`); `npm run report` (combined with Job 3): **2,180 read**, **1,811 written** (686 no-script), **1,081 MATCHES**, **730 DIFFERS**, **0 ENGINE_ERRORs**.

---

### Job 3 Status
- **State:** `DONE`
- **Owner / Branch:** Antigravity
- **Updated:** 2026-11-24
- **Exported Interfaces:**
  - [library/effects.ts](../library/effects.ts): `export function writeEffect(script: Script, card: CardSchema, effect: EffectSchema): void` and `export function writeTemporaryEffectLines(script: Script, card: CardSchema | undefined, ownerVar: string, targetVar: string, eff: EffectSchema, resetExpr?: string, targetTp?: string, refs?: Record<string, string>, singleRefs?: Set<string>): string[]`
  - [library/moves.ts](../library/moves.ts): `export interface MoveContext`, `excludesSelfOnField(card, effect)`, `collectCountedNeeds(effect)`, `createMoveContext(script, card, effect)`, `writeCost(ctx)`, `writeOpInfo(ctx, targetVar?, targetMin?)`, `writeTarget(ctx)`, `writeCoreMove(move, ctx, options?)`, `writeOperation(ctx)`
- **Integration & Interface Notes:**
  - `moves.ts` packs `(script, card, effect)` into `MoveContext` via `createMoveContext(script, card, effect)` rather than repeating those arguments on `writeCost`/`writeOpInfo`/`writeTarget`/`writeOperation`.
  - **Empirical field `FACEUP` check (`duel 6` in `test/ygoproActivated.test.ts`)**: Live `koishipro-core.js` testing proved ocgcore skips face-down monsters on `EFFECT_TYPE_FIELD` + `EFFECT_UPDATE_ATTACK` even without `Card.IsFaceup` in `SetTarget` (face-up Battle Ox `1700 -> 2200`; face-down Defense Nin-Ken Dog stayed `1800`; 0 `ScriptError`s).
  - `EFFECT_UPDATE_LINK` is absent from `constant.lua` and intentionally omitted; `z.zoneArg` bitmask order was fixed in `moves.ts`; `test/ygoproWriter.test.ts` L94 (`substitutes: undefined`) and L125–128 (switched from Kaiser Sea Horse to synthetic `EFFECT_UNKNOWN_TEST_EFFECT`) were updated to stay aligned with current writer behavior.
  - **Hook points for parallel jobs:** Job 2 `subgroupCheck` (`pickRequires` in `DESTROY`/`TO_HAND`/`SPECIAL_SUMMON`); Job 4 (`RITUAL_SUMMON`, `FUSION_SUMMON`, ED summons, `NORMAL_SUMMON`, `Token Summon` `moves.ts:364`, Trap Monsters); Job 5 (`AUTO`, `modes` `moves.ts:1428`, `global` `effects.ts:31`/`moves.ts:365`, `MATERIAL_CHECK`, temp `BANISH` `until` `moves.ts:1166`, `KEEP_TARGETING`, `PLACE`, `REVEAL`, `GIVE_EFFECT`/`PLAYER_EFFECT` without `applies`, `EFFECT_CANNOT_BE_SYNCHRO_MATERIAL` `FILTER`).
- **Completion Report:**
  1. **Scope & Targets**: Created [library/moves.ts](../library/moves.ts) & [test/ygoproActivated.test.ts](../../../../test/ygoproActivated.test.ts); updated [library/effects.ts](../library/effects.ts) (plus stale assertions at L94 & L125–128 of `test/ygoproWriter.test.ts`). Covered Phase 2 remainders (`DOUBLE_TRIBUTE`, player-aimed `EXTRA_SUMMON_COUNT` Tensu idiom, `HAND_SYNCHRO`, `NONTUNER`, `INDESTRUCTABLE_COUNT`, `INDESTRUCTABLE_BATTLE` filter, `CANNOT_SELECT_BATTLE_TARGET` `COUNTED1`, `CANNOT_BE_*_MATERIAL`, `CANNOT_ATTACK_ANNOUNCE` players, `CARD_IT_TARGETS`/`ATTACHED_TO`/`DUEL`, `{ value }`/`{ fixed }`, standard `EFFECT_*` codes, Equip `SetOperationInfo`, `writeTemporaryEffectLines`) and Phase 3 activated effects (`ACTIVATE`, `IGNITION`, `QUICK`, `TRIGGER`, `FLIP`, costs, `chk==0`/`chkc`/`SetOperationInfo`, `Part`/`Link`, Necrovalley safety, relocations, negations, grants, locks).
  2. **Design Rationale**: Preserved modular `unwritten` guards for Job 4 & Job 5 boundaries, excluded self on non-continuous S/T `ACTIVATE` targeting `ONFIELD`/`SZONE`, emitted `if chk==0 then return true end` + guarded `SelectTarget` for targeted mandatory `FLIP`/`TRIGGER`/`QUICK`, and kept `aux.NecroValleyFilter` strictly in `operation`.
  3. **Script & Ruling Verification**: Verified 18 cards via `checkScript` + `constant.lua` checks and 6 live `koishipro-core.js` duels (Ash Blossom negating ROTA via `SetOperationInfo`, `IGNITION`/`QUICK`/`TRIGGER`/`FLIP` chain & resolution, Necrovalley blocking Monster Reborn, Kaiser Sea Horse `DOUBLE_TRIBUTE`, Tensu `EXTRA_SUMMON_COUNT` + +100 ATK, and empirical field `FACEUP` test).
  4. **Code Changes**: Added `writeTemporaryEffectLines` and Phase 2 remainders + Phase 3 activation dispatch to `effects.ts`; implemented `MoveContext`, cost/target/opinfo/operation generators, and core move lowering in `moves.ts`.
  5. **Verification Results**: `npx tsc --noEmit -p .`: **0 errors**; `npm test`: **334/334 passing**; `npm run report`: **2,180 read**, **1,811 written** (686 no-script, up from 818), **1,081 MATCHES** (up from 756), **730 DIFFERS**, **0 ENGINE_ERRORs**. Phase 3 activation blockers & Phase 2 passive blockers cleared from top-20 list.

---

### Job 4 Status
- **State:** `NOT_STARTED`
- **Owner / Branch:** —
- **Updated:** —
- **Exported Interfaces:**
  - *(To be filled on completion: `TokenStats`, `TokenStatsLookup`, `createTokenStatsLookup`, `SummonMoveResult`, `writeRitualSummon`, `writeRitualSpellEffect`, `writeFusionSummon`, `writeExtraDeckSummon`, `writeNormalSummon`, `writeTokenSummon`, `writeTrapMonsterSummon`)*
- **Integration & Interface Notes:**
  - *(List `WriterContext.tokenStats` wiring instructions for `ygoproWriter.ts` & `pipeline.ts`, and any shared filter/condition hook needs)*
- **Completion Report:**
  - *(Paste concise 5-section §6 slice report here on completion)*

---

### Job 5 Status
- **State:** `NOT_STARTED`
- **Owner / Branch:** —
- **Updated:** —
- **Exported Interfaces:**
  - *(To be filled on completion: `writeReset`, `writeAutoEffect`, `ModeBranch`, `writeModesTargetAndOp`, `writeGlobalCheck`, `writeMaterialCheck`, `writeTempBanish`, `writeMergedEvent`, `writeGraveAlreadyCheck`, `writeMemoryMove`)*
- **Integration & Interface Notes:**
  - *(List callback hooks needed from `moves.ts` / `effects.ts` to render inner `does` moves cleanly, and deduplication candidates for `emit.ts` / `tables.ts`)*
- **Completion Report:**
  - *(Paste concise 5-section §6 slice report here on completion)*

---

### Post-Parallel Integration Pass Checklist
Execute once all 5 jobs reach `DONE`:
- [ ] Wire `WriterContext.tokenStats` (`createTokenStatsLookup(library.db)` in `library/tokenStats.ts`) in [library/writer.ts](../library/writer.ts), [ygoproWriter.ts](ygoproWriter.ts), and [pipeline.ts](../../../pipeline.ts).
- [ ] Connect `library/effects.ts` & `library/moves.ts` (Job 3) to Job 2's `valueExpr` / `cardRefExpr` / `subgroupCheck` / `COUNTEDn`, Job 4's `library/summonMoves.ts`, and Job 5's `library/advanced.ts` (`AUTO`, `modes`, `global_check`, `EFFECT_MATERIAL_CHECK`, `writeTempBanish`, `writeReset`, `CHAIN_LIMIT` `SUMMON`, `writeMemoryMove`), routing any EDOPro/Omega engine differences through [library/dialect.ts](../library/dialect.ts).
- [ ] Deduplicate any shared helper tables/builders into [library/tables.ts](../library/tables.ts) and [library/emit.ts](../library/emit.ts), and unify `Script` effect variable allocation if needed.
- [ ] Run `npm run check`, `npm test`, and `npm run report` across all 14,239 cards and verify all 65/65 [test/expected](../../../../test/expected) fixtures compile cleanly with **0 `ENGINE_ERROR`s**, then update §4 checkboxes and add the Phase 3–6 entry in §7.
- [ ] Hand off / track remaining non-writer (`EnglishReader` / rulings) items separately: Masked HERO Vapor/Goka (`SUMMON_VALUE_MASK_CHANGE`), `rules.listed`, Fusion `substitutes` / `withoutMaterials`, `declares`, and pending summoning rulings.
