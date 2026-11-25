import type { ScriptDialect } from "../library/dialect.js";
import { YGOPRO_DIALECT } from "../YGOPRO/dialect.js";

/**
 * YGO Omega engine dialect. YGO Omega runs YGOPro-compatible scripts (`constant.lua` and `utility.lua`, with
 * `local s,id,o=GetID()`), built on ocgcore plus Omega-specific helpers in `proc_omega.lua`. It inherits all YGOPro
 * behavior and overrides only Omega-specific quirks as they are added.
 */
export const OMEGA_DIALECT: ScriptDialect = {
  ...YGOPRO_DIALECT,
  engine: "omega",
};
