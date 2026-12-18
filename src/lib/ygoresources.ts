/**
 * Cached client for Konami OCG card data, FAQs, and Q&As mirrored by YGOResources (db.ygoresources.com).
 *
 * Follows db.ygoresources.com/about/api politely:
 * - Caches responses locally under .cache/ygoresources (or RML_YGORESOURCES_CACHE).
 * - Tracks X-Cache-Revision and checks /manifest/<revision> for incremental invalidation.
 * - Supports offline mode, graceful fallback on network errors, and deterministic fetch injection for tests.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Source } from "./rulingSchema.js";

export const DEFAULT_YGORESOURCES_BASE_URL = "https://db.ygoresources.com";
export const DEFAULT_CACHE_DIR = ".cache/ygoresources";
export const DEFAULT_SYNC_TTL_MS = 6 * 3600 * 1000;

export interface YgoCardLocale {
  id?: number;
  name?: string;
  nameRuby?: string;
  nameAliases?: string[];
  cardType?: string;
  effectText?: string;
  pendulumEffectText?: string;
  pendulumScale?: number;
  attribute?: string;
  level?: number;
  atk?: number;
  def?: number;
  linkArrows?: string;
  property?: string;
  properties?: number[];
  prints?: Array<{ code: string; date: string }>;
  thisSrc?: { date?: string; misc?: string; type?: number };
}

export interface YgoFaqLine {
  en?: string;
  ja?: string;
}

export interface YgoCardPayload {
  cardId: number;
  cardData?: Record<string, YgoCardLocale>;
  faqData?: {
    entries?: Record<string, YgoFaqLine[]>;
    meta?: Record<string, { date?: string; type?: number }>;
  };
  qaIndex?: number[];
}

export interface YgoQaLocale {
  id?: number;
  title?: string;
  question?: string;
  answer?: string;
  thisSrc?: { date?: string; misc?: string; type?: number };
  translationStatus?: string;
}

export interface YgoQaPayload {
  cards?: number[];
  tags?: string[];
  notes?: Record<string, unknown>;
  qaData?: {
    en?: YgoQaLocale;
    ja?: YgoQaLocale;
  };
}

export interface CacheMeta {
  revision: number | null;
  lastSyncMs: number;
}

export interface YgoResourcesClientOptions {
  baseUrl?: string;
  cacheDir?: string;
  offline?: boolean;
  refresh?: boolean;
  ttlMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SyncResult {
  revision: number | null;
  previousRevision: number | null;
  invalidated: string[];
  skipped: boolean;
  networkError?: string;
}

export interface CidResolution {
  cids: number[];
  matchedBy: "en-exact" | "en-normalized" | "ja-exact" | "ja-normalized" | "none";
}

export interface FaqSection {
  section: string;
  lines: YgoFaqLine[];
}

export interface ExtractedFaq {
  date?: string;
  sections: FaqSection[];
}

export interface ExtractedQa {
  id: number;
  titleEn?: string;
  titleJa?: string;
  questionEn?: string;
  questionJa?: string;
  answerEn?: string;
  answerJa?: string;
  jaDate?: string;
  enDate?: string;
  cards: number[];
  tags: string[];
}

export class OfflineCacheMissError extends Error {
  constructor(
    readonly cachePath: string,
    readonly endpoint: string,
  ) {
    super(`Offline mode: ${endpoint} is not cached at ${cachePath}`);
    this.name = "OfflineCacheMissError";
  }
}

export type CidNameMap = Map<number, { en?: string; ja?: string }>;

const CARD_REF_RE = /<<(\d+)>>/g;

export function konamiDbUrl(cid: number): string {
  return `https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=${cid}&request_locale=ja`;
}

export function ygoResourcesCardUrl(cid: number): string {
  return `https://db.ygoresources.com/card#${cid}`;
}

export function ygoResourcesQaUrl(id: number): string {
  return `https://db.ygoresources.com/qa#${id}`;
}

/**
 * Normalizes card names across local YGOPro databases and Konami DB:
 * - EN: lowercases, normalizes curly quotes/dashes, collapses whitespace.
 * - JA: converts full-width ASCII and ideographic space to ASCII and trims.
 */
