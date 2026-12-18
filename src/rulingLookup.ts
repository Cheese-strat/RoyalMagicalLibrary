/**
 * CLI tool (`npm run ruling`) for researching Yu-Gi-Oh! rulings and card interactions
 * in RoyalMagicalLibrary.
 *
 * Offline-first by default: reads local RML rulings, en-US / ja-JP SQLite databases,
 * volunteer scripts, and the db-ygoresources-com git submodules under official/
 * (yugioh-faq-history, yugioh-qa-history, yugioh-card-history).
 * Pass --online to also fetch/sync YGOrg English translations and k:/o: topic tags.
 */
import { parseArgs } from "node:util";
import type { Standing } from "./check.js";
import type { CardSchema } from "./lib/cardSchema.js";
import { DEFAULT_PATHS, type Library } from "./lib/library.js";
import {
  openCorpus,
  type LocalCard,
  type LocalRulingMatch,
  type RulingCorpus,
} from "./lib/rulingCorpus.js";
import type { Region, RulingKind } from "./lib/rulingSchema.js";
import {
  annotateCardRefs,
  extractFaqSections,
  extractQaEntry,
  formatRmlFaqSource,
  formatRmlQaSource,
  konamiDbUrl,
  ygoResourcesCardUrl,
  ygoResourcesQaUrl,
  YgoResourcesClient,
  type CidNameMap,
  type ExtractedQa,
  type YgoCardPayload,
} from "./lib/ygoresources.js";
import {
  LocalYgoResourcesStore,
  type ExtractedLocalFaq,
  type LocalCardHistoryFile,
  type LocalQaFile,
} from "./lib/ygoresourcesLocal.js";

const paint = (code: string) => (text: string) =>
  process.env.NO_COLOR || !text ? text : `\x1b[${code}m${text}\x1b[0m`;
const bold = paint("1");
const dim = paint("2");
const green = paint("32");
const yellow = paint("33");
const cyan = paint("36");
const red = paint("31");

const USAGE = `Usage:
  npm run ruling -- card <code|name|cid:N>... [options]
      Full ruling dossier for one or more cards (offline-first): local EN/JA texts, Konami DB
      text diff check, local RML rulings, Konami official FAQ + pendulumFAQ, and linked Q&As.
  npm run ruling -- text <phrase> [options]
      Investigate a piece of card text across local RML rulings, matching cards in cards.cdb,
      Konami FAQs (offline from submodule), and Q&A topic tags.
  npm run ruling -- faq-search <term1> [term2...] [options]
      Offline full-text search across all Konami official Card FAQs (multiple terms = AND).
  npm run ruling -- qa-search <term1> [term2...] [options]
      Offline full-text search across all Konami official Q&As (multiple terms = AND).
  npm run ruling -- qa <id>... [options]
      Display Konami Q&A entries by ID with resolved card names and Source JSON.
  npm run ruling -- tags [query] [options]
      List official Konami Q&A tags (and YGOrg k:/o: tags when cached or --online).
  npm run ruling -- tag <tagName> [options]
      List or search Q&As under a Konami or YGOrg topic tag.
  npm run ruling -- local [query] [options]
      Search and audit local rulings under rulings/**/*.json.
  npm run ruling -- cite <faq|qa> <id> [options]
      Emit a schema-valid RML Source JSON snippet alongside the official text.
  npm run ruling -- sync [options]
      Show local submodule status/derived index stats (and sync YGOrg cache with --online).

Common options:
  --online              Overlay YGOrg English translations & k:/o: tags from db.ygoresources.com
  --offline             Force offline-only mode (default unless --online or --refresh is set)
  --refresh             Rebuild derived submodule index (and sync remote cache when --online)
  --json                Emit machine-readable JSON output
  --region TCG|OCG      Region for local RML checks (default: TCG)
  --rulings DIR         Rulings folder (default: ${DEFAULT_PATHS.rulings})
  --custom DIR          Custom/unreleased cards folder (default: ${DEFAULT_PATHS.customCards})
  -h, --help            Show this help

Command-specific options:
  card:
    --rml               Also run the RML reader/writer/check pipeline (initializes ocgcore)
    --scripts           Include MyCard & EDOPro volunteer Lua scripts (reference only)
    --qa-limit N        Max linked Q&As to display (default: 5; 0 skips Q&As)
    --all-qa            Display all linked Q&As for the card
  text:
    --regex             Treat <phrase> as a regular expression (case-insensitive)
    --ja                Search Japanese text in official/ygopro-database/locales/ja-JP
    --psct-only         Exclude pre-PSCT cards (Graveyard, Magic Card, Life Points, -Type)
    --type KIND         Filter by card kind (e.g. monster, spell, trap, fusion, quickplay, equip)
    --archetype NAME    Filter by archetype name in strings.conf or hex code (0x115)
    --limit N           Max cards to list (default: 20)
    --fetch-faqs N      Show Konami FAQs for top N matching cards (default: 5; 0 skips)
    --faq-filter REGEX  Only show FAQ lines matching REGEX
    --scripts           Show Effect/Code/Property/Category lines from MyCard & EDOPro
  faq-search:
    --regex             Treat each term as a dotAll regular expression
    --limit N           Max matching cards to show (default: 20)
  qa-search:
    --regex             Treat each term as a dotAll regular expression
    --tag TAG           Filter Q&As by Japanese/YGOrg tag substring
    --card CARD         Filter Q&As mentioning a card (passcode, name, cid:N, or raw cid)
    --limit N           Max matching Q&As to show (default: 15)
  tag:
    --limit N           Max matching Q&As to print (default: 10)
    --search REGEX      Filter Q&As by regex across title/question/answer
  local:
    --regex             Treat [query] as regex
    --status S          Filter by APPLIED or WAITING
    --kind K            Filter by MEANING, ADDITION, or CARD
    --standing S        Filter by OFFICIAL, PLAYER, or NONE
  cite:
    --effect E          Optional effect label for FAQ sources (e.g. "1", "0", "0.5")`;

const SUBCOMMANDS = new Set([
  "card",
  "text",
  "faq-search",
  "qa-search",
  "qa",
  "tags",
  "tag",
  "local",
  "cite",
  "sync",
]);

const COMMON_FLAGS = new Set(["help", "online", "offline", "refresh", "json", "region", "rulings", "custom"]);
const SUBCOMMAND_FLAGS: Record<string, Set<string>> = {
  card: new Set(["rml", "scripts", "qa-limit", "all-qa"]),
  text: new Set(["regex", "ja", "psct-only", "type", "archetype", "limit", "fetch-faqs", "faq-filter", "scripts"]),
  "faq-search": new Set(["regex", "limit"]),
  "qa-search": new Set(["regex", "tag", "card", "limit"]),
  qa: new Set(),
  tags: new Set(),
  tag: new Set(["limit", "search"]),
  local: new Set(["regex", "status", "kind", "standing"]),
  cite: new Set(["effect"]),
  sync: new Set(),
};

function fail(message: string): never {
  console.error(red(`Error: ${message}`));
  process.exit(1);
}

function parseIntFlag(raw: string | undefined, name: string, fallback: number): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) fail(`Invalid --${name} "${raw}": expected non-negative integer`);
  return n;
}

function normalizeWs(s: string): string {
  return s
    .replace(/\r\n/g, "\n")
    .replace(/^Pendulum Scale\s*=\s*\d+\s*$/gim, " ")
    .replace(/\[\s*(?:Pendulum|Monster)\s+Effect\s*\]/gi, " ")
    .replace(/^-+$/gm, " ")
    .replace(/●\s*/g, "● ")
    .replace(/\s+/g, " ")
    .trim();
}

function sectionHeader(title: string): void {
  console.log(`\n${bold(cyan(`=== ${title} ===`))}`);
}

function formatStandingBadge(s: Standing): string {
  if (s === "OFFICIAL") return green("[OFFICIAL]");
  if (s === "PLAYER") return yellow("[PLAYER-ONLY: warning]");
  return red("[NONE: invalid source]");
}

function printLocalRulingMatch(m: LocalRulingMatch): void {
  const r = m.ruling;
  const statusTag = r.status === "APPLIED" ? green(r.status) : yellow(r.status);
  console.log(
    `- ${bold(r.id)} (${r.kind}, ${r.region}, ${statusTag}, ${formatStandingBadge(m.standing)})` +
      ` [TCG:${m.holdsInTcg ? "holds" : "off"} OCG:${m.holdsInOcg ? "holds" : "off"}]`,
  );
  console.log(`  Statement: ${r.statement}`);
  if (r.question) console.log(`  Question:  ${r.question}`);
  if (r.meanwhile) console.log(`  Meanwhile: ${r.meanwhile}`);
  if (r.sources.length) {
    const srcSummary = r.sources
      .map((s) =>
        s.from === "FAQ"
          ? `FAQ cid:${s.card} (${s.name}, ${s.date})`
          : s.from === "QA"
            ? `QA#${s.id} (${s.date})`
            : s.from === "RULEBOOK"
              ? `RULEBOOK (${s.where})`
              : s.from === "HEAD_JUDGE"
                ? `HEAD_JUDGE (${s.event}, ${s.date})`
                : s.from === "TCG_TEXT"
                  ? `TCG_TEXT ${s.card} (${s.date})`
                  : `PLAYER (${s.by}, ${s.date})`,
      )
      .join("; ");
    console.log(`  Sources:   ${srcSummary}`);
  }
  if (r.scripts) console.log(`  Scripts:   ${dim(r.scripts)}`);
}

