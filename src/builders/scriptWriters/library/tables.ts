import type { Move, MoveName, Place, SummonMethodName } from "../../../lib/cardSchema.js";
import { mask, unwritten } from "./emit.js";

/**
 * RML's names are constant.lua's without their prefix, so a constant is its prefix and the name. Whether constant.lua
 * has it is checked once the script is written (writeCard), for every constant in it.
 */
export const constant = (prefix: string, name: string) => `${prefix}${name}`;

/** The reason a move's own call adds to the cards itself (ocgcore's Duel.Destroy, Duel.Release), so a script doesn't pass it. */
const ADDED_BY_THE_CALL: Partial<Record<MoveName, string>> = { DESTROY: "DESTROY", TRIBUTE: "RELEASE" };

/** The REASON_ mask a move is made with: RML's reasons for it, less the one its call adds itself. */
export function reasonMask(move: Move): string {
  const reasons = move.reasons?.length ? move.reasons : unwritten(`moves: ${move.move} with no reasons`);
  return mask(reasons.filter((reason) => reason !== ADDED_BY_THE_CALL[move.move]).map((reason) => constant("REASON_", reason)));
}

/** Places as one LOCATION_ mask (LOCATION_HAND+LOCATION_GRAVE), 0 for none. */
export const locations = (places: Place[] = []) => mask([...new Set(places)].map((place) => constant("LOCATION_", place)));

/** The Summons whose material filters check a material as that Summon sees it. */
export type MaterialSummon = Extract<SummonMethodName, "FUSION" | "SYNCHRO" | "XYZ" | "LINK">;

/** The Extra Deck frames: what a Pendulum Summon takes them from is the Extra Deck only. */
export const EXTRA_DECK_FRAMES = ["FUSION", "SYNCHRO", "XYZ", "LINK"];

const PHASE_NAMES: Record<string, string> = {
  END: "PHASE_END",
  END_PHASE: "PHASE_END",
  STANDBY: "PHASE_STANDBY",
  STANDBY_PHASE: "PHASE_STANDBY",
  DRAW: "PHASE_DRAW",
  DRAW_PHASE: "PHASE_DRAW",
  MAIN1: "PHASE_MAIN1",
  MAIN1_PHASE: "PHASE_MAIN1",
  MAIN2: "PHASE_MAIN2",
  MAIN2_PHASE: "PHASE_MAIN2",
  BATTLE: "PHASE_BATTLE",
  BATTLE_PHASE: "PHASE_BATTLE",
  BATTLE_START: "PHASE_BATTLE_START",
  BATTLE_STEP: "PHASE_BATTLE_STEP",
  DAMAGE: "PHASE_DAMAGE",
  DAMAGE_CAL: "PHASE_DAMAGE_CAL",
};

/** Maps a schema phase / reset-phase token to its `PHASE_*` Lua constant. */
export function phaseConstant(phase: string): string {
  const normalized = phase.toUpperCase();
  if (normalized.startsWith("PHASE_")) return normalized;
  return PHASE_NAMES[normalized] ?? unwritten(`tables: unknown phase ${phase}`);
}

const EVENT_PHASES = new Set(["DRAW", "STANDBY", "MAIN1", "MAIN2", "END", "BATTLE", "BATTLE_START"]);

/** Maps a schema event name (`FREE_CHAIN`, `PHASE_END`, `SPSUMMON_SUCCESS`, etc.) to its `EVENT_*` Lua expression. */
export function eventConstant(event: string): string {
  if (event === "FREE_CHAIN") return "EVENT_FREE_CHAIN";
  if (event === "PHASE_START_DRAW") return "EVENT_PHASE_START+PHASE_DRAW";
  if (event === "PHASE_BATTLE_START") return "EVENT_PHASE+PHASE_BATTLE_START";
  if (event.startsWith("EVENT_")) return event;
  if (event.startsWith("PHASE_")) {
    const phase = event.slice("PHASE_".length);
    if (EVENT_PHASES.has(phase)) return `EVENT_PHASE+${constant("PHASE_", phase)}`;
  }
  return constant("EVENT_", event);
}
