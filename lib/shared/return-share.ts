import { mulDiv, percentOf } from "@handijitcom/decimal";
import type { Kurus, Pct2, Qty4 } from "@handijitcom/decimal";
import { vatOfGross } from "@handijitcom/domain-tax";

import type { LineAmounts } from "../types/model";

/** A line's quantity and money. */
type Measured = LineAmounts & { quantity: Qty4 };
/** A sold line, with what its VAT is worked out from. */
type SoldLine = Measured & { vatRate: Pct2; specialVatBase: Kurus | null };

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

/**
 * The money of a part of a sold line given back. What it was sold for and its discounts are its
 * share of the whole up to this return less what earlier returns took, so any number of returns
 * adds up to the line exactly: the last one takes what is left, never more. Its VAT is worked out
 * from its own amount, as the return's invoice works it out, so the slip and the invoice agree to
 * the kuruş. `returned` is the sum of the line's live returns.
 */
const returnShare = (
  sold: SoldLine,
  returned: Measured,
  quantity: Qty4
): LineAmounts => {
  const upTo = returned.quantity + quantity;
  const part = (whole: number, taken: number): Kurus =>
    clamp(
      mulDiv(whole, upTo, sold.quantity) - taken,
      0,
      whole - taken
    ) as Kurus;
  const total = part(sold.total, returned.total);
  const inside = vatOfGross(total, sold.vatRate);
  let vatBase = (total - inside) as Kurus;
  let vat = inside;
  if (sold.specialVatBase !== null) {
    // What the price holds outside the VAT base (özel matrah) goes back in its share too.
    vatBase = Math.min(vatBase, part(sold.vatBase, returned.vatBase)) as Kurus;
    // The half kuruş of a tie: a base and its VAT are never more than the amount.
    if (vatBase + percentOf(vatBase, sold.vatRate) > total)
      vatBase = (vatBase - 1) as Kurus;
    vat = percentOf(vatBase, sold.vatRate);
  }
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
export type { Measured, SoldLine };
