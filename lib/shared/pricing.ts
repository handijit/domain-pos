import {
  asPrice4,
  asQty4,
  lineAmount,
  percentOf,
  sum,
  unitPrice,
} from "@handijitcom/decimal";
import type { Kurus, Pct2, Price4, Qty4 } from "@handijitcom/decimal";
import { calculateDocument } from "@handijitcom/domain-tax";
import type {
  DocumentInput,
  DocumentResult,
  TaxTextOverrides,
} from "@handijitcom/domain-tax";

import type {
  AppliedOffer,
  Cart,
  CartTotals,
  LineAmounts,
  Offer,
  RecordRef,
  VatRow,
} from "../types/model";
import { ONE_UNIT } from "./constants";

// The money of a cart. The arithmetic is `@handijitcom/domain-tax`'s document calculation with the
// VAT inside the prices, the same one the sale's invoice goes through, so a slip and its invoice
// never differ by a kuruş. This file only puts the discounts in their order: the line's own, the
// campaigns, the cart's, and asks the engine for a special VAT base on what is left of the line.

/** What a line is priced from. */
type PricedInput = {
  id: string;
  quantity: Qty4;
  unitPrice: Price4;
  fixedAmount: Kurus | null;
  discountRate: Pct2;
  discountAmount: Kurus;
  vatRate: Pct2;
  exemptionCode: string | null;
};

/** The VAT base of a line when it is not the whole price (özel matrah, KDV Kanunu madde 23). */
type SpecialBase = {
  /** Without VAT, after the line's own discounts and campaigns. */
  base: Kurus;
  /** GİB's special base code (801–812). */
  code: string;
};

/** What `priceLines` takes beside the lines. */
type PriceOptions<Line extends PricedInput> = {
  /** The company's day. */
  date: string;
  cartDiscount?: { rate: Pct2; amount: Kurus };
  /** The campaigns over the lines as they stand after their own discounts (`net`). */
  offers?: (lines: readonly (Line & { net: Kurus })[]) => readonly Offer[];
  /** The special VAT base of a line, or null: the engine's rule, on what the line is sold for. */
  specialBase?: (line: Line & { net: Kurus }) => SpecialBase | null;
  taxTexts?: TaxTextOverrides;
};

/** A line as priced. */
type PricedLine = LineAmounts & {
  id: string;
  exemptionCode: string | null;
  specialVatBase: Kurus | null;
};

/** The cart as priced. */
type PricedCart = {
  lines: PricedLine[];
  offers: AppliedOffer[];
  /** What stops the cart, in the tax package's sentences; `line` is the place or null. */
  issues: { code: string; line: number | null; message: string }[];
};

/** The issues that stop a sale. A missing exemption code is the invoice's, not the slip's. */
const isStopping = (code: string): boolean =>
  code.startsWith("SPECIAL_BASE_") || code.endsWith("_DISCOUNT_TOO_LARGE");

const kurus = (value: number): Kurus => value as Kurus;

/** A line's amount before any discount. */
const grossOf = (
  line: Pick<PricedInput, "quantity" | "unitPrice" | "fixedAmount">
): Kurus => line.fixedAmount ?? lineAmount(line.quantity, line.unitPrice);

/** The campaigns cut to what is left of each line, in their order. */
const applyOffers = (
  offers: readonly Offer[],
  left: Map<string, number>
): AppliedOffer[] =>
  offers.flatMap((offer) => {
    const shares = offer.shares.flatMap(({ lineId, amount }) => {
      const room = left.get(lineId) ?? 0;
      const taken = Math.min(amount, room);
      if (taken <= 0) return [];
      left.set(lineId, room - taken);
      return [{ lineId, amount: kurus(taken) }];
    });
    return shares.length === 0
      ? []
      : [
          {
            ref: offer.ref ?? null,
            label: offer.label,
            amount: kurus(sum(shares.map((share) => share.amount))),
            shares,
          },
        ];
  });

/**
 * Prices the lines of a cart: each line's own discount (the rate, then the amount), the campaigns,
 * the cart's discount spread over the lines without losing a kuruş, and the VAT inside what is
 * left. Pure: a screen's preview and the service give the same figures.
 */
const priceLines = <Line extends PricedInput>(
  lines: readonly Line[],
  {
    date,
    cartDiscount = { rate: 0 as Pct2, amount: kurus(0) },
    offers,
    specialBase,
    taxTexts,
  }: PriceOptions<Line>
): PricedCart => {
  const calculate = (
    of: (line: Line, n: number) => Partial<DocumentInput["lines"][number]>,
    documentDiscount: DocumentInput["documentDiscount"]
  ): DocumentResult =>
    calculateDocument(
      {
        date,
        pricesIncludeVat: true,
        documentDiscount,
        // A line enters as one unit of its gross, which a scale's label may have fixed.
        lines: lines.map((line, n) => ({
          quantity: asQty4(ONE_UNIT),
          unitPrice: asPrice4(grossOf(line) * 100),
          discountRates: [line.discountRate],
          vatRate: line.vatRate,
          discountAmount: line.discountAmount,
          exemptionCode: line.exemptionCode,
          ...of(line, n),
        })),
      },
      taxTexts === undefined ? {} : { texts: taxTexts }
    );

  const own = calculate(() => ({}), null);
  const netOf = (n: number): Kurus =>
    (own.lines[n] as DocumentResult["lines"][number]).net;
  const left = new Map(lines.map((line, n) => [line.id, netOf(n) as number]));
  const applied =
    offers === undefined || lines.length === 0
      ? []
      : applyOffers(
          offers(lines.map((line, n) => ({ ...line, net: netOf(n) }))),
          left
        );
  const sold = lines.map((line) => kurus(left.get(line.id) as number));
  const special = lines.map(
    (line, n) => specialBase?.({ ...line, net: sold[n] as Kurus }) ?? null
  );
  // The cart's rate first, its amount after: one amount over what the lines are sold for.
  const cartTaken =
    percentOf(kurus(sum(sold)), cartDiscount.rate) + cartDiscount.amount;
  const result = calculate(
    (line, n) => {
      const base = special[n] as SpecialBase | null;
      return {
        discountAmount: kurus(
          line.discountAmount + netOf(n) - (sold[n] as number)
        ),
        ...(base === null
          ? {}
          : { exemptionCode: base.code, specialVatBase: base.base }),
      };
    },
    cartTaken === 0 ? null : { amount: kurus(cartTaken) }
  );
  return {
    lines: result.lines.map((line, n) => {
      const input = lines[n] as Line;
      const offerDiscount = kurus(netOf(n) - (sold[n] as number));
      return {
        id: input.id,
        gross: line.gross,
        lineDiscount: kurus(line.lineDiscount - offerDiscount),
        offerDiscount,
        cartDiscount: line.allocatedDiscount,
        total: line.total,
        vat: line.vat,
        vatBase: line.vatBase,
        exemptionCode: special[n]?.code ?? input.exemptionCode,
        specialVatBase: special[n]?.base ?? null,
      };
    }),
    offers: applied,
    issues: result.issues
      .filter(({ code }) => isStopping(code))
      .map(({ code, line, message }) => ({ code, line, message })),
  };
};

