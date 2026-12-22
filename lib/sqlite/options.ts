import type { Kurus } from "@handijitcom/decimal";

import type {
  Cart,
  CartKind,
  CartLine,
  Direction,
  LineAmounts,
  MoneyMove,
  Offer,
  Payment,
  PaymentMethodInput,
  PaymentValue,
  PosTextOverrides,
  RecordRef,
  SpecialBase,
} from "@handijitcom/domain-pos";

/** A line before it is priced: what the `offers` and `specialBase` ports read. */
type DraftLine = Omit<CartLine, keyof LineAmounts | "specialVatBase">;

/** A line with what is left of it after its own discount (and, for a VAT base, its campaigns). */
type NetLine = DraftLine & { net: Kurus };

/** What the `limits` port is asked about; its answer is a warning that wants a reason. */
type LimitSubject =
  /** A line's discount or price was written, or the sale is being completed. */
  | { subject: "line"; cart: Cart; line: CartLine }
  /** The whole cart's discount. */
  | { subject: "cart"; cart: Cart }
  /** A payment of a sale or a purchase, in lira (the credit limit). */
  | {
      subject: "payment";
      cart: Cart;
      payment: PaymentValue;
      amountBase: Kurus;
    };

/** The cash accounts (`@handijitcom/domain-treasury`). */
type MoneyPort = {
  /**
   * The account a payment without one goes to, or null. A foreign note's change is asked for as
   * lira cash going the other way.
   */
  account?: (ask: {
    method: string;
    currency: string;
    direction: Direction;
  }) => RecordRef | null;
  /** Writes a payment's movements. Not called for one that moves no money. */
  post: (entry: {
    cart: Cart;
    payment: Payment;
    moves: readonly MoneyMove[];
  }) => void;
  /** Takes the movements of a payment back: its sale is voided. */
  reverse: (entry: { cart: Cart; payment: Payment; reversal: Payment }) => void;
};

/** The stock (`@handijitcom/domain-stock`) and the single pieces. */
type GoodsPort = {
  /**
   * Moves the lines' goods: out (-1) for a sale, in (1) for a purchase and a return. A piece
   * already sold is refused here, by a throw.
   */
  post: (entry: {
    cart: Cart;
    direction: Direction;
    lines: readonly CartLine[];
  }) => void;
  reverse: (entry: { cart: Cart }) => void;
};

/** The customer accounts (`@handijitcom/domain-party`). */
type CreditPort = {
  /**
   * What a payment on account stands at now: its whole amount when the sale is completed, less
   * after each return, 0 once voided. `date` is the day of what changed it.
   */
  set: (entry: {
    /** The sale or purchase the debt comes from. */
    cart: Cart;
    payment: Payment;
    amount: Kurus;
    date: string;
  }) => void;
  /** What of it is still unpaid; default all of it, as nothing collected later is known. */
  open?: (payment: Payment) => Kurus;
};

/** What the `check` port is told of, its rows written and its goods and money not yet moved. */
type CheckedAction = {
  action: "complete" | "return" | "void";
  cart: Cart;
  payments: readonly Payment[];
};

/** Options of `createPosService`. */
type PosServiceOptions = {
  /** The program's ways to pay over the package's six, by id. */
  methods?: readonly PaymentMethodInput[];
  /** The program's words over `POS_TEXTS`. */
  texts?: PosTextOverrides;
  /**
   * The company's IANA time zone, where "today" is taken; default the file's company record,
   * else `Europe/Istanbul`.
   */
  timeZone?: string;
  /** The number of a completed cart; default one row of six digits for every kind. */
  number?: (entry: { kind: CartKind; day: string }) => string;
  /**
   * The cash session (kasa günü) running now, or null. A sale is voided only in its own; without
   * the port, only on its own day.
   */
  session?: () => string | null;
  /** The campaigns of an open sale, asked at every read. */
  offers?: (sale: {
    day: string;
    customer: RecordRef | null;
    lines: readonly NetLine[];
  }) => readonly Offer[];
  /** The special VAT base of a sale's line, on what it is sold for; null for an ordinary line. */
  specialBase?: (line: NetLine) => SpecialBase | null;
  /** A warning when a limit is passed, which then wants a reason; null when it is not. */
  limits?: (subject: LimitSubject) => string | null;
  /** The program's own condition; a throw refuses the action. */
  check?: (action: CheckedAction) => void;
  money?: MoneyPort;
  goods?: GoodsPort;
  /** Without it the ways to pay on account are not offered. */
  credit?: CreditPort;
};

export type {
  CheckedAction,
  CreditPort,
  DraftLine,
  GoodsPort,
  LimitSubject,
  MoneyPort,
  NetLine,
  PosServiceOptions,
};
