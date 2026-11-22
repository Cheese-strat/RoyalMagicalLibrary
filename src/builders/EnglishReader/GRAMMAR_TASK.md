# EnglishReader Grammar — Status Board & Parallel Task Queue

This file is the **living status board** on `main` for EnglishReader grammar progress, settled schema decisions, non-negotiable constraints, and active parallel tasks. Workers should treat this file as **read-only** while executing a parallel task; the coordinator updates the status table and shared docs (`grammar.ts`, `README.md`, `GRAMMAR_TASK.md`) after each wave merges.

## 1. Current Baseline & Status Board (2026-11-23)

- **Corpus (`official/ygopro-database/locales/en-US/cards.cdb`, 14,239 cards):**
  - **2,038** read completely (`readOk`, up **+85** from 1,953 after Wave 2: Tasks 6–10 alone +69, their interactions +5, the coordinator's follow-ups +11)
  - **2,364** pre-PSCT (ignored by policy)
  - **266** `names`-stage stops (broken quoted names / ignored by policy)
  - **9,571** PSCT `sentences`-stage stops remaining
- **Verification baseline:** `npm run check` (`0` TS errors), `npm test` (`240/240` passing across `test/*.test.ts`, `0` ambiguities, `0` non-`TextStop` errors).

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
     - Halving ATK / DEF / burn damage / LP gain (`"equal to half its original ATK"`): `round: "UP"` (`math.ceil(x / 2)` — Task 4 is right; older Lua scripts like `c4446672.lua` / `c53981499.lua` using `math.floor` are script bugs, while `c24689197.lua` uses `math.ceil`).
     - **`"pay half your LP"`**: **remaining** LP rounds up (`ceil(LP / 2)`, so 1 LP stays 1 LP), which means the **cost paid** (`PAY_LP.amount`) is **`round: "DOWN"`** (`{ divide: [{ lifePoints: "OWN" }, 2], round: "DOWN" }`, matching `c41420027.lua` Solemn Judgment and `c8949584.lua` A Hero Lives).
2. **Top-or-bottom Deck choice (`Move.deckPlace` — Task 9):**
   - For Kewl Tune Cue (`16387555`) and the other `"place ... on the top or bottom of the Deck"` cards (**18** stops), two-valued `deckPlace: ["DECKTOP", "DECKBOT"]` means the player chooses top or bottom as the move resolves (paralleling `Move.position: ["FACEUP_ATTACK", "FACEUP_DEFENSE"]`). Clarify in `cardSchema.ts` JSDoc; no `modes` inside move lists needed.
3. **Activating a card directly from Deck/GY (`MoveName` `"ACTIVATE_CARD"` — Task 9):**
   - Add `"ACTIVATE_CARD"` to `MoveName` in `src/lib/cardSchema.ts` (distinct from `"PLACE"`: puts the card in its zone as an activation and runs its activation legality/cost/Field Spell activation events, matching `c7496001.lua` Springans Booty and `c22900598.lua` Vampire Takeover).
4. **Fusion Substitutes (`named-fusion-materials-allow-substitutes` — Task 6):**
   - Add an `ADDITION` ruling setting `substitutes: true` on `FUSION` summons whose materials name specific cards, unless the card's text sets `substitutes: false` (`"can only be done with the above Fusion Materials"`). Unblocks the YGOPRO writer's Fusion substitute check cleanly.
5. **Kewl Tune Rotary (`17209452`)**: Keep `NOT_SELF` on the revealed Tuner (script agrees) and keep Normal Summon hand-only (Gemini Monster Zone re-summon belongs to general Gemini rules).

---

## 3. Non-Negotiable Rules & Parallel Execution Ground Rules

1. **No `"words"` fallback; ignore broken, pre-PSCT & DB-contradicts-text cards**:
   - Ignore pre-PSCT (pre-2014) wordings (`"Graveyard"`, `"Magic Card"`, `"Life Points"`, `"-Type"`, `"removed from play"`), broken quoted names (`22873798` `"Hyenas"` — `266` `names`-stage stops), and DB-contradicts-text anomalies (`Genex Gaia`). Also skip one-off archaic/unique texts listed in Task 3 (`Gaiodiaz`, `Yaguramaru`, `Trishula`, `Armed Dragon Catapult Cannon`).
2. **Factor tails & prevent overlap**: Reuse `listPatterns` / `commaTailPatterns` ([shared.ts](grammar/shared.ts)) and existing combinators. Guard overlaps with `undefined` or `NoReading` so ambiguities stay `0` and `located()` + `textAlone(card)` round-trips pass.
3. **Cross-check scripts with salt**: Check `official/ygopro-scripts/c<code>.lua` alongside `db-ygoresources-com/yugioh-faq-history`; card text + official rulings win over script bugs (e.g. `c4446672.lua` floor rounding, `c16387555.lua` `GetOriginalType()`, `Blockout Curtain` missing OPT).
4. **Parallel Execution Isolation Rules (Wave 2: Tasks 6–10):**
   - **Read-only shared files during parallel work** (coordinator updates after merge):
     - `src/builders/EnglishReader/grammar/shared.ts`
     - `src/builders/EnglishReader/phrases.ts` (if Task 6 doesn't need to edit `phrases.ts`, keep helpers in `text.ts`/`konamiReader.ts`; otherwise note explicitly)
     - `src/builders/EnglishReader/grammar.ts`
     - `src/builders/EnglishReader/README.md`
     - `src/builders/EnglishReader/GRAMMAR_TASK.md`
     - `test/konamiReader.test.ts`
     - `src/builders/scriptWriters/*`, `test/ygoproWriter.test.ts`, `src/cli.ts`, `src/pipeline.ts` (never touch)
   - **Schema isolation (`src/lib/cardSchema.ts`)**: ONLY **Task 9** edits `cardSchema.ts` in Wave 2 (`MoveName` `"ACTIVATE_CARD"` + `deckPlace` JSDoc). Tasks 6, 7, 8, and 10 do NOT touch `cardSchema.ts`.
   - **Unique new kind names**: Every worker must use only its reserved new kind names (guaranteed disjoint from all existing kinds and sibling tasks).

---

## 4. Wave 2 Results & What It Left Open (2026-11-23)

Each task's report is in its commit message and the conversation that ran it; this is what the next wave needs.

- **Merged follow-ups (coordinator):** effects.ts reads Task 10's `sharedFirstTimeRule` under one `SOFT` limit (`826e6ff4`); "them" in a moment of a battle is both battling monsters, and a resolution's move of this card mentions it, replacing Task 9's `unmentioned` guard (`58346092`, +3: Dinomist Stegosaur, Red-Eyes Black Meteor Dragon, Centur-Ion Gargoyle II); "place X {szoneAsCardMod}" replaces Packbit's own pattern (`6992e19a`, +8). Task 6's ruling gave 60 already-reading Fusion Monsters `substitutes: true`, each matching its script (Artmage Diactorus's expected file updated).
- **Counts the board had wrong:** "As long as this card remains face-up on the field" is pre-PSCT only; "If this card is equipped to a monster:" isn't a header (the colon forms are "While this card is equipped to a monster:"); Mokey Mokey Adrift has no Gemini reminder; Naturia Camellia already read; Grid Rod's "first time" is an Equip Spell rule (rules.ts), not a move.
- **Schema decisions needed:**
  - `CardFilter.states` `ACTIVATED_THIS_TURN` for "if this card was activated this turn:" (**12** stops).
  - `Replacement.cost` as `MoveName | MoveName[]` (Revealer of the Ice Barrier's "discard, or send … from your hand to the GY").
  - "Tribute itself" in `COST_REPLACE` is written `card: {among: [CHAIN_LINK_CARD]}`; an `itself: true` field may be clearer.
  - Fateful Adventure's "a monster … equipped with an Equip Spell": no CardFilter says "equipped with".
  - Runick's ", but skip your next Battle Phase after activation" (**8**): an activation-time `SKIP_BP` and a "next Battle Phase" duration `until` can't say.
- **Grammar left open:**
  - "(even if this card leaves the field)" (**124** stopped cards contain it; only 2 read once it means nothing): an optional, meaningless tail after `cardEffectDuration` or in `resolution`.
  - moves.ts `moved`: "that Special Summoned monster(s)" (EVENT_CARDS, Evilswarm Nightmare), "this card you control or from your GY" (Prank-Kids Meow-Meow-Mu), "Xyz Material(s) from another Xyz Monster(s) you control" (Zoodiac Gathering), "this equipped card".
  - "add {moved} to your hand" sets no `player`, so cards taken from the opponent would go to their owner's hand; once it sets `player: "OWN"`, cards.ts can read "from their {placeList}" (+2: Amazoness Chain Master, Spiritual Water Art - Aoi).
  - "Set X directly from your Y to your Spell & Trap Zone"; "Field Spell" as a card noun (unblocks ACTIVATE_CARD's cards); Rocket Warrior's "During your Battle Phase, …"; move-level "this turn, this card cannot be destroyed".
  - Pronouns inside an effect a move gives aren't resolved against the outer effect (`finishEffect` with `nested` starts a fresh `References`): fixing it unblocks "destroy/banish it during the End Phase of this turn", most of the **29** End Phase stops.
  - Optional: `ACTIVATE_CARD` in `LEAVES_GRAVE`, so activating from the GY gets LEAVE_GRAVE (Necrovalley).
- **For Cheesestrat:**
  - "Cannot be used as X Material the turn it is X Summoned" uses `summonedBy` + `ARRIVED_THIS_TURN` (spec card 23656668), while Task 7's summon-turn locks use `happened` (a Flip Summoned monster may not have arrived this turn). One mechanism would change 23656668's expected RML.
  - A card that reads "Once per turn, this card cannot be destroyed" has a per-card count (Dark Resonator's); whether flipping it face-down and back up in one turn gives the count back depends on the writer, and no ruling was found.
  - Runick Golden Droplet's script skips the Battle Phase on resolution, but the text says "after activation": check Konami's FAQ.
  - c55428242's script checks both "Trap Hole" and "Hole" archetypes where the text names only "Hole".

---

## 5. Remaining Backlog (After Wave 2)
- **Remaining Kewl Tune cards**: Crackle & Clip (look at opponent's Extra Deck + banish until End Phase), Playlist / Loudness War / B2B / Synchro / Remix (`apply these effects in sequence`, apply GY Synchro Material effect, choose 2 -> add 1 / Special Summon other).
- **Rest of `"Activate this card by ..."`**: `"declaring"` (**6**), `"choosing"` (**2**), `"placing N counters on it"` (**3**), Shattered Axe, and `notes/implied-kept-targets.md`.
- **Spell Counters & Trap Monsters**: `"place 1 Spell Counter on this card"` (**87** stops), `"Special Summon this card as an Effect Monster"` (**24** stops), E.C. Counters (`Enneacraft` **10** stops).
- **Remaining non-destruction replacements**: `SEND_REPLACE` with choice (`Madolche Chateau`, `Neos Fusion`), `DAMAGE_REPLACE` (`Black-Winged Dragon`, `Muscle Medic`), Draw Phase replacements (`"instead of conducting your normal draw"`).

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
