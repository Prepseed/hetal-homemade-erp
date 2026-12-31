/** Short item codes on screen: how one is typed, and how a list is searched by one. */

/** A code as it is typed: capitals, digits, dot, slash and dash. */
export const codeText = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9./-]/g, "").slice(0, 16);

/** The rows with the one whose code is exactly what was typed (lower case) in front. */
export function codeFirst<T>(rows: T[], typed: string, codeOf: (row: T) => string | undefined): T[] {
  if (!typed) return rows;
  const exact = (row: T) => Number(codeOf(row)?.toLowerCase() === typed);
  return [...rows].sort((a, b) => exact(b) - exact(a));
}