function extractScriptHighlights(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) =>
      /(?:EFFECT_TYPE_|SetCode\(|SetProperty\(|SetCategory\(|SetRange\(|SetTargetRange\(|Enable|Add.*Proc)/.test(
        line,
      ),
    )
    .slice(0, 18);
}

function renderCidText(text: string | undefined, cidMap: CidNameMap): string {
  if (!text) return "";
  return annotateCardRefs(text, cidMap);
}

async function tryGetOnlineCard(client: YgoResourcesClient, cid: number): Promise<YgoCardPayload | undefined> {
  try {
    return await client.getCard(cid);
  } catch {
    return undefined;
  }
}

async function tryGetOnlineQa(client: YgoResourcesClient, qaId: number): Promise<ExtractedQa | undefined> {
  try {
    const payload = await client.getQa(qaId);
    return extractQaEntry(qaId, payload);
  } catch {
    return undefined;
  }
}

async function buildMergedCidNameMap(
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
): Promise<CidNameMap> {
  const map: CidNameMap = store.availability().cardHistory ? store.buildCidNameMap() : new Map();
  try {
    const remoteMap = await client.getCidNameMap();
    for (const [cid, names] of remoteMap) {
      const existing = map.get(cid);
      if (existing) {
        map.set(cid, { en: existing.en ?? names.en, ja: existing.ja ?? names.ja });
      } else {
        map.set(cid, names);
      }
    }
  } catch {
    // Offline or uncached remote index: local submodule map is sufficient
  }
  return map;
}

/**
 * Builds a JA-line -> EN-line lookup map from a cached/--online YGOResources card payload
 * so offline submodule FAQ lines receive English translations whenever cached or --online.
 */
function faqTranslationsFromPayload(payload: YgoCardPayload | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!payload) return map;
  const extracted = extractFaqSections(payload);
  for (const sec of extracted.sections) {
    for (const line of sec.lines) {
      if (line.ja && line.en) {
        map.set(line.ja, line.en);
      }
    }
  }
  return map;
}

interface UnifiedFaqSection {
  kind: "FAQ" | "pendulumFAQ";
  section: string;
  lines: Array<{ en?: string; ja?: string }>;
}

interface UnifiedFaq {
  date?: string;
  sections: UnifiedFaqSection[];
  listedQAs: number[];
}

function mergeFaqData(
  localFaq: ExtractedLocalFaq | undefined,
  onlinePayload: YgoCardPayload | undefined,
): UnifiedFaq {
  if (localFaq) {
    const enMap = faqTranslationsFromPayload(onlinePayload);
    const toLines = (lines: string[]) =>
      lines.map((ja) => ({
        ja,
        en: enMap.get(ja),
      }));
    const sections: UnifiedFaqSection[] = [
      ...localFaq.pendulumFaqSections.map((s) => ({
        kind: "pendulumFAQ" as const,
        section: s.section,
        lines: toLines(s.lines),
      })),
      ...localFaq.faqSections.map((s) => ({
        kind: "FAQ" as const,
        section: s.section,
        lines: toLines(s.lines),
      })),
    ];
    return {
      date: localFaq.databaseDate ?? onlinePayload?.faqData?.meta?.ja?.date,
      sections,
      listedQAs: localFaq.listedQAs.length ? localFaq.listedQAs : (onlinePayload?.qaIndex ?? []),
    };
  }
  if (onlinePayload) {
    const extracted = extractFaqSections(onlinePayload);
    return {
      date: extracted.date,
      sections: extracted.sections.map((s) => ({
        kind: "FAQ" as const,
        section: s.section,
        lines: s.lines,
      })),
      listedQAs: onlinePayload.qaIndex ?? [],
    };
  }
  return { sections: [], listedQAs: [] };
}

interface UnifiedQa {
  id: number;
  databaseDate?: string;
  titleJa?: string;
  titleEn?: string;
  questionJa?: string;
  questionEn?: string;
  answerJa?: string;
  answerEn?: string;
  enDate?: string;
  tags: string[];
  cards: number[];
}

function mergeQaData(
  id: number,
  localQa: LocalQaFile | undefined,
  onlineQa: ExtractedQa | undefined,
): UnifiedQa | undefined {
  if (!localQa && !onlineQa) return undefined;
  return {
    id: localQa?.fid ?? onlineQa?.id ?? id,
    databaseDate: localQa?.databaseDate ?? onlineQa?.jaDate,
    titleJa: localQa?.title ?? onlineQa?.titleJa,
    titleEn: onlineQa?.titleEn,
    questionJa: localQa?.question ?? onlineQa?.questionJa,
    questionEn: onlineQa?.questionEn,
    answerJa: localQa?.answer ?? onlineQa?.answerJa,
    answerEn: onlineQa?.answerEn,
    enDate: onlineQa?.enDate,
    tags: onlineQa?.tags.length ? onlineQa.tags : (localQa?.tags ?? []),
    cards: localQa?.mentionedCards?.length ? localQa.mentionedCards : (onlineQa?.cards ?? []),
  };
}

function findMatchingTags(
  tagsIndex: Record<string, number[]>,
  phrase: string,
): Array<{ tag: string; count: number; score: number }> {
  const stopWords = new Set([
    "a",
    "an",
    "the",
    "to",
    "of",
    "in",
    "on",
    "for",
    "and",
    "or",
    "is",
    "be",
    "by",
    "you",
    "your",
    "this",
    "card",
    "that",
    "from",
    "with",
    "when",
    "if",
    "can",
    "1",
    "2",
  ]);
  const tokens = phrase
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !stopWords.has(t));

  const expanded = new Set(tokens);
  const jaAliases = new Set<string>();
  if (expanded.has("gy") || expanded.has("graveyard")) {
    expanded.add("gy");
    jaAliases.add("墓地");
  }
  if (expanded.has("lp") || expanded.has("life")) {
    expanded.add("damage");
    jaAliases.add("ダメージ");
  }
  if (expanded.has("half")) expanded.add("modification");
  if (expanded.has("halve") || expanded.has("double")) expanded.add("setting-to-value");
  if (expanded.has("banish") || expanded.has("banished")) {
    expanded.add("banishing");
    jaAliases.add("除外");
  }
  if (expanded.has("instead")) expanded.add("redirection");
  if (expanded.has("battle")) {
    expanded.add("damage");
    jaAliases.add("戦闘");
  }
  if (expanded.has("summon") || expanded.has("summoned")) {
    expanded.add("summoning");
    jaAliases.add("特殊召喚");
    jaAliases.add("召喚");
  }
  if (expanded.has("negate") || expanded.has("negated")) {
    expanded.add("negating");
    jaAliases.add("無効");
  }
  if (expanded.has("target") || expanded.has("targets")) {
    expanded.add("targeting");
    jaAliases.add("対象");
  }
  if (expanded.has("damage")) jaAliases.add("ダメージ");
  if (expanded.has("spell")) jaAliases.add("魔法");
  if (expanded.has("trap")) jaAliases.add("罠");
  if (expanded.has("fusion")) jaAliases.add("融合");
  if (expanded.has("synchro")) jaAliases.add("シンクロ");
  if (expanded.has("xyz")) jaAliases.add("エクシーズ");
  if (expanded.has("pendulum")) jaAliases.add("ペンデュラム");
  if (expanded.has("link")) jaAliases.add("リンク");
  if (expanded.has("ritual")) jaAliases.add("儀式");
  if (expanded.has("counter")) jaAliases.add("カウンター");

  const scored: Array<{ tag: string; count: number; score: number }> = [];
  for (const [tag, ids] of Object.entries(tagsIndex)) {
    const lowerTag = tag.toLowerCase();
    let score = 0;
    for (const tok of expanded) {
      if (lowerTag.includes(tok)) score++;
    }
    for (const ja of jaAliases) {
      if (tag.includes(ja)) score++;
    }
    if (score > 0) scored.push({ tag, count: ids.length, score });
  }
  return scored.sort((a, b) => b.score - a.score || b.count - a.count).slice(0, 12);
}

async function resolveCidForLocalCard(
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
  card: LocalCard,
  online: boolean,
): Promise<{ cid?: number; cids: number[]; matchedBy: string; error?: string }> {
  if (store.availability().cardHistory) {
    const localRes = store.resolveKonamiCardIds({
      enName: card.enName,
      jaName: card.jaName,
    });
    if (localRes.cids.length) {
      return { cid: localRes.cids[0], cids: localRes.cids, matchedBy: `submodule:${localRes.matchedBy}` };
    }
  }
  if (online) {
    try {
      const remoteRes = await client.resolveKonamiCardIds({
        enName: card.enName,
        jaName: card.jaName,
      });
      if (remoteRes.cids.length) {
        return {
          cid: remoteRes.cids[0],
          cids: remoteRes.cids,
          matchedBy: `online:${remoteRes.matchedBy}`,
        };
      }
    } catch (error) {
      return {
        cids: [],
        matchedBy: "error",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return { cids: [], matchedBy: "none" };
}

function resolveCidFromCardArg(
  corpus: RulingCorpus,
  store: LocalYgoResourcesStore,
  target: string,
): number {
  const trimmed = target.trim();
  const cidArg = /^cid:(\d+)$/i.exec(trimmed);
  if (cidArg) return Number(cidArg[1]);
  const found = corpus.findCards(trimmed);
  if (found.length === 1) {
    const res = store.resolveKonamiCardIds({ enName: found[0].enName, jaName: found[0].jaName });
    if (!res.cids.length) {
      fail(`Could not resolve Konami cid for "${found[0].enName}" in official/yugioh-card-history`);
    }
    return res.cids[0];
  }
  if (found.length > 1) {
    fail(`Ambiguous card "${target}" (${found.length} matches); pass exact name or passcode`);
  }
  // Fallback for Konami cid passed directly without "cid:" prefix
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (store.getCardHistory(num) || store.getFaq(num)) return num;
  }
  // Fallback to yugioh-card-history for cards missing from local en-US/cards.cdb
  const histHits = store.findCardHistoryByName(trimmed);
  if (histHits.length === 1) return histHits[0].cid;
  if (histHits.length > 1) {
    for (const h of histHits.slice(0, 15)) {
      console.error(`  cid:${h.cid}\t${h.enName ?? ""}${h.jaName ? `\t(${h.jaName})` : ""}`);
    }
    fail(`Ambiguous card "${target}" in yugioh-card-history (${histHits.length} matches); pass cid:<id>`);
  }
  fail(`No card matched "${target}" in local cards.cdb or yugioh-card-history (try passcode, exact name, or cid:<konamiId>)`);
}

interface CardDossier {
  jsonPayload: Record<string, unknown>;
  localCard?: LocalCard;
  directCid?: number;
  allCids: number[];
  cidMatchedBy: string;
  lookupError?: string;
  cardHist?: { en?: LocalCardHistoryFile; ja?: LocalCardHistoryFile };
  onlineCard?: YgoCardPayload;
  dbEnName?: string;
  dbEnPend?: string;
  dbEnText?: string;
  dbCombinedEn: string;
  textDiffers: boolean;
  jaPend?: string;
  jaText?: string;
  localRulings: LocalRulingMatch[];
  rmlInfo?: {
    complete: boolean;
    stop?: string;
    warnings: string[];
    card?: CardSchema;
    ruled?: Array<{ path: string; rulings: string[]; without?: unknown }>;
    ygoproStatus?: string;
    checkStatus?: string;
    differences?: Array<{ line: string; rulings: string[] }>;
  };
  faq: UnifiedFaq;
  qaIds: number[];
  qas: UnifiedQa[];
  volunteer?: ReturnType<RulingCorpus["volunteerScripts"]>;
}

async function buildCardDossier(
  corpus: RulingCorpus,
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
  target: string,
  cidMap: CidNameMap,
  opts: {
    online: boolean;
    region: Region;
    rml: boolean;
    scripts: boolean;
    qaLimit: number;
    allQa: boolean;
    getLibrary: () => Promise<Library>;
  },
): Promise<CardDossier> {
  let localCard: LocalCard | undefined;
  let directCid: number | undefined;
  let cidMatchedBy = "none";
  let allCids: number[] = [];
  let lookupError: string | undefined;

  const trimmed = target.trim();
  const cidArg = /^cid:(\d+)$/i.exec(trimmed);
  if (cidArg) {
    directCid = Number(cidArg[1]);
    allCids = [directCid];
    cidMatchedBy = "cid-direct";
    const hist = store.getCardHistory(directCid);
    const onlineCard = await tryGetOnlineCard(client, directCid);
    const enName = hist?.en?.name ?? onlineCard?.cardData?.en?.name;
    const jaName = hist?.ja?.name ?? onlineCard?.cardData?.ja?.name;
    if (enName) localCard = corpus.findCards(enName)[0];
    if (!localCard && jaName) localCard = corpus.findCards(jaName)[0];
  } else {
    const found = corpus.findCards(trimmed);
    if (found.length === 1) {
      localCard = found[0];
      const resolved = await resolveCidForLocalCard(store, client, localCard, opts.online);
      directCid = resolved.cid;
      allCids = resolved.cids;
      cidMatchedBy = resolved.matchedBy;
      lookupError = resolved.error;
    } else if (found.length > 1) {
      console.error(`Multiple local cards matched "${target}". Specify passcode or exact name:`);
      for (const c of found.slice(0, 15)) {
        console.error(`  ${c.code}\t${c.enName}${c.jaName ? `\t(${c.jaName})` : ""}`);
      }
      if (found.length > 15) console.error(`  ... and ${found.length - 15} more`);
      fail(`Ambiguous card "${target}" (${found.length} matches)`);
    } else if (/^\d+$/.test(trimmed) && (store.getCardHistory(Number(trimmed)) || store.getFaq(Number(trimmed)))) {
      directCid = Number(trimmed);
      allCids = [directCid];
      cidMatchedBy = "cid-fallback";
    } else {
      const histHits = store.findCardHistoryByName(trimmed);
      if (histHits.length === 1) {
        directCid = histHits[0].cid;
        allCids = [directCid];
        cidMatchedBy = "submodule:history-name";
      } else if (histHits.length > 1) {
        console.error(`Multiple Konami DB cards matched "${target}". Specify cid:<id>:`);
        for (const h of histHits.slice(0, 15)) {
          console.error(`  cid:${h.cid}\t${h.enName ?? ""}${h.jaName ? `\t(${h.jaName})` : ""}`);
        }
        if (histHits.length > 15) console.error(`  ... and ${histHits.length - 15} more`);
        fail(`Ambiguous card "${target}" in yugioh-card-history (${histHits.length} matches)`);
      } else if (opts.online) {
        try {
          const onlineRes = await client.resolveKonamiCardIds({ enName: trimmed, jaName: trimmed });
          if (onlineRes.cids.length) {
            directCid = onlineRes.cids[0];
            allCids = onlineRes.cids;
            cidMatchedBy = `online:${onlineRes.matchedBy}`;
          }
        } catch (error) {
          lookupError = error instanceof Error ? error.message : String(error);
        }
      }
      if (directCid === undefined) {
        fail(
          `No card matched "${target}" in local cards.cdb or yugioh-card-history (try passcode, exact name, or cid:<konamiId>)`,
        );
      }
    }
  }

  let cardHist: { en?: LocalCardHistoryFile; ja?: LocalCardHistoryFile } | undefined;
  let localFaq: ExtractedLocalFaq | undefined;
  let onlineCard: YgoCardPayload | undefined;

  if (directCid !== undefined) {
    cardHist = store.getCardHistory(directCid);
    localFaq = store.getFaq(directCid);
    onlineCard = await tryGetOnlineCard(client, directCid);
  }

  const localRulings = corpus.searchLocalRulings({
    code: localCard?.code,
    cid: directCid,
  });

  let rmlInfo: CardDossier["rmlInfo"];
  if (opts.rml && localCard) {
    const [{ buildCard, complete }, { explainCard, lineOf }] = await Promise.all([
      import("./pipeline.js"),
      import("./check.js"),
    ]);
    const library = await opts.getLibrary();
    const built = buildCard(library, localCard.code, { check: true });
    if (built.check) {
      explainCard(library, built.check, built.rml?.ruled, (r) =>
        buildCard(library, localCard!.code, { check: true, rulings: r }).check,
      );
    }
    rmlInfo = {
      complete: complete(built),
      stop: built.stop?.message ?? built.error,
      warnings: built.warnings.map((w) => (w.part ? `${w.part}: ` : "") + w.reason),
      card: built.rml,
      ruled: built.rml?.ruled,
      ygoproStatus:
        built.ygopro === undefined
          ? `UNWRITTEN (${built.unwritten?.join("; ")})`
          : built.ygopro === null
            ? "NO_SCRIPT"
            : "WRITTEN",
      checkStatus: built.check?.status,
      differences: built.check?.atoms.map((a) => ({ line: lineOf(a), rulings: a.rulings })),
    };
  }

  const faq = mergeFaqData(localFaq, onlineCard);
  const qaIds = faq.listedQAs;
  const qaToShow = opts.allQa ? qaIds : qaIds.slice(0, opts.qaLimit);
  const qas: UnifiedQa[] = [];
  for (const qaId of qaToShow) {
    const localQa = store.getQa(qaId);
    const onlineQa = await tryGetOnlineQa(client, qaId);
    const merged = mergeQaData(qaId, localQa, onlineQa);
    if (merged) qas.push(merged);
  }

  const volunteer = opts.scripts && localCard ? corpus.volunteerScripts(localCard.code) : undefined;

  const dbEnName = cardHist?.en?.name ?? onlineCard?.cardData?.en?.name;
  const dbEnPend = cardHist?.en?.pendEffect ?? onlineCard?.cardData?.en?.pendulumEffectText;
  const dbEnText = cardHist?.en?.effectText ?? onlineCard?.cardData?.en?.effectText;
  const dbCombinedEn = [dbEnPend, dbEnText].filter(Boolean).join("\n");
  const textDiffers =
    Boolean(localCard?.enText && dbCombinedEn) && normalizeWs(localCard!.enText) !== normalizeWs(dbCombinedEn);

  const jaPend = cardHist?.ja?.pendEffect ?? onlineCard?.cardData?.ja?.pendulumEffectText;
  const jaText = cardHist?.ja?.effectText ?? onlineCard?.cardData?.ja?.effectText ?? localCard?.jaText;

  const jsonPayload = {
    localCard: localCard ? { ...localCard, setcode: `0x${localCard.setcode.toString(16)}` } : undefined,
    konami: {
      cid: directCid,
      allCids,
      matchedBy: cidMatchedBy,
      lookupError,
      urls: directCid
        ? { konamiDb: konamiDbUrl(directCid), ygoResources: ygoResourcesCardUrl(directCid) }
        : undefined,
      cardHistory: cardHist,
      onlineCardData: onlineCard?.cardData,
      textDiffers,
    },
    localRulings: localRulings.map((m) => ({
      id: m.ruling.id,
      kind: m.ruling.kind,
      region: m.ruling.region,
      status: m.ruling.status,
      standing: m.standing,
      holdsInTcg: m.holdsInTcg,
      holdsInOcg: m.holdsInOcg,
      statement: m.ruling.statement,
      matchedIn: m.matchedIn,
    })),
    rml: rmlInfo,
    faq,
    qaIndexCount: qaIds.length,
    qaIndex: qaIds,
    qas,
    volunteerScripts: volunteer,
    warnings: client.warnings,
  };

  return {
    jsonPayload,
    localCard,
    directCid,
    allCids,
    cidMatchedBy,
    lookupError,
    cardHist,
    onlineCard,
    dbEnName,
    dbEnPend,
    dbEnText,
    dbCombinedEn,
    textDiffers,
    jaPend,
    jaText,
    localRulings,
    rmlInfo,
    faq,
    qaIds,
    qas,
    volunteer,
  };
}

function printCardDossier(
  d: CardDossier,
  client: YgoResourcesClient,
  cidMap: CidNameMap,
  opts: { region: Region; scripts: boolean },
): void {
  const {
    localCard,
    directCid,
    allCids,
    cidMatchedBy,
    lookupError,
    cardHist,
    onlineCard,
    dbEnName,
    dbEnPend,
    dbEnText,
    dbCombinedEn,
    textDiffers,
    jaPend,
    jaText,
    localRulings,
    rmlInfo,
    faq,
    qaIds,
    qas,
    volunteer,
  } = d;

  sectionHeader("1. Card Identity");
  if (localCard) {
    console.log(`Name (EN):   ${bold(localCard.enName)} (${localCard.typeLabel})`);
    if (localCard.jaName ?? cardHist?.ja?.name) console.log(`Name (JA):   ${localCard.jaName ?? cardHist?.ja?.name}`);
    console.log(`Passcode:    ${localCard.code}`);
  } else {
    console.log(`Name (EN):   ${bold(dbEnName ?? "(none)")}`);
    if (cardHist?.ja?.name ?? onlineCard?.cardData?.ja?.name) {
      console.log(`Name (JA):   ${cardHist?.ja?.name ?? onlineCard?.cardData?.ja?.name}`);
    }
    console.log(`Passcode:    (not matched in local en-US/cards.cdb)`);
  }
  if (directCid !== undefined) {
    console.log(
      `Konami cid:  ${directCid} (matched via ${cidMatchedBy}${allCids.length > 1 ? `, all: ${allCids.join(", ")}` : ""})`,
    );
    console.log(`Konami DB:   ${konamiDbUrl(directCid)}`);
    console.log(`YGOResource: ${ygoResourcesCardUrl(directCid)}`);
  } else {
    console.log(`Konami cid:  ${yellow("unresolved")}${lookupError ? ` (${lookupError})` : ""}`);
  }

  sectionHeader("2. Card Texts (Text Wins Over Script)");
  if (localCard) {
    console.log(bold("[Local en-US/cards.cdb]"));
    console.log(localCard.enText.replace(/\r\n/g, "\n"));
  }
  if (dbCombinedEn) {
    console.log(bold(`\n[Konami Official DB EN${cardHist?.en ? " (yugioh-card-history)" : ""}]`));
    if (dbEnPend) console.log(`Pendulum: ${dbEnPend}`);
    if (dbEnText) console.log(dbEnText);
    if (textDiffers) {
      console.log(
        yellow(
          "⚠ TEXT DIFF: Local cards.cdb differs from Konami DB EN text! Check if a reprint/errata or fan translation exists.",
        ),
      );
    }
  }
  if (jaText || jaPend) {
    console.log(bold("\n[Official JA (numbered ①②③ vs unnumbered non-effect text)]"));
    if (jaPend) console.log(`Pendulum: ${jaPend}`);
    if (jaText) console.log(jaText.replace(/\r\n/g, "\n"));
  }

  sectionHeader("3. Local RML Rulings (rulings/**/*.json)");
  if (!localRulings.length) {
    console.log(dim("(none directly referencing this passcode or cid)"));
  } else {
    for (const m of localRulings) printLocalRulingMatch(m);
  }
  if (rmlInfo) {
    console.log(bold(`\n[Live RML Pipeline (${opts.region})]`));
    console.log(`Reader:  ${rmlInfo.complete ? green("READ") : red(`STOPPED: ${rmlInfo.stop}`)}`);
    if (rmlInfo.warnings.length) console.log(`Warnings: ${rmlInfo.warnings.join(" | ")}`);
    if (rmlInfo.ruled?.length) {
      console.log("Ruled tags:");
      for (const tag of rmlInfo.ruled) {
        console.log(`  - ${tag.path} ← ${tag.rulings.join(", ")}`);
      }
    }
    if (rmlInfo.ygoproStatus) console.log(`Writer:  ${rmlInfo.ygoproStatus}`);
    if (rmlInfo.checkStatus) {
      console.log(`Check:   ${rmlInfo.checkStatus}`);
      for (const d of rmlInfo.differences ?? []) {
        console.log(`  - ${d.line} ${d.rulings.length ? `← ${d.rulings.join(", ")}` : yellow("(unexplained)")}`);
      }
    }
  }

  sectionHeader("4. Official Konami Card FAQ (Primary Source)");
  if (directCid === undefined) {
    console.log(dim(`(unresolved Konami cid${lookupError ? `: ${lookupError}` : ""})`));
  } else if (!faq.sections.length) {
    console.log(dim("(no FAQ entries recorded for this card)"));
  } else {
    console.log(`FAQ databaseDate: ${bold(faq.date ?? "unknown")}`);
    for (const sec of faq.sections) {
      const label = sec.kind === "pendulumFAQ" ? `Pendulum Section ${sec.section}` : `Section ${sec.section}`;
      console.log(bold(`\n[${label}]`));
      for (const line of sec.lines) {
        if (line.en) console.log(`  EN: ${renderCidText(line.en, cidMap)}`);
        if (line.ja) console.log(`  JA: ${renderCidText(line.ja, cidMap)}`);
      }
    }
    const cardLabel = dbEnName ?? localCard?.enName ?? String(directCid);
    const src = formatRmlFaqSource(directCid, cardLabel, faq.date);
    console.log(dim(`\nRML Source template:\n${JSON.stringify(src, null, 2)}`));
  }

  sectionHeader(`5. Official Konami Q&As (${qaIds.length} linked, showing ${qas.length})`);
  if (!qas.length) {
    console.log(dim(qaIds.length ? "(skipped because --qa-limit 0 was passed)" : "(no linked Q&As)"));
  } else {
    for (const qa of qas) {
      console.log(
        `\n${bold(`QA#${qa.id}`)} (databaseDate: ${qa.databaseDate ?? "unknown"}${qa.enDate ? `, tlDate: ${qa.enDate}` : ""}) — ${ygoResourcesQaUrl(qa.id)}`,
      );
      if (qa.tags.length) console.log(`Tags: ${qa.tags.join(", ")}`);
      if (qa.titleEn) console.log(`Title (EN): ${renderCidText(qa.titleEn, cidMap)}`);
      if (qa.titleJa) console.log(`Title (JA): ${renderCidText(qa.titleJa, cidMap)}`);
      if (qa.questionEn) console.log(`Q (EN): ${renderCidText(qa.questionEn, cidMap)}`);
      if (qa.questionJa && !qa.questionEn) console.log(`Q (JA): ${renderCidText(qa.questionJa, cidMap)}`);
      if (qa.answerEn) console.log(`A (EN): ${renderCidText(qa.answerEn, cidMap)}`);
      if (qa.answerJa) console.log(`A (JA): ${renderCidText(qa.answerJa, cidMap)}`);
    }
    if (qaIds.length > qas.length) {
      console.log(
        dim(
          `\n(${qaIds.length - qas.length} more Q&As not shown; pass --all-qa or --qa-limit ${qaIds.length}, or run npm run ruling -- qa <id>)`,
        ),
      );
    }
  }

  if (opts.scripts && volunteer) {
    sectionHeader("6. Volunteer Scripts (Reference Only — Not an Official Source)");
    if (volunteer.mycard) {
      console.log(bold(`[MyCard: ${volunteer.mycard.path}]`));
      console.log(volunteer.mycard.content.trimEnd());
    } else {
      console.log(dim("[MyCard: none]"));
    }
    if (volunteer.edopro) {
      console.log(bold(`\n[EDOPro: ${volunteer.edopro.path}]`));
      console.log(volunteer.edopro.content.trimEnd());
    } else {
      console.log(dim("\n[EDOPro: none]"));
    }
  }

  if (client.warnings.length) {
    console.log(yellow(`\nWarnings: ${client.warnings.join(" | ")}`));
  }
}

async function handleCard(
  corpus: RulingCorpus,
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
  targets: string[],
  opts: {
    online: boolean;
    region: Region;
    rulingsDir: string;
    customDir?: string;
    rml: boolean;
    scripts: boolean;
    qaLimit: number;
    allQa: boolean;
    json: boolean;
  },
): Promise<void> {
  const isBatch = targets.length > 1 && targets.every((t) => /^(?:cid:)?\d+$/i.test(t.trim()));
  const resolvedTargets = isBatch ? targets : [targets.join(" ")];
  const cidMap = await buildMergedCidNameMap(store, client);

  let cachedLib: Library | undefined;
  const getLibrary = async (): Promise<Library> => {
    if (!cachedLib) {
      const { openLibrary } = await import("./lib/library.js");
      cachedLib = await openLibrary({
        scripts: DEFAULT_PATHS.scripts,
        database: DEFAULT_PATHS.database,
        strings: DEFAULT_PATHS.strings,
        archetypes: DEFAULT_PATHS.archetypes,
        rulings: opts.rulingsDir,
        ...(opts.customDir !== undefined ? { customCards: opts.customDir } : {}),
        region: opts.region,
      });
    }
    return cachedLib;
  };

  const dossiers: CardDossier[] = [];
  for (const t of resolvedTargets) {
    dossiers.push(
      await buildCardDossier(corpus, store, client, t, cidMap, {
        ...opts,
        getLibrary,
      }),
    );
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        isBatch ? dossiers.map((d) => d.jsonPayload) : dossiers[0].jsonPayload,
        null,
        2,
      ),
    );
    return;
  }

  for (let i = 0; i < dossiers.length; i++) {
    if (i > 0) console.log("\n" + "=".repeat(72));
    printCardDossier(dossiers[i], client, cidMap, opts);
  }
}

async function handleText(
  corpus: RulingCorpus,
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
  phrase: string,
  opts: {
    online: boolean;
    regex: boolean;
    ja: boolean;
    psctOnly: boolean;
    type?: string;
    archetype?: string;
    limit: number;
    fetchFaqs: number;
    faqFilter?: string;
    scripts: boolean;
    json: boolean;
  },
): Promise<void> {
  const cardRes = corpus.searchCardText(phrase, {
    regex: opts.regex,
    ja: opts.ja,
    psctOnly: opts.psctOnly,
    type: opts.type,
    archetype: opts.archetype,
    limit: opts.limit,
  });

  const matchedCodes = cardRes.matches.map((m) => m.card.code);
  const directRulings = corpus.searchLocalRulings({
    query: phrase,
    regex: opts.regex,
    exampleCodes: matchedCodes,
  });

  const tokens = phrase
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9-]/g, ""))
    .filter((w) => w.length >= 4);
  const seenIds = new Set(directRulings.map((r) => r.ruling.id));
  const tokenRulings: LocalRulingMatch[] = [];
  if (!opts.regex && tokens.length > 1) {
    for (const tok of tokens) {
      for (const m of corpus.searchLocalRulings({ query: tok })) {
        if (!seenIds.has(m.ruling.id)) {
          seenIds.add(m.ruling.id);
          tokenRulings.push(m);
        }
      }
    }
  }

  const cidMap = opts.fetchFaqs > 0 ? await buildMergedCidNameMap(store, client) : new Map();
  const faqResults: Array<{
    code: number;
    name: string;
    cid?: number;
    date?: string;
    qaCount: number;
    sections: UnifiedFaqSection[];
    error?: string;
  }> = [];

  if (opts.fetchFaqs > 0 && cardRes.matches.length > 0) {
    const faqRegex = opts.faqFilter ? new RegExp(opts.faqFilter, "is") : undefined;
    for (const m of cardRes.matches.slice(0, opts.fetchFaqs)) {
      const resolved = await resolveCidForLocalCard(store, client, m.card, opts.online);
      if (resolved.cid === undefined) {
        faqResults.push({
          code: m.card.code,
          name: m.card.enName,
          qaCount: 0,
          sections: [],
          error: resolved.error ?? "No matching Konami DB cid",
        });
        continue;
      }
      const localFaq = store.getFaq(resolved.cid);
      const onlineCard = await tryGetOnlineCard(client, resolved.cid);
      const merged = mergeFaqData(localFaq, onlineCard);
      const filteredSections = merged.sections
        .map((sec) => ({
          kind: sec.kind,
          section: sec.section,
          lines: faqRegex
            ? sec.lines.filter(
                (l) =>
                  (l.en && faqRegex.test(renderCidText(l.en, cidMap))) ||
                  (l.ja && faqRegex.test(renderCidText(l.ja, cidMap))),
              )
            : sec.lines,
        }))
        .filter((sec) => sec.lines.length > 0);
      faqResults.push({
        code: m.card.code,
        name: m.card.enName,
        cid: resolved.cid,
        date: merged.date,
        qaCount: merged.listedQAs.length,
        sections: filteredSections,
      });
    }
  }

  const mergedTags: Record<string, number[]> = store.availability().qaHistory
    ? { ...store.getJaTagsIndex() }
    : {};
  try {
    const remoteTags = await client.getQaTagsIndex();
    Object.assign(mergedTags, remoteTags);
  } catch {
    // Offline without cached YGOrg tags: local JA tags still available
  }
  const suggestedTags = findMatchingTags(mergedTags, phrase);

  const scriptHighlights = opts.scripts
    ? cardRes.matches.slice(0, Math.max(opts.fetchFaqs, 5)).map((m) => {
        const v = corpus.volunteerScripts(m.card.code);
        return {
          code: m.card.code,
          name: m.card.enName,
          mycardPath: v.mycard?.path,
          mycardLines: v.mycard ? extractScriptHighlights(v.mycard.content) : [],
          edoproPath: v.edopro?.path,
          edoproLines: v.edopro ? extractScriptHighlights(v.edopro.content) : [],
        };
      })
    : undefined;

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          phrase,
          localRulings: directRulings.map((m) => ({
            id: m.ruling.id,
            kind: m.ruling.kind,
            region: m.ruling.region,
            status: m.ruling.status,
            standing: m.standing,
            statement: m.ruling.statement,
            matchedIn: m.matchedIn,
          })),
          relatedTokenRulings: tokenRulings.slice(0, 10).map((m) => ({
            id: m.ruling.id,
            statement: m.ruling.statement,
            matchedIn: m.matchedIn,
          })),
          totalCardMatches: cardRes.totalMatches,
          cards: cardRes.matches.map((m) => ({
            code: m.card.code,
            enName: m.card.enName,
            jaName: m.card.jaName,
            typeLabel: m.card.typeLabel,
            matchedSentences: m.matchedSentences,
          })),
          faqs: faqResults,
          suggestedTags,
          scriptHighlights,
          warnings: client.warnings,
        },
        null,
        2,
      ),
    );
    return;
  }

  sectionHeader(`1. Local RML Rulings Matching "${phrase}"`);
  if (!directRulings.length) {
    console.log(dim("(no direct phrase or example-card match in rulings/**/*.json)"));
  } else {
    for (const m of directRulings) printLocalRulingMatch(m);
  }
  if (tokenRulings.length) {
    console.log(bold("\nRelated rulings by keyword:"));
    for (const m of tokenRulings.slice(0, 8)) {
      console.log(`- ${bold(m.ruling.id)} (${m.ruling.kind}, ${m.ruling.status}): ${m.ruling.statement}`);
    }
  }

  sectionHeader(`2. Matching Cards in cards.cdb (${cardRes.totalMatches} total, showing ${cardRes.matches.length})`);
  if (!cardRes.matches.length) {
    console.log(dim("(no cards matched)"));
    const trimmedPhrase = phrase.trim();
    if (/^\d{5,9}$/.test(trimmedPhrase) && corpus.cardByCode(Number(trimmedPhrase))) {
      console.log(yellow(`Hint: "${trimmedPhrase}" is a card passcode — try: npm run ruling -- card ${trimmedPhrase}`));
    }
  } else {
    for (const m of cardRes.matches) {
      console.log(`- ${bold(String(m.card.code))} ${bold(m.card.enName)} [${m.card.typeLabel}]`);
      for (const s of m.matchedSentences) {
        console.log(`    ${s}`);
      }
    }
  }

  sectionHeader(`3. Official Konami FAQ Consensus (top ${opts.fetchFaqs} cards)`);
  if (!opts.fetchFaqs) {
    console.log(dim("(skipped because --fetch-faqs 0 was passed)"));
  } else if (!faqResults.length) {
    console.log(dim("(no cards to inspect)"));
  } else {
    for (const f of faqResults) {
      if (f.error) {
        console.log(`- ${bold(f.name)} (${f.code}): ${yellow(f.error)}`);
        continue;
      }
      console.log(
        `\n${bold(f.name)} (${f.code} → cid:${f.cid}, faqDate: ${f.date ?? "none"}, linked Q&As: ${f.qaCount})`,
      );
      if (!f.sections.length) {
        console.log(dim("  (no matching FAQ lines)"));
      } else {
        for (const sec of f.sections) {
          const label = sec.kind === "pendulumFAQ" ? `Pendulum §${sec.section}` : `Section ${sec.section}`;
          console.log(`  [${label}]`);
          for (const line of sec.lines) {
            if (line.en) console.log(`    EN: ${renderCidText(line.en, cidMap)}`);
            if (line.ja) console.log(`    JA: ${renderCidText(line.ja, cidMap)}`);
          }
        }
      }
    }
  }

  sectionHeader("4. Suggested Konami / YGOResources Q&A Topic Tags");
  if (!suggestedTags.length) {
    console.log(dim("(none matched)"));
  } else {
    for (const t of suggestedTags) {
      console.log(`- ${bold(t.tag)} (${t.count} Q&As)`);
    }
    console.log(dim(`Run: npm run ruling -- tag "${suggestedTags[0].tag}" --limit 10`));
  }

  if (scriptHighlights) {
    sectionHeader("5. Volunteer Script Highlights (Reference Only — Not an Official Source)");
    for (const s of scriptHighlights) {
      console.log(`\n${bold(s.name)} (${s.code})`);
      console.log(`  MyCard (${s.mycardPath ?? "none"}):`);
      for (const line of s.mycardLines) console.log(`    ${line}`);
      console.log(`  EDOPro (${s.edoproPath ?? "none"}):`);
      for (const line of s.edoproLines) console.log(`    ${line}`);
    }
  }

  if (client.warnings.length) {
    console.log(yellow(`\nWarnings: ${client.warnings.join(" | ")}`));
  }
}

