import type { JsonValue } from "@handijitcom/data";
import type { Kurus, Pct2, Price4, Qty4, Rate6 } from "@handijitcom/decimal";

import type { CartId, LineId, PaymentId } from "./ids";

/** A record of another module: `<package short name>.<entity>` and its id (ORTAK §2). */
type RecordRef = { type: string; id: string };

/** A JSON object the engine gives and reads back; the package never looks inside. */
type JsonObject = { [key: string]: JsonValue };

/**
 * What a cart is: a `sale` (goods out, money in), a `purchase` (goods bought over the counter:
 * goods in, money out) or a `return` of a sale's lines (goods in, money out).
 */
type CartKind = "sale" | "purchase" | "return";

/**
 * Where a cart stands: `open` (being filled), `held` (put aside), `completed` (paid and numbered:
 * final), `voided` (a completed one taken back whole in its cash session), `cancelled` (given up
 * before payment).
 */
type CartStatus = "open" | "held" | "completed" | "voided" | "cancelled";

/** Into the business (1) or out of it (-1), of goods and of money. */
type Direction = 1 | -1;

/** The common columns a screen needs: the optimistic lock and the instants. */
type RecordMeta = { version: number; createdAt: string; updatedAt: string };

/** A way to pay. The package ships six; a program adds its own or renames one by its id. */
type PaymentMethod = {
  /** Lower-case letters, digits and `_`. */
  id: string;
  label: string;
  /** Money over the total is given back out of it, in lira cash. */
  givesChange: boolean;
  /** It moves no money: it is written on the customer's account (veresiye). */
  isOnAccount: boolean;
  /**
   * A return gives back through it at most what the sale took through it: nothing can be put on
   * a card that never paid. Cash and a transfer have no such limit.
   */
  isRefundCapped: boolean;
  /** The way a return suggests giving it back (goods and gold: `cash`); default itself. */
  refundAs: string;
};

/** A share of an offer on one line. */
type OfferShare = { lineId: string; amount: Kurus };

/**
 * A campaign worked out by the engine (`@handijitcom/domain-promotion`): what it takes off which
 * line, VAT included. The package only applies it.
 */
type Offer = {
  /** The campaign's record, kept with the sale. */
  ref?: RecordRef | null;
  /** The name printed on the slip. */
  label: string;
  shares: readonly OfferShare[];
};

/** A campaign as it was applied: never more than what was left of a line. */
type AppliedOffer = {
  ref: RecordRef | null;
  label: string;
  amount: Kurus;
  shares: OfferShare[];
};

/** A line's money, VAT included, in kuruş; every row adds up to the kuruş. */
type LineAmounts = {
  /** Quantity × unit price, rounded once, or the line's fixed amount. */
  gross: Kurus;
  /** What the line's own discount took. */
  lineDiscount: Kurus;
  /** What the campaigns took. */
  offerDiscount: Kurus;
  /** The line's share of the cart's discount. */
  cartDiscount: Kurus;
  /** `gross − lineDiscount − offerDiscount − cartDiscount`: what is paid for the line. */
  total: Kurus;
  /** The VAT inside `total`. */
  vat: Kurus;
  /** What the VAT is taken on; with a special VAT base less than `total − vat`. */
  vatBase: Kurus;
};

/** A line of a cart. */
type CartLine = RecordMeta &
  LineAmounts & {
    id: LineId;
    cartId: CartId;
    /** The item sold (`product.variant`), or null for a line typed by hand. */
    item: RecordRef | null;
    /** What was scanned. */
    code: string | null;
    name: string;
    quantity: Qty4;
    /** The unit's word ("kg") and the decimals its quantity is shown with. */
    unit: string;
    unitDecimals: number;
    /** VAT included. */
    unitPrice: Price4;
    /** The unit price the line came with, before anyone changed it. */
    listPrice: Price4;
    /** The amount a scale printed on the label; the line is then that amount, whatever `gross`'s product gives. */
    fixedAmount: Kurus | null;
    vatRate: Pct2;
    /** GİB's exemption or special base code. */
    exemptionCode: string | null;
    /** The special VAT base (özel matrah) the engine gave, without VAT, before the cart's discount. */
    specialVatBase: Kurus | null;
    /** The one piece sold (a serial number, a jewel): its quantity is one. */
    unitRef: RecordRef | null;
    /** How the price was made (gold rate, workmanship); kept as given. */
    priceBasis: JsonObject | null;
    discountRate: Pct2;
    discountAmount: Kurus;
    /** Why a limit was passed (a discount, a price). */
    reason: string;
    /** The sale's line a return line gives back. */
    returnOfLineId: LineId | null;
  };

