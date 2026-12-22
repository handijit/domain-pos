import { isCalendarDate } from "@handijitcom/data";
import { BASE_CURRENCY } from "@handijitcom/decimal";
import type { Kurus, Pct2, Price4, Qty4, Rate6 } from "@handijitcom/decimal";
import { getCurrency } from "@handijitcom/tr-codes";

import type { JsonObject, PaymentMethod, RecordRef } from "../types/model";
import { ONE_UNIT, POS_LIMITS } from "./constants";
import type { FieldErrors } from "./errors";
import { fillText } from "./texts";
import type { PosTexts } from "./texts";

// The checks of every input, as a form shows them: each field's first problem in the form's words.
// A wrong type (a number where text goes, a missing object) is a field error too, never a crash:
// the inputs arrive from a screen through the data process's bridge.

/** A record type: `<package short name>.<entity>` (ORTAK §2). */
const TYPE_PATTERN = /^[a-z][a-z0-9]*\.[a-z][a-z0-9_]*$/;
const MAX_RATE6 = 1_000_000_000_000;

/** A checked input: the clean values and the field errors (values count only without errors). */
type Checked<T> = { value: T; errors: FieldErrors };

type Fields = Readonly<Record<string, unknown>>;

/** The fields of an input that may not be an object at all. */
const fieldsOf = (input: unknown): Fields =>
  typeof input === "object" && input !== null && !Array.isArray(input)
    ? (input as Fields)
    : {};

/** The checks of one input: each reads a field, notes its first problem and answers it clean. */
type Checker = {
  errors: FieldErrors;
  note: (field: string, message: string) => void;
  text: (
    field: string,
    value: unknown,
    max: number,
    isRequired?: boolean
  ) => string;
  whole: <T extends number>(
    field: string,
    value: unknown,
    min: number,
    max: number
  ) => T;
  ref: (field: string, value: unknown) => RecordRef | null;
  json: (field: string, value: unknown) => JsonObject | null;
  date: (field: string, value: unknown) => string | null;
};

/** The checks of one input; every field's name starts with `prefix`. */
const checker = (
  texts: PosTexts,
  errors: FieldErrors = {},
  prefix = ""
): Checker => {
  const words = texts.fields;
  const note = (field: string, message: string): void => {
    errors[`${prefix}${field}`] ??= message;
  };
  const text = (
    field: string,
    value: unknown,
    max: number,
    isRequired = false
  ): string => {
    if (value === undefined || value === null || typeof value === "string") {
      const clean = (value ?? "").trim();
      if (clean === "" && isRequired) note(field, words.required);
      if (clean.length > max) note(field, fillText(words.tooLong, { max }));
      return clean;
    }
    note(field, words.invalidValue);
    return "";
  };
  const whole = <T extends number>(
    field: string,
    value: unknown,
    min: number,
    max: number
  ): T => {
    if (Number.isSafeInteger(value) && (value as number) >= min)
      if ((value as number) <= max) return value as T;
    note(field, fillText(words.wholeNumber, { min, max }));
    return min as T;
  };
  const ref = (field: string, value: unknown): RecordRef | null => {
    if (value === undefined || value === null) return null;
    const { type, id } = fieldsOf(value);
    if (
      typeof type === "string" &&
      TYPE_PATTERN.test(type) &&
      typeof id === "string" &&
      id !== "" &&
      id.length <= POS_LIMITS.id
    )
      return { type, id };
    note(field, words.invalidRef);
    return null;
  };
  const json = (field: string, value: unknown): JsonObject | null => {
    if (value === undefined || value === null) return null;
    if (
      typeof value === "object" &&
      !Array.isArray(value) &&
      JSON.stringify(value).length <= POS_LIMITS.json
    )
      return value as JsonObject;
    note(field, words.invalidValue);
    return null;
  };
  const date = (field: string, value: unknown): string | null => {
    if (value === undefined || value === null) return null;
    if (isCalendarDate(value)) return value;
    note(field, words.invalidDate);
    return null;
  };
  return { errors, note, text, whole, ref, json, date };
};

/** A discount as checked: none is a zero rate and amount. */
type DiscountValue = {
  discountRate: Pct2;
  discountAmount: Kurus;
  reason: string;
};

const checkDiscount = (input: unknown, check: Checker): DiscountValue => {
  const { rate, amount, reason } = fieldsOf(input);
  return {
    discountRate: check.whole("rate", rate ?? 0, 0, 10_000),
    discountAmount: check.whole("amount", amount ?? 0, 0, POS_LIMITS.amount),
    reason: check.text("reason", reason, POS_LIMITS.text),
  };
};

