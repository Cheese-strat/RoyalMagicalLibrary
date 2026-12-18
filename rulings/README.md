# Agent Guide: Finding Rulings & Correct Card Interactions

This guide tells an agent working in **RoyalMagicalLibrary** how to look up official rulings, verify the correct Yu-Gi-Oh! interaction for a **card** or a **piece of card text**, classify what belongs in grammar vs. rulings vs. script-writer bridge decisions, and cite sources without guessing.

---

## 1. When to Use This Guide

Follow this workflow whenever you encounter:
- **A new grammar pattern or card-text wording** in `src/builders/EnglishReader/` (e.g., whether a clause is a cost, condition, non-effect text, or targets a player).
- **A `DIFFERS` or `ENGINE_ERROR` mismatch** in `npm run inspect` / `npm run report` against MyCard's scripts.
- **A `WAITING` ruling or `PLAYER`-only ruling** needing an official Konami source or counter-example audit.
- **A script-writer edge case** in `src/builders/scriptWriters/` (timing, Damage Step legality, resolution re-checks, resets, or ocgcore behavior).

---

## 2. Authority Hierarchy & Source Rules

In RML, **a ruling wins over a card's text, and the card's text wins over a volunteer script.** Never copy a volunteer `.lua` script blindly.

| Priority | Source | `Source.from` in `rulings/*.json` | Status in RML |
| --- | --- | --- | --- |
| 1 | **Official Konami Card FAQ** (`db.yugioh-card.com`, mirrored on `db.ygoresources.com` / `yugioh-faq-history`) | `FAQ` | Authoritative (`OFFICIAL`) |
| 2 | **Official Konami Q&A Entry** (`db.yugioh-card.com`, mirrored on `db.ygoresources.com` / `yugioh-qa-history`) | `QA` | Authoritative (`OFFICIAL`) |
| 3 | **Official Konami Rulebook / Perfect Rulebook** | `RULEBOOK` | Authoritative (`OFFICIAL`) |
| 4 | **TCG Head Judge Precedent** (for TCG divergences under `rulings/tcg/`) | `HEAD_JUDGE` | Authoritative in TCG (`OFFICIAL`) |
| 5 | **Official TCG Text Difference** (printed mistranslation or pre-reprint DB text under `rulings/tcg/`) | `TCG_TEXT` | Authoritative in TCG (`OFFICIAL`) |
| 6 | **Cheesestrat's Statement** | `PLAYER` (`by: "Cheesestrat"`) | Loads with a **warning** until an official source is found |
| — | **Agent / LLM claims or other people** | *(forbidden)* | **Not a ruling** — rejected (`NONE` standing) |
| — | **Volunteer Lua scripts** (`official/ygopro-scripts/`, `official/edopro-scripts/`) & community wikis | *(never cite as a ruling source)* | **Reference only** — useful for spotting idioms or simulator bugs, never proof of rules |

**Regional rule:** RML defaults to **TCG**, which applies all `APPLIED` OCG rulings in `rulings/general/` except those replaced (`replaces`) by an `APPLIED` ruling in `rulings/tcg/`.

---

## 3. The 5-Step Ruling Investigation Protocol

```
  1. Check local RML first (`npm run ruling -- local ...` / `npm run inspect`)
           │
           ▼
  2. Query primary Konami sources (`npm run ruling -- card ...` or `text ...` / `tags` / `qa`)
           │
           ▼
  3. Cross-check local DB vs. Konami DB text & official Japanese FAQ wording
           │
           ▼
  4. Classify into the right RML layer (Grammar vs. Ruling vs. Bridge vs. Note)
           │
           ▼
  5. Verify with volunteer scripts (`--scripts`) + live `koishipro-core.js` duel if needed;
     cite official source or escalate to Cheesestrat (never invent rulings)
```

