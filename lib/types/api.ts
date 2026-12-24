import type { Kurus, Pct2, Price4, Qty4, Rate6 } from "@handijitcom/decimal";

import type { LineId } from "./ids";
import type {
  Cart,
  CartKind,
  CartLine,
  CartStatus,
  CartSummary,
  JsonObject,
  LineAmounts,
  Payment,
  PaymentMethod,
  RecordRef,
} from "./model";

/** Who sells: a card of the staff list. */
type StaffInput = { id: string; name: string };

/** Opening a cart. */
type OpenInput = {
  /** Default `sale`; a return is made by `returns.create`. */
  kind?: Exclude<CartKind, "return">;
  staff?: StaffInput | null;
  customer?: RecordRef | null;
  customerName?: string | null;
  note?: string | null;
};

/** Changing a cart's head; a field left out keeps its value. */
type CartPatch = Omit<OpenInput, "kind">;

/** A discount: a rate, an amount after it, or both; VAT included. */
type DiscountInput = {
  /** 10 % is 1 000. */
  rate?: Pct2;
  amount?: Kurus;
  /** Why a limit is passed; asked for by the `limits` port. */
  reason?: string | null;
};

/** A line to add. */
type LineInput = {
  item?: RecordRef | null;
  /** What was scanned. */
  code?: string | null;
  name: string;
  /** Default one unit. */
  quantity?: Qty4;
  unit?: string | null;
  /** 0 a piece (default), 3 a kilogram; at most 4. */
  unitDecimals?: number;
  /** VAT included. */
  unitPrice: Price4;
  /** The amount on a scale's label: the line is worth exactly this. */
  fixedAmount?: Kurus | null;
  vatRate: Pct2;
  exemptionCode?: string | null;
  /** The one piece sold; it is in a cart once and its quantity is one. */
  unitRef?: RecordRef | null;
  priceBasis?: JsonObject | null;
  discount?: DiscountInput | null;
  /** Always a line of its own, never more of the same item's line. */
  isSeparate?: boolean;
};

/** Changing a line; a field left out keeps its value. */
type LinePatch = {
  quantity?: Qty4;
  unitPrice?: Price4;
  priceBasis?: JsonObject | null;
  /** Null takes the discount off. */
  discount?: DiscountInput | null;
  /** The reason alone (of a price); a discount carries its own. */
  reason?: string | null;
};

/** One payment. */
type PaymentInput = {
  /** A payment method's id. */
  method: string;
  /** What is handed over, in the currency's minor unit. */
  amount: Kurus;
  /** Default TRY. */
  currency?: string;
  /** The currency's lira rate now; required for another currency. */
  rate?: Rate6 | null;
  /** The till, POS or bank picked; default the `money.account` port's. */
  account?: RecordRef | null;
  /** The day a payment on account is due. */
  dueOn?: string | null;
  reason?: string | null;
  detail?: JsonObject | null;
};

/** The quantity of a sale's line given back. */
type ReturnLineInput = { lineId: string; quantity: Qty4 };

/** What a return gives back, and how. */
type ReturnTerms = {
  saleId: string;
  lines: readonly ReturnLineInput[];
  /** Why it came back, when it is said. */
  reason?: string | null;
  /** How the money goes back; default the plan `returns.preview` answers. */
  payments?: readonly PaymentInput[];
};

/** A return. */
type ReturnInput = ReturnTerms & {
  /** A new id of the screen's for this save: the same id twice writes one return. */
  requestId: string;
  staff?: StaffInput | null;
};

/** Completing a cart. */
type CompleteInput = {
  /** A new id of the screen's for this save: the same id twice answers the same sale. */
  requestId: string;
  payments: readonly PaymentInput[];
  /** Goods given back whose worth goes towards this sale (değişim). */
  exchange?: ReturnTerms | null;
};

/** What a line write answers: the cart priced again, and the line. */
type LineResult = { cart: Cart; line: CartLine };

/** What completing answers. */
type SaleResult = {
  cart: Cart;
  payments: Payment[];
  /** The return of an exchange, or null. */
  exchange: ReturnResult | null;
  /** True when this request had been saved before: nothing was written now. */
  isReplay: boolean;
};

/** What a return answers. */
type ReturnResult = { cart: Cart; payments: Payment[]; isReplay: boolean };