async function handleFaqSearch(
  corpus: RulingCorpus,
  store: LocalYgoResourcesStore,
  terms: string[],
  opts: { regex: boolean; limit: number; json: boolean },
): Promise<void> {
  if (!store.availability().faqHistory) {
    fail("official/yugioh-faq-history submodule is not present");
  }
  const queryLabel = terms.join(" AND ");
  const res = store.searchFaqs(terms, { regex: opts.regex, limit: opts.limit });
  const enriched = res.matches.map((m) => {
    const local = m.enName
      ? corpus.findCards(m.enName)[0]
      : m.jaName
        ? corpus.findCards(m.jaName)[0]
        : undefined;
    return { ...m, code: local?.code };
  });

  if (opts.json) {
    console.log(
      JSON.stringify({ query: queryLabel, terms, totalMatches: res.totalMatches, matches: enriched }, null, 2),
    );
    return;
  }

  sectionHeader(`Konami FAQ Full-Text Search "${queryLabel}" (${res.totalMatches} cards matched, showing ${enriched.length})`);
  for (const m of enriched) {
    const title = [m.enName, m.jaName].filter(Boolean).join(" / ") || `cid:${m.cid}`;
    console.log(
      `\n${bold(title)} (cid:${m.cid}${m.code ? `, code:${m.code}` : ""}, date:${m.databaseDate ?? "unknown"})`,
    );
    for (const h of m.hits.slice(0, 6)) {
      const label = h.kind === "pendulumFAQ" ? `Pendulum §${h.section}` : `§${h.section}`;
      console.log(`  [${label}] ${h.line}`);
    }
    if (m.hits.length > 6) console.log(dim(`  ... +${m.hits.length - 6} more hits on this card`));
  }
}

