import { mulDiv } from "@handijitcom/decimal";
import type { Kurus, Qty4 } from "@handijitcom/decimal";

import type { LineAmounts } from "../types/model";

/** A line's quantity and money. */
type Measured = LineAmounts & { quantity: Qty4 };

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

/**
 * The money of a part of a sold line given back. Each figure is its share of the whole up to this
 * return less what earlier returns took, so any number of returns adds up to the line exactly: the
 * last one takes what is left, never more. `returned` is the sum of the line's live returns.
 */
const returnShare = (
  sold: Measured,
  returned: Measured,
  quantity: Qty4
): LineAmounts => {
  const upTo = returned.quantity + quantity;
  /** A figure's share, held between bounds that keep the rest of the line sound. */
  const part = (
    whole: number,
    taken: number,
    low = 0,
    high = Infinity
  ): Kurus =>
    clamp(
      mulDiv(whole, upTo, sold.quantity) - taken,
      low,
      Math.min(high, whole - taken)
    ) as Kurus;
  const total = part(sold.total, returned.total);
  const netLeft = sold.total - sold.vat - (returned.total - returned.vat);
  const vat = part(sold.vat, returned.vat, Math.max(0, total - netLeft), total);
  const net = total - vat;
  // What the price holds outside the VAT base (özel matrah) goes back in its share too.
  const outside = (line: LineAmounts): number =>
    line.total - line.vat - line.vatBase;
  const baseLeft = sold.vatBase - returned.vatBase;
  const vatBase = (net -
    part(
      outside(sold),
      outside(returned),
      Math.max(0, net - baseLeft),
      net
    )) as Kurus;
  const lineDiscount = part(sold.lineDiscount, returned.lineDiscount);
  const offerDiscount = part(sold.offerDiscount, returned.offerDiscount);
  const cartDiscount = part(sold.cartDiscount, returned.cartDiscount);
  return {
    gross: (total + lineDiscount + offerDiscount + cartDiscount) as Kurus,
    lineDiscount,
    offerDiscount,
    cartDiscount,
    total,
    vat,
    vatBase,
  };
};

export { returnShare };
export type { Measured };
