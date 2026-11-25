import type { Place, SummonMethodName } from "../../../lib/cardSchema.js";
import { mask } from "./emit.js";

/**
 * RML's names are constant.lua's without their prefix, so a constant is its prefix and the name. Whether constant.lua
 * has it is checked once the script is written (writeCard), for every constant in it.
 */
export const constant = (prefix: string, name: string) => `${prefix}${name}`;

/** Places as one LOCATION_ mask (LOCATION_HAND+LOCATION_GRAVE), 0 for none. */
export const locations = (places: Place[] = []) => mask([...new Set(places)].map((place) => constant("LOCATION_", place)));

/** The Summons whose material filters check a material as that Summon sees it. */
export type MaterialSummon = Extract<SummonMethodName, "FUSION" | "SYNCHRO" | "XYZ" | "LINK">;

/** The Extra Deck frames: what a Pendulum Summon takes them from is the Extra Deck only. */
export const EXTRA_DECK_FRAMES = ["FUSION", "SYNCHRO", "XYZ", "LINK"];
