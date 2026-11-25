import type { CardFilter, CardSchema, Limit, Material, Place } from "../../../lib/cardSchema.js";
import type { Script } from "./emit.js";
import type { MaterialSummon } from "./tables.js";

/** The duel script engines RML can target from shared script-writing logic. */
export type Engine = "ygopro" | "edopro" | "omega";

/** One method check on a card: `<card>:<method>(<args>)`. */
export interface Check {
  method: string;
  args: string[];
}

/** A card method check or compound Lua expression inside a filter. */
export type Term = Check | { expression: string };

/** Engine-agnostic Synchro Summon procedure specification. */
export interface SynchroSpec {
  kind: "standard" | "mix";
  /** For standard: 1 Tuner + non-Tuners. */
  tuner?: CardFilter;
  nonTuner?: CardFilter;
  /** For mix: head slots (1..1 each) + variable tail slot. */
  head?: Material[];
  tail?: Material;
  min: number;
  max: number;
  doubleTuner?: boolean;
}

/** Engine-agnostic Xyz Summon procedure specification. */
export interface XyzSpec {
  filter: CardFilter;
  level?: number;
  min: number;
  max: number;
  alt?: {
    card: CardFilter;
    desc: string;
    op?: string;
  };
}

/** Engine-agnostic Link Summon procedure specification. */
export interface LinkSpec {
  baseFilter?: CardFilter;
  min: number;
  max: number;
  check?:
    | { kind: "exists"; filter: CardFilter; count: number }
    | { kind: "pair"; first: CardFilter; second: CardFilter };
}

/** Group-level relation constraint among Fusion Materials (e.g. different attributes / same race). */
export interface FusionGroupRelation {
  by: string;
  same: boolean;
}

/** Engine-agnostic Fusion Summon procedure specification. */
export interface FusionSpec {
  materials: Material[];
  extraChecks: FusionGroupRelation[];
  sub: boolean;
  insf: boolean;
}

/** Engine-agnostic Contact Fusion procedure specification. */
export interface ContactFusionSpec {
  materials: Material[];
  hasNormalFusion: boolean;
  costMove: string;
  ownLoc: string;
  oppoLoc: string;
}

/** Engine-agnostic `EFFECT_SPSUMMON_PROC` cost-card selection specification. */
export interface ProcedureCostSelectionSpec {
  spfilter: string;
  ownLoc: string;
  oppoLoc: string;
  exclude: string;
  filterArgs: string;
  min: number;
  max: number;
  freesOwnMzone: boolean;
  needZoneCheck: boolean;
  zoneCheck?: string;
  reqExpr?: string;
  hint: string;
}

/** Per-engine summon procedure emitters invoked by the shared summon compiler. */
export interface DialectProcedures {
  synchro(script: Script, spec: SynchroSpec): void;
  xyz(script: Script, spec: XyzSpec): void;
  link(script: Script, spec: LinkSpec): void;
  fusion(script: Script, spec: FusionSpec): void;
  contactFusion(script: Script, spec: ContactFusionSpec): void;
  procedureCostSelection(
    script: Script,
    spec: ProcedureCostSelectionSpec,
  ): {
    spconLines: string[];
    sptgLines: string[];
  };
}

/**
 * Engine-specific quirks and idioms for compiling RML into a target engine's Lua script.
 * Shared code under `library/` owns RML interpretation, validation, and generic Effect/Filter/Condition
 * structure, while each engine folder (`YGOPRO/`, `EdoPro/`, `OmegaYGO/`) provides its `ScriptDialect`.
 */
export interface ScriptDialect {
  readonly engine: Engine;
  readonly header: string;
  countLimit(limit: Limit): string;
  flagCode(counter: number): string;
  allTypes(card: string, typesMask: string): string;
  mentions(card: string, code: string): string;
  readonly chainTargets: string;
  auxHelper(name: string): string | undefined;
  rewriteMaterialCheck(method: MaterialSummon, check: Check): Check;
  materialFilterFunction(
    script: Script,
    filter: CardFilter,
    method: MaterialSummon,
    prefix: string,
    checks: Term[],
    expr: () => string,
  ): string;
  writeListed(script: Script, listed: NonNullable<CardSchema["rules"]["listed"]>): void;
  writePendulumAttribute(script: Script, customActivate: boolean): void;
  writePendulumReviveLimit(script: Script, from?: Place[]): void;
  /** Returns true if emitted via dialect shortcut (e.g. YGOPro `aux.EnableChangeCode`), false to emit standard `EFFECT_CHANGE_CODE`. */
  writeChangeCode(script: Script, card: CardSchema, code: number, from: Place[], condition?: string): boolean;
  readonly procedures: DialectProcedures;
  postProcess?(text: string): string;
}
