/** The value of every range picker. Each end is `YYYY-MM-DD`, `HH:mm` or `YYYY-MM-DDTHH:mm`, or "" when unset. */
export interface DateRange {
  from: string;
  to: string;
}