/** The VAT of one rate (KDV dökümü). */
type VatRow = {
  rate: Pct2;
  exemptionCode: string | null;
  base: Kurus;
  /** The part of the price outside the VAT base; 0 without a special base. */
  outsideVatBase: Kurus;
  vat: Kurus;
};

/** A cart's money, summed from its lines. */
type CartTotals = LineAmounts & {
  /** Every discount together. */
  discount: Kurus;
  vatRows: VatRow[];
};

/** Something that stops the cart from being completed, in the user's words. */
type CartIssue = { code: string; lineId: LineId | null; message: string };

/** The head of a cart, as a list shows it. */
type CartSummary = RecordMeta & {
  id: CartId;
  kind: CartKind;
  status: CartStatus;
  /** Who sold it, picked from the staff. */
  staffId: string | null;
  staffName: string;
  customer: RecordRef | null;
  customerName: string;
  note: string;
  heldAt: string | null;
  completedAt: string | null;
  /** The company's day it was completed on. */
  businessDay: string | null;
  receiptNo: string | null;
  /** The cash session it was completed in, as the engine names it. */
  sessionRef: string | null;
  voidedAt: string | null;
  voidReason: string;
  /** The sale a return gives back. */
  returnOfId: CartId | null;
  returnReason: string;
  /** The sale a return's worth went towards (değişim). */
  exchangeSaleId: CartId | null;
  /** What is paid, VAT included. */
  total: Kurus;
  lineCount: number;
};

/** A cart with its lines, priced. */
type Cart = CartSummary & {
  discountRate: Pct2;
  discountAmount: Kurus;
  discountReason: string;
  offers: AppliedOffer[];
  totals: CartTotals;
  /** What stops it from being completed now. */
  issues: CartIssue[];
  lines: CartLine[];
};

/** A payment row: written when a cart is completed, never changed; a void adds its reversal. */
type Payment = RecordMeta & {
  id: PaymentId;
  cartId: CartId;
  /** A payment method's id, or `exchange` between a return and the sale it goes towards. */
  method: string;
  /** 1 into the business, -1 out of it; a reversal has the opposite of its original's. */
  direction: Direction;
  currency: string;
  /** The currency's lira rate; null in lira. */
  rate: Rate6 | null;
  /** What was handed over, in the currency's minor unit (gold: milligrams). */
  amount: Kurus;
  /** What was given back, in lira. */
  change: Kurus;
  /** What it counts towards the total, in lira: the amount's lira less the change. */
  amountBase: Kurus;
  /** The till, POS or bank it goes to (`treasury.account`). */
  account: RecordRef | null;
  /** The lira till the change of a foreign payment comes out of. */
  changeAccount: RecordRef | null;
  /** Whose account it is written on. */
  customer: RecordRef | null;
  /** The day it is to be paid by (vade). */
  dueOn: string | null;
  /** Why a limit was passed (veresiye limiti). */
  reason: string;
  /** What the engine keeps of it (the scrap's weight and fineness). */
  detail: JsonObject | null;
  businessDay: string;
  occurredAt: string;
  reversesId: PaymentId | null;
  reversedBy: PaymentId | null;
};

/**
 * One movement of a cash account a payment makes. A foreign note with change makes two: the note
 * into its own till and the change out of the lira till.
 */
type MoneyMove = {
  direction: Direction;
  method: string;
  account: RecordRef | null;
  currency: string;
  /** Above zero, in the currency's minor unit. */
  amount: Kurus;
  rate: Rate6 | null;
  /** In lira. */
  amountBase: Kurus;
  isChange: boolean;
};

export type {
  AppliedOffer,
  Cart,
  CartIssue,
  CartKind,
  CartLine,
  CartStatus,
  CartSummary,
  CartTotals,
  Direction,
  JsonObject,
  LineAmounts,
  MoneyMove,
  Offer,
  OfferShare,
  Payment,
  PaymentMethod,
  RecordMeta,
  RecordRef,
  VatRow,
};