async function handleQaSearch(
  corpus: RulingCorpus,
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
  terms: string[],
  opts: { regex: boolean; tag?: string; card?: string; limit: number; json: boolean },
): Promise<void> {
  if (!store.availability().qaHistory) {
    fail("official/yugioh-qa-history submodule is not present");
  }
  const queryLabel = terms.join(" AND ");
  const cid = opts.card ? resolveCidFromCardArg(corpus, store, opts.card) : undefined;
  const res = store.searchQas(terms, {
    regex: opts.regex,
    tag: opts.tag,
    cid,
    limit: opts.limit,
  });

  const cidMap = await buildMergedCidNameMap(store, client);
  const enriched = [];
  for (const q of res.matches) {
    const onlineQa = await tryGetOnlineQa(client, q.fid);
    enriched.push({
      ...q,
      titleEn: onlineQa?.titleEn,
      answerEn: onlineQa?.answerEn,
    });
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        { query: queryLabel, terms, tag: opts.tag, cid, totalMatches: res.totalMatches, matches: enriched },
        null,
        2,
      ),
    );
    return;
  }

  sectionHeader(`Konami Q&A Full-Text Search "${queryLabel || "*"}" (${res.totalMatches} matched, showing ${enriched.length})`);
  for (const q of enriched) {
    console.log(
      `\n${bold(`QA#${q.fid}`)} (databaseDate: ${q.databaseDate ?? "unknown"})` +
        `${q.tags?.length ? ` [${q.tags.join(", ")}]` : ""}`,
    );
    if (q.titleEn) console.log(`  Title (EN): ${renderCidText(q.titleEn, cidMap)}`);
    if (q.title) console.log(`  Title (JA): ${q.title}`);
    const preview = (q.answerEn ? renderCidText(q.answerEn, cidMap) : q.answer) ?? "";
    if (preview) {
      const compact = preview.replace(/\s+/g, " ").trim();
      console.log(`  Answer:     ${compact.slice(0, 260)}${compact.length > 260 ? "…" : ""}`);
    }
  }
}