1. **Check local RML first:** Before hitting external data, see if a ruling already exists in `rulings/` (applied, `WAITING`, or `PLAYER`-only) and how `npm run inspect -- <code>` currently reads and checks the card.
2. **Fetch primary Konami data:** Use `npm run ruling -- card` (for one card) or `npm run ruling -- text` (for a phrase across the card corpus). Always check both **Card FAQ** (`faqData`) and **linked Q&As** (`qaIndex`), plus topic tags (`tags` / `tag`).
3. **Read the official Japanese & English text carefully:** Compare `en-US/cards.cdb` against Konami's DB English text (`TEXT DIFF` warning) and inspect the Japanese `① ② ③` effect numbering and Japanese FAQ phrasing (Section 5).
4. **Classify the layer:** Use Section 6 and [`notes/rml-pipeline.md`](../notes/rml-pipeline.md) to decide whether the finding belongs in the grammar, a declarative ruling, a bridge encoding in the script writer, or a README note.
5. **Cross-check & verify:** Compare MyCard and EDOPro scripts with `--scripts` only after checking Konami's text/FAQ. If ocgcore semantics are uncertain, write or run a live `koishipro-core.js` duel test (like `test/ygoproWaitingRulings.test.ts`).

---

## 4. Explicit Tooling Reference (`npm run ruling`)

All ruling lookups live in `src/rulingLookup.ts` (backed by `src/lib/rulingCorpus.ts`, `src/lib/ygoresourcesLocal.ts`, and `src/lib/ygoresources.ts`).

**Offline-first by default:** The repository includes shallow git submodules of Konami's database mirrored by `db-ygoresources-com`:
- `official/yugioh-faq-history/` — Official Konami Card FAQs (`FAQ` + `pendulumFAQ` + `listedQAs` + `databaseDate`)
- `official/yugioh-qa-history/` — Official Konami Q&As (`title`, `question`, `answer`, Japanese `tags`, `mentionedCards`, `databaseDate`)
- `official/yugioh-card-history/` — Official EN/JA card texts and Konami `cid` mappings

On first run, `npm run ruling` builds a derived index at `.cache/ygoresources/submodule-index.json` (gitignored, fingerprinted by submodule `HEAD` commits) so subsequent lookups need zero network and work inside any sandboxed agent. If the submodules aren't initialized in a fresh clone, run `git submodule update --init --depth 1` (and `git submodule update --remote` to pull newer Konami DB updates).

Pass `--online` only when you also want YGOrg English translations for FAQs/Q&As or YGOrg's curated `k:*`/`o:*` English topic tags from `db.ygoresources.com` (cached locally in `.cache/ygoresources/` and invalidated incrementally via `/manifest/<revision>`).

### A. Finding Rulings for a Specific Card

```sh
# Full dossier (offline): local EN/JA texts, Konami DB text diff check, local RML rulings,
# Konami official FAQ + pendulumFAQ (sorted 0, 0.5, 1, 2...), and top 5 linked Q&As
npm run ruling -- card "Scrap Recycler"
npm run ruling -- card 4334811

# Look up directly by Konami database ID (cid), or batch multiple passcodes / cids
npm run ruling -- card cid:8695
npm run ruling -- card 4334811 12117532

# Also works for cards present in yugioh-card-history even if absent from en-US/cards.cdb

# Overlay YGOrg English FAQ/Q&A translations from db.ygoresources.com
npm run ruling -- card "Scrap Recycler" --online --qa-limit 2

# Also run the live RML reader + writer + checkScript pipeline (loads ocgcore WASM)
# With --json, rml.card includes the full parsed CardSchema (printed, rules, summons, effects)
npm run ruling -- card "Shattered Axe" --rml --region TCG

# Also print MyCard & EDOPro volunteer Lua scripts (labeled Reference Only)
npm run ruling -- card "Scrap Recycler" --scripts --all-qa
```

Flags for `card`:
- `--online`: overlays YGOrg English FAQ/Q&A translations from `db.ygoresources.com`.
- `--rml`: runs `buildCard` + `explainCard` to show reader status, `ruled` tags, MyCard diffs, and full `CardSchema` in `--json` (`rml.card`).
- `--scripts`: prints `official/ygopro-scripts/c<code>.lua` and `official/edopro-scripts/*/c<code>.lua`.
- `--qa-limit <N>`: max linked Q&As to show (default `5`; pass `0` to skip Q&As).
- `--all-qa`: shows every linked Q&A in `listedQAs`.
- `--region TCG|OCG`: region for local RML checks (default `TCG`).

### B. Finding Rulings for a Piece of Card Text

When designing grammar patterns or checking what a recurring PSCT phrase means across all cards:

