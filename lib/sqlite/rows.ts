import type { Row } from "@handijitcom/data";
import type { Kurus } from "@handijitcom/decimal";

import type {
  AppliedOffer,
  CartId,
  CartKind,
  CartLine,
  CartStatus,
  CartSummary,
  Direction,
  JsonObject,
  LineAmounts,
  LineId,
  Payment,
  PaymentId,
  RecordRef,
} from "@handijitcom/domain-pos";

import type { DraftLine } from "./options";

// Rows as the module's records: snake_case columns to camelCase fields, JSON text parsed, a
// reference's two columns as one.

const refOf = (row: Row, role: string): RecordRef | null =>
  row[`${role}_id`] === null
    ? null
    : { type: row[`${role}_type`] as string, id: row[`${role}_id`] as string };

const jsonOf = <T>(value: unknown): T | null =>
  value === null ? null : (JSON.parse(value as string) as T);

const meta = (row: Row) => ({
  version: row.version as number,
  createdAt: row.created_at as string,
  updatedAt: row.updated_at as string,
});

/** A cart's head; its total and line count are the caller's. */
const toHead = (row: Row): Omit<CartSummary, "total" | "lineCount"> => ({
  id: row.id as CartId,
  ...meta(row),
  kind: row.kind as CartKind,
  status: row.status as CartStatus,
  staffId: row.staff_id as string | null,
  staffName: row.staff_name as string,
  customer: refOf(row, "customer"),
  customerName: row.customer_name as string,
  note: row.note as string,
  heldAt: row.held_at as string | null,
  completedAt: row.completed_at as string | null,
  businessDay: row.business_day as string | null,
  receiptNo: row.receipt_no as string | null,
  sessionRef: row.session_ref as string | null,
  voidedAt: row.voided_at as string | null,
  voidReason: row.void_reason as string,
  returnOfId: row.return_of_id as CartId | null,
  returnReason: row.return_reason as string,
  exchangeSaleId: row.exchange_sale_id as CartId | null,
});

const toOffers = (row: Row): AppliedOffer[] =>
  jsonOf<AppliedOffer[]>(row.offers) as AppliedOffer[];

const toDraftLine = (row: Row): DraftLine => ({
  id: row.id as LineId,
  ...meta(row),
  cartId: row.cart_id as CartId,
  item: refOf(row, "item"),
  code: row.code as string | null,
  name: row.name as string,
  quantity: row.quantity as DraftLine["quantity"],
  unit: row.unit as string,
  unitDecimals: row.unit_decimals as number,
  unitPrice: row.unit_price as DraftLine["unitPrice"],
  listPrice: row.list_price as DraftLine["listPrice"],
  fixedAmount: row.fixed_amount as Kurus | null,
  vatRate: row.vat_rate as DraftLine["vatRate"],
  exemptionCode: row.exemption_code as string | null,
  unitRef: refOf(row, "unit_ref"),
  priceBasis: jsonOf<JsonObject>(row.price_basis),
  discountRate: row.discount_rate as DraftLine["discountRate"],
  discountAmount: row.discount_amount as Kurus,
  reason: row.reason as string,
  returnOfLineId: row.return_of_line_id as LineId | null,
});

const toAmounts = (row: Row): LineAmounts => ({
  gross: row.gross as Kurus,
  lineDiscount: row.line_discount as Kurus,
  offerDiscount: row.offer_discount as Kurus,
  cartDiscount: row.cart_discount as Kurus,
  total: row.total as Kurus,
  vat: row.vat as Kurus,
  vatBase: row.vat_base as Kurus,
});

/** The columns a line's money is kept in. */
const amountColumns = (amounts: LineAmounts): Record<string, Kurus> => ({
  gross: amounts.gross,
  line_discount: amounts.lineDiscount,
  offer_discount: amounts.offerDiscount,
  cart_discount: amounts.cartDiscount,
  total: amounts.total,
  vat: amounts.vat,
  vat_base: amounts.vatBase,
});

/** A line of a completed cart, its money as it was written. */
const toCompletedLine = (row: Row): CartLine => ({
  ...toDraftLine(row),
  ...toAmounts(row),
  specialVatBase: row.special_vat_base as Kurus | null,
});

const toPayment = (row: Row): Payment => ({
  id: row.id as PaymentId,
  ...meta(row),
  cartId: row.cart_id as CartId,
  method: row.method as string,
  direction: row.direction as Direction,
  currency: row.currency as string,
  rate: row.rate as Payment["rate"],
  amount: row.amount as Kurus,
  change: row.change_amount as Kurus,
  amountBase: row.amount_base as Kurus,
  account: refOf(row, "account"),
  changeAccount: refOf(row, "change_account"),
  customer: refOf(row, "customer"),
  dueOn: row.due_on as string | null,
  reason: row.reason as string,
  detail: jsonOf<JsonObject>(row.detail),
  businessDay: row.business_day as string,
  occurredAt: row.occurred_at as string,
  reversesId: row.reverses_id as PaymentId | null,
  reversedBy: row.reversed_by as PaymentId | null,
});

export {
  amountColumns,
  toCompletedLine,
  toDraftLine,
  toHead,
  toOffers,
  toPayment,
};
