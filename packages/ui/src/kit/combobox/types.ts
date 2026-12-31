export interface ComboboxOption<D = unknown> {
  value: string;
  label: string;
  /** Muted text at the end of the row: a price, a mobile number. */
  hint?: string;
  /** A muted second line. */
  description?: string;
  /** Extra words the local search also matches. Never shown. */
  keywords?: string;
  /** An item's short code, shown before the label. Typed in full, it puts the row first. */
  code?: string;
  disabled?: boolean;
  /** The record behind the row, handed back when it is chosen. */
  data?: D;
}

/**
 * A list kept on the server: it does the searching, and the rows are shown exactly as it returns them. Pass `signal` to the
 * request where the client supports it; it is aborted when the term changes or the list closes, and a late answer is
 * ignored either way.
 */
export type LoadOptions<D = unknown> = (query: string, context: { signal: AbortSignal }) => Promise<ComboboxOption<D>[]>;