export function normalizeName(name: string, lang: "en" | "ja"): string {
  if (lang === "ja") {
    return name
      .replace(/\u3000/g, " ")
      .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/\s+/g, " ")
      .trim();
  }
  return name
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function buildCidNameMap(
  enIdx: Record<string, number[]>,
  jaIdx?: Record<string, number[]>,
): CidNameMap {
  const map: CidNameMap = new Map();
  for (const [name, cids] of Object.entries(enIdx)) {
    for (const cid of cids) {
      const entry = map.get(cid);
      if (entry) {
        if (!entry.en) entry.en = name;
      } else {
        map.set(cid, { en: name });
      }
    }
  }
  if (jaIdx) {
    for (const [name, cids] of Object.entries(jaIdx)) {
      for (const cid of cids) {
        const entry = map.get(cid);
        if (entry) {
          if (!entry.ja) entry.ja = name;
        } else {
          map.set(cid, { ja: name });
        }
      }
    }
  }
  return map;
}

/** Replaces Konami `<<cid>>` markers with `<<cid: Name>>` using the preloaded name map. */
export function annotateCardRefs(text: string, cidMap: CidNameMap): string {
  return text.replace(CARD_REF_RE, (full, rawId: string) => {
    const cid = Number(rawId);
    const hit = cidMap.get(cid);
    const label = hit?.en ?? hit?.ja;
    return label ? `<<${cid}: ${label}>>` : full;
  });
}

/** Extracts FAQ sections sorted numerically (`0`, `0.5`, `0.75`, `0.875`, `1`, `2`, ...). */
export function extractFaqSections(payload: YgoCardPayload): ExtractedFaq {
  const entries = payload.faqData?.entries ?? {};
  const sections = Object.entries(entries)
    .sort(([a], [b]) => {
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      return a.localeCompare(b);
    })
    .map(([section, lines]) => ({ section, lines }));
  return {
    date: payload.faqData?.meta?.ja?.date,
    sections,
  };
}

/** Extracts normalized Q&A fields from a `/data/qa/<id>` payload. */
export function extractQaEntry(id: number, payload: YgoQaPayload): ExtractedQa {
  const en = payload.qaData?.en;
  const ja = payload.qaData?.ja;
  return {
    id: ja?.id ?? en?.id ?? id,
    titleEn: en?.title,
    titleJa: ja?.title,
    questionEn: en?.question,
    questionJa: ja?.question,
    answerEn: en?.answer,
    answerJa: ja?.answer,
    jaDate: ja?.thisSrc?.date,
    enDate: en?.thisSrc?.date,
    cards: payload.cards ?? [],
    tags: payload.tags ?? [],
  };
}

/** Builds a `Source` (`FAQ`) matching `src/lib/rulingSchema.ts` and `rulings/rulings.schema.json`. */
export function formatRmlFaqSource(
  cid: number,
  name: string,
  date: string | undefined,
  effect?: string,
  says = "TODO: summarize the ruling in English from this FAQ entry.",
): Extract<Source, { from: "FAQ" }> & { dateWarning?: string } {
  const validDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date);
  return {
    from: "FAQ",
    card: cid,
    name,
    ...(effect ? { effect } : {}),
    date: validDate ? date : "1970-01-01",
    says,
  };
}

/**
 * Builds a `Source` (`QA`) matching `src/lib/rulingSchema.ts`.
 * Uses `qa.jaDate` (Konami's `databaseDate`), never `qa.enDate` (translation date).
 */
export function formatRmlQaSource(
  qa: Pick<ExtractedQa, "id" | "jaDate">,
  says = "TODO: summarize the ruling in English from this Q&A entry.",
): Extract<Source, { from: "QA" }> {
  const validDate = qa.jaDate && /^\d{4}-\d{2}-\d{2}$/.test(qa.jaDate);
  return {
    from: "QA",
    id: qa.id,
    date: validDate ? qa.jaDate! : "1970-01-01",
    says,
  };
}

/** Maps a `/manifest/<rev>` JSON object to relative cache paths to invalidate. */
export function manifestCachePaths(manifest: unknown): string[] {
  if (!manifest || typeof manifest !== "object") return [];
  const data = (manifest as { data?: unknown }).data;
  if (!data || typeof data !== "object") return [];
  const paths: string[] = [];
  const rec = data as Record<string, unknown>;

  if (rec.card && typeof rec.card === "object") {
    for (const cid of Object.keys(rec.card as Record<string, unknown>)) {
      paths.push(`card/${cid}.json`);
    }
  }
  if (rec.qa && typeof rec.qa === "object") {
    for (const qaId of Object.keys(rec.qa as Record<string, unknown>)) {
      paths.push(`qa/${qaId}.json`);
    }
  }
  if (rec.idx && typeof rec.idx === "object") {
    const idx = rec.idx as Record<string, unknown>;
    if (idx.card && typeof idx.card === "object") {
      const cardIdx = idx.card as Record<string, unknown>;
      if (cardIdx.name && typeof cardIdx.name === "object") {
        const names = cardIdx.name as Record<string, unknown>;
        if ("en" in names) paths.push("idx/card-name-en.json");
        if ("ja" in names) paths.push("idx/card-name-ja.json");
      }
    }
    if (idx.qa && typeof idx.qa === "object") {
      const qaIdx = idx.qa as Record<string, unknown>;
      if ("tags" in qaIdx) paths.push("idx/qa-tags.json");
    }
  }
  return paths;
}

