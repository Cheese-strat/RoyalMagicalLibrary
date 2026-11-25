import type { Database } from "sql.js";

/** Printed stats of a Token or Trap Monster card queried directly from `cards.cdb`. */
export interface TokenStats {
  code: number;
  /** Raw `cards.cdb` integer (`-2` means printed `?` ATK). */
  atk: number;
  /** Raw `cards.cdb` integer (`-2` means printed `?` DEF). */
  def: number;
  level: number;
  race: number;
  attribute: number;
  type: number;
  setcodes: number[];
}

export type TokenStatsLookup = (code: number) => TokenStats | undefined;

const TOKEN_STATS_SQL = [
  "SELECT id, atk, def, level, race, attribute, type,",
  "setcode & 65535, (setcode >> 16) & 65535, (setcode >> 32) & 65535, (setcode >> 48) & 65535",
  "FROM datas WHERE id = ?",
].join(" ");

/**
 * Builds a cached Token / Trap Monster stats lookup reading `datas` rows from `cards.cdb`.
 * Splitting `setcode` inside SQLite avoids 64-bit floating-point precision loss in JavaScript,
 * `level & 0xff` strips upper-byte Pendulum Scale data, and `-2` ATK/DEF values (`?`) are preserved
 * so summon writers can substitute `0` or dynamic expressions in `IsPlayerCanSpecialSummonMonster`.
 */
export function createTokenStatsLookup(db: Database): TokenStatsLookup {
  const cache = new Map<number, TokenStats | undefined>();

  return (code: number): TokenStats | undefined => {
    if (!Number.isInteger(code)) return undefined;
    if (cache.has(code)) return cache.get(code);

    let stats: TokenStats | undefined;
    const stmt = db.prepare(TOKEN_STATS_SQL);
    try {
      stmt.bind([code]);
      if (stmt.step()) {
        const row = stmt.get();
        const setcodes = row
          .slice(7, 11)
          .map((value) => Number(value))
          .filter((value) => value !== 0);
        stats = {
          code: Number(row[0]),
          atk: Number(row[1]),
          def: Number(row[2]),
          level: Number(row[3]) & 0xff,
          race: Number(row[4]),
          attribute: Number(row[5]),
          type: Number(row[6]),
          setcodes,
        };
      }
    } finally {
      stmt.free();
    }

    cache.set(code, stats);
    return stats;
  };
}