```sh
# 4-stage offline search: (1) local rulings, (2) matching cards in cards.cdb,
# (3) Konami FAQs for top 5 matching cards, (4) suggested Konami Q&A tags
npm run ruling -- text "pay half your LP" --psct-only

# Filter Konami FAQ lines to the relevant rule (e.g. Damage Step or target)
npm run ruling -- text "destroy that target" --psct-only --fetch-faqs 8 --faq-filter "対象|ダメージ"

# Filter by card type or archetype, or search with regex / Japanese text
npm run ruling -- text "if this face-up card would leave the field" --psct-only --type monster
npm run ruling -- text "発動した時" --ja --limit 15 --fetch-faqs 3
npm run ruling -- text "cannot be .* material" --regex --psct-only --scripts
```

Flags for `text`:
- `--psct-only`: excludes pre-PSCT cards (`Graveyard`, `Magic Card`, `Life Points`, `removed from play`, `-Type`).
- `--regex`: treats `<phrase>` as a case-insensitive regular expression.
- `--ja`: searches `official/ygopro-database/locales/ja-JP/cards.cdb` instead of `en-US`.
- `--type <kind>`: filters by card bitmask (`monster`, `spell`, `trap`, `normal`, `effect`, `fusion`, `ritual`, `synchro`, `xyz`, `pendulum`, `link`, `flip`, `gemini`, `spirit`, `tuner`, `union`, `quickplay`, `continuous`, `equip`, `field`, `counter`).
- `--archetype <name|hex>`: filters by `strings.conf` / `archetypes.conf` setcode (e.g. `"Sky Striker"` or `0x115`).
- `--limit <N>`: max cards shown from `cards.cdb` (default `20`).
- `--fetch-faqs <N>`: shows Konami FAQs for the top `N` matched cards (default `5`; `0` skips).
- `--faq-filter <regex>`: filters printed FAQ lines by regex.
- `--scripts`: prints `EFFECT_TYPE_*` / `SetCode` / `SetProperty` / `SetCategory` / `Proc` lines from MyCard & EDOPro.

### C. Full-Text Offline Search Across All Konami FAQs & Q&As

Search all ~14,000+ FAQ files and ~11,000+ Q&A files locally without hitting any rate limit:

```sh
# Find every card whose official Konami FAQ says "not treated as an effect"
npm run ruling -- faq-search "効果として扱いません" --limit 20

# Multi-term AND search (all quoted terms must match the card's FAQ or Q&A text)
npm run ruling -- faq-search "裏側守備表示" "融合素材" --limit 20
npm run ruling -- qa-search "発動を無効" "回数" --limit 15

# Regex searches use dotAll (`.*` matches across newlines)
npm run ruling -- faq-search "チェーンブロック.*作られません" --regex --limit 20

# Search all Konami Q&As by Japanese text, tag, and/or mentioned card (passcode, name, cid:N, or raw cid)
npm run ruling -- qa-search "融合召喚" --tag "魔法" --limit 15
npm run ruling -- qa-search "リリース" --card "Linkuriboh"
npm run ruling -- qa-search "対象" --card cid:8695 --regex
```

### D. Searching Q&A Topic Tags & Reading Individual Q&As

```sh
# List Konami Q&A tags (plus cached/--online YGOrg k:* and o:* English tags)
npm run ruling -- tags
npm run ruling -- tags "ダメージ"
npm run ruling -- tags damage --online

# List or search Q&As under a tag (scans all matching Q&As offline when using submodule)
npm run ruling -- tag "魔法" --search "融合" --limit 10
npm run ruling -- tag "k:Damage Step" --online --limit 10

# Read specific Q&As by ID (offline from yugioh-qa-history; add --online for YGOrg EN translation)
npm run ruling -- qa 18666 15340
npm run ruling -- qa 18666 --online
```

### E. Auditing Local RML Rulings, Citations, & Submodule Status

```sh
# Search across rulings/**/*.json
npm run ruling -- local
npm run ruling -- local "Damage Step"
npm run ruling -- local --standing PLAYER
npm run ruling -- local --status WAITING
npm run ruling -- local --region TCG --kind CARD

# Emit a schema-valid RML Source JSON snippet + official text to summarize (offline!)
npm run ruling -- cite faq 8695 --effect 1
npm run ruling -- cite qa 18666

# Inspect submodule commits & derived index status (use --refresh to rebuild index; --online to sync YGOrg cache)
npm run ruling -- sync
npm run ruling -- sync --refresh
npm run ruling -- sync --online
```