export class YgoResourcesClient {
  readonly baseUrl: string;
  readonly cacheDir: string;
  readonly offline: boolean;
  readonly refresh: boolean;
  readonly ttlMs: number;
  private readonly fetchImpl: typeof fetch;
  private syncedThisRun = false;
  readonly warnings: string[] = [];

  constructor(options: YgoResourcesClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.YGORESOURCES_BASE_URL ?? DEFAULT_YGORESOURCES_BASE_URL).replace(
      /\/+$/,
      "",
    );
    this.cacheDir = options.cacheDir ?? process.env.RML_YGORESOURCES_CACHE ?? DEFAULT_CACHE_DIR;
    this.offline = options.offline ?? false;
    this.refresh = options.refresh ?? false;
    this.ttlMs = options.ttlMs ?? DEFAULT_SYNC_TTL_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private metaPath(): string {
    return join(this.cacheDir, "meta.json");
  }

  readMeta(): CacheMeta {
    const path = this.metaPath();
    if (!existsSync(path)) return { revision: null, lastSyncMs: 0 };
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<CacheMeta>;
      return {
        revision: typeof raw.revision === "number" ? raw.revision : null,
        lastSyncMs: typeof raw.lastSyncMs === "number" ? raw.lastSyncMs : 0,
      };
    } catch {
      return { revision: null, lastSyncMs: 0 };
    }
  }

  private writeMeta(meta: CacheMeta): void {
    mkdirSync(this.cacheDir, { recursive: true });
    writeFileSync(this.metaPath(), JSON.stringify(meta, null, 2) + "\n", "utf8");
  }

  private readCacheFile<T>(relPath: string): T | undefined {
    const full = join(this.cacheDir, relPath);
    if (!existsSync(full)) return undefined;
    try {
      return JSON.parse(readFileSync(full, "utf8")) as T;
    } catch {
      return undefined;
    }
  }

  private writeCacheFile(relPath: string, data: unknown): void {
    const full = join(this.cacheDir, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, JSON.stringify(data) + "\n", "utf8");
  }

  private recordRevision(res: Response): void {
    const raw = res.headers.get("x-cache-revision");
    if (!raw) return;
    const rev = Number(raw);
    if (!Number.isFinite(rev)) return;
    const meta = this.readMeta();
    this.writeMeta({
      revision: rev,
      lastSyncMs: Date.now(),
    });
    if (meta.revision === null) {
      this.syncedThisRun = true;
    }
  }

  /**
   * Syncs cache with `/manifest/<revision>` if needed (or forced).
   * Invalidates only cache files listed as modified since the cached revision.
   */
  async syncCache(force = this.refresh): Promise<SyncResult> {
    const meta = this.readMeta();
    if (this.offline) {
      return {
        revision: meta.revision,
        previousRevision: meta.revision,
        invalidated: [],
        skipped: true,
      };
    }
    if (this.syncedThisRun && !force) {
      return {
        revision: meta.revision,
        previousRevision: meta.revision,
        invalidated: [],
        skipped: true,
      };
    }
    const stale = force || Date.now() - meta.lastSyncMs > this.ttlMs;
    if (meta.revision === null || !stale) {
      this.syncedThisRun = true;
      return {
        revision: meta.revision,
        previousRevision: meta.revision,
        invalidated: [],
        skipped: true,
      };
    }
    this.syncedThisRun = true;
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/manifest/${meta.revision}`);
      if (!res.ok) {
        const msg = `manifest sync HTTP ${res.status} for revision ${meta.revision}`;
        this.warnings.push(msg);
        return {
          revision: meta.revision,
          previousRevision: meta.revision,
          invalidated: [],
          skipped: false,
          networkError: msg,
        };
      }
      const manifest = (await res.json()) as unknown;
      const toRemove = manifestCachePaths(manifest);
      const invalidated: string[] = [];
      for (const rel of toRemove) {
        const full = join(this.cacheDir, rel);
        if (existsSync(full)) {
          rmSync(full, { force: true });
          invalidated.push(rel);
        }
      }
      const revHeader = res.headers.get("x-cache-revision");
      const newRev = revHeader && Number.isFinite(Number(revHeader)) ? Number(revHeader) : meta.revision;
      this.writeMeta({ revision: newRev, lastSyncMs: Date.now() });
      return {
        revision: newRev,
        previousRevision: meta.revision,
        invalidated,
        skipped: false,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.warnings.push(`manifest sync failed (${msg}); using local cache where available`);
      return {
        revision: meta.revision,
        previousRevision: meta.revision,
        invalidated: [],
        skipped: false,
        networkError: msg,
      };
    }
  }

  private async getCachedOrFetch<T>(endpoint: string, relCachePath: string): Promise<T> {
    if (!this.offline) {
      await this.syncCache(false);
    }
    const cached = this.readCacheFile<T>(relCachePath);
    if (cached !== undefined && !this.refresh) {
      return cached;
    }
    if (this.offline) {
      if (cached !== undefined) return cached;
      throw new OfflineCacheMissError(join(this.cacheDir, relCachePath), endpoint);
    }
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${endpoint}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${endpoint}`);
      }
      this.recordRevision(res);
      const data = (await res.json()) as T;
      this.writeCacheFile(relCachePath, data);
      return data;
    } catch (error) {
      if (cached !== undefined) {
        const msg = error instanceof Error ? error.message : String(error);
        this.warnings.push(`Using stale cache for ${endpoint} (${msg})`);
        return cached;
      }
      throw error;
    }
  }

  async getCardNameIndex(lang: "en" | "ja"): Promise<Record<string, number[]>> {
    return this.getCachedOrFetch<Record<string, number[]>>(
      `/data/idx/card/name/${lang}`,
      `idx/card-name-${lang}.json`,
    );
  }

  async getQaTagsIndex(): Promise<Record<string, number[]>> {
    return this.getCachedOrFetch<Record<string, number[]>>("/data/idx/qa/tags", "idx/qa-tags.json");
  }

  async getCard(cid: number): Promise<YgoCardPayload> {
    return this.getCachedOrFetch<YgoCardPayload>(`/data/card/${cid}`, `card/${cid}.json`);
  }

  async getQa(qaId: number): Promise<YgoQaPayload> {
    return this.getCachedOrFetch<YgoQaPayload>(`/data/qa/${qaId}`, `qa/${qaId}.json`);
  }

  async getCidNameMap(): Promise<CidNameMap> {
    const en = await this.getCardNameIndex("en");
    let ja: Record<string, number[]> | undefined;
    try {
      ja = await this.getCardNameIndex("ja");
    } catch {
      ja = undefined;
    }
    return buildCidNameMap(en, ja);
  }

  /**
   * Resolves a card to Konami database ID(s) using EN name first, then JA name fallback
   * (essential for OCG-only or fan-translated cards whose en-US/cards.cdb name differs).
   */
  async resolveKonamiCardIds(query: { enName?: string; jaName?: string }): Promise<CidResolution> {
    if (query.enName) {
      const enIdx = await this.getCardNameIndex("en");
      if (Object.prototype.hasOwnProperty.call(enIdx, query.enName)) {
        return { cids: enIdx[query.enName], matchedBy: "en-exact" };
      }
      const target = normalizeName(query.enName, "en");
      for (const [name, cids] of Object.entries(enIdx)) {
        if (normalizeName(name, "en") === target) {
          return { cids, matchedBy: "en-normalized" };
        }
      }
    }
    if (query.jaName) {
      const jaIdx = await this.getCardNameIndex("ja");
      if (Object.prototype.hasOwnProperty.call(jaIdx, query.jaName)) {
        return { cids: jaIdx[query.jaName], matchedBy: "ja-exact" };
      }
      const target = normalizeName(query.jaName, "ja");
      for (const [name, cids] of Object.entries(jaIdx)) {
        if (normalizeName(name, "ja") === target) {
          return { cids, matchedBy: "ja-normalized" };
        }
      }
    }
    return { cids: [], matchedBy: "none" };
  }

  cacheStats(): { revision: number | null; lastSyncMs: number; cards: number; qas: number; indices: number } {
    const meta = this.readMeta();
    const countJson = (sub: string): number => {
      const dir = join(this.cacheDir, sub);
      if (!existsSync(dir)) return 0;
      return readdirSync(dir).filter((f) => f.endsWith(".json")).length;
    };
    return {
      revision: meta.revision,
      lastSyncMs: meta.lastSyncMs,
      cards: countJson("card"),
      qas: countJson("qa"),
      indices: countJson("idx"),
    };
  }
}