/** Checks a discount; null or left out is none. */
const validateDiscount = (
  input: unknown,
  texts: PosTexts
): Checked<DiscountValue> => {
  const check = checker(texts);
  const value = checkDiscount(input, check);
  return { value, errors: check.errors };
};

/** A cart's head as checked; a field left out is left out. */
type HeadValue = {
  staff_id?: string | null;
  staff_name?: string;
  customer_type?: string | null;
  customer_id?: string | null;
  customer_name?: string;
  note?: string;
};

/** Checks what is written on a cart's head: only the fields given. */
const validateHead = (input: unknown, texts: PosTexts): Checked<HeadValue> => {
  const fields = fieldsOf(input);
  const check = checker(texts);
  const value: HeadValue = {};
  if (fields.staff !== undefined) {
    const staff = fields.staff === null ? null : fieldsOf(fields.staff);
    value.staff_id =
      staff === null
        ? null
        : check.text("staff", staff.id, POS_LIMITS.id, true);
    value.staff_name = check.text("staff", staff?.name, POS_LIMITS.name);
  }
  if (fields.customer !== undefined) {
    const customer = check.ref("customer", fields.customer);
    value.customer_type = customer?.type ?? null;
    value.customer_id = customer?.id ?? null;
    // Another customer's name never stays beside a new one.
    value.customer_name = "";
  }
  if (fields.customerName !== undefined)
    value.customer_name = check.text(
      "customerName",
      fields.customerName,
      POS_LIMITS.name
    );
  if (fields.note !== undefined)
    value.note = check.text("note", fields.note, POS_LIMITS.text);
  return { value, errors: check.errors };
};

/** A line as checked. */
type LineValue = DiscountValue & {
  item: RecordRef | null;
  code: string | null;
  name: string;
  quantity: Qty4;
  unit: string;
  unitDecimals: number;
  unitPrice: Price4;
  fixedAmount: Kurus | null;
  vatRate: Pct2;
  exemptionCode: string | null;
  unitRef: RecordRef | null;
  priceBasis: JsonObject | null;
  isSeparate: boolean;
};

/** Checks a line to add. */
const validateLine = (input: unknown, texts: PosTexts): Checked<LineValue> => {
  const fields = fieldsOf(input);
  const check = checker(texts);
  const discount = checkDiscount(
    fields.discount,
    checker(texts, check.errors, "discount.")
  );
  const code = check.text("code", fields.code, POS_LIMITS.code);
  const exemption = check.text("exemptionCode", fields.exemptionCode, 10);
  const value: LineValue = {
    ...discount,
    item: check.ref("item", fields.item),
    code: code === "" ? null : code,
    name: check.text("name", fields.name, POS_LIMITS.name, true),
    quantity: check.whole(
      "quantity",
      fields.quantity ?? ONE_UNIT,
      1,
      POS_LIMITS.quantity
    ),
    unit: check.text("unit", fields.unit, POS_LIMITS.unit),
    unitDecimals: check.whole("unitDecimals", fields.unitDecimals ?? 0, 0, 4),
    unitPrice: check.whole(
      "unitPrice",
      fields.unitPrice,
      0,
      POS_LIMITS.unitPrice
    ),
    fixedAmount:
      fields.fixedAmount === undefined || fields.fixedAmount === null
        ? null
        : check.whole("fixedAmount", fields.fixedAmount, 0, POS_LIMITS.amount),
    vatRate: check.whole("vatRate", fields.vatRate, 0, 10_000),
    exemptionCode: exemption === "" ? null : exemption,
    unitRef: check.ref("unitRef", fields.unitRef),
    priceBasis: check.json("priceBasis", fields.priceBasis),
    isSeparate: fields.isSeparate === true,
  };
  if (value.unitRef !== null && value.quantity !== ONE_UNIT)
    check.note("quantity", texts.fields.oneUnit);
  return { value, errors: check.errors };
};

/** The columns a line's change writes; a field left out is left out. */
type LinePatchValue = {
  quantity?: Qty4;
  unit_price?: Price4;
  price_basis?: JsonObject | null;
  discount_rate?: Pct2;
  discount_amount?: Kurus;
  reason?: string;
};