/** A sale's line and what of it may still be given back. */
type ReturnableLine = {
  line: CartLine;
  returned: Qty4;
  returnable: Qty4;
  /** What is left of the line's money. */
  amount: Kurus;
};

/** One way a refund is suggested to go back. */
type RefundShare = { method: string; amount: Kurus };

/** What a return would come to. */
type ReturnPreview = {
  lines: (LineAmounts & { lineId: LineId; quantity: Qty4 })[];
  total: Kurus;
  /** Off the customer's debt from this sale, first. */
  debt: Kurus;
  /** Towards the new sale of an exchange. */
  exchange: Kurus;
  /** Given back now: `total − debt − exchange`. */
  due: Kurus;
  /** `due` over the ways the sale was paid, each as far as it is still there. */
  plan: RefundShare[];
};

/** Which carts to list, the newest first. */
type CartQuery = {
  kind?: CartKind | null;
  statuses?: readonly CartStatus[] | null;
  /** Completed on a day of this range. */
  from?: string | null;
  to?: string | null;
  /** The slip's number, exactly. */
  receiptNo?: string | null;
  /** Holding this item (a return found by the product). */
  item?: RecordRef | null;
  customer?: RecordRef | null;
  /** The returns of a sale. */
  returnOfId?: string | null;
  /** Words of the number, the customer's name and the note. */
  search?: string | null;
  offset?: number;
  /** Default 50, at most 500. */
  limit?: number;
};

/** A page of carts. */
type CartPage = { rows: CartSummary[]; total: number };

/** Which payments to list. */
type PaymentQuery = {
  cartId?: string | null;
  from?: string | null;
  to?: string | null;
};

/** Carts: filled, held, completed, voided. */
type CartApi = {
  /** Opens an empty cart. */
  open: (input?: OpenInput) => Cart;
  /**
   * The open cart last worked on (after a power cut, too), or a new one. `isRestored` when it
   * holds lines.
   */
  current: (input?: OpenInput) => { cart: Cart; isRestored: boolean };
  get: (id: string) => Cart | null;
  list: (query?: CartQuery) => CartPage;
  update: (id: string, version: number, patch: CartPatch) => Cart;
  /** Adds a line; the same item at the same price goes on its line unless `isSeparate`. */
  addLine: (cartId: string, input: LineInput) => LineResult;
  updateLine: (lineId: string, version: number, patch: LinePatch) => LineResult;
  removeLine: (lineId: string, version: number) => Cart;
  /** The discount of the whole cart; null takes it off. */
  setDiscount: (
    id: string,
    version: number,
    discount: DiscountInput | null
  ) => Cart;
  hold: (id: string, version: number) => Cart;
  resume: (id: string, version: number) => Cart;
  /** Gives up an open or held cart. */
  cancel: (id: string, version: number) => Cart;
  /** Pays and numbers an open cart; stock, cash and debt move in the same transaction. */
  complete: (id: string, version: number, input: CompleteInput) => SaleResult;
  /** Takes a completed cart back whole, in its own cash session. */
  void: (id: string, version: number, reason: string) => Cart;
};

/** Returns of a sale's lines. */
type ReturnApi = {
  /** What of a sale may still be given back. */
  returnable: (saleId: string) => ReturnableLine[];
  /** What a return would come to; `towards` is the new sale's total in an exchange. */
  preview: (
    input: Pick<ReturnTerms, "saleId" | "lines"> & { towards?: Kurus }
  ) => ReturnPreview;
  create: (input: ReturnInput) => ReturnResult;
};

/** The module's service. */
type PosService = {
  /** The ways to pay this program takes, in order. */
  methods: readonly PaymentMethod[];
  carts: CartApi;
  returns: ReturnApi;
  payments: { list: (query: PaymentQuery) => Payment[] };
};

export type {
  CartApi,
  CartPage,
  CartPatch,
  CartQuery,
  CompleteInput,
  DiscountInput,
  LineInput,
  LinePatch,
  LineResult,
  OpenInput,
  PaymentInput,
  PaymentQuery,
  PosService,
  RefundShare,
  ReturnableLine,
  ReturnApi,
  ReturnInput,
  ReturnLineInput,
  ReturnPreview,
  ReturnResult,
  ReturnTerms,
  SaleResult,
  StaffInput,
};
