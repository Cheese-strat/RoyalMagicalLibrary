# EnglishReader Grammar — Status Board & Parallel Task Queue

This file is the **living status board** on `main` for EnglishReader grammar progress, settled schema decisions, non-negotiable constraints, and active parallel tasks. Workers should treat this file as **read-only** while executing a parallel task; the coordinator updates the status table and shared docs (`grammar.ts`, `README.md`, `GRAMMAR_TASK.md`) after each wave merges.

## 1. Current Baseline & Status Board (2026-11-27)

- **Corpus (`official/ygopro-database/locales/en-US/cards.cdb`, 14,239 cards via `library.cards()`):**
  - **2,164** read completely (`readOk`, up **+126** from Wave 2's 2,038 across Wave 3 Tasks 001–008)
  - **2,235** pre-PSCT (strict pre-PSCT vocabulary check; ignored by policy)
  - **266** `names`-stage stops (broken quoted names / ignored by policy)
  - **9,574** PSCT `sentences`-stage stops remaining (`0` other-stage stops)
- **Verification baseline:** `npm run check` (`0` TS errors), `npm test` (`392 passed, 0 failed, 1 skipped` across `test/*.test.ts`, `0` ambiguities, `0` non-`TextStop` errors), **39** applied rulings (`37` general + `2` card) and **6** waiting.

| Task | Status | Scope / Target Slice | Exclusive Owned Files | Schema / Core / Ruling Touch | Dedicated Test File |
| --- | --- | --- | --- | --- | --- |
| **Slice 3** | **Done (`131912a2`)** | Destruction replacements (`1,708 -> 1,721`) | `grammar/effects.ts`, `finish.ts`, `cardSchema.ts` | `Replacement` (destruction) | `test/konamiReader.test.ts` |
| **Task 1** | **Done (`c56afa31`)** | `cards.ts`: `"that mentions X"`, `"Special Summoned from..."`, `"this card points to"` post-mod, compound places (`1,721 -> 1,742` solo) | `grammar/cards.ts` | None | `test/grammar_cards.test.ts` |
| **Task 2** | **Done (`801f7bb6`)** | `rules.ts`: `"The first time"` (`noTurnReset`), Link subjects, `AVOID_BATTLE_DAMAGE`, Pendulum locks, Gemini rule, `DEFENSE_ATTACK` | `grammar/rules.ts` | `cardSchema.ts`: `Applied.noTurnReset` | `test/grammar_rules.test.ts` |
| **Task 3** | **Done (`79e24ce1`)** | `text.ts`: Rank-Up (`57` FAQs), Contact Fusion (`"the above cards"`), material restrictions (`CONDITION`), `up to N per turn` | `grammar/text.ts`, `konamiReader.ts`, `phrases.ts` | `rulings/general/material-restrictions-are-not-effects.json` | `test/grammar_text.test.ts` |
| **Task 4** | **Done (`5a16a572`)** | `moves.ts` + `act.ts`: burn `DAMAGE` / `GAIN_LP` (round UP), `", up to the number of"`, `"with different names"`, multi-targets, face-down flip, mill, `ATTACH`, direct Deck Set, Kewl Tune Rotary | `grammar/moves.ts`, `grammar/act.ts` | None | `test/grammar_moves_act.test.ts` |
| **Task 5** | **Done (`ba63d1d6`)** | `effects.ts` + `finish.ts`: `COST_REPLACE` (Walpurgis/Bystreet/Scroll/S-Force/Ursarctic), redirects (`UNCLASSIFIED`), battle/draw/GY triggers, `nowOn` count guard | `grammar/effects.ts`, `finish.ts` | `cardSchema.ts`: `Replacement` union; `rulings/general/a-redirect-applies-as-the-card-leaves.json` | `test/grammar_effects.test.ts` |
| **Task 6 (Wave 2)** | **Done (`ec817cee`)** | `text.ts` + `konamiReader.ts`: `"This effect cannot be negated."`, Gemini reminder, after-equip `"If it would be destroyed"`, `named-fusion-materials-allow-substitutes` ruling | `src/builders/EnglishReader/grammar/text.ts`, `src/builders/EnglishReader/konamiReader.ts` | `rulings/general/named-fusion-materials-allow-substitutes.json` | `test/grammar_w2_text.test.ts` |
| **Task 7 (Wave 2)** | **Done (`686c6e50`)** | `effects.ts` + `finish.ts`: Gemini `selfPlaces`, `"Cannot attack the turn it is Summoned"`, battle rules with no moment, remaining `COST_REPLACE` (detach, `"Tribute itself"`, Revealer, Camellia), `"change that Special Summoned"` | `src/builders/EnglishReader/grammar/effects.ts`, `src/builders/EnglishReader/finish.ts` | None | `test/grammar_w2_effects.test.ts` |
| **Task 8 (Wave 2)** | **Done (`1a3bed9e`)** | `cards.ts`: `"for each monster they control"`, `"in/to your Spell & Trap Zone"` (`as a Continuous Spell/Trap`), `"ATK less than or equal to"`, compound GY/banish/field places | `src/builders/EnglishReader/grammar/cards.ts` | None | `test/grammar_w2_cards.test.ts` |
| **Task 9 (Wave 2)** | **Done (`dba95eec`)** | `moves.ts` + `act.ts`: `"pay half your LP"` (`fractions-round-up`), top-or-bottom `deckPlace` (`Kewl Tune Cue`), `"destroy those monsters"` (`Dinomist Stegosaur`), move-level `"first time"` (`Tyrant Dino Fusion` / `Purrely Happy Memory`), `"Activate 1 X directly from your Deck"` (`ACTIVATE_CARD`) | `src/builders/EnglishReader/grammar/moves.ts`, `src/builders/EnglishReader/grammar/act.ts` | `src/lib/cardSchema.ts` (**ONLY** `MoveName` `"ACTIVATE_CARD"` & `deckPlace` JSDoc); `rulings/general/fractions-round-up.json` | `test/grammar_w2_moves_act.test.ts` |
| **Task 10 (Wave 2)** | **Done (`87424e95`)** | `rules.ts`: shared-limit `"Once per turn, the first time a(n) X..."` (`Fateful Adventure`), `"an Equip Card, the equipped monster"`, `"while face-up on the field, this card is also..."`, `"this card cannot be destroyed"`, hand-activation & Runick skips | `src/builders/EnglishReader/grammar/rules.ts` | None | `test/grammar_w2_rules.test.ts` |
| **Task 001 (Wave 3)** | **Done (`71ce5c5f`)** | Nested `References` inheritance (`finish.ts`) & delayed End Phase moves (`moves.ts`, `act.ts`) | `finish.ts`, `grammar/moves.ts`, `grammar/act.ts` | None | `test/grammar_w3_nested_refs.test.ts` |
| **Task 002 (Wave 3)** | **Done (`71ce5c5f`)** | Wave 2 grammar leftovers: `"(even if this card leaves the field)"`, `"from their GY"`, `"that Special Summoned monster(s)"`, `"Field Spell"`, Zoodiac Gathering detach, `ACTIVATE_CARD` `LEAVE_GRAVE` | `grammar/cards.ts`, `grammar/moves.ts`, `grammar/effects.ts`, `finish.ts` | None | `test/grammar_w3_leftovers.test.ts` |
| **Task 003 (Wave 3)** | **Done (`71ce5c5f`)** | Wave 2 schema extensions: `ACTIVATED_THIS_TURN`, `COST_REPLACE` `MoveName[]` & `itself`, `CardFilter.equipped`, `NEXT_OWN_BATTLE_PHASE` Runick Battle Phase skip | `cardSchema.ts`, `grammar/cards.ts`, `grammar/effects.ts`, `grammar/moves.ts`, `grammar/rules.ts` | `cardSchema.ts` | `test/grammar_w3_schema_extensions.test.ts` |
| **Task 004 (Wave 3)** | **Done (`71ce5c5f`)** | Remaining Kewl Tune cards (`14/14` reading): `APPLY_EFFECT`, `"apply these effects in sequence"`, `EMZONE`, look-at-Extra-Deck / choose-2 moves | `cardSchema.ts`, `grammar/act.ts`, `grammar/moves.ts`, `grammar/effects.ts` | `cardSchema.ts`: `APPLY_EFFECT`, `EMZONE` | `test/grammar_w3_kewl_tune.test.ts` |
| **Task 005 (Wave 3)** | **Done (`71ce5c5f`)** | Named counters (`strings.conf` lookup, `ADD_COUNTER`, `REMOVE_COUNTER`, `CardRules.counterLimits`, `"Each time a Spell Card is activated..."` `AUTO` on `CHAIN_SOLVED`) | `cardSchema.ts`, `library.ts`, `parts.ts`, `grammar/moves.ts`, `grammar/effects.ts`, `grammar/rules.ts` | `rulings/general/placing-counters-each-time-makes-no-chain-link.json` | `test/grammar_w3_counters.test.ts` |
| **Task 006 (Wave 3)** | **Done (uncommitted)** | Trap Monsters (`Move.monster`, `stillTrap`, `"If Summoned this way:"`, narrowed `a-traps-trigger-effects-are-spell-speed-2` for monster-zone / own-Summon triggers) | `cardSchema.ts`, `grammar/moves.ts`, `grammar/effects.ts`, `grammar/cards.ts`, `finish.ts`, `konamiReader.ts` | `rulings/general/a-traps-trigger-effects-are-spell-speed-2.json` | `test/grammar_w3_trap_monsters.test.ts` |
| **Task 007 (Wave 3)** | **Done (uncommitted)** | Remaining `"Activate this card by ..."` (`DECLARE`, activation-time `ADD_COUNTER`, `IN_DECLARED_ZONE`, `DECLARED` race/attribute, `WHILE_TARGETING` for `Shattered Axe`, `Nephe Shaddoll Fusion` & `Shattered Axe` card rulings) | `cardSchema.ts`, `grammar/act.ts`, `grammar/text.ts`, `grammar/rules.ts`, `grammar/effects.ts`, `grammar/moves.ts`, `finish.ts`, `konamiReader.ts` | `rulings/cards/nephe-shaddoll-fusion-declares-another-attribute.json`, `rulings/cards/shattered-axe-loses-atk-without-a-chain.json` | `test/grammar_w3_activate_by.test.ts` |
| **Task 008 (Wave 3)** | **Done (uncommitted)** | Non-destruction replacements: `SEND_REPLACE` (`Madolche Chateau`, `Neos Fusion` composite `DESTROY_REPLACE` + `SEND_REPLACE`), `DAMAGE_REPLACE` (`Black-Winged Dragon`), `REVERSE_DAMAGE` (`Muscle Medic`, `Rainbow Life`), `PREDRAW` normal draw (`Gearbreed`, `Freed`, `Astral Force`) | `cardSchema.ts`, `grammar/effects.ts`, `grammar/text.ts`, `grammar/moves.ts`, `finish.ts` | `cardSchema.ts`: `Replacement`, `Who: "REPLACED_CARDS"` | `test/grammar_w3_replacements.test.ts` |

---

## 2. Settled Conventions & Resolved Schema Decisions

### Effect Classification (`finish.ts` `classOf` & `cardSchema.ts`)
- **`CONDITION`**: Non-effect card text (*効果外テキスト* — `summonCondition()`, `"Equip only to ..."`, Kewl Tune hand-Synchro, material restrictions per `material-restrictions-are-not-effects`). Always gets `CANNOT_DISABLE` and `UNCOPYABLE` from `finishEffect`; opt-out of `"use each effect"` limits.
- **`UNCLASSIFIED`**: Monster effect classed by Konami's FAQ as none of Ignition / Trigger / Quick / Continuous — inferred by `classOf` when a monster's passive (`CONTINUOUS` or `AUTO`) effect applies off the field too (`where` outside `ON_FIELD`, e.g. GY/hand replacements or Gemini GY Normal Monster treatment), is a Summon material treatment (`DOUBLE_TRIBUTE`, `NONTUNER`), or is a leave-field/GY redirect (`a-redirect-applies-as-the-card-leaves`, which also gets `CANNOT_DISABLE` and no `from` range because it applies even under Skill Drain or in a Spell & Trap Zone). Negatable (except redirects); excluded from `"use each effect"` limits.
- **`AUTO`**: Non-chain event/operation effects (Clear Wing, Clown Crew Meteor, Nervedo, Fabled Realm's Revival, on-field monster & Spell/Trap/Pendulum replacements, and Spell/Trap cost replacements like Witchcrafter Walpurgis / Bystreet / Scroll). `"you can"` is `does[0].optional = true` (since `mandatory` is only for `TRIGGER`/`QUICK`/`FLIP`).
- **Summons (`SummonMethod.kind?` / `ExtraMaterials.kind?: "UNCLASSIFIED" | "CONDITION"`)**:
  - `unclassifiedProcedure` ([shared.ts](grammar/shared.ts)): player-chosen Special Summon procedures (`"(If ...,) you can Special Summon this card (from your hand)"`) and no-Tribute Normal Summons (`special-summon-and-no-tribute-procedures-are-unclassified`).
  - `conditionProcedure`: `"Must (first) be ..."`, `"You can also Xyz Summon..."` (Rank-Up), Contact Fusion procedures (`"the above cards"`, defaulting `from: ["EXTRA"]` when `"from your Extra Deck"` is omitted), and `"You can Tribute Summon this card by Tributing ..."`. Keep Contact Fusion's uniform `located()` face-up check (no special-case simplifier).
- **`CardRules.onlyOne`**: Unclassified effect (negatable); documented on the type.
- **Kept targets (Decision B)**: `"Activate this card by targeting ..."` (`act.ts`, `keptActivation`) sets `ACTIVATE` ending in `KEEP_TARGETING`, with rule-only resolutions as `CONTINUOUS` `to: "CARD_IT_TARGETS"` and link events as `AUTO` with `contains(EVENT_CARDS, CARD_IT_TARGETS)`.

### Replacements & Redirects
- **Destruction replacements (`DESTROY_REPLACE`)**: `eventOf: "SELF" | "ANY"`, `replaces: { card, count }`, `does` = what happens instead. `REASON_REPLACE` and `STATUS_DESTROY_CONFIRMED` are general rules emitted by writers. `nowOn` rejects `s.count !== one || s.upTo`.
- **Cost replacements (`COST_REPLACE`)**: `replaces: { cost, card?, count, forEffect }` (Witchcrafter Walpurgis, Bystreet, Scroll, S-Force World Sorting / Retroactive, Ursarctic Departure). Never imitate YGOPRO's card-ID player flags (`32353566`, `83289866`) in RML — RML stays declarative and script writers emit engine-specific hooks.
- **Redirects (`LEAVE_FIELD_REDIRECT` / `TO_GRAVE_REDIRECT`)**: `"If this face-up card would leave the field, banish it instead"` (`Floowandereeze & Robina`, `Core of Chaos`) and `"would be sent from the field to the GY, place it on top of the Deck instead"` (`Archlord Kristya`) stay `CONTINUOUS` `Applied` (becoming `UNCLASSIFIED` with `CANNOT_DISABLE` and no `from` range on monsters per `a-redirect-applies-as-the-card-leaves`). Keep `TO_GRAVE_REDIRECT` on Kristya — YGOPRO writers convert it to `LEAVE_FIELD_REDIRECT` + GY destination check.

### `"The first time ... would be destroyed"` (`EFFECT_INDESTRUCTABLE_COUNT`)
- **`Applied.noTurnReset?: true`** (done in Task 2): Omitted = resets each turn (`Dream Shark`, `Witchcrafter Bystreet`, `62368221.json`); `true` = never resets across turns (`EFFECT_FLAG_NO_TURN_RESET`: `Empty Machine`, `Purrely Happy Memory`, `Tyrant Dino Fusion`).
- **Correction**: `Catoblepas` (`45955628`) is `"once, until the end of the next turn, that card cannot be destroyed"`, not `"the first time"`.
- **Shared limit (`Fateful Adventure`, Task 10)**: `"Once per turn, the first time a(n) X would be destroyed..."` sets `INDESTRUCTABLE_COUNT` alongside `EffectSchema.limit: SOFT` (one shared count across matching cards per turn).

### Wave 2 Resolved Schema & Ruling Decisions (2026-11-22)
1. **Halving & LP rounding (`fractions-round-up` ruling — Task 9):**
   - Under Konami's *Perfect Rulebook*, fractional values resulting from halving round **up** (`ceil`):
     - Halving ATK / DEF / burn damage / LP gain (`"equal to half its original ATK"`): `round: "UP"` (`math.ceil(x / 2)` — older Lua scripts like `c4446672.lua` / `c53981499.lua` using `math.floor` are script bugs, while `c24689197.lua` uses `math.ceil`).
     - **`"pay half your LP"`**: **remaining** LP rounds up (`ceil(LP / 2)`, so 1 LP stays 1 LP), which means the **cost paid** (`PAY_LP.amount`) is **`round: "DOWN"`** (`{ divide: [{ lifePoints: "OWN" }, 2], round: "DOWN" }`, matching `c41420027.lua` Solemn Judgment and `c8949584.lua` A Hero Lives).
2. **Top-or-bottom Deck choice (`Move.deckPlace` — Task 9):**
   - For Kewl Tune Cue (`16387555`) and the other `"place ... on the top or bottom of the Deck"` cards, two-valued `deckPlace: ["DECKTOP", "DECKBOT"]` means the player chooses top or bottom as the move resolves (paralleling `Move.position: ["FACEUP_ATTACK", "FACEUP_DEFENSE"]`).
3. **Activating a card directly from Deck/GY (`MoveName` `"ACTIVATE_CARD"` — Task 9):**
   - Distinct from `"PLACE"`: puts the card in its zone as an activation and runs its activation legality/cost/Field Spell activation events (matching `c7496001.lua` Springans Booty and `c22900598.lua` Vampire Takeover).
4. **Fusion Substitutes (`named-fusion-materials-allow-substitutes` — Task 6):**
   - `ADDITION` ruling setting `substitutes: true` on `FUSION` summons whose materials name specific cards, unless the card's text sets `substitutes: false` (`"can only be done with the above Fusion Materials"`).
5. **Kewl Tune Rotary (`17209452`)**: Keep `NOT_SELF` on the revealed Tuner (script agrees) and keep Normal Summon hand-only (Gemini Monster Zone re-summon belongs to general Gemini rules).

### Wave 3 Resolved Schema & Ruling Decisions (2026-11-23 – 2026-11-27)
1. **Nested `References` inheritance (`finish.ts` — Task 001):** A nested effect whose own event mentions nothing (`PHASE_END`, `CONTINUOUS`, `FREE_CHAIN`) inherits the outer effect's referents and described picks so pronouns in delayed End Phase moves resolve without re-describing outer picks.
2. **Wave 3 schema additions (`cardSchema.ts` — Tasks 003–008):**
   - `CardFilter.states` `ACTIVATED_THIS_TURN` / `IN_DECLARED_ZONE`, `CardFilter.equipped`, `Replacement.cost` `MoveName | MoveName[]` & `itself`, `Place` `EMZONE`, `Move.until` `NEXT_OWN_BATTLE_PHASE` & `WHILE_TARGETING`, `MoveName` `APPLY_EFFECT` & `DECLARE`, `Move.monster` (`MonsterStats`, including `DECLARED` race/attribute), `CardRules.counterLimits`, `Replacement` `SEND_REPLACE` (`Count | "EACH"`), `DAMAGE_REPLACE`, `PREDRAW` (`{ normalDraw: true }`), and `Who` `"REPLACED_CARDS"`.
3. **Trap Monsters & Spell Speed (`a-traps-trigger-effects-are-spell-speed-2` — Task 006):** The Summon is the Trap's activation (Continuous Traps included). Monster-zone triggers and `"If Summoned this way:"` triggers on Trap Monsters are monster effects (Spell Speed 1), while GY triggers remain Trap effects (Spell Speed 2).
4. **Activation-time counters & `Shattered Axe` (`WHILE_TARGETING` — Task 007):** Placing counters in `"Activate this card by placing N counters on it"` is `onActivation` (not an effect / not a cost, per Konami FAQs 16864, 5668, 20556). `Shattered Axe` (`12117532`) uses `until: ["WHILE_TARGETING"]` on `CARD_IT_TARGETS` + card ruling `shattered-axe-loses-atk-without-a-chain` (FAQ 6159); `Nephe Shaddoll Fusion` (`60226558`) keeps its Attribute restriction in card ruling `nephe-shaddoll-fusion-declares-another-attribute` (FAQ 11579).
5. **Non-destruction replacements (Task 008):** `Madolche Chateau` (`SEND_REPLACE`, `count: "EACH"`, `REPLACED_CARDS`), `Neos Fusion` (composite `DESTROY_REPLACE` + `SEND_REPLACE` `to: ["EXTRA"]`, `count: "ALL"`, matching `c14088859.lua` `e2`/`e3`), `Black-Winged Dragon` (`DAMAGE_REPLACE`), `Muscle Medic` / `Rainbow Life` (`REVERSE_DAMAGE`), and `PREDRAW` normal draw replacements (`replaces: { normalDraw: true }`).

---

## 3. Non-Negotiable Rules & Parallel Execution Ground Rules

1. **No `"words"` fallback; ignore broken, pre-PSCT & DB-contradicts-text cards**:
   - Ignore pre-PSCT (pre-2014) wordings (`"Graveyard"`, `"Magic Card"`, `"Life Points"`, `"-Type"`, `"removed from play"`), broken quoted names (`22873798` `"Hyenas"` — `266` `names`-stage stops), and DB-contradicts-text anomalies (`Genex Gaia`). Also skip one-off archaic/unique texts listed in Task 3 (`Gaiodiaz`, `Yaguramaru`, `Trishula`, `Armed Dragon Catapult Cannon`).
2. **Factor tails & prevent overlap**: Reuse `listPatterns` / `commaTailPatterns` ([shared.ts](grammar/shared.ts)) and existing combinators. Guard overlaps with `undefined` or `NoReading` so ambiguities stay `0` and `located()` + `textAlone(card)` round-trips pass.
3. **Cross-check scripts with salt**: Check `official/ygopro-scripts/c<code>.lua` alongside `db-ygoresources-com/yugioh-faq-history`; card text + official rulings win over script bugs (e.g. `c4446672.lua` floor rounding, `c16387555.lua` `GetOriginalType()`, `Blockout Curtain` missing OPT).
4. **Parallel Execution Isolation Rules:**
   - **Read-only shared files during parallel work** (coordinator updates after merge):
     - `src/builders/EnglishReader/grammar/shared.ts`
     - `src/builders/EnglishReader/phrases.ts`
     - `src/builders/EnglishReader/grammar.ts`
     - `src/builders/EnglishReader/README.md`
     - `src/builders/EnglishReader/GRAMMAR_TASK.md`
     - `test/konamiReader.test.ts`
     - `src/builders/scriptWriters/*`, `test/ygoproWriter.test.ts`, `src/cli.ts`, `src/pipeline.ts` (never touch from grammar tasks)
   - **Unique new kind names**: Every worker must use only its reserved new kind names (guaranteed disjoint from all existing kinds and sibling tasks).

---

## 4. Wave 3 Results & What Remains Open (2026-11-27)

All 8 Wave 3 implementation tasks (Tasks 001–008) are complete (`readOk` **2,038 → 2,164**, **+126** cards; `0` TS errors; `392` passing tests, `0` failures, `1` skipped; `0` ambiguities; `0` non-`TextStop` errors):
- **Completed in Wave 3:** nested `References` & End Phase moves (Task 001), Wave 2 leftovers (Task 002), Wave 2 schema extensions (Task 003), all `14/14` Kewl Tune cards (Task 004), named counters via `strings.conf` (Task 005), Trap Monsters (Task 006), `"Activate this card by ..."` + `Shattered Axe` + `Nephe Shaddoll Fusion` (Task 007), and `SEND_REPLACE` / `DAMAGE_REPLACE` / `REVERSE_DAMAGE` / `PREDRAW` replacements (Task 008).
- **Still open for Cheesestrat:**
  - `"Cannot be used as X Material the turn it is X Summoned"` uses `summonedBy` + `ARRIVED_THIS_TURN` (spec card `23656668`), while summon-turn locks use `happened`.
  - Per-card `"Once per turn, this card cannot be destroyed"` count reset on flip face-down/up (`Dark Resonator`).
  - `c55428242`'s script checks both `"Trap Hole"` and `"Hole"` archetypes where the text names only `"Hole"`.
  - `notes/implied-kept-targets.md` (`26956670`, `31550470`, `80551130`) intentionally remains stopped.

---

## 5. Remaining Backlog (After Wave 3)
- **Task 014 (Pending — `.tasks/pending/014-delayed-phase-timings.md`):** Generalize delayed phase timings across every verifiable Cartesian permutation of `{Phase} × {Turn Owner} × {Turn Offset}` (End/Standby/Draw/Main/Battle Phase × this/next/opponent's next turn).
- **Top remaining PSCT `sentences`-stage stop heads (9,574 cards from the 2026-11-27 14,239-card survey):**
  - Detaching / Xyz Material clauses (`"Xyz Material from this"` — **41** stops)
  - Synchro material / Extra Deck clauses (`"or more non-Tuner monsters"` — **25**, `"from your Extra Deck,"` — **23**)
  - Lingering rest-of-turn / end-of-turn clauses (`"for the rest of"` — **22**, `"until the end of"` — **14**)
  - Pendulum Zone & Quick Effect headers (`"other Pendulum Zone: You"` — **16**, `"(Quick Effect): You can"` — **16**)
  - Conditional/restriction clauses (`", unless you control"` — **16**, `"and cannot be Special"` — **15**, `"only if you control"` — **13**, `"there is no face-up"` — **13**)
  - Trap Monsters `"with the following effect(s)"` (needs line-break preservation so bullet boundaries don't bleed into the card's own sentences).

---

## 6. Ideal Answer Format (Required for Every Completed Task)

Structure every task completion report into these **exact five sections**:

### 1. Scope & Target Kinds
- List modified/created files and exact grammar/schema kinds or ruling files.
- List target passcodes & card names (confirming pre-PSCT, broken-name, and DB-contradicts-text anomaly cards were excluded).

### 2. Pattern Design & Overlap / Classification Rationale
| Kind | Pattern / Combinator | Semantic Output (`Draft` / `Applied` / `Condition` / `CardFilter` / `Move`) | Classification (`CONDITION` / `UNCLASSIFIED` / `CONTINUOUS` / `AUTO` / `TRIGGER` / `QUICK` / `IGNITION` / `ACTIVATE`) | Reuse & Anti-Overlap Strategy |
| --- | --- | --- | --- | --- |
- Confirm: no `"words"` fallback; `0` previously reading cards lost or broken; proper kinds & flags; overlap guarded via shared combinators / factored tails / `undefined` or `NoReading`.

### 3. Script & Ruling Verification Notes
- Cite exact `official/ygopro-scripts/c<code>.lua` files and `db-ygoresources-com` FAQs / `rulings/*.json` inspected.
- Call out Lua script bugs or script-vs-text differences (confirming text + official rulings win).

### 4. Exact TypeScript Code Changes
- Summarize changes per file, keeping code modular, strictly typed, and concisely commented on non-obvious *why*.

### 5. Verification Results
- `npm run check` (`tsc --noEmit -p .`): exit code & error count (`0`).
- `npm test`: pass/fail counts (all fixtures, `rulings.test.ts` `textAlone`, new `test/grammar_w2_<task>.test.ts`, full 14,239-card `cards.cdb` sweep with `0` ambiguities and `0` non-`TextStop` errors).
- Survey delta (`readOk` before -> after, `0` cards lost, RML diff on previously reading cards, and representative newly reading sample cards).