/** Checks a line's change: only the fields given. */
const validateLinePatch = (
  input: unknown,
  texts: PosTexts
): Checked<LinePatchValue> => {
  const fields = fieldsOf(input);
  const check = checker(texts);
  const value: LinePatchValue = {};
  if (fields.quantity !== undefined)
    value.quantity = check.whole(
      "quantity",
      fields.quantity,
      1,
      POS_LIMITS.quantity
    );
  if (fields.unitPrice !== undefined)
    value.unit_price = check.whole(
      "unitPrice",
      fields.unitPrice,
      0,
      POS_LIMITS.unitPrice
    );
  if (fields.priceBasis !== undefined)
    value.price_basis = check.json("priceBasis", fields.priceBasis);
  if (fields.reason !== undefined)
    value.reason = check.text("reason", fields.reason, POS_LIMITS.text);
  if (fields.discount !== undefined) {
    const discount = checkDiscount(
      fields.discount,
      checker(texts, check.errors, "discount.")
    );
    value.discount_rate = discount.discountRate;
    value.discount_amount = discount.discountAmount;
    value.reason ??= discount.reason;
  }
  return { value, errors: check.errors };
};

/** A payment as checked. */
type PaymentValue = {
  method: string;
  amount: Kurus;
  currency: string;
  rate: Rate6 | null;
  account: RecordRef | null;
  dueOn: string | null;
  reason: string;
  detail: JsonObject | null;
};

/** Checks a list of payments against the ways to pay; none is allowed. */
const validatePayments = (
  input: unknown,
  methods: readonly PaymentMethod[],
  texts: PosTexts,
  field = "payments"
): Checked<PaymentValue[]> => {
  const errors: FieldErrors = {};
  const words = texts.fields;
  if (!Array.isArray(input) || input.length > POS_LIMITS.payments) {
    errors[field] = fillText(words.list, { max: POS_LIMITS.payments });
    return { value: [], errors };
  }
  const value = Array.from(input as unknown[], (row, n): PaymentValue => {
    const fields = fieldsOf(row);
    const check = checker(texts, errors, `${field}.${String(n)}.`);
    const method = methods.find(({ id }) => id === fields.method);
    if (method === undefined) check.note("method", words.invalidMethod);
    const currency = fields.currency ?? BASE_CURRENCY;
    const known = typeof currency === "string" ? getCurrency(currency) : null;
    if (known === null || known.minorUnit === null)
      check.note("currency", words.invalidCurrency);
    const isLira = currency === BASE_CURRENCY;
    if (method?.isOnAccount === true && !isLira)
      check.note("currency", words.onAccountLira);
    if (!isLira && (fields.rate === undefined || fields.rate === null))
      check.note("rate", words.rateRequired);
    return {
      method: String(fields.method),
      amount: check.whole("amount", fields.amount, 1, POS_LIMITS.amount),
      currency: known?.code ?? BASE_CURRENCY,
      rate: isLira ? null : check.whole("rate", fields.rate, 1, MAX_RATE6),
      account: check.ref("account", fields.account),
      dueOn: check.date("dueOn", fields.dueOn),
      reason: check.text("reason", fields.reason, POS_LIMITS.text),
      detail: check.json("detail", fields.detail),
    };
  });
  return { value, errors };
};

/** What a return names, as checked. */
type ReturnTermsValue = {
  saleId: string;
  lines: { lineId: string; quantity: Qty4 }[];
  reason: string;
};

/** Checks what is given back; the reason only when it is asked for (a preview has none). */
const validateReturnTerms = (
  input: unknown,
  texts: PosTexts,
  { hasReason = true, prefix = "" } = {}
): Checked<ReturnTermsValue> => {
  const fields = fieldsOf(input);
  const check = checker(texts, {}, prefix);
  const rows = Array.isArray(fields.lines) ? (fields.lines as unknown[]) : [];
  if (rows.length === 0 || rows.length > POS_LIMITS.lines)
    check.note("lines", fillText(texts.fields.list, { max: POS_LIMITS.lines }));
  const seen = new Set<string>();
  const value: ReturnTermsValue = {
    saleId: check.text("saleId", fields.saleId, POS_LIMITS.id, true),
    lines: rows.map((row, n) => {
      const { lineId, quantity } = fieldsOf(row);
      const at = `lines.${String(n)}`;
      const id = check.text(`${at}.lineId`, lineId, POS_LIMITS.id, true);
      if (seen.has(id)) check.note(`${at}.lineId`, texts.fields.duplicate);
      seen.add(id);
      return {
        lineId: id,
        quantity: check.whole(
          `${at}.quantity`,
          quantity,
          1,
          POS_LIMITS.quantity
        ),
      };
    }),
    reason: hasReason
      ? check.text("reason", fields.reason, POS_LIMITS.text, true)
      : "",
  };
  return { value, errors: check.errors };
};

export {
  checker,
  fieldsOf,
  validateDiscount,
  validateHead,
  validateLine,
  validateLinePatch,
  validatePayments,
  validateReturnTerms,
};
export type {
  Checked,
  Checker,
  DiscountValue,
  HeadValue,
  LinePatchValue,
  LineValue,
  PaymentValue,
  ReturnTermsValue,
};
