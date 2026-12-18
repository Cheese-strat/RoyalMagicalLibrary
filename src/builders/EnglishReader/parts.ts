/**
 * A card's text in parts, the names stage that replaces each quoted name with the codes it could be (and each counter's
 * name with its code), and the stop that
 * ends a reading at the first part a stage can't read (Cheesestrat's design).
 */
import type { Library } from "../../lib/library.js";

/** One part of a card's text: its materials, Pendulum Effect, monster effect, flavor text, or a Spell's or Trap's effect. */
export interface Part {
  label: string;
  /** As printed. */
  text: string;
  /** Flavor is printed as it is, never read. */
  flavor?: true;
  /** The text with its names replaced by codes, once the names stage has read it. */
  replaced?: string;
}

/**
 * A text exception: where reading a card's text stopped, thrown so the reading ends there
 * (Cheesestrat, 2026-11-09). It keeps the parts, so a reader can be shown how far it got.
 */
export class TextStop extends Error {
  constructor(
    readonly parts: Part[],
    /** Which of the parts. */
    readonly part: number,
    readonly stage: "names" | "sentences",
    /** Where the stage stopped in its text (the part's replaced text, once it has one, or else its printed text), and how much of it is the cause. */
    readonly at: number,
    readonly length: number,
    readonly reason: string,
    /** What the stage expected there, each on its own, when the reason is a list of them. */
    readonly expected: string[] = [],
  ) {
    super(`${stage}, in the ${parts[part].label}: ${reason}`);
  }
}

/** A text with its names replaced, or the text exception that stopped it: where, how much of the text is the cause, and why. */
type Replaced =
  | { text: string }
  | { at: number; length: number; reason: string };
type Named = ReturnType<Library["named"]>;

/**
 * Card text with each quoted name replaced by the codes it could be ({#89631139}, {a#0xdd},
 * {#24094653|a#0x46}), so sentences can be split without a name's characters in the way. Which of a
 * name's codes is meant is left to the sentence reader, which reads the words around it.
 *
 * Two things in quotes are part of a name without being one. A name with "(s)" after it inside its quotes ("Sky
 * Striker Ace - Kagari(s)": cards of that name, any number of them) is the name's codes with "(s)" after them as words,
 * for the sentence reader to read as it reads "monster(s)". A whole number ("101", in "a number between "101" and "107"
 * in its name") is the number in a card's name, {n#101}: one of the codes it could be, beside a card of that name ("7").
 *
 * Quotes that don't name a card, archetype or number (such as an effect printed in quotes:
 * `make the activated effect become "Destroy 1 "Sky Striker Ace" Link Monster your opponent controls"`)
 * are kept as quotation mark tokens (`"`) for the sentence reader, while any card or archetype names inside
 * them are still replaced by their codes. An unclosed quote still stops the names stage.
 */
export function replaceNames(
  library: Pick<Library, "named">,
  text: string,
): Replaced {
  let out = "";
  let from = 0;
  const kept: number[] = [];
  while (true) {
    const open = text.indexOf('"', from);
    if (open === -1) {
      if (kept.length % 2 !== 0)
        return {
          at: kept[kept.length - 1],
          length: 1,
          reason: "a quote with no closing quote",
        };
      return { text: out + text.slice(from) };
    }
    const closes: number[] = [];
    for (
      let i = text.indexOf('"', open + 1);
      i !== -1;
      i = text.indexOf('"', i + 1)
    )
      closes.push(i);
    // A name can hold quotes (Maxx "C"): it ends at the nearest quote that makes a name
    const close = closes.find(
      (c) => quoted(library, text.slice(open + 1, c)) !== undefined,
    );
    if (close === undefined) {
      kept.push(open);
      out += text.slice(from, open + 1);
      from = open + 1;
      continue;
    }
    out += text.slice(from, open) + quoted(library, text.slice(open + 1, close));
    from = close + 1;
  }
}

/** What the words in a pair of quotes are written as: a name's codes, then "(s)" if it had one; undefined if they aren't one. */
function quoted(library: Pick<Library, "named">, words: string): string | undefined {
  const codes = token(library.named(words), /^\d+$/.test(words) ? Number(words) : undefined);
  if (codes !== undefined) return codes;
  const plural = words.match(/^(.+)\(s\)$/);
  const name = plural && token(library.named(plural[1]));
  return name ? `${name}(s)` : undefined;
}

const token = ({ cards, archetypes }: Named, number?: number) =>
  cards.length + archetypes.length > 0 || number !== undefined
    ? "{" +
      [
        ...cards.map((c) => `#${c}`),
        ...archetypes.map((a) => `a#0x${a.toString(16)}`),
        ...(number === undefined ? [] : [`n#${number}`]),
      ].join("|") +
      "}"
    : undefined;

/**
 * Card text with each counter's name replaced by its code ({counter#0x1}), singular or plural ("Spell Counter(s)"), so
 * the sentence reader reads a counter as one word. Counter names aren't quoted ("place 1 Spell Counter on this card"):
 * a name strings.conf has, and that no other counter has (D Counter is two), is one wherever it is printed. So is a name
 * counters.conf gives for every card, where card text and strings.conf differ ("Bunny Ear Counter", strings.conf's "Bunny
 * Ears Counter") or strings.conf has none ("Morph Counter"); and one it gives for this card or its archetypes, on this
 * card's text only, before any other ("C Counter" is Apocavities' Caries Counter). A card
 * whose counters have no name of their own (strings.conf's "Counter(Ursarctic Radiation)") calls them "counter(s)".
 * A name that isn't a counter's stays words, for the sentence reader to stop at.
 */
export function replaceCounters(
  library: Pick<Library, "counters" | "counterNames" | "counterCode" | "cardName">,
  code: number,
  text: string,
): string {
  const byName = new Map<string, number>();
  for (const name of library.counterNames(code)) {
    const counter = library.counterCode(name, code);
    if (counter !== null && !name.startsWith("Counter")) byName.set(name, counter);
  }
  const own = [...library.counters()].find(([, name]) =>
    [`Counter(${library.cardName(code)})`, `Counter (${library.cardName(code)})`].includes(name),
  )?.[0];
  // The longest first, so "Hyper-Venom Counter" isn't read as "Venom Counter"
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `(?<![\\w'-])(?:(${names.map(escape).join("|")})${own === undefined ? "" : "|(counter)"})(?:s|\\(s\\))?(?![\\w-])`,
    "g",
  );
  return text.replace(pattern, (_, name: string | undefined) =>
    counterToken(name === undefined ? own! : byName.get(name)!),
  );
}

/** A counter's code as the names stage writes it. */
export const counterToken = (counter: number) => `{counter#0x${counter.toString(16)}}`;