async function handleQa(
  corpus: RulingCorpus,
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
  ids: string[],
  opts: { json: boolean },
): Promise<void> {
  if (!ids.length) fail("Usage: npm run ruling -- qa <id>...");
  const cidMap = await buildMergedCidNameMap(store, client);

  const out = [];
  for (const raw of ids) {
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) fail(`Invalid Q&A id "${raw}"`);
    const localQa = store.getQa(id);
    const onlineQa = await tryGetOnlineQa(client, id);
    const qa = mergeQaData(id, localQa, onlineQa);
    if (!qa) {
      fail(`QA#${id} not found in official/yugioh-qa-history (pass --online to query db.ygoresources.com)`);
    }
    const localRefs = qa.cards.map((cid) => {
      const names = cidMap.get(cid);
      const local = names?.en
        ? corpus.findCards(names.en)[0]
        : names?.ja
          ? corpus.findCards(names.ja)[0]
          : undefined;
      return { cid, enName: names?.en, jaName: names?.ja, code: local?.code };
    });
    const sourceSnippet = formatRmlQaSource({ id: qa.id, jaDate: qa.databaseDate });
    out.push({ qa, localRefs, sourceSnippet });
  }

  if (opts.json) {
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  for (const { qa, localRefs, sourceSnippet } of out) {
    sectionHeader(`Konami QA#${qa.id}`);
    console.log(`databaseDate (JA): ${bold(qa.databaseDate ?? "unknown")}`);
    if (qa.enDate) console.log(`translationDate:   ${qa.enDate} (do not use for Source.date)`);
    console.log(`URL:               ${ygoResourcesQaUrl(qa.id)}`);
    if (qa.tags.length) console.log(`Tags:              ${qa.tags.join(", ")}`);
    if (localRefs.length) {
      console.log("Referenced cards:");
      for (const r of localRefs) {
        console.log(
          `  - cid:${r.cid} ${r.enName ?? r.jaName ?? ""}${r.code ? ` (passcode: ${r.code})` : ""}`,
        );
      }
    }
    if (qa.titleEn) console.log(`\nTitle (EN): ${renderCidText(qa.titleEn, cidMap)}`);
    if (qa.titleJa) console.log(`Title (JA): ${renderCidText(qa.titleJa, cidMap)}`);
    if (qa.questionEn) console.log(`\nQ (EN):\n${renderCidText(qa.questionEn, cidMap)}`);
    if (qa.questionJa) console.log(`\nQ (JA):\n${renderCidText(qa.questionJa, cidMap)}`);
    if (qa.answerEn) console.log(`\nA (EN):\n${renderCidText(qa.answerEn, cidMap)}`);
    if (qa.answerJa) console.log(`\nA (JA):\n${renderCidText(qa.answerJa, cidMap)}`);
    console.log(dim(`\nRML Source template:\n${JSON.stringify(sourceSnippet, null, 2)}`));
  }
}

