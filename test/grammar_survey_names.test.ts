// Task 015: names-stage stops from the survey. A name with "(s)" inside its quotes ("Sky Striker Ace - Kagari(s)") is
// the name's codes with "(s)" after them; a whole number in quotes ("101") is the number in a card's name ({n#101}); and
// cardnames.conf corrects a database name its card's text contradicts (Coulomb's "Mech Beast Token").
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { replaceNames, TextStop } from "../src/builders/EnglishReader/parts.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith, textAlone } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
const replaced = (text: string) => {
  const named = replaceNames(library, text);
  return "text" in named ? named.text : named.reason;
};
const read = <T>(kind: string, text: string): T | undefined =>
  readingWith(library.rulings, () => {
    const named = replaceNames(library, text);
    if (!("text" in named)) return undefined;
    const r = reader.read<T>(kind, named.text);
    return "value" in r ? untagged(r.value) : undefined;
  });
/** Where reading a card stops: its stage and reason, or "reads". */
const stop = (code: number): string => {
  try {
    konamiReader(library, code, "test");
    return "reads";
  } catch (e) {
    if (e instanceof TextStop) return `${e.stage}: ${e.reason}`;
    throw e;
  }
};
const card = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const code = (name: string) => library.named(name).cards[0];

test('"X(s)": the name\'s codes, then "(s)" as words; a name it isn\'t keeps its quotes as tokens', () => {
  assert.equal(
    replaced('You can only Special Summon "Sky Striker Ace - Kagari(s)" once per turn.'),
    `You can only Special Summon {#${code("Sky Striker Ace - Kagari")}}(s) once per turn.`,
  );
  // An archetype's name too, and a name that holds quotes still ends at the nearest quote that makes one
  assert.equal(replaced('"Sky Striker Ace(s)"'), "{a#0x1115}(s)");
  assert.equal(replaced('"Maxx "C"(s)"'), `{#${code('Maxx "C"')}}(s)`);
  assert.equal(replaced('"No Such Card(s)"'), '"No Such Card(s)"');
  // "(s)" inside the name ("Magister(s) of Endymion") is a name with a word made plural: not converted here
  assert.equal(replaced('"Magister(s) of Endymion"'), '"Magister(s) of Endymion"');
});

test('a whole number in quotes is the number in a name ({n#101}), beside a card of that name ("7")', () => {
  assert.equal(
    replaced('a number between "101" and "107" in its name'),
    "a number between {n#101} and {n#107} in its name",
  );
  assert.equal(replaced('"7"'), `{#${code("7")}|n#7}`);
  // A number alone is no name, and a name with no number is no number
  assert.equal(read("cardName", '"101"'), undefined);
  assert.deepEqual(read("cardName", '"7"'), [code("7")]);
  assert.equal(read("nameNumber", '"7"'), 7);
  assert.equal(read("nameNumber", '"Seventh"'), undefined);
});

test('"You can only Special Summon "X(s)" once per turn": the card\'s summonLimit, every way (SetSPSummonOnce)', () => {
  assert.deepEqual(read("limitation", 'You can only Special Summon "Sky Striker Ace - Kagari(s)" once per turn.'), {
    of: "SUMMONS",
    together: false,
    limit: { count: 1, per: "TURN", shared: "NAME", oath: true },
  });
  // The plural is the name's: words after it ("this way") are another sentence's
  assert.equal(read("limitation", 'You can only Special Summon "Sky Striker Ace - Kagari(s)" once per turn this way.'), undefined);
  for (const name of ["Dingirsu, the Orcust of the Evening Star", "Sky Striker Ace = Zero"]) {
    const read = card(code(name));
    assert.deepEqual(read.rules?.summonLimit, { count: 1, per: "TURN", shared: "NAME", oath: true, counter: 0 }, name);
    // What the text says alone is what it reads, with no ruling's addition to take away
    assert.deepEqual(untagged(textAlone(read)).rules?.summonLimit, read.rules?.summonLimit, name);
  }
});

test('"that has a number between "101" and "107" in its name": the number in its name, both ends included', () => {
  const number = { numbers: { NAME_NUMBER: { min: 101, max: 107 } } };
  for (const words of [
    'that has a number between "101" and "107" in its name',
    'that have a number between "101" and "107" in their name',
    'with a number between "101" and "107" in its name',
    'with a number between "101" and "107" in their name',
  ])
    assert.deepEqual(read("cardPostMod", words), number, words);
  // Not backwards, and a name's codes are no number
  assert.equal(read("cardPostMod", 'that has a number between "107" and "101" in its name'), undefined);
  assert.equal(read("cardPostMod", 'that has a number between "Seventh" and "107" in its name'), undefined);
});

test("cardnames.conf: Coulomb's Token is the Mech Beast Token its text prints, not the database's Mechbeast Token", () => {
  assert.equal(library.cardName(37654624), "Mech Beast Token");
  assert.deepEqual(library.named("Mech Beast Token").cards, [37654624]);
  assert.deepEqual(library.named("Mechbeast Token").cards, []);
});

test("the survey's 14 names-stage stops: all 14 pass the names stage, including quoted effects with inner archetypes", () => {
  const passing = [
    61374414, // CXyz N.As.Ch. Knight
    93854893, // Dingirsu, the Orcust of the Evening Star
    37654623, // Hideout in the Sky, Coulomb
    34876719, // N.As.H. Knight
    98462037, // Sky Striker Ace - Azalea
    63013339, // Sky Striker Ace - Camellia
    8491308, // Sky Striker Ace - Hayate
    63288573, // Sky Striker Ace - Kagari
    12421694, // Sky Striker Ace - Kaina
    90673288, // Sky Striker Ace - Shizuku
    75147529, // Sky Striker Ace - Zeke
    76072561, // Sky Striker Ace = Zero
    53589300, // Nerva the Power Patron of Creation
    25072579, // Prototype Sky Striker Ace - Amatsu
  ];
  for (const c of passing) assert.doesNotMatch(stop(c), /^names/, library.cardName(c));
  assert.equal(stop(93854893), "reads");
  assert.equal(stop(76072561), "reads");
  // Nerva and Amatsu keep their outer effect quotes while converting inner archetypes
  assert.ok(replaced(library.cardText(53589300)).includes('"Destroy all cards your opponent controls"'));
  assert.ok(replaced(library.cardText(25072579)).includes('"Destroy 1 {a#0x1115} Link Monster your opponent controls"'));
});