Any command also accepts `--json` for machine-readable output. Pass `--offline` explicitly to guarantee zero network even if `--refresh` is set.

---

## 5. Reading Konami OCG Text & FAQs (Japanese Ruling Glossary)

Official FAQs on `db.yugioh-card.com` often have **complete Japanese entries** even when only the header or nothing is translated into English. Look closely at:

1. **Effect numbering in Japanese card text (`① ② ③`):**
   - Numbered clauses (`①：...`) are **card effects** (Ignition, Trigger, Quick, Continuous, or Unclassified).
   - Unnumbered clauses (e.g., `"このカードはシンクロ素材にできない"` / `"Must first be Special Summoned..."` / `"Equip only to..."`) are usually **non-effect text (`CONDITION`)**, confirmed by the FAQ saying `効果として扱いません`.
   - FAQ section keys mirror this: `"0"` = card as a whole / unnumbered text; `"0.5"`, `"0.75"`, `"0.875"` = monster/pendulum sub-sections on newer cards; `"1"`, `"2"`, `"3"` = `①`, `②`, `③`.

2. **Key Japanese FAQ Phrases Mapped to RML:**

| Japanese FAQ Phrase | Meaning | RML Mapping |
| --- | --- | --- |
| `効果として扱いません` | Not treated as an effect | `kind: "CONDITION"` (`CANNOT_DISABLE` + `UNCOPYABLE`) |
| `起動効果・誘発効果・誘発即時効果・永続効果のいずれにも分類されない効果です` | Unclassified effect (none of Ignition/Trigger/Quick/Continuous) | `kind: "UNCLASSIFIED"` (on effects or `summons[].kind`) |
| `チェーンブロックは作られません` / `チェーンブロックの作られない効果です` | Does not start a Chain | `CONTINUOUS` / `AUTO` / `UNCLASSIFIED` (not `TRIGGER`/`QUICK`/`IGNITION`) |
| `チェーンブロックが作られる効果です` | Starts a Chain | Activated (`ACTIVATE`/`IGNITION`/`TRIGGER`/`QUICK`/`FLIP`) |
| `起動効果です` / `誘発効果です` / `誘発即時効果です` / `永続効果です` | Ignition / Trigger / Quick / Continuous Effect | `kind`: `IGNITION` / `TRIGGER` / `QUICK` / `CONTINUOUS` |
| `必ず発動する効果です` | Mandatory activation | `mandatory: true` |
| `対象を取る効果です` / `対象を取る効果ではありません` | Targets / Does not target | `flags: ["CARD_TARGET"]` (or omitted) + `targets` vs `pick` |
| `対象を取り続ける効果です` | Continuously targets | `KEEP_TARGETING` (`CARD_IT_TARGETS`) |
| `ダメージステップでも発動できます` / `ダメージステップには発動できません` | Can / Cannot activate in Damage Step | `flags` includes or omits `DAMAGE_STEP` |
| `ダメージ計算時にも発動できます` | Can also activate during damage calculation | `flags` includes `DAMAGE_CAL` |
| `コストとして` | As cost (paid at activation) | `cost` (`reasons: ["COST", ...]`) |
| `効果処理時に` / `効果解決時に` | At resolution | `does` (not `cost` / not `targets`) |
| `発動が無効になった場合` | If activation is negated | Oath vs non-oath (`limit.oath` or `Move.oath`) |
| `効果が無効化された場合` / `適用されなくなります` | If effect is negated / stops applying | `RESET_DISABLE` vs `CANNOT_DISABLE` |
| `四捨五入` | Round half up | `fractions-round-up` (`round: "UP"` / `"DOWN"` for LP paid) |

---

## 6. Mapping Findings to the Right RML Layer

Follow [`notes/rml-pipeline.md`](../notes/rml-pipeline.md) to put each fact in the right place:

| Ask this question | If YES, it is… | Where it goes |
| --- | --- | --- |
| Do words on the card say it, the same way every time? | **Grammar** | `src/builders/EnglishReader/` (`grammar/*.ts`, `finish.ts`, `reasons.ts`), its `README.md`, and reader tests |
| Does no word say it, yet the game applies it because of what the card *is* or *does* (or for a named card overriding its text)? | **A Ruling** | `rulings/general/` (OCG base), `rulings/tcg/` (TCG override), or `rulings/cards/` (named card override) |
| Does only a simulator engine need it to play the interaction accurately (e.g. `CATEGORY_*`, `SINGLE_RANGE`, `aux.*` procedures, engine workarounds)? | **A Bridge Decision** | `src/builders/scriptWriters/` + documented in `src/builders/scriptWriters/README.md` |
| None of the above? | **A Note** | Reader/writer `README.md` or `cardSchema.ts` doc comments — **never** a ruling JSON without `gives` |