async function handleTags(
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
  query: string | undefined,
  opts: { json: boolean },
): Promise<void> {
  const tagsIndex: Record<string, number[]> = store.availability().qaHistory
    ? { ...store.getJaTagsIndex() }
    : {};
  try {
    Object.assign(tagsIndex, await client.getQaTagsIndex());
  } catch {
    // Offline without cached YGOrg tags
  }
  const q = query?.toLowerCase();
  const entries = Object.entries(tagsIndex)
    .filter(([tag]) => !q || tag.toLowerCase().includes(q))
    .map(([tag, ids]) => ({ tag, count: ids.length }))
    .sort((a, b) => a.tag.localeCompare(b.tag));

  if (opts.json) {
    console.log(JSON.stringify(entries, null, 2));
    return;
  }

  sectionHeader(`Konami / YGOResources Q&A Tags (${entries.length}${q ? ` matching "${query}"` : ""})`);
  for (const e of entries) {
    console.log(`  ${String(e.count).padStart(5)}  ${e.tag}`);
  }
}

async function handleTag(
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
  tagQuery: string,
  opts: { limit: number; search?: string; json: boolean },
): Promise<void> {
  const tagsIndex: Record<string, number[]> = store.availability().qaHistory
    ? { ...store.getJaTagsIndex() }
    : {};
  try {
    Object.assign(tagsIndex, await client.getQaTagsIndex());
  } catch {
    // Offline without cached YGOrg tags
  }
  const allTags = Object.keys(tagsIndex);
  let resolvedTag = allTags.find((t) => t === tagQuery);
  if (!resolvedTag) {
    const lower = tagQuery.toLowerCase();
    const ci = allTags.filter((t) => t.toLowerCase() === lower);
    if (ci.length === 1) resolvedTag = ci[0];
    else {
      const sub = allTags.filter((t) => t.toLowerCase().includes(lower));
      if (sub.length === 1) resolvedTag = sub[0];
      else if (sub.length > 1) {
        fail(`Ambiguous tag "${tagQuery}". Matches: ${sub.join(", ")}`);
      } else {
        fail(`No Q&A tag matched "${tagQuery}". Run: npm run ruling -- tags`);
      }
    }
  }

  const qaIds = tagsIndex[resolvedTag] ?? [];
  const cidMap = await buildMergedCidNameMap(store, client);
  const searchRe = opts.search ? new RegExp(opts.search, "is") : undefined;

  const hasLocalQa = store.availability().qaHistory;
  const maxScan = hasLocalQa ? qaIds.length : searchRe ? Math.min(qaIds.length, 40) : Math.min(qaIds.length, opts.limit);
  const matches: UnifiedQa[] = [];

  for (const id of qaIds.slice(0, maxScan)) {
    const localQa = store.getQa(id);
    const onlineQa = await tryGetOnlineQa(client, id);
    const qa = mergeQaData(id, localQa, onlineQa);
    if (!qa) continue;
    if (searchRe) {
      const blob = [qa.titleEn, qa.titleJa, qa.questionEn, qa.questionJa, qa.answerEn, qa.answerJa]
        .filter(Boolean)
        .join("\n");
      if (!searchRe.test(renderCidText(blob, cidMap))) continue;
    }
    matches.push(qa);
    if (matches.length >= opts.limit) break;
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          tag: resolvedTag,
          totalQas: qaIds.length,
          scanned: maxScan,
          qas: matches,
        },
        null,
        2,
      ),
    );
    return;
  }

  sectionHeader(`Q&As under "${resolvedTag}" (${qaIds.length} total, showing ${matches.length})`);
  for (const qa of matches) {
    console.log(`\n${bold(`QA#${qa.id}`)} (${qa.databaseDate ?? "unknown"}) — ${ygoResourcesQaUrl(qa.id)}`);
    if (qa.titleEn) console.log(`  Title (EN): ${renderCidText(qa.titleEn, cidMap)}`);
    if (qa.titleJa) console.log(`  Title (JA): ${renderCidText(qa.titleJa, cidMap)}`);
    const ans = qa.answerEn ? renderCidText(qa.answerEn, cidMap) : qa.answerJa;
    if (ans) console.log(`  Answer:     ${ans.replace(/\s+/g, " ").slice(0, 320)}`);
  }
}

function handleLocal(
  corpus: RulingCorpus,
  query: string | undefined,
  opts: {
    regex: boolean;
    status?: "APPLIED" | "WAITING";
    region?: Region;
    kind?: RulingKind;
    standing?: Standing;
    json: boolean;
  },
): void {
  const matches = corpus.searchLocalRulings({
    query,
    regex: opts.regex,
    status: opts.status,
    region: opts.region,
    kind: opts.kind,
    standing: opts.standing,
  });

  if (opts.json) {
    console.log(
      JSON.stringify(
        matches.map((m) => ({
          id: m.ruling.id,
          kind: m.ruling.kind,
          region: m.ruling.region,
          status: m.ruling.status,
          standing: m.standing,
          holdsInTcg: m.holdsInTcg,
          holdsInOcg: m.holdsInOcg,
          matchedIn: m.matchedIn,
          ruling: m.ruling,
        })),
        null,
        2,
      ),
    );
    return;
  }

  sectionHeader(`Local RML Rulings (${matches.length} matched)`);
  for (const m of matches) printLocalRulingMatch(m);
}

async function handleCite(
  corpus: RulingCorpus,
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
  kind: string,
  rawId: string,
  opts: { online: boolean; effect?: string; json: boolean },
): Promise<void> {
  const k = kind.toLowerCase();
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) fail(`Invalid ID "${rawId}"`);

  const cidMap = await buildMergedCidNameMap(store, client);

  if (k === "qa") {
    const localQa = store.getQa(id);
    const onlineQa = await tryGetOnlineQa(client, id);
    const qa = mergeQaData(id, localQa, onlineQa);
    if (!qa) fail(`QA#${id} not found offline (pass --online to query db.ygoresources.com)`);
    const source = formatRmlQaSource({ id: qa.id, jaDate: qa.databaseDate });
    if (opts.json) {
      console.log(JSON.stringify({ source, qa }, null, 2));
      return;
    }
    console.log(bold("RML Source JSON (copy into ruling.sources[]):"));
    console.log(JSON.stringify(source, null, 2));
    if (!qa.databaseDate) {
      console.log(yellow("⚠ Warning: databaseDate missing; replace placeholder date before committing."));
    }
    console.log(bold("\nOfficial Q&A Text to summarize in `says`:"));
    if (qa.titleEn) console.log(`Title (EN): ${renderCidText(qa.titleEn, cidMap)}`);
    if (qa.titleJa) console.log(`Title (JA): ${qa.titleJa}`);
    if (qa.questionEn) console.log(`Q (EN): ${renderCidText(qa.questionEn, cidMap)}`);
    if (qa.questionJa) console.log(`Q (JA): ${qa.questionJa}`);
    if (qa.answerEn) console.log(`A (EN): ${renderCidText(qa.answerEn, cidMap)}`);
    if (qa.answerJa) console.log(`A (JA): ${qa.answerJa}`);
    return;
  }

  if (k === "faq") {
    let cid = id;
    let localFaq = store.getFaq(cid);
    let onlineCard = await tryGetOnlineCard(client, cid);
    if (!localFaq && !onlineCard) {
      const local = corpus.cardByCode(id);
      if (!local) fail(`FAQ cid:${id} not found offline and ${id} is not a local card passcode`);
      const resolved = await resolveCidForLocalCard(store, client, local, opts.online);
      if (resolved.cid === undefined) fail(`Could not resolve Konami cid for ${local.enName} (${id})`);
      cid = resolved.cid;
      localFaq = store.getFaq(cid);
      onlineCard = await tryGetOnlineCard(client, cid);
    }
    const cardHist = store.getCardHistory(cid);
    const faq = mergeFaqData(localFaq, onlineCard);
    const name =
      cardHist?.en?.name ??
      onlineCard?.cardData?.en?.name ??
      cardHist?.ja?.name ??
      onlineCard?.cardData?.ja?.name ??
      String(cid);
    const source = formatRmlFaqSource(cid, name, faq.date, opts.effect);
    if (opts.json) {
      console.log(JSON.stringify({ source, faq }, null, 2));
      return;
    }
    console.log(bold("RML Source JSON (copy into ruling.sources[]):"));
    console.log(JSON.stringify(source, null, 2));
    if (!faq.date) {
      console.log(yellow("⚠ Warning: databaseDate missing; replace placeholder date before committing."));
    }
    console.log(bold("\nOfficial FAQ Sections to summarize in `says`:"));
    const shownSections = opts.effect ? faq.sections.filter((s) => s.section === opts.effect) : faq.sections;
    for (const sec of shownSections) {
      const label = sec.kind === "pendulumFAQ" ? `Pendulum Section ${sec.section}` : `Section ${sec.section}`;
      console.log(`[${label}]`);
      for (const line of sec.lines) {
        if (line.en) console.log(`  EN: ${renderCidText(line.en, cidMap)}`);
        if (line.ja) console.log(`  JA: ${renderCidText(line.ja, cidMap)}`);
      }
    }
    return;
  }

  fail(`Unknown cite kind "${kind}": expected "faq" or "qa"`);
}

async function handleSync(
  store: LocalYgoResourcesStore,
  client: YgoResourcesClient,
  opts: { online: boolean; refresh: boolean; json: boolean },
): Promise<void> {
  const avail = store.availability();
  const heads = store.submoduleHeads();
  const idx = avail.cardHistory || avail.qaHistory ? store.loadIndex(opts.refresh) : undefined;
  const res = opts.online ? await client.syncCache(true) : undefined;
  const stats = client.cacheStats();

  const summary = {
    submodules: {
      availability: avail,
      heads,
      indexCachePath: store.indexCachePath,
      indexedCards: idx ? Object.keys(idx.cidNames).length : 0,
      indexedJaTags: idx ? Object.keys(idx.jaTagsToQas).length : 0,
    },
    onlineCache: {
      cacheDir: client.cacheDir,
      sync: res,
      stats,
    },
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  sectionHeader("Ruling Data & Cache Status");
  console.log(bold("Local Submodules:"));
  console.log(`  yugioh-card-history: ${avail.cardHistory ? green("present") : red("missing")} (${heads.cardHistory?.slice(0, 8) ?? "-"})`);
  console.log(`  yugioh-faq-history:  ${avail.faqHistory ? green("present") : red("missing")} (${heads.faqHistory?.slice(0, 8) ?? "-"})`);
  console.log(`  yugioh-qa-history:   ${avail.qaHistory ? green("present") : red("missing")} (${heads.qaHistory?.slice(0, 8) ?? "-"})`);
  if (idx) {
    console.log(`  Derived index:       ${store.indexCachePath} (${Object.keys(idx.cidNames).length} cids, ${Object.keys(idx.jaTagsToQas).length} JA tags)`);
  }
  console.log(bold("\nYGOResources Cache (EN translations / k:* & o:* tags):"));
  console.log(`  Cache dir:           ${client.cacheDir}`);
  console.log(`  Cached items:        ${stats.cards} cards, ${stats.qas} Q&As, ${stats.indices} indices (rev: ${stats.revision ?? "none"})`);
  if (res) {
    console.log(`  Remote sync:         rev ${res.previousRevision ?? "none"} → ${res.revision ?? "none"} (invalidated: ${res.invalidated.length})`);
    if (res.networkError) console.log(yellow(`  Network notice:      ${res.networkError}`));
  } else {
    console.log(dim("  (pass --online to sync YGOrg English translations & topic tags)"));
  }
}

async function main(): Promise<void> {
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      help: { type: "boolean", short: "h" },
      online: { type: "boolean", default: false },
      offline: { type: "boolean", default: false },
      refresh: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      region: { type: "string" },
      rulings: { type: "string", default: DEFAULT_PATHS.rulings },
      custom: { type: "string" },
      rml: { type: "boolean", default: false },
      scripts: { type: "boolean", default: false },
      "qa-limit": { type: "string" },
      "all-qa": { type: "boolean", default: false },
      regex: { type: "boolean", default: false },
      ja: { type: "boolean", default: false },
      "psct-only": { type: "boolean", default: false },
      type: { type: "string" },
      archetype: { type: "string" },
      limit: { type: "string" },
      "fetch-faqs": { type: "string" },
      "faq-filter": { type: "string" },
      search: { type: "string" },
      tag: { type: "string" },
      card: { type: "string" },
      status: { type: "string" },
      kind: { type: "string" },
      standing: { type: "string" },
      effect: { type: "string" },
    },
  });

  const [cmd, ...rest] = positionals;
  if (values.help || !cmd || !SUBCOMMANDS.has(cmd)) {
    console.log(USAGE);
    process.exit(values.help ? 0 : 1);
  }

  const allowed = SUBCOMMAND_FLAGS[cmd];
  for (const tok of tokens) {
    if (tok.kind === "option" && !COMMON_FLAGS.has(tok.name) && !allowed.has(tok.name)) {
      const supported = [...COMMON_FLAGS, ...allowed].map((f) => `--${f}`).join(", ");
      fail(`Flag --${tok.name} is not supported by "${cmd}". Supported flags: ${supported}`);
    }
  }

  const rawRegion = values.region?.toUpperCase();
  if (rawRegion && rawRegion !== "TCG" && rawRegion !== "OCG") {
    fail(`Unknown --region "${values.region}": use TCG or OCG`);
  }
  const region = (rawRegion ?? DEFAULT_PATHS.region ?? "TCG") as Region;

  // Offline-first by default: only hit db.ygoresources.com when --online (or --refresh without --offline)
  const online = Boolean(values.online || (values.refresh && !values.offline)) && !values.offline;

  const store = new LocalYgoResourcesStore();
  const client = new YgoResourcesClient({
    offline: !online,
    refresh: Boolean(values.refresh),
  });

  if (cmd === "sync") {
    await handleSync(store, client, {
      online,
      refresh: Boolean(values.refresh),
      json: Boolean(values.json),
    });
    return;
  }

  if (cmd === "tags") {
    await handleTags(store, client, rest.join(" ") || undefined, { json: Boolean(values.json) });
    return;
  }

  if (cmd === "tag") {
    if (!rest.length) fail("Usage: npm run ruling -- tag <tagName>");
    await handleTag(store, client, rest.join(" "), {
      limit: parseIntFlag(values.limit, "limit", 10),
      search: values.search,
      json: Boolean(values.json),
    });
    return;
  }

  const corpus = await openCorpus({
    rulings: values.rulings,
    ...(values.custom !== undefined ? { customCards: values.custom } : {}),
  });
  try {
    if (cmd === "card") {
      if (!rest.length) fail("Usage: npm run ruling -- card <code|name|cid:N>...");
      await handleCard(corpus, store, client, rest, {
        online,
        region,
        rulingsDir: values.rulings!,
        customDir: values.custom,
        rml: Boolean(values.rml),
        scripts: Boolean(values.scripts),
        qaLimit: parseIntFlag(values["qa-limit"], "qa-limit", 5),
        allQa: Boolean(values["all-qa"]),
        json: Boolean(values.json),
      });
    } else if (cmd === "text") {
      if (!rest.length) fail("Usage: npm run ruling -- text <phrase>");
      await handleText(corpus, store, client, rest.join(" "), {
        online,
        regex: Boolean(values.regex),
        ja: Boolean(values.ja),
        psctOnly: Boolean(values["psct-only"]),
        type: values.type,
        archetype: values.archetype,
        limit: parseIntFlag(values.limit, "limit", 20),
        fetchFaqs: parseIntFlag(values["fetch-faqs"], "fetch-faqs", 5),
        faqFilter: values["faq-filter"],
        scripts: Boolean(values.scripts),
        json: Boolean(values.json),
      });
    } else if (cmd === "faq-search") {
      if (!rest.length) fail("Usage: npm run ruling -- faq-search <term1> [term2...]");
      await handleFaqSearch(corpus, store, rest, {
        regex: Boolean(values.regex),
        limit: parseIntFlag(values.limit, "limit", 20),
        json: Boolean(values.json),
      });
    } else if (cmd === "qa-search") {
      await handleQaSearch(corpus, store, client, rest, {
        regex: Boolean(values.regex),
        tag: values.tag,
        card: values.card,
        limit: parseIntFlag(values.limit, "limit", 15),
        json: Boolean(values.json),
      });
    } else if (cmd === "qa") {
      await handleQa(corpus, store, client, rest, { json: Boolean(values.json) });
    } else if (cmd === "local") {
      const status = values.status?.toUpperCase();
      if (status && status !== "APPLIED" && status !== "WAITING") {
        fail(`Invalid --status "${values.status}": use APPLIED or WAITING`);
      }
      const kind = values.kind?.toUpperCase();
      if (kind && kind !== "MEANING" && kind !== "ADDITION" && kind !== "CARD") {
        fail(`Invalid --kind "${values.kind}": use MEANING, ADDITION, or CARD`);
      }
      const st = values.standing?.toUpperCase();
      if (st && st !== "OFFICIAL" && st !== "PLAYER" && st !== "NONE") {
        fail(`Invalid --standing "${values.standing}": use OFFICIAL, PLAYER, or NONE`);
      }
      handleLocal(corpus, rest.join(" ") || undefined, {
        regex: Boolean(values.regex),
        status: status as "APPLIED" | "WAITING" | undefined,
        region: rawRegion as Region | undefined,
        kind: kind as RulingKind | undefined,
        standing: st as Standing | undefined,
        json: Boolean(values.json),
      });
    } else if (cmd === "cite") {
      if (rest.length < 2) fail("Usage: npm run ruling -- cite <faq|qa> <id>");
      await handleCite(corpus, store, client, rest[0], rest[1], {
        online,
        effect: values.effect,
        json: Boolean(values.json),
      });
    }
  } finally {
    corpus.close();
  }
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
