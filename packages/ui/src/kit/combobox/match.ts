/*
 * Local search for the Combobox.
 *
 *  - Case- and accent-insensitive: both sides go through NFD, lose the Latin combining marks (U+0300-036F) and are lower-cased.
 *    Only that block is stripped, NOT every Unicode mark: Gujarati / Hindi vowel signs are marks too and are part of the word.
 *  - Ranked: the label starts with the term, then its initials do ("co" = Cashew Orange), then a word starts with it, then
 *    it is somewhere inside, then every word of the term is, then only the keywords match. Stable within a rank.
 *  - A short code typed in full comes before everything, so "KK1" and Enter takes that item; a code begun comes just after
 *    the labels that start with the term.
 */

const MARKS = /[\u0300-\u036f]/g;
const WORD = /[\p{L}\p{N}\p{M}'’]/u;

type Range = [number, number];
interface Hit {
  rank: number;
  ranges: Range[];
}

const normalize = (text: string) => text.normalize("NFD").replace(MARKS, "").toLowerCase();
const prepare = (query: string) => normalize(query).trim().replace(/\s+/g, " ");

function locate(text: string, term: string): Hit | null {
  if (text.startsWith(term)) return { rank: 0, ranges: [[0, term.length]] };
  const starts: number[] = [];
  for (let i = 0; i < text.length; i++) if (WORD.test(text[i]!) && (i === 0 || !WORD.test(text[i - 1]!))) starts.push(i);
  if (term.length <= starts.length && term.split("").every((char, i) => text[starts[i]!] === char)) {
    return { rank: 1, ranges: starts.slice(0, term.length).map((at): Range => [at, at + 1]) };
  }
  const word = starts.find((at) => text.startsWith(term, at));
  if (word !== undefined) return { rank: 2, ranges: [[word, word + term.length]] };
  const inside = text.indexOf(term);
  if (inside >= 0) return { rank: 3, ranges: [[inside, inside + term.length]] };
  const words = term.split(" ");
  if (words.length > 1 && words.every((w) => text.includes(w))) {
    return { rank: 4, ranges: words.map((w): Range => [text.indexOf(w), text.indexOf(w) + w.length]) };
  }
  return null;
}

/** The options matching `query`, best first. An empty query returns them all, in their own order. */
export function filterOptions<O extends { label: string; keywords?: string; code?: string }>(options: readonly O[], query: string): readonly O[] {
  const term = prepare(query);
  if (!term) return options;
  const rankOf = (option: O) => {
    const code = option.code ? normalize(option.code) : "";
    if (code === term) return -1;
    const found = locate(normalize(option.label), term)?.rank ?? (option.keywords && locate(normalize(option.keywords), term) ? 5 : undefined);
    if (code.startsWith(term)) return Math.min(found ?? 0.5, 0.5);
    return found;
  };
  return options
    .map((option) => ({ option, rank: rankOf(option) }))
    .filter((entry): entry is { option: O; rank: number } => entry.rank !== undefined)
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.option);
}

/** `label` cut into the parts that matched `query` and the parts that did not. */
export function highlight(label: string, query: string): { text: string; match: boolean }[] {
  const term = prepare(query);
  // Normalise character by character, so every normalised position can be traced back to the original text.
  let normalized = "";
  const from: number[] = [];
  const to: number[] = [];
  let index = 0;
  for (const char of label) {
    const piece = normalize(char);
    for (let i = 0; i < piece.length; i++) {
      from.push(index);
      to.push(index + char.length);
    }
    normalized += piece;
    index += char.length;
  }
  const hit = term ? locate(normalized, term) : null;
  if (!hit) return [{ text: label, match: false }];

  const parts: { text: string; match: boolean }[] = [];
  let cursor = 0;
  for (const [start, end] of [...hit.ranges].sort((a, b) => a[0] - b[0])) {
    const a = Math.max(cursor, from[start]!);
    const b = to[end - 1]!;
    if (b <= a) continue;
    if (a > cursor) parts.push({ text: label.slice(cursor, a), match: false });
    parts.push({ text: label.slice(a, b), match: true });
    cursor = b;
  }
  if (cursor < label.length) parts.push({ text: label.slice(cursor), match: false });
  return parts;
}