**Counter-example check before generalizing:**
Before proposing a general `ADDITION` ruling from 1–2 cards, run `npm run ruling -- text "<phrase>" --psct-only --fetch-faqs 10` to check across multiple archetypes and card types whether Konami rules every matching card the same way (e.g., `"declare 1 Attribute"` only forbids the target's own Attribute when changing one monster on the field, not for `DNA Surgery` or `Rebirth Judgment`).

---

## 7. Cross-Checking Volunteer Scripts & Live Duels

- **Compare both volunteer repos when checking Lua patterns:** `official/ygopro-scripts/c<code>.lua` (MyCard) and `official/edopro-scripts/official/c<code>.lua` (EDOPro) are maintained independently by volunteers. Agreement suggests a common ocgcore idiom; disagreement flags a likely volunteer quirk or bug.
- **Known volunteer script pitfalls seen in RML:**
  - Older YGOPro scripts sometimes use `math.floor` instead of `math.ceil` for halved ATK/burn (`c4446672.lua`).
  - Missing `CATEGORY_DECKDES`, missing `EFFECT_FLAG_PLAYER_TARGET` (`PLAYER_TARGET`), missing `EFFECT_FLAG_DAMAGE_STEP` (because ocgcore's `is_activateable` allows own-move triggers without the flag), or using `REASON_SPSUMMON` instead of `REASON_COST` on Summon procedures.
  - Card-ID player flags (`32353566`) or `RESET_PHASE+PHASE_END` without `RESET_EVENT` on flags.
- **Use `npm run inspect` and live duels to prove engine behavior:**
  - `npm run inspect -- <code>` shows our RML, our generated script, MyCard's script, what each registers in `koishipro-core.js`, and which rulings explain each difference.
  - When a script difference or engine mechanic (`SET_ATTACK` vs `SET_ATTACK_FINAL`, `RESET_DISABLE`, `REASON_REPLACE`, `DAMAGE_STEP`) is non-obvious, write a live `koishipro-core.js` duel test (see `test/ygoproWaitingRulings.test.ts` and `test/ygoproReasons.test.ts`).

---

## 8. Writing, Citing, and Approving Rulings

1. **House rule — hand-written and human-approved:** Rulings are **never** auto-generated from FAQs. An agent may draft or research a ruling, but Cheesestrat supplies or approves every ruling's `statement` and `sources`. If a required ruling decision is unsettled in a task, stop and ask Cheesestrat (or report it under `## Questions for Cheesestrat` in queue mode).
2. **Schema & defaults:** Follow [`rulings/rulings.schema.json`](rulings.schema.json) and [`src/lib/rulingSchema.ts`](../src/lib/rulingSchema.ts):
   - `id` defaults to filename (`lower-case-kebab-case.json`), `region` defaults to `"TCG"` inside `rulings/tcg/` else `"OCG"`, `status` defaults to `"APPLIED"`.
   - `ADDITION` and `CARD` rulings must express their effect declaratively via `gives` (`card` / `textCard` / `each` / `where` + `sets` / `unsets` / `adds` / `unsaid`), include at least one `examples` entry, and document MyCard script comparisons in `scripts`.
   - `MEANING` rulings must **not** have `gives` (they are checked in reader code via `holds("<id>")`).
   - **Dates:** For `FAQ`, use `faqData.meta.ja.date`; for `QA`, use `qaData.ja.thisSrc.date` (the Konami `databaseDate`), **not** the English translation date (`qaData.en.thisSrc.date`).
   - **`says`:** Summarize the source accurately in English in your own words (including key Japanese terms in parentheses when helpful) so a reviewer can verify without reading Japanese.
3. **Always verify after editing `rulings/`:**
   ```sh
   npm run check
   npx tsx --test test/rulings.test.ts
   ```
   `test/rulings.test.ts` verifies schema sync, example tags on real cards, `textAlone()` round-trips on every readable card, and `holds()` references in the reader.
