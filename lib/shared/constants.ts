import type { CartKind, CartStatus, Direction } from "../types/model";

/** The record types of this package, as other modules name them (`source_type`). */
const POS_RECORD_TYPES = Object.freeze({
  cart: "pos.cart",
  line: "pos.cart_line",
  payment: "pos.payment",
} as const);

/** The kinds of cart. */
const CART_KINDS: readonly CartKind[] = Object.freeze([
  "sale",
  "purchase",
  "return",
]);

/** The statuses of a cart, in the order it passes them. */
const CART_STATUSES: readonly CartStatus[] = Object.freeze([
  "open",
  "held",
  "completed",
  "voided",
  "cancelled",
]);

/** The way the money of each kind of cart goes; its goods go the other way. */
const MONEY_DIRECTION: Readonly<Record<CartKind, Direction>> = Object.freeze({
  sale: 1,
  purchase: -1,
  return: -1,
});

/** The payment row between a return and the sale it goes towards: no money moves. */
const EXCHANGE_METHOD = "exchange";

/** The way change and a refund nothing else can take are given. */
const CASH_METHOD = "cash";

/** One unit of a `Qty4`. */
const ONE_UNIT = 10_000;

/** The bounds of the inputs. */
const POS_LIMITS = Object.freeze({
  /** `Qty4`: 100 000 units. */
  quantity: 1_000_000_000,
  /** `Price4`: 100 000 000 TL. */
  unitPrice: 1_000_000_000_000,
  /** Minor units: 1 000 000 000 TL. */
  amount: 100_000_000_000,
  lines: 500,
  payments: 20,
  name: 200,
  code: 200,
  unit: 20,
  text: 500,
  id: 100,
  /** The characters of a price basis or a payment's detail as JSON. */
  json: 20_000,
} as const);

export {
  CART_KINDS,
  CART_STATUSES,
  CASH_METHOD,
  EXCHANGE_METHOD,
  MONEY_DIRECTION,
  ONE_UNIT,
  POS_LIMITS,
  POS_RECORD_TYPES,
};
