# Royal Magical Library

A project for converting one format of yugioh card information to another.
Royal Magical Library provides its own internal format as a bridge between the other output options of each engine's script format, and konami registered text

## Getting started

## Usage

- `npm run build -- [<card>...] [--archetype NAME] [--only-custom] [--custom DIR]` — reads cards into `cards/` and writes YGOPro scripts to `RML_scripts/ygopro/`.
- `npm run report -- [<card>...] [--archetype NAME] [--only-custom] [--custom DIR]` — summarizes reader, writer, and MyCard check counts.
- `npm run inspect -- <card> [--custom DIR]` — inspects one card across text, RML, generated script, MyCard script, and engine registration diffs.
- `npm run ruling -- <subcommand> [--custom DIR]` — offline-first ruling lookup over local RML rulings, `cards.cdb` (plus optional custom/unreleased overlay), and the `official/yugioh-{faq,qa,card}-history` submodules (`card`, `text`, `faq-search`, `qa-search`, `qa`, `tags`, `tag`, `local`, `cite`, `sync`), with optional `--online` YGOrg English translations (see [rulings/README.md](rulings/README.md)).

## Reading the output

### The labels of each part

## The output

`npm run release` packs the cards for the engines that read them (Sangan) into one zip, `release/rml-<commit>.zip`: `cards/<code>.json`, `cardSchema.ts` (their format) and `release.json` (the reader's commit and the card data commits). When custom or unreleased cards are present, it also packages `custom/overlay.json`, a ready-to-mount SQLite overlay `custom/custom-cards.cdb`, and their generated YGOPro scripts under `custom/scripts/`, and records the summary under `release.json`'s `custom` field. It refuses unless every card was built by one committed reader whose schema is still the current one, so the cards and their format always match. An engine pins a zip by its sha256; attach it to a GitHub release to give it a URL ([src/release.ts](src/release.ts)).

## Custom & Unreleased Cards

Cards not yet in `official/ygopro-database/locales/en-US/cards.cdb` (unreleased OCG/TCG reveals, custom formats, or pre-release text fixes) live as declarative JSON files under [custom/](custom/), backed by [custom/custom-cards.schema.json](custom/custom-cards.schema.json) and loaded automatically on startup inside `openLibrary()` ([src/lib/customCards.ts](src/lib/customCards.ts)). Never modify the `official/ygopro-database` or `official/ygopro-scripts` submodules directly.

- **Layout & provenance**: drop single-card files or multi-card pack files anywhere under `custom/` (for example `custom/unreleased/<set>.json` or `custom/cards/<name>.json`; `*.schema.json` files are ignored). Cards under `custom/unreleased/` default to `origin: "unreleased"`, and cards elsewhere default to `origin: "custom"`. Built RML files record `source.origin`, `source.customFile`, and `source.customHash` (while `cards.cdb` cards omit those fields).
- **Single-card vs. pack format**:
  - A single card specifies declarative printed data + PSCT `text`: `code`, `name`, `kind` (`MONSTER` | `SPELL` | `TRAP`), `text`, and kind-specific stats (`frame`, `attribute`, `race`, `level`/`rank`/`link`, `atk`, `def` or `linkMarkers`, optional `abilities`, `scales` + `pendulumText`, `setcodes`, `alias`, `ot`, `strings`, `set`, `note`). Trap Monsters (`kind: "TRAP"`) also accept optional `trapMonster`, `attribute`, `race`, `level`, `atk`, and `def` for `datas` encoding. `EnglishReader` reads `text` into `CardSchema` and `scriptWriters` emits YGOPro Lua scripts through the normal pipeline.
  - A pack file groups `cards: [...]` alongside optional `archetypes` (`{ "0x1f8": ["Archetype Name"] }`), `counters` (`[{ "code": "0x0f01", "name": "My Counter", "archetypes": ["0x1f8"] }]`), and `cardNames` (`{ "990003": "Token Name" }`), merging cleanly with `strings.conf`, `archetypes.conf`, `counters.conf`, and `cardnames.conf` without clobbering official names.
- **Collision & alias policy**: if a custom card's `code` already exists in `cards.cdb`, `openLibrary()` throws an error by default so released cards are not shadowed accidentally (distinguishing graduated `unreleased` cards from unintended `custom` collisions). Set `"override": true` on the card explicitly to replace an existing `cards.cdb` row (rejected if the passcode does not exist in `cards.cdb`). Cards with a distinct name and `alias` must keep `|code - alias| >= 20` (matching `ocgcore`'s alternate-artwork rule).
- **Reference scripts & checking**: optional reference scripts placed under `<customDir>/scripts/c<code>.lua` are mounted before `official/ygopro-scripts/` so `checkScript` ([src/check.ts](src/check.ts)) verifies generated scripts against them when present. When no reference script exists, `checkScript` still executes our generated script inside `ocgcore` to catch Lua/engine errors (`ENGINE_ERROR`) and reports `NO_REFERENCE_SCRIPT`.
- **CLI & release packaging**: pass `--custom DIR` to `build`, `report`, `inspect`, `ruling`, or `release` to point at an alternate custom folder, and `--only-custom` to filter `build` / `report` to custom/unreleased cards. An unfiltered `npm run build` prunes stale custom build artifacts whose definitions were removed, and `npm run release` verifies `customHash` freshness and `cards.cdb` collisions before generating `custom/overlay.json`, `custom/custom-cards.cdb` (mountable via `SqljsCardReader(officialDb, customDb)`), and `custom/scripts/c<code>.lua`.

## Rulings

A card's text doesn't say everything the card does: the rules of the game decide the rest. Rulings live as JSON files under [rulings/](rulings/) (`general/`, `tcg/`, and `cards/`), backed by [rulings/rulings.schema.json](rulings/rulings.schema.json) for editor autocomplete and validation, in the format of [src/lib/rulingSchema.ts](src/lib/rulingSchema.ts). They are loaded and validated automatically on RML startup inside `openLibrary()` (selectable via `--region TCG|OCG` and `--rulings DIR` in the CLI), so editing or adding a ruling JSON takes effect immediately on the next run.

A ruling wins over a card's text, and the text over a script. The TCG plays by the OCG's rulings, except those a TCG ruling replaces. A reader follows the rulings that hold, and tags in each card what a ruling gave it (`ruled`), so the card's text can be written back without the rules, and a script that differs there differs from a named ruling. How the text reader does it, and how to add or update a ruling, is in [src/builders/EnglishReader/README.md](src/builders/EnglishReader/README.md#rulings).

Where rulings sit in the pipeline is in [notes/rml-pipeline.md](notes/rml-pipeline.md). It covers the four versions of a card (English text, text RML, interaction RML, engine script), which layer owns which kind of knowledge (grammar, rulings, the bridge to each engine), what counts as a source, and how a difference from a script is explained. The step-by-step agent guide for researching rulings and verifying interactions with `npm run ruling` is in [rulings/README.md](rulings/README.md).

## Project layout

- [src/builders/EnglishReader/](src/builders/EnglishReader/README.md): Konami's card text read into RML.
- [src/builders/scriptWriters/](src/builders/scriptWriters/README.md): RML written as YGOPro, EDOPro and YGO Omega scripts.
