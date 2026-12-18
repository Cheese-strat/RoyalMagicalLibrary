# Graph Report - RoyalMagicalLibrary  (2026-12-08)

## Corpus Check
- 210 files · ~314,579 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 4 file(s) not represented in the graph (top: (none) 2, .conf 2)

## Summary
- 1968 nodes · 5326 edges · 97 communities (93 shown, 4 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 146 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Grammar Effects & Moves
- CLI, Pipeline & Checking
- Konami Reader & Text Assembly
- Dialect Summons & Equip Writing
- Advanced Script Emission
- Card Schema & Grammar Tests
- Script Filters & Conditions
- Effect Finisher & References
- Grammar Wave 2-3 Tests
- EnglishReader Engine & Grammar
- Summon Moves & Rituals
- Elfnote Ars Magna Notes
- Grammar Rules & Guards
- Grammar Card Selectors
- Script Core Moves Compilation
- Text Parts & Grammar Suites
- Grammar Text & Places
- Library I/O & Release
- Phrase Types & Drafts
- Grammar Move Values & Rules
- Rulings Loader & Validation
- Activated Effect Emission
- Package Configuration
- Ruled Value Application
- Project Architecture & Docs
- Grammar Actions & Delays
- Script Writer Entry Points
- Script Contexts & Events
- Setup & Summon Rules
- YGOPro Integration Tests
- Dialect Procedures & Materials
- YGOPro Activated Tests
- Script Dialects (YGOPro/Omega)
- YGOPro Writer Duel Tests
- Game Constants & Stats
- TypeScript Configuration
- Ruling: Cannot Normal Summon
- Ruling: Deck Special Summon
- Ruling: Equip By Effect
- Ruling: Player-Targeting Effects
- Ruling: TCG Tribute Set
- Ruling Schema Types
- Ruling: Face-Down Card Kind
- Ruling: Halved ATK Finality
- Ruling: Player Locks vs Unaffected
- Ruling: Off-Field Unclassified Effects
- Ruling: Phase Trigger Timing
- Ruling: Destruction Replacements
- Ruling: Synchro Non-Tuner Materials
- Ruling: Tribute Set as Tribute
- Ruling: Activate vs Use Limits
- Ruling: Activation Turn Oaths
- Ruling: Activation Declarations
- Ruling: And-If Conjunctions
- Ruling: Continuous & Field Activation
- Ruling: Equip Spell Activation
- Ruling: Proper Extra Deck Summons
- Ruling: Fractions Round Up
- Ruling: Hand Synchro Material
- Ruling: If Triggers Never Miss
- Ruling: Material Restrictions
- Ruling: Normal Summon by Level
- Ruling: Once-Per-Chain Oaths
- Ruling: Revealing Own Monsters
- Ruling: Pendulum Summon Procedure
- Ruling: Continuous Counter Placement
- Ruling: Ritual Summon Procedure
- Ruling: Unclassified Summon Procedures
- Ruling: Summoning & Equip Conditions
- Ruling: Face-Down Defense Position
- Ruling: Tribute & Synchro Treatments
- Rulings Class & Queries
- Survey Test: Enneacraft
- Survey Test: Sky Striker
- Wave 3 Test: Leftovers
- Wave 3 Test: Trap Monsters
- Ruling: Redirect on Leaving
- Ruling: Trap Trigger Spell Speed
- Ruling: Tribute Monster Zone
- Ruling: Copied Printed Effects
- Ruling: Independent Mode Limits
- Ruling: Fusion Material Substitutes
- Ruling: Damage Step Own Triggers
- Ruling: Negated Self-Granted Effects
- Ruling: When-Timing Last Event
- Ruling: Named Ritual Summoning
- EnglishReader Reading Class
- Ruling: Tribute Set Not Normal
- Survey Test: Maliss Ignister
- Wave 3 Test: Kewl Tune
- Ruled Tree Helpers
- Survey Test: Invoked Magistus
- Wave 3 Test: Activate By
- Wave 2-3 Schema Decisions

## God Nodes (most connected - your core abstractions)
1. `unwritten()` - 114 edges
2. `konamiReader()` - 92 edges
3. `openLibrary()` - 65 edges
4. `readingWith()` - 61 edges
5. `Script` - 50 edges
6. `CardSchema` - 46 edges
7. `finishEffect()` - 41 edges
8. `and()` - 41 edges
9. `locations()` - 41 edges
10. `CardFilter` - 41 edges

## Surprising Connections (you probably didn't know these)
- `moved()` --calls--> `konamiReader()`  [EXTRACTED]
  test/grammar_cards.test.ts → src/builders/EnglishReader/konamiReader.ts
- `card()` --calls--> `konamiReader()`  [EXTRACTED]
  test/grammar_effects.test.ts → src/builders/EnglishReader/konamiReader.ts
- `ruled()` --calls--> `konamiReader()`  [EXTRACTED]
  test/grammar_rules.test.ts → src/builders/EnglishReader/konamiReader.ts
- `stop()` --calls--> `konamiReader()`  [EXTRACTED]
  test/grammar_survey_names.test.ts → src/builders/EnglishReader/konamiReader.ts
- `read()` --calls--> `konamiReader()`  [EXTRACTED]
  test/grammar_text.test.ts → src/builders/EnglishReader/konamiReader.ts

## Import Cycles
- 2-file cycle: `src/builders/scriptWriters/library/conditions.ts -> src/builders/scriptWriters/library/filters.ts -> src/builders/scriptWriters/library/conditions.ts`
- 2-file cycle: `src/builders/scriptWriters/library/effects.ts -> src/builders/scriptWriters/library/moves.ts -> src/builders/scriptWriters/library/effects.ts`

## Hyperedges (group relationships)
- **RML End-to-End Text-to-Script Pipeline** — readme_royal_magical_library, src_builders_englishreader_readme_konamireader, src_builders_scriptwriters_readme_script_writers, src_builders_scriptwriters_readme_duel_verification [EXTRACTED 1.00]
- **Rulings-Driven Precedence and Diffing System** — readme_rulings_system, src_builders_englishreader_readme_ruling_categories, src_builders_englishreader_grammar_task_effect_classification, src_builders_scriptwriters_readme_differs_taxonomy [EXTRACTED 1.00]
- **Lua Script Idioms Normalized into RML Features** — notes_script_idioms_once_per_turn_idioms, notes_script_idioms_modal_effect_idioms, notes_script_idioms_target_and_cost_idioms, notes_script_idioms_resolution_link_idioms [EXTRACTED 1.00]
- **Elfnote Center Main Monster Zone Mechanics** — notes_elfnote_ars_magna_elfnote_june_pride, notes_elfnote_ars_magna_elfnote_power_patron, notes_elfnote_ars_magna_elfnote_lucina, notes_elfnote_ars_magna_elfnote_tinia, notes_elfnote_ars_magna_elfnote_fortuna, notes_elfnote_ars_magna_elfnote_seraphim_strelitzia, notes_elfnote_ars_magna_elfnote_regina, notes_elfnote_ars_magna_elfnotes_rhapsodia_of_madness, notes_elfnote_ars_magna_elfnotes_aristeia_of_trust, notes_elfnote_ars_magna_elfnotes_quatrain_of_succession, notes_elfnote_ars_magna_elfnotes_welcome_home, notes_elfnote_ars_magna_elfnotes_a_plea_for_help [EXTRACTED 1.00]
- **Ars Magna Citrinitas Quick-Effect & Banished-Trigger Group** — notes_elfnote_ars_magna_ars_magna_citrinitas, notes_elfnote_ars_magna_ars_magna_of_infinity_and_finity, notes_elfnote_ars_magna_ars_magna_of_purification_and_corruption, notes_elfnote_ars_magna_ars_magna_of_unification_and_separation [EXTRACTED 1.00]
- **RML Bidirectional Translation Pathways** — notes_elfnote_ars_magna_psct_reader, notes_elfnote_ars_magna_script_reader, notes_elfnote_ars_magna_script_writer, notes_elfnote_ars_magna_text_writer [EXTRACTED 1.00]

## Communities (97 total, 4 thin omitted)

### Community 0 - "Grammar Effects & Moves"
Cohesion: 0.04
Nodes (62): anyCard(), anyOne(), arrivedInGy(), attacking(), BATTLE_MOMENTS, BATTLED_THIS_BATTLE_PHASE, Battler, battling() (+54 more)

### Community 1 - "CLI, Pipeline & Checking"
Cohesion: 0.05
Nodes (48): TextWarning, createTokenStatsLookup(), anonymous(), Calls, callsOf(), Check, checkScript(), CheckStatus (+40 more)

### Community 2 - "Konami Reader & Text Assembly"
Cohesion: 0.05
Nodes (58): isActivation(), CONDITIONS, twins(), ABILITIES, ABILITY_FLAGS, archetypesOf(), assemble(), countersOf() (+50 more)

### Community 3 - "Dialect Summons & Equip Writing"
Cohesion: 0.08
Nodes (58): CONTACT_COST, EDOPRO_AUX, EDOPRO_CONSTANTS, EDOPRO_METHODS, edoproSynchroNonTuner(), MATERIAL_ARGS_METHODS, createGlobalCheckResolver(), writeReset() (+50 more)

### Community 4 - "Advanced Script Emission"
Cohesion: 0.07
Nodes (48): baseCondContext(), buildDeferredThreeEffectAutoLines(), rangeLine(), buildReplacementMoveCheckAndOp(), EXPLICIT_EVENT_RESETS, flattenMoves(), flattenParts(), GlobalCheckSpec (+40 more)

### Community 5 - "Card Schema & Grammar Tests"
Cohesion: 0.06
Nodes (38): konamiReader(), TargetSpec, EffectSchema, Move, card(), copies(), read(), reader (+30 more)

### Community 6 - "Script Filters & Conditions"
Cohesion: 0.10
Nodes (54): writeMemoryMove(), atLeast(), card(), cardRefExpr(), chainLinkExpr(), chainLinkInnerChecks(), checkedEffect(), compareExpr() (+46 more)

### Community 7 - "Effect Finisher & References"
Cohesion: 0.07
Nodes (34): aboutThisCard(), after(), BATTLE_MOMENTS, CATEGORIES, categoriesOf(), classOf(), copy(), DAMAGE_CAL_EVENTS (+26 more)

### Community 8 - "Grammar Wave 2-3 Tests"
Cohesion: 0.06
Nodes (44): Context, prune(), Unresolved, readingWith(), card(), effect(), MONSTER, read() (+36 more)

### Community 9 - "EnglishReader Engine & Grammar"
Cohesion: 0.05
Nodes (39): Codes, Read, Reader, Reading, Step, Token, tokenize(), ACT (+31 more)

### Community 10 - "Summon Moves & Rituals"
Cohesion: 0.09
Nodes (41): branchAvailabilityExpr(), and(), atomic(), hex(), indent(), mask(), block(), subgroupCheck() (+33 more)

### Community 11 - "Elfnote Ars Magna Notes"
Cohesion: 0.11
Nodes (27): Ars Magna Archetype (0x1e6), Ars Magna - "Citrinitas" (37279096), Ars Magna of Infinity and Finity (36270527), Ars Magna of Purification and Corruption (62368221), Ars Magna of Unification and Separation (99753860), Ars Magna - "Philosophirum" (90728287), Elfnote Archetype (0x1d8), Elfnote Fortuna (85976588) (+19 more)

### Community 12 - "Grammar Rules & Guards"
Cohesion: 0.06
Nodes (40): Grammar, NoReading, except(), AVOID_BATTLE_DAMAGE, BATTLE_PROOF, battleDamage(), battleOr(), CARD_ACTIVATION (+32 more)

### Community 13 - "Grammar Card Selectors"
Cohesion: 0.09
Nodes (40): Pattern, afterPlace(), CHECKED, CONTINUOUS, namedOrMentioning(), STATS, deckTop(), ATTRIBUTES (+32 more)

### Community 14 - "Script Core Moves Compilation"
Cohesion: 0.14
Nodes (42): compilePickRequires(), boundsExpr(), buildOperationLines(), buildTargetPlan(), chkcCondition(), compileCostMove(), compiledFilter(), compileParts() (+34 more)

### Community 15 - "Text Parts & Grammar Suites"
Cohesion: 0.09
Nodes (31): counterToken(), Named, Part, quoted(), replaceCounters(), Replaced, replaceNames(), token() (+23 more)

### Community 16 - "Grammar Text & Places"
Cohesion: 0.07
Nodes (37): ModeChoice, placing(), replacement(), Clause, conditionProcedure(), continuous(), copiedEffects(), happened() (+29 more)

### Community 17 - "Library I/O & Release"
Cohesion: 0.07
Nodes (17): cardNameLines(), counterNames(), DEFAULT_PATHS, loadOcgcoreWasm(), openLibrary(), nameMap(), row(), setnames() (+9 more)

### Community 18 - "Phrase Types & Drafts"
Cohesion: 0.09
Nodes (36): Battle, Cause, Redirect, Replaced, Subject, ModeDraft, TextSentence, BACK_MONSTER (+28 more)

### Community 19 - "Grammar Move Values & Rules"
Cohesion: 0.08
Nodes (29): State, APPLIED_OWNERS, BATTLERS, BUT_TARGETS, CopiedName, copying(), giving(), once() (+21 more)

### Community 20 - "Rulings Loader & Validation"
Cohesion: 0.11
Nodes (25): byPriority(), collectRulingFiles(), FIELDS, GIVE_FIELDS, isPlainObject(), LIKE_WORDS, loadedByDir, loadRulings() (+17 more)

### Community 21 - "Activated Effect Emission"
Cohesion: 0.12
Nodes (24): writeMaterialCheck(), writeModesTargetAndOp(), CheckedEffect, EFFECTS, EffectSpec, extractContinuousAttrMaterialCheck(), extractTriggerMaterialCheck(), fields() (+16 more)

### Community 22 - "Package Configuration"
Cohesion: 0.09
Nodes (26): dependencies, koishipro-core.js@^1.5.5, sql.js@^1.14.2, description, devDependencies, tsx@^4.23.15, @types/node@^26.6.4, @types/sql.js@^1.4.11 (+18 more)

### Community 23 - "Ruled Value Application"
Cohesion: 0.13
Nodes (24): Ruled, CARD_KEY_ORDER, entries(), Found, found(), give(), giveName(), givenWhole() (+16 more)

### Community 24 - "Project Architecture & Docs"
Cohesion: 0.10
Nodes (21): Modal Effect Selection Idioms, Once-Per-Turn Scripting Idioms, Resolution Link and Fusion Summon Idioms, Target, Discard, and Cost-in-Target Idioms, Release Packaging (npm run release), Royal Magical Library (RML), Rulings System, Remaining Grammar Backlog (Post-Wave 3) (+13 more)

### Community 25 - "Grammar Actions & Delays"
Cohesion: 0.09
Nodes (21): chosen(), DELAYED_CLAUSES, delayedClause(), linked(), ADDS_FROM_DECK, CARDS, counterName(), delayedPlayerMove() (+13 more)

### Community 26 - "Script Writer Entry Points"
Cohesion: 0.15
Nodes (16): EDOPRO_DIALECT, writeEdopro(), TOKEN_STATS_SQL, TokenStats, TokenStatsLookup, DetailedWritten, writeCard(), WriterContext (+8 more)

### Community 27 - "Script Contexts & Events"
Cohesion: 0.10
Nodes (17): writeMergedEvent(), ConditionContext, ContinuousMaterialCheckInfo, Script, FilterContext, MoveContext, SummonMoveResult, Need (+9 more)

### Community 28 - "Setup & Summon Rules"
Cohesion: 0.12
Nodes (19): hex(), writeCannotNormalSummon(), writeOnlyOne(), writePendulumReviveLimit(), writeRules(), writeSummonLimit(), EXTRA_DECK_FRAMES, assertConstantsValid() (+11 more)

### Community 29 - "YGOPro Integration Tests"
Cohesion: 0.11
Nodes (13): constantsIn(), assertValidConstants(), IDLE, IdleCard, IdleMsg, makeCard(), mustWrite(), readCard() (+5 more)

### Community 30 - "Dialect Procedures & Materials"
Cohesion: 0.12
Nodes (12): Check, ContactFusionSpec, DialectProcedures, Engine, FusionGroupRelation, FusionSpec, LinkSpec, ProcedureCostSelectionSpec (+4 more)

### Community 31 - "YGOPro Activated Tests"
Cohesion: 0.13
Nodes (13): writeYgopro(), context, IDLE, IdleCard, IdleMsg, makeCard(), mustWrite(), read() (+5 more)

### Community 32 - "Script Dialects (YGOPro/Omega)"
Cohesion: 0.13
Nodes (4): ScriptDialect, MaterialSummon, OMEGA_DIALECT, YGOPRO_DIALECT

### Community 33 - "YGOPro Writer Duel Tests"
Cohesion: 0.14
Nodes (11): SummonMethod, card(), context, duel(), run(), IDLE, Idle, IdleCard (+3 more)

### Community 34 - "Game Constants & Stats"
Cohesion: 0.19
Nodes (6): printedStatsDifferences(), rowOf(), show(), visit(), Constants, assertEdoproConstants()

### Community 35 - "TypeScript Configuration"
Cohesion: 0.17
Nodes (11): compilerOptions, esModuleInterop, forceConsistentCasingInFileNames, module, moduleResolution, noEmit, skipLibCheck, strict (+3 more)

### Community 36 - "Ruling: Cannot Normal Summon"
Cohesion: 0.18
Nodes (10): id, kind, meanwhile, question, region, $schema, scripts, sources (+2 more)

### Community 37 - "Ruling: Deck Special Summon"
Cohesion: 0.18
Nodes (10): id, kind, meanwhile, question, region, $schema, scripts, sources (+2 more)

### Community 38 - "Ruling: Equip By Effect"
Cohesion: 0.18
Nodes (10): id, kind, meanwhile, question, region, $schema, scripts, sources (+2 more)

### Community 39 - "Ruling: Player-Targeting Effects"
Cohesion: 0.18
Nodes (10): id, kind, meanwhile, question, region, $schema, scripts, sources (+2 more)

### Community 40 - "Ruling: TCG Tribute Set"
Cohesion: 0.18
Nodes (10): id, kind, meanwhile, question, region, replaces, $schema, sources (+2 more)

### Community 41 - "Ruling Schema Types"
Cohesion: 0.18
Nodes (10): DataPaths, Example, Give, Like, RawRuling, Region, RulingAdd, RulingKind (+2 more)

### Community 42 - "Ruling: Face-Down Card Kind"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 43 - "Ruling: Halved ATK Finality"
Cohesion: 0.20
Nodes (9): id, kind, meanwhile, question, region, $schema, sources, statement (+1 more)

### Community 44 - "Ruling: Player Locks vs Unaffected"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 45 - "Ruling: Off-Field Unclassified Effects"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 46 - "Ruling: Phase Trigger Timing"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 47 - "Ruling: Destruction Replacements"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 48 - "Ruling: Synchro Non-Tuner Materials"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 49 - "Ruling: Tribute Set as Tribute"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 50 - "Ruling: Activate vs Use Limits"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 51 - "Ruling: Activation Turn Oaths"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 52 - "Ruling: Activation Declarations"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 53 - "Ruling: And-If Conjunctions"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 54 - "Ruling: Continuous & Field Activation"
Cohesion: 0.20
Nodes (9): examples, gives, id, kind, priority, $schema, scripts, sources (+1 more)

### Community 55 - "Ruling: Equip Spell Activation"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 56 - "Ruling: Proper Extra Deck Summons"
Cohesion: 0.20
Nodes (9): examples, gives, id, kind, priority, $schema, scripts, sources (+1 more)

### Community 57 - "Ruling: Fractions Round Up"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 58 - "Ruling: Hand Synchro Material"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 59 - "Ruling: If Triggers Never Miss"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 60 - "Ruling: Material Restrictions"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 61 - "Ruling: Normal Summon by Level"
Cohesion: 0.20
Nodes (9): examples, gives, id, kind, priority, $schema, scripts, sources (+1 more)

### Community 62 - "Ruling: Once-Per-Chain Oaths"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 63 - "Ruling: Revealing Own Monsters"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 64 - "Ruling: Pendulum Summon Procedure"
Cohesion: 0.20
Nodes (9): examples, gives, id, kind, priority, $schema, scripts, sources (+1 more)

### Community 65 - "Ruling: Continuous Counter Placement"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 66 - "Ruling: Ritual Summon Procedure"
Cohesion: 0.20
Nodes (9): examples, gives, id, kind, priority, $schema, scripts, sources (+1 more)

### Community 67 - "Ruling: Unclassified Summon Procedures"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 68 - "Ruling: Summoning & Equip Conditions"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 69 - "Ruling: Face-Down Defense Position"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 70 - "Ruling: Tribute & Synchro Treatments"
Cohesion: 0.20
Nodes (9): examples, id, kind, region, $schema, scripts, sources, statement (+1 more)

### Community 71 - "Rulings Class & Queries"
Cohesion: 0.38
Nodes (4): Rulings, Ruling, withRuling(), withStatus()

### Community 72 - "Survey Test: Enneacraft"
Cohesion: 0.27
Nodes (8): card(), effects(), IA, read(), READ, reader, STOPPED, untagged()

### Community 73 - "Survey Test: Sky Striker"
Cohesion: 0.27
Nodes (8): card(), NO_MAIN_MONSTER_ZONE_MONSTERS, read(), reader, stop(), stoppedAfter(), THREE_SPELLS_IN_GY, untagged()

### Community 74 - "Wave 3 Test: Leftovers"
Cohesion: 0.27
Nodes (8): card(), effect(), LINK_MONSTER, MONSTER, reader, readMoves(), TRAP, untagged()

### Community 75 - "Wave 3 Test: Trap Monsters"
Cohesion: 0.27
Nodes (8): card(), CONTINUOUS_TRAP, finished(), read(), reader, SELF_SUMMON, stop(), untagged()

### Community 76 - "Ruling: Redirect on Leaving"
Cohesion: 0.22
Nodes (8): id, kind, region, $schema, scripts, sources, statement, status

### Community 77 - "Ruling: Trap Trigger Spell Speed"
Cohesion: 0.22
Nodes (8): examples, gives, id, kind, $schema, scripts, sources, statement

### Community 78 - "Ruling: Tribute Monster Zone"
Cohesion: 0.22
Nodes (8): examples, id, kind, region, $schema, sources, statement, status

### Community 79 - "Ruling: Copied Printed Effects"
Cohesion: 0.22
Nodes (8): id, kind, region, $schema, scripts, sources, statement, status

### Community 80 - "Ruling: Independent Mode Limits"
Cohesion: 0.22
Nodes (8): examples, id, kind, region, $schema, sources, statement, status

### Community 81 - "Ruling: Fusion Material Substitutes"
Cohesion: 0.22
Nodes (8): examples, gives, id, kind, $schema, scripts, sources, statement

### Community 82 - "Ruling: Damage Step Own Triggers"
Cohesion: 0.22
Nodes (8): examples, gives, id, kind, $schema, scripts, sources, statement

### Community 83 - "Ruling: Negated Self-Granted Effects"
Cohesion: 0.22
Nodes (8): examples, gives, id, kind, $schema, scripts, sources, statement

### Community 84 - "Ruling: When-Timing Last Event"
Cohesion: 0.22
Nodes (8): examples, gives, id, kind, $schema, scripts, sources, statement

### Community 85 - "Ruling: Named Ritual Summoning"
Cohesion: 0.22
Nodes (8): examples, gives, id, kind, $schema, scripts, sources, statement

### Community 86 - "EnglishReader Reading Class"
Cohesion: 0.36
Nodes (3): codes(), Reading_, sameWord()

### Community 87 - "Ruling: Tribute Set Not Normal"
Cohesion: 0.25
Nodes (7): id, kind, region, $schema, sources, statement, status

### Community 88 - "Survey Test: Maliss Ignister"
Cohesion: 0.36
Nodes (6): card(), read(), reader, stop(), stoppedAfter(), untagged()

### Community 89 - "Wave 3 Test: Kewl Tune"
Cohesion: 0.36
Nodes (6): card(), effects(), KEWL_TUNES, read(), reader, untagged()

### Community 90 - "Ruled Tree Helpers"
Cohesion: 0.33
Nodes (7): lastFirst(), lifted(), walk(), textAlone(), textOf(), undone(), baseline()

### Community 91 - "Survey Test: Invoked Magistus"
Cohesion: 0.38
Nodes (5): card(), INVOKED_MAGISTUS_CODES, read(), reader, untagged()

### Community 92 - "Wave 3 Test: Activate By"
Cohesion: 0.43
Nodes (6): card(), effects(), read(), reader, stop(), untagged()

## Knowledge Gaps
- **9 isolated node(s):** `Rulings System`, `Modal Effect Selection Idioms`, `Resolution Link and Fusion Summon Idioms`, `Kept Targets (Continuous Traps)`, `Ritual and Tribute Summon Conventions` (+4 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 836 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `openLibrary()` connect `Library I/O & Release` to `CLI, Pipeline & Checking`, `Advanced Script Emission`, `Card Schema & Grammar Tests`, `Grammar Wave 2-3 Tests`, `EnglishReader Engine & Grammar`, `Summon Moves & Rituals`, `Text Parts & Grammar Suites`, `Rulings Loader & Validation`, `Script Writer Entry Points`, `Script Contexts & Events`, `Setup & Summon Rules`, `YGOPro Integration Tests`, `YGOPro Activated Tests`, `YGOPro Writer Duel Tests`, `Game Constants & Stats`, `Rulings Class & Queries`, `Survey Test: Enneacraft`, `Survey Test: Sky Striker`, `Wave 3 Test: Leftovers`, `Wave 3 Test: Trap Monsters`, `Survey Test: Maliss Ignister`, `Wave 3 Test: Kewl Tune`, `Survey Test: Invoked Magistus`, `Wave 3 Test: Activate By`?**
  _High betweenness centrality (0.026) - this node is a cross-community bridge._
- **What connects `Rulings System`, `Modal Effect Selection Idioms`, `Resolution Link and Fusion Summon Idioms` to the rest of the system?**
  _9 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Grammar Effects & Moves` be split into smaller, more focused modules?**
  _Cohesion score 0.04216216216216216 - nodes in this community are weakly interconnected._
- **Why does `CardFilter` connect `Phrase Types & Drafts` to `Grammar Effects & Moves`, `Konami Reader & Text Assembly`, `Dialect Summons & Equip Writing`, `Advanced Script Emission`, `Card Schema & Grammar Tests`, `Script Filters & Conditions`, `Effect Finisher & References`, `Grammar Wave 2-3 Tests`, `EnglishReader Engine & Grammar`, `Summon Moves & Rituals`, `Grammar Rules & Guards`, `Grammar Card Selectors`, `Script Core Moves Compilation`, `Grammar Text & Places`, `Grammar Move Values & Rules`, `Activated Effect Emission`, `Grammar Actions & Delays`, `Script Contexts & Events`, `Setup & Summon Rules`, `Dialect Procedures & Materials`, `Script Dialects (YGOPro/Omega)`?**
  _High betweenness centrality (0.023) - this node is a cross-community bridge._
- **Should `CLI, Pipeline & Checking` be split into smaller, more focused modules?**
  _Cohesion score 0.05109218807848945 - nodes in this community are weakly interconnected._
- **Why does `CardSchema` connect `Script Writer Entry Points` to `CLI, Pipeline & Checking`, `Konami Reader & Text Assembly`, `Dialect Summons & Equip Writing`, `Advanced Script Emission`, `Card Schema & Grammar Tests`, `Grammar Wave 2-3 Tests`, `EnglishReader Engine & Grammar`, `Summon Moves & Rituals`, `Script Core Moves Compilation`, `Text Parts & Grammar Suites`, `Library I/O & Release`, `Rulings Loader & Validation`, `Activated Effect Emission`, `Ruled Value Application`, `Script Contexts & Events`, `Setup & Summon Rules`, `YGOPro Integration Tests`, `Dialect Procedures & Materials`, `YGOPro Activated Tests`, `Script Dialects (YGOPro/Omega)`, `YGOPro Writer Duel Tests`, `Survey Test: Enneacraft`, `Survey Test: Sky Striker`, `Wave 3 Test: Trap Monsters`, `Survey Test: Maliss Ignister`, `Wave 3 Test: Kewl Tune`, `Survey Test: Invoked Magistus`, `Wave 3 Test: Activate By`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Should `Konami Reader & Text Assembly` be split into smaller, more focused modules?**
  _Cohesion score 0.04784899034240562 - nodes in this community are weakly interconnected._