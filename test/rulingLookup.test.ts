import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { openCorpus } from "../src/lib/rulingCorpus.js";
import { problemsOf } from "../src/lib/rulings.js";
import type { RawRuling } from "../src/lib/rulingSchema.js";
import {
  annotateCardRefs,
  buildCidNameMap,
  extractFaqSections,
  extractQaEntry,
  formatRmlFaqSource,
  formatRmlQaSource,
  OfflineCacheMissError,
  YgoResourcesClient,
  type YgoCardPayload,
  type YgoQaPayload,
} from "../src/lib/ygoresources.js";
import { LocalYgoResourcesStore } from "../src/lib/ygoresourcesLocal.js";

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "rml-ruling-test-"));
}

function jsonResponse(body: unknown, rev = 100): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "x-cache-revision": String(rev),
    },
  });
}

test("ygoresources: resolveKonamiCardIds handles exact EN, normalized EN, and JA fallback", async () => {
  const dir = makeTempDir();
  try {
    const client = new YgoResourcesClient({
      cacheDir: dir,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/data/idx/card/name/en")) {
          return jsonResponse({
            "Instant Fusion": [6901],
            "K9-\u201cCase\u201d": [21385],
          });
        }
        if (url.endsWith("/data/idx/card/name/ja")) {
          return jsonResponse({
            "簡易融合": [6901],
            "Ａ・Ｂ・Ｃ": [9999],
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    assert.deepEqual(await client.resolveKonamiCardIds({ enName: "Instant Fusion" }), {
      cids: [6901],
      matchedBy: "en-exact",
    });

    assert.deepEqual(await client.resolveKonamiCardIds({ enName: '  k9-"case" ' }), {
      cids: [21385],
      matchedBy: "en-normalized",
    });

    // Fan-translated EN name misses EN index, falls back to JA full-width/half-width normalized match
    assert.deepEqual(
      await client.resolveKonamiCardIds({ enName: "Unofficial Fan Name", jaName: "A・B・C" }),
      {
        cids: [9999],
        matchedBy: "ja-normalized",
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ygoresources: annotateCardRefs and extractFaqSections sort numerically", () => {
  const map = buildCidNameMap(
    { "Instant Fusion": [6901] },
    { "未英訳カード": [12345] },
  );
  const annotated = annotateCardRefs("Special Summon with <<6901>>, <<12345>>, or <<999999>>.", map);
  assert.equal(
    annotated,
    "Special Summon with <<6901: Instant Fusion>>, <<12345: 未英訳カード>>, or <<999999>>.",
  );

  const payload: YgoCardPayload = {
    cardId: 21942,
    faqData: {
      meta: { ja: { date: "2026-01-23", type: 1 } },
      entries: {
        "2": [{ ja: "two" }],
        "0.75": [{ ja: "zero point seven five" }],
        "0": [{ ja: "zero" }],
        "0.5": [{ ja: "zero point five" }],
        "1": [{ ja: "one" }],
      },
    },
  };
  const extracted = extractFaqSections(payload);
  assert.equal(extracted.date, "2026-01-23");
  assert.deepEqual(
    extracted.sections.map((s) => s.section),
    ["0", "0.5", "0.75", "1", "2"],
  );
});

test("ygoresources: syncCache invalidates only manifest-changed files and handles offline/fallback", async () => {
  const dir = makeTempDir();
  try {
    let calls = 0;
    const client = new YgoResourcesClient({
      cacheDir: dir,
      ttlMs: 1000 * 60 * 60,
      fetchImpl: async (input) => {
        calls++;
        const url = String(input);
        if (url.endsWith("/data/card/8695")) {
          return jsonResponse({ cardId: 8695, faqData: { entries: { "1": [{ en: "v1" }] } } }, 100);
        }
        if (url.endsWith("/data/card/6901")) {
          return jsonResponse({ cardId: 6901, faqData: { entries: { "1": [{ en: "keep" }] } } }, 100);
        }
        if (url.endsWith("/manifest/100")) {
          return jsonResponse({ data: { card: { "8695": 1 } } }, 105);
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    await client.getCard(8695);
    await client.getCard(6901);
    assert.equal(calls, 2);
    assert.ok(existsSync(join(dir, "card/8695.json")));
    assert.ok(existsSync(join(dir, "card/6901.json")));
    assert.equal(client.readMeta().revision, 100);

    const sync = await client.syncCache(true);
    assert.equal(sync.previousRevision, 100);
    assert.equal(sync.revision, 105);
    assert.deepEqual(sync.invalidated, ["card/8695.json"]);
    assert.equal(existsSync(join(dir, "card/8695.json")), false);
    assert.equal(existsSync(join(dir, "card/6901.json")), true);

    // Offline mode serves cached 6901, throws OfflineCacheMissError for uncached 8695
    const offlineClient = new YgoResourcesClient({ cacheDir: dir, offline: true });
    const cached = await offlineClient.getCard(6901);
    assert.equal(cached.cardId, 6901);
    await assert.rejects(() => offlineClient.getCard(8695), OfflineCacheMissError);

    // Online fetch failure falls back to stale cache for 6901 with a warning
    const failingClient = new YgoResourcesClient({
      cacheDir: dir,
      fetchImpl: async () => {
        throw new Error("DNS blocked");
      },
    });
    const fallback = await failingClient.getCard(6901);
    assert.equal(fallback.cardId, 6901);
    assert.equal(JSON.parse(readFileSync(join(dir, "card/6901.json"), "utf8")).cardId, 6901);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ygoresources: formatRmlFaqSource and formatRmlQaSource validate cleanly against rulings.ts", () => {
  const qaPayload: YgoQaPayload = {
    cards: [6901],
    tags: ["k:Spell"],
    qaData: {
      ja: { id: 18666, title: "JA", question: "Q", answer: "A", thisSrc: { date: "2026-07-02" } },
      en: { id: 18666, title: "EN", question: "Q", answer: "A", thisSrc: { date: "2026-07-03" } },
    },
  };
  const qa = extractQaEntry(18666, qaPayload);
  assert.equal(qa.jaDate, "2026-07-02");
  assert.equal(qa.enDate, "2026-07-03");

  const qaSrc = formatRmlQaSource(qa, "Fusion Monsters can be Special Summoned without materials.");
  const faqSrc = formatRmlFaqSource(8695, "Scrap Recycler", "2020-02-22", "1", "Trigger Effect in Damage Step.");

  const sampleRuling: RawRuling = {
    statement: "Test statement.",
    kind: "MEANING",
    sources: [qaSrc, faqSrc],
  };
  assert.deepEqual(problemsOf(sampleRuling, "general/test-ruling.json"), []);
});

const corpusPromise = openCorpus();
after(async () => {
  (await corpusPromise).close();
});

test("rulingCorpus: card lookup, card text search, local rulings search, and volunteer scripts", async () => {
  const corpus = await corpusPromise;

  const scrap = corpus.cardByCode(4334811);
  assert.ok(scrap);
  assert.equal(scrap.enName, "Scrap Recycler");
  assert.equal(scrap.jaName, "スクラップ・リサイクラー");
  assert.ok(scrap.enText.includes("Normal or Special Summoned"));

  const axeMatches = corpus.findCards("Shattered Axe");
  assert.equal(axeMatches.length, 1);
  assert.equal(axeMatches[0].code, 12117532);

  const halfLp = corpus.searchCardText("pay half your LP", { psctOnly: true, limit: 50 });
  assert.ok(halfLp.totalMatches >= 2);
  const codes = new Set(halfLp.matches.map((m) => m.card.code));
  assert.ok(codes.has(41420027), "Expected Solemn Judgment (41420027)");
  assert.ok(codes.has(8949584), "Expected A Hero Lives (8949584)");
  assert.ok(halfLp.matches.every((m) => m.matchedSentences.length > 0));

  const dmgStepRulings = corpus.searchLocalRulings({ query: "Damage Step" });
  assert.ok(dmgStepRulings.some((m) => m.ruling.id === "own-move-triggers-activate-in-the-damage-step"));

  const waiting = corpus.searchLocalRulings({ status: "WAITING" });
  assert.ok(waiting.every((m) => m.ruling.status === "WAITING"));

  const playerOnly = corpus.searchLocalRulings({ standing: "PLAYER" });
  assert.ok(playerOnly.length > 0);
  assert.ok(playerOnly.every((m) => m.standing === "PLAYER"));

  const scripts = corpus.volunteerScripts(4334811);
  assert.equal(scripts.mycard?.path, "official/ygopro-scripts/c4334811.lua");
  assert.equal(scripts.edopro?.path, "official/edopro-scripts/official/c4334811.lua");
});

test("CLI smoke: --help, local --json, and offline text --json", () => {
  const helpOut = execFileSync("npx", ["tsx", "src/rulingLookup.ts", "--help"], {
    encoding: "utf8",
  });
  assert.match(helpOut, /npm run ruling -- card/);
  assert.match(helpOut, /npm run ruling -- text/);

  const localJson = JSON.parse(
    execFileSync("npx", ["tsx", "src/rulingLookup.ts", "local", "Shattered Axe", "--json"], {
      encoding: "utf8",
    }),
  ) as Array<{ id: string }>;
  assert.ok(localJson.some((r) => r.id === "shattered-axe-loses-atk-without-a-chain"));

  const textJson = JSON.parse(
    execFileSync(
      "npx",
      [
        "tsx",
        "src/rulingLookup.ts",
        "text",
        "pay half your LP",
        "--psct-only",
        "--fetch-faqs",
        "0",
        "--offline",
        "--json",
      ],
      { encoding: "utf8" },
    ),
  ) as {
    totalCardMatches: number;
    cards: Array<{ code: number }>;
    localRulings: Array<{ id: string }>;
  };
  assert.ok(textJson.totalCardMatches >= 2);
  assert.ok(textJson.cards.some((c) => c.code === 8949584));
  assert.ok(textJson.localRulings.some((r) => r.id === "fractions-round-up"));
});

test("ygoresourcesLocal: submodule store resolves cids, FAQs, pendulumFAQ, QAs, and full-text searches offline", () => {
  const indexDir = makeTempDir();
  try {
    const indexPath = join(indexDir, "submodule-index.json");
    const store = new LocalYgoResourcesStore({ indexCachePath: indexPath });
    assert.deepEqual(store.availability(), {
      cardHistory: true,
      faqHistory: true,
      qaHistory: true,
    });

    assert.deepEqual(store.resolveKonamiCardIds({ enName: "Scrap Recycler" }), {
      cids: [8695],
      matchedBy: "en-exact",
    });
    assert.deepEqual(store.resolveKonamiCardIds({ enName: "Shattered Axe" }), {
      cids: [6159],
      matchedBy: "en-exact",
    });
    assert.deepEqual(
      store.resolveKonamiCardIds({ enName: "Nonexistent EN Name", jaName: "糾罪巧α’－「orgIA」" }),
      {
        cids: [21942],
        matchedBy: "ja-exact",
      },
    );
    assert.ok(existsSync(indexPath), "Expected derived index cache file to be created");

    // Reusing the cached index on a fresh store instance returns identical results
    const store2 = new LocalYgoResourcesStore({ indexCachePath: indexPath });
    assert.deepEqual(store2.resolveKonamiCardIds({ enName: "Scrap Recycler" }), {
      cids: [8695],
      matchedBy: "en-exact",
    });

    const enneacraftFaq = store2.getFaq(21942);
    assert.ok(enneacraftFaq);
    assert.ok(enneacraftFaq.databaseDate);
    assert.deepEqual(
      enneacraftFaq.faqSections.map((s) => s.section),
      ["0.5", "0.75", "0.875"],
    );
    assert.deepEqual(
      enneacraftFaq.pendulumFaqSections.map((s) => s.section),
      ["1", "2"],
    );
    assert.ok(enneacraftFaq.listedQAs.length > 0);

    const qa18666 = store2.getQa(18666);
    assert.ok(qa18666);
    assert.equal(qa18666.databaseDate, "2026-07-02");
    assert.ok(qa18666.tags?.includes("魔法"));
    assert.ok(qa18666.mentionedCards?.includes(6901));

    const faqHits = store2.searchFaqs("チェーンブロックの作られない効果", { limit: 0 });
    assert.ok(faqHits.totalMatches > 0);
    assert.ok(faqHits.matches.some((m) => m.cid === 6159));

    const qaHits = store2.searchQas("簡易融合", { tag: "魔法", limit: 0 });
    assert.ok(qaHits.totalMatches > 0);
    assert.ok(qaHits.matches.some((m) => m.fid === 18666));
  } finally {
    rmSync(indexDir, { recursive: true, force: true });
  }
});

test("CLI offline-first smoke: card, qa, faq-search, qa-search, and cite work with zero network", () => {
  const cardJson = JSON.parse(
    execFileSync("npx", ["tsx", "src/rulingLookup.ts", "card", "Scrap Recycler", "--json"], {
      encoding: "utf8",
    }),
  ) as {
    konami: { cid: number };
    faq: { date?: string; sections: Array<{ section: string }> };
  };
  assert.equal(cardJson.konami.cid, 8695);
  assert.equal(cardJson.faq.date, "2020-02-22");
  assert.deepEqual(
    cardJson.faq.sections.map((s) => s.section),
    ["1", "2"],
  );

  const qaJson = JSON.parse(
    execFileSync("npx", ["tsx", "src/rulingLookup.ts", "qa", "18666", "--json"], {
      encoding: "utf8",
    }),
  ) as Array<{ qa: { id: number; databaseDate?: string } }>;
  assert.equal(qaJson[0]?.qa.id, 18666);
  assert.equal(qaJson[0]?.qa.databaseDate, "2026-07-02");

  const faqSearchJson = JSON.parse(
    execFileSync(
      "npx",
      ["tsx", "src/rulingLookup.ts", "faq-search", "チェーンブロックの作られない効果", "--limit", "5", "--json"],
      { encoding: "utf8" },
    ),
  ) as { totalMatches: number; matches: Array<{ cid: number }> };
  assert.ok(faqSearchJson.totalMatches > 0);

  const qaSearchJson = JSON.parse(
    execFileSync(
      "npx",
      ["tsx", "src/rulingLookup.ts", "qa-search", "簡易融合", "--tag", "魔法", "--limit", "5", "--json"],
      { encoding: "utf8" },
    ),
  ) as { totalMatches: number; matches: Array<{ fid: number }> };
  assert.ok(qaSearchJson.totalMatches > 0);
  assert.ok(qaSearchJson.matches.some((m) => m.fid === 18666));

  const citeFaq = execFileSync(
    "npx",
    ["tsx", "src/rulingLookup.ts", "cite", "faq", "8695", "--effect", "1"],
    { encoding: "utf8" },
  );
  assert.match(citeFaq, /"from": "FAQ"/);
  assert.match(citeFaq, /"card": 8695/);

  const citeQa = execFileSync("npx", ["tsx", "src/rulingLookup.ts", "cite", "qa", "18666"], {
    encoding: "utf8",
  });
  assert.match(citeQa, /"from": "QA"/);
  assert.match(citeQa, /"id": 18666/);
  assert.match(citeQa, /"date": "2026-07-02"/);
});

test("CLI regression fixes: bullet TEXT DIFF, multi-term AND, dotAll regex, strict flags, batch/cid fallbacks, and --rml CardSchema", () => {
  // 1. Bullet spacing does not cause false TEXT DIFF (Ash Blossom 14558127), while real diffs do (Yubel 78371393)
  const ashJson = JSON.parse(
    execFileSync("npx", ["tsx", "src/rulingLookup.ts", "card", "14558127", "--qa-limit", "0", "--json"], {
      encoding: "utf8",
    }),
  ) as { konami: { cid: number; textDiffers: boolean } };
  assert.equal(ashJson.konami.cid, 12950);
  assert.equal(ashJson.konami.textDiffers, false);

  const yubelJson = JSON.parse(
    execFileSync("npx", ["tsx", "src/rulingLookup.ts", "card", "78371393", "--qa-limit", "0", "--json"], {
      encoding: "utf8",
    }),
  ) as { konami: { cid: number; textDiffers: boolean } };
  assert.equal(yubelJson.konami.cid, 7409);
  assert.equal(yubelJson.konami.textDiffers, true);

  // 2. Multi-term AND in faq-search and qa-search
  const faqAndJson = JSON.parse(
    execFileSync(
      "npx",
      ["tsx", "src/rulingLookup.ts", "faq-search", "裏側守備表示", "融合素材", "--limit", "5", "--json"],
      { encoding: "utf8" },
    ),
  ) as { totalMatches: number; matches: Array<{ cid: number }> };
  assert.ok(faqAndJson.totalMatches > 0);

  const qaAndJson = JSON.parse(
    execFileSync(
      "npx",
      ["tsx", "src/rulingLookup.ts", "qa-search", "発動を無効", "回数", "--limit", "5", "--json"],
      { encoding: "utf8" },
    ),
  ) as { totalMatches: number; matches: Array<{ fid: number }> };
  assert.ok(qaAndJson.totalMatches > 0);

  // 3. dotAll regex matches across newlines in multi-paragraph Q&As
  const dotAllJson = JSON.parse(
    execFileSync(
      "npx",
      ["tsx", "src/rulingLookup.ts", "qa-search", "簡易融合.*特殊召喚できます", "--regex", "--limit", "5", "--json"],
      { encoding: "utf8" },
    ),
  ) as { totalMatches: number; matches: Array<{ fid: number }> };
  assert.ok(dotAllJson.totalMatches > 0);
  assert.ok(dotAllJson.matches.some((m) => m.fid === 18666));

  // 4. Strict per-subcommand flag validation rejects unsupported flags
  assert.throws(
    () =>
      execFileSync("npx", ["tsx", "src/rulingLookup.ts", "qa-search", "簡易融合", "--search", "foo"], {
        encoding: "utf8",
        stdio: "pipe",
      }),
    (err: unknown) => {
      const stderr = String((err as { stderr?: Buffer | string }).stderr ?? "");
      return stderr.includes("--search") && stderr.includes('not supported by "qa-search"');
    },
  );
  assert.throws(
    () =>
      execFileSync("npx", ["tsx", "src/rulingLookup.ts", "faq-search", "効果", "--tag", "魔法"], {
        encoding: "utf8",
        stdio: "pipe",
      }),
    (err: unknown) => {
      const stderr = String((err as { stderr?: Buffer | string }).stderr ?? "");
      return stderr.includes("--tag") && stderr.includes('not supported by "faq-search"');
    },
  );

  // 5. Batch `card` lookup, `--card <cid>` without `cid:`, and yugioh-card-history name fallback
  const batchJson = JSON.parse(
    execFileSync(
      "npx",
      ["tsx", "src/rulingLookup.ts", "card", "4334811", "12117532", "--qa-limit", "0", "--json"],
      { encoding: "utf8" },
    ),
  ) as Array<{ konami: { cid: number } }>;
  assert.equal(batchJson.length, 2);
  assert.deepEqual(
    batchJson.map((d) => d.konami.cid),
    [8695, 6159],
  );

  const cidCardFlagJson = JSON.parse(
    execFileSync(
      "npx",
      ["tsx", "src/rulingLookup.ts", "qa-search", "無効", "--card", "7734", "--limit", "5", "--json"],
      { encoding: "utf8" },
    ),
  ) as { cid: number; totalMatches: number };
  assert.equal(cidCardFlagJson.cid, 7734);
  assert.ok(cidCardFlagJson.totalMatches > 0);

  const store = new LocalYgoResourcesStore();
  const histHits = store.findCardHistoryByName("Legendary Dragon of White");
  assert.deepEqual(
    histHits.map((h) => h.cid),
    [10321],
  );
  const histCardJson = JSON.parse(
    execFileSync(
      "npx",
      ["tsx", "src/rulingLookup.ts", "card", "Legendary Dragon of White", "--qa-limit", "0", "--json"],
      { encoding: "utf8" },
    ),
  ) as { konami: { cid: number; matchedBy: string } };
  assert.equal(histCardJson.konami.cid, 10321);
  assert.equal(histCardJson.konami.matchedBy, "submodule:history-name");

  // 6. `card --rml --json` includes full CardSchema under rml.card
  const rmlJson = JSON.parse(
    execFileSync(
      "npx",
      ["tsx", "src/rulingLookup.ts", "card", "4334811", "--rml", "--qa-limit", "0", "--json"],
      { encoding: "utf8" },
    ),
  ) as {
    rml: {
      complete: boolean;
      card?: { code: number; printed: unknown; summons?: unknown[]; effects?: unknown[] };
    };
  };
  assert.equal(rmlJson.rml.complete, true);
  assert.equal(rmlJson.rml.card?.code, 4334811);
  assert.ok(rmlJson.rml.card?.printed);
  assert.ok((rmlJson.rml.card?.effects?.length ?? 0) > 0);
  assert.ok((rmlJson.rml.card?.summons?.length ?? 0) > 0);
});
