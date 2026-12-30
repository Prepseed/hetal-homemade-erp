/** GST sums. Prices include the tax, so it is taken out of the amount rather than added to it. */

export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** The state a GSTIN is registered in, or "" when it is not one. */
export const gstinState = (gstin: string): string => (GSTIN_PATTERN.test(gstin) ? gstin.slice(0, 2) : "");

/** The tax inside an amount that includes it. */
export function taxWithin(amountPaise: number, ratePercent: number): { taxablePaise: number; taxPaise: number } {
  const taxPaise = Math.round((amountPaise * ratePercent) / (100 + ratePercent));
  return { taxablePaise: amountPaise - taxPaise, taxPaise };
}

/**
 * The tax on a line of a bill. Within the state each half is rounded on its own from the amount, so CGST and SGST are
 * the same on every line and therefore in the totals; what is left is the taxable value.
 */
export function billTax(totalPaise: number, ratePercent: number, interState: boolean): { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number } {
  if (interState) {
    const { taxablePaise, taxPaise } = taxWithin(totalPaise, ratePercent);
    return { taxablePaise, cgstPaise: 0, sgstPaise: 0, igstPaise: taxPaise };
  }
  const half = Math.round((totalPaise * ratePercent) / (2 * (100 + ratePercent)));
  return { taxablePaise: totalPaise - 2 * half, cgstPaise: half, sgstPaise: half, igstPaise: 0 };
}

/** Within the state the tax is halved between centre and state; across states it is one integrated tax. */
export function splitTax(taxPaise: number, interState: boolean): { cgstPaise: number; sgstPaise: number; igstPaise: number } {
  if (interState) return { cgstPaise: 0, sgstPaise: 0, igstPaise: taxPaise };
  const cgstPaise = Math.floor(taxPaise / 2);
  return { cgstPaise, sgstPaise: taxPaise - cgstPaise, igstPaise: 0 };
}

/** Shares a total (a discount) over amounts in proportion, to the paisa: the shares always add up to it. */
export function apportion(totalPaise: number, amounts: readonly number[]): number[] {
  const sum = amounts.reduce((a, b) => a + b, 0);
  if (!sum || !totalPaise) return amounts.map(() => 0);
  const exact = amounts.map((a) => (totalPaise * a) / sum);
  const shares = exact.map(Math.floor);
  let left = totalPaise - shares.reduce((a, b) => a + b, 0);
  // The paise lost to rounding go to the biggest remainders.
  for (const [, i] of exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0])) {
    if (left <= 0) break;
    shares[i]! += 1;
    left -= 1;
  }
  return shares;
}