const AMOUNT_KEYS = [
  "gross",
  "lineDiscount",
  "offerDiscount",
  "cartDiscount",
  "total",
  "vat",
  "vatBase",
] as const satisfies readonly (keyof LineAmounts)[];

/** The totals of priced lines and their VAT by rate, the higher rate first. */
const cartTotals = (
  lines: readonly (LineAmounts & {
    vatRate: Pct2;
    exemptionCode: string | null;
    specialVatBase: Kurus | null;
  })[]
): CartTotals => {
  const totals = Object.fromEntries(
    AMOUNT_KEYS.map((key) => [key, sum(lines.map((line) => line[key]))])
  ) as LineAmounts;
  const rows = new Map<string, VatRow>();
  for (const line of lines) {
    // A special base is apart from the rate's other lines, as on the invoice.
    const code = line.specialVatBase === null ? null : line.exemptionCode;
    const key = `${String(line.vatRate)}/${code ?? ""}`;
    const row = rows.get(key) ?? {
      rate: line.vatRate,
      exemptionCode: code,
      base: kurus(0),
      outsideVatBase: kurus(0),
      vat: kurus(0),
    };
    rows.set(key, {
      ...row,
      base: kurus(row.base + line.vatBase),
      outsideVatBase: kurus(
        row.outsideVatBase + line.total - line.vat - line.vatBase
      ),
      vat: kurus(row.vat + line.vat),
    });
  }
  return {
    ...totals,
    discount: kurus(totals.gross - totals.total),
    vatRows: [...rows.values()].sort((a, b) => b.rate - a.rate),
  };
};

/** A line of a sale as an invoice takes it (`@handijitcom/domain-commercial-document`). */
type SaleDocumentLine = {
  item: RecordRef | null;
  description: string;
  quantity: Qty4;
  unitPrice: Price4;
  discountRates: Pct2[];
  discountAmount: Kurus;
  vatRate: Pct2;
  exemptionCode: string | null;
  specialVatBase: Kurus | null;
};

/** What `saleDocument` answers. */
type SaleDocument = {
  pricesIncludeVat: true;
  documentDiscount: { amount: Kurus } | null;
  lines: SaleDocumentLine[];
};

const isReturned = (line: Cart["lines"][number]): boolean =>
  line.returnOfLineId !== null;

/**
 * A sale's or a return's lines and discounts as an invoice's draft: its total, VAT and rows come
 * out as the slip's. Campaigns are part of a line's discount amount and the cart's discount is the
 * document's; a return's lines hold their own share of it, already fixed.
 * A line a scale's label fixed takes the unit price that gives its amount; when four decimals
 * cannot, it is one unit of the amount.
 */
const saleDocument = (cart: Pick<Cart, "lines" | "totals">): SaleDocument => ({
  pricesIncludeVat: true,
  documentDiscount:
    cart.totals.cartDiscount === 0 || cart.lines.some(isReturned)
      ? null
      : { amount: cart.totals.cartDiscount },
  lines: cart.lines.map((line) => {
    const measured = { quantity: line.quantity, unitPrice: line.unitPrice };
    const derived =
      line.fixedAmount === null
        ? measured
        : {
            quantity: line.quantity,
            unitPrice: unitPrice(line.fixedAmount, line.quantity),
          };
    const isExact =
      lineAmount(derived.quantity, derived.unitPrice) === line.gross;
    return {
      item: line.item,
      description: line.name,
      ...(isExact
        ? derived
        : {
            quantity: asQty4(ONE_UNIT),
            unitPrice: asPrice4(line.gross * 100),
          }),
      discountRates: line.discountRate === 0 ? [] : [line.discountRate],
      discountAmount: kurus(
        line.discountAmount +
          line.offerDiscount +
          (isReturned(line) ? line.cartDiscount : 0)
      ),
      vatRate: line.vatRate,
      exemptionCode: line.exemptionCode,
      specialVatBase: line.specialVatBase,
    };
  }),
});

export { cartTotals, grossOf, priceLines, saleDocument };
export type {
  PricedCart,
  PricedInput,
  PricedLine,
  PriceOptions,
  SaleDocument,
  SaleDocumentLine,
  SpecialBase,
};
