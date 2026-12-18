import { unwritten } from "./emit.js";

/**
 * One binding mechanism for everything an effect remembers across its cost, target, operation,
 * parts, events, chain links, and delayed AUTO effects.
 *
 * Replaces the six ad-hoc paths: `singleRefs`, scattered `refs` maps, `ALL*`/`CHOSEN*` pre-binding,
 * the discard-count handshake, `writeCostInTargetHandshake`, and `writeMemoryMove`.
 */

export type BindingKind = "card" | "group" | "number" | "effect";

export type BindingOrigin =
  | "cost"
  | "target"
  | "event"
  | "part"
  | "delayed"
  | "declared"
  | "local";

export interface Binding {
  /** Lua expression for reading this binding in the current callback. */
  expr: string;
  /** Whether the Lua expression evaluates to a single Card, Group, number, or Effect. */
  kind: BindingKind;
  /** Where this binding originated (governs re-checks and boundary crossing). */
  origin: BindingOrigin;
  /** True when a `group` binding is guaranteed to contain at most 1 card (`count.max === 1`). */
  maxOne?: boolean;
  /** True when a `group` binding was `KeepAlive()`d in `e:SetLabelObject` and needs `DeleteGroup()`. */
  keptAlive?: boolean;
  /** 1-based slot index in `e:SetLabel(a, b, ...)` when carried across callbacks as a scalar. */
  labelSlot?: number;
}

export interface MovedBinding {
  /** Lua expression for the count moved (e.g. `ct1` or `e:GetLabel()`). */
  countExpr?: string;
  /** Lua expression for the operated cards (e.g. `Duel.GetOperatedGroup()` or a local group var). */
  cardsExpr?: string;
  /** True when `cardsExpr` is a single Card rather than a Group. */
  single?: boolean;
  /** Where this moved binding originated (`cost` vs `part`). */
  origin?: BindingOrigin;
}

/**
 * Scoped binding table carried through `MoveContext`, `ConditionContext`, and `FilterContext`.
 */
export class Bindings {
  private readonly entries: Map<string, Binding>;
  private readonly moved: Map<string, MovedBinding>;
  private readonly plannedRefs: Set<string>;
  private labelObjectOwner?: string;
  private labelObjectKeptAlive = false;

  constructor(init?: {
    entries?: Iterable<[string, Binding]>;
    moved?: Iterable<[string, MovedBinding]>;
    plannedRefs?: Iterable<string>;
    labelObjectOwner?: string;
    labelObjectKeptAlive?: boolean;
  }) {
    this.entries = new Map(init?.entries);
    this.moved = new Map(init?.moved);
    this.plannedRefs = new Set(init?.plannedRefs);
    this.labelObjectOwner = init?.labelObjectOwner;
    this.labelObjectKeptAlive = init?.labelObjectKeptAlive ?? false;
  }

  static fromRecord(record?: Record<string, Binding>): Bindings {
    return new Bindings({ entries: record ? Object.entries(record) : undefined });
  }

  get(name: string): Binding | undefined {
    return this.entries.get(name);
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  set(name: string, binding: Binding): void {
    this.entries.set(name, binding);
  }

  delete(name: string): void {
    this.entries.delete(name);
  }

  bindCard(name: string, expr: string, origin: BindingOrigin): void {
    this.entries.set(name, { expr, kind: "card", origin });
  }

  bindGroup(
    name: string,
    expr: string,
    origin: BindingOrigin,
    opts?: { maxOne?: boolean; keptAlive?: boolean },
  ): void {
    this.entries.set(name, {
      expr,
      kind: "group",
      origin,
      maxOne: opts?.maxOne,
      keptAlive: opts?.keptAlive,
    });
  }

  bindNumber(name: string, expr: string, origin: BindingOrigin, labelSlot?: number): void {
    this.entries.set(name, { expr, kind: "number", origin, labelSlot });
  }

  /** True when `name` is bound directly to a single Lua `Card` expression. */
  isSingleCard(name: string): boolean {
    return this.entries.get(name)?.kind === "card";
  }

  /** True when `name` is a single Card or a Group guaranteed to have at most 1 card. */
  isMaxOne(name: string): boolean {
    const b = this.entries.get(name);
    return b?.kind === "card" || (b?.kind === "group" && Boolean(b.maxOne));
  }

  /** Resolves `name` as a single Lua `Card` expression (`expr` for card, `expr:GetFirst()` for maxOne group). */
  singleCardExpr(name: string): string | undefined {
    const b = this.entries.get(name);
    if (!b) return undefined;
    if (b.kind === "card") return b.expr;
    if (b.kind === "group" && b.maxOne) return `${b.expr}:GetFirst()`;
    return undefined;
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  entriesList(): [string, Binding][] {
    return [...this.entries.entries()];
  }

  bindMoved(moveName: string, entry: MovedBinding): void {
    const prev = this.moved.get(moveName);
    this.moved.set(moveName, {
      countExpr: entry.countExpr ?? prev?.countExpr,
      cardsExpr: entry.cardsExpr ?? prev?.cardsExpr,
      single: entry.single ?? prev?.single,
      origin: entry.origin ?? prev?.origin,
    });
  }

  getMoved(moveName: string): MovedBinding | undefined {
    return this.moved.get(moveName);
  }

  /** True when any current entry or moved binding uses the given local Lua variable name. */
  usesLocalVar(varName: string): boolean {
    for (const b of this.entries.values()) {
      if (b.expr === varName) return true;
    }
    for (const m of this.moved.values()) {
      if (m.cardsExpr === varName || m.countExpr === varName) return true;
    }
    return false;
  }

  hasLabelObject(): boolean {
    return Boolean(this.labelObjectOwner);
  }

  planRef(name: string): void {
    this.plannedRefs.add(name);
  }

  isPlanned(name: string): boolean {
    return this.plannedRefs.has(name);
  }

  /**
   * Claims the effect's single `e:SetLabelObject` slot for crossing cost → target/operation.
   * Stops cleanly with `unwritten` if a second distinct ref needs `LabelObject`.
   */
  claimLabelObject(owner: string, keptAlive = false): void {
    if (this.labelObjectOwner && this.labelObjectOwner !== owner) {
      unwritten("bindings: more than one card/group ref across cost and target/operation");
    }
    this.labelObjectOwner = owner;
    if (keptAlive) this.labelObjectKeptAlive = true;
  }

  hasKeptAliveLabelObject(): boolean {
    return this.labelObjectKeptAlive;
  }

  /** Returns the cost-bound refs carried into target/operation. */
  costBindings(): [string, Binding][] {
    return [...this.entries.entries()].filter(([, b]) => b.origin === "cost");
  }

  /** Creates a shallow clone with optional entry overrides, without mutating this table. */
  clone(overrides?: Record<string, Binding>): Bindings {
    const copy = new Bindings({
      entries: this.entries,
      moved: this.moved,
      plannedRefs: this.plannedRefs,
      labelObjectOwner: this.labelObjectOwner,
      labelObjectKeptAlive: this.labelObjectKeptAlive,
    });
    if (overrides) {
      for (const [k, v] of Object.entries(overrides)) copy.set(k, v);
    }
    return copy;
  }

  /** Snapshot key for detecting whether a modal branch mutated bindings. */
  snapshot(): string {
    return JSON.stringify([...this.entries.entries()]);
  }
}
