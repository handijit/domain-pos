import { DataError } from "@handijitcom/data";
import type { JsonValue, Row } from "@handijitcom/data";
import {
  createSequences,
  createStore,
  readCompany,
} from "@handijitcom/data/sqlite";
import type {
  DataContext,
  SqlStatement,
  SqlValue,
  Store,
} from "@handijitcom/data/sqlite";
import { instantToZonedTime } from "@handijitcom/date";
import type { Kurus } from "@handijitcom/decimal";

import {
  cartTotals,
  checker,
  mergePosTexts,
  paymentMethods,
  POS_LIMITS,
  posError,
  priceLines,
} from "@handijitcom/domain-pos";
import type {
  Cart,
  CartIssue,
  CartKind,
  CartLine,
  CartStatus,
  CartSummary,
  Direction,
  FieldErrors,
  Payment,
  PaymentMethod,
  PaymentValue,
  PosRefusal,
  PosTexts,
  RecordRef,
  Tender,
} from "@handijitcom/domain-pos";

import type { PosServiceOptions } from "./options";
import {
  toCompletedLine,
  toDraftLine,
  toHead,
  toOffers,
  toPayment,
} from "./rows";
import { POS_TABLES } from "./tables";

/** A payment to write: a tender, or the row of a debt or an exchange. */
type NewPayment = Omit<PaymentValue, "account"> &
  Omit<Tender, "tendered"> & {
    account: RecordRef | null;
    changeAccount: RecordRef | null;
    customer: RecordRef | null;
  };

/** What the parts of the service share. */
type Context = {
  data: DataContext;
  options: PosServiceOptions;
  texts: PosTexts;
  methods: readonly PaymentMethod[];
  isOnAccount: (method: string) => boolean;
  /** The company's today (`YYYY-MM-DD`). */
  today: () => string;
  get: (sql: string, ...params: SqlValue[]) => Row | undefined;
  all: (sql: string, ...params: SqlValue[]) => Row[];
  stores: { cart: Store; line: Store; payment: Store };
  tx: <T>(work: () => T) => T;
  fail: (
    reason: PosRefusal,
    values?: Readonly<Record<string, string | number>>,
    options?: {
      fields?: FieldErrors;
      details?: Readonly<Record<string, JsonValue>>;
    }
  ) => never;
  /** Refuses with `INVALID` when a check found anything. */
  invalid: (errors: FieldErrors) => void;
  /** A cart's row, or `NOT_FOUND`. */
  cartRow: (id: string) => Row;
  /** A cart's row in one of these statuses, or `WRONG_STATUS`. */
  cartIn: (id: string, statuses: readonly CartStatus[]) => Row;
  /** Refuses with data's `VERSION_CONFLICT` when the caller has not seen the row as it is. */
  assertVersion: (row: Row, version: number) => void;
  /** A save's id, checked, and the cart it already wrote. */
  request: (value: unknown) => { requestId: string; before: Row | undefined };
  /** A reason that must be given. */
  reason: (value: unknown) => string;
  lineRows: (cartId: string) => Row[];
  /** A cart with its lines: as written once completed, else priced now. */
  readCart: (row: Row) => Cart;
  summary: (row: Row) => CartSummary;
  paymentsOf: (cartId: string) => Payment[];
  /** Refuses when a limit is passed without a reason. */
  within: (
    subject: Parameters<NonNullable<PosServiceOptions["limits"]>>[0],
    reason: string,
    field: string
  ) => void;
  /** The number, day, instant and session a cart is completed with. */
  completion: (kind: CartKind) => {
    receipt_no: string;
    business_day: string;
    completed_at: string;
    session_ref: string | null;
  };
  /** The account a payment goes to: the one picked, or the program's. */
  accountOf: (
    payment: Pick<PaymentValue, "method" | "currency" | "account">,
    direction: Direction
  ) => RecordRef | null;
  writePayments: (
    cart: Pick<Cart, "id" | "businessDay" | "completedAt">,
    direction: Direction,
    payments: readonly NewPayment[]
  ) => Payment[];
};

/**
 * The shared part of the service over the host's data context: the record stores, the words, the
 * ways to pay, the company's today, and the readers that price a cart.
 */
const createContext = (
  data: DataContext,
  options: PosServiceOptions
): Context => {
  const texts = mergePosTexts(options.texts);
  // Without a customer's account there is nowhere to write a debt.
  const methods = paymentMethods(texts, options.methods).filter(
    (method) => options.credit !== undefined || !method.isOnAccount
  );
  const onAccount = new Set(
    methods.filter((method) => method.isOnAccount).map(({ id }) => id)
  );
  const timeZone =
    options.timeZone ?? readCompany(data)?.time_zone ?? "Europe/Istanbul";
  const sequences = createSequences(data);
  const statements = new Map<string, SqlStatement>();
  const prepare = (sql: string): SqlStatement => {
    let statement = statements.get(sql);
    if (statement === undefined) {
      statement = data.db.prepare(sql);
      statements.set(sql, statement);
    }
    return statement;
  };
  const get: Context["get"] = (sql, ...params) =>
    prepare(sql).get(...params) as Row | undefined;
  const all: Context["all"] = (sql, ...params) =>
    prepare(sql).all(...params) as Row[];
  const stores: Context["stores"] = {
    cart: createStore<Row>(data, POS_TABLES.cart),
    line: createStore<Row>(data, POS_TABLES.line),
    payment: createStore<Row>(data, POS_TABLES.payment),
  };
  const fail: Context["fail"] = (reason, values = {}, failOptions = {}) => {
    throw posError(texts, reason, values, failOptions);
  };
  const today = (): string =>
    instantToZonedTime(Date.parse(data.now()), { timeZone }).date;

  const lineRows: Context["lineRows"] = (cartId) =>
    all(
      `SELECT * FROM pos_cart_line WHERE cart_id = ? AND deleted_at IS NULL ORDER BY seq`,
      cartId
    );

  const priced = (
    row: Row
  ): Pick<Cart, "lines" | "offers" | "totals" | "issues"> => {
    if (row.total !== null) {
      const lines = lineRows(row.id as string).map(toCompletedLine);
      return {
        lines,
        offers: toOffers(row),
        totals: cartTotals(lines),
        issues: [],
      };
    }
    const drafts = lineRows(row.id as string).map(toDraftLine);
    const day = today();
    const isSale = row.kind === "sale";
    const { offers, specialBase } = options;
    const result = priceLines(drafts, {
      date: day,
      cartDiscount: {
        rate: row.discount_rate as Cart["discountRate"],
        amount: row.discount_amount as Kurus,
      },
      ...(isSale && offers !== undefined
        ? {
            offers: (lines) =>
              offers({ day, customer: toHead(row).customer, lines }),
          }
        : {}),
      ...(isSale && specialBase !== undefined ? { specialBase } : {}),
    });
    const lines = drafts.map((draft, n): CartLine => ({
      ...draft,
      ...(result.lines[n] as Omit<(typeof result.lines)[number], "id">),
      id: draft.id,
    }));
    return {
      lines,
      offers: result.offers,
      totals: cartTotals(lines),
      issues: result.issues.map(({ code, line, message }): CartIssue => ({
        code,
        lineId: line === null ? null : (lines[line] as CartLine).id,
        message,
      })),
    };
  };

  const required = (field: string, value: unknown, max: number): string => {
    const check = checker(texts);
    const text = check.text(field, value, max, true);
    if (Object.keys(check.errors).length > 0)
      fail("invalid", {}, { fields: check.errors });
    return text;
  };

  const cartRow: Context["cartRow"] = (id) =>
    stores.cart.get(id) ??
    fail(
      "notFound",
      { record: texts.records.cart },
      { details: { record: "cart" } }
    );

  return {
    data,
    options,
    texts,
    methods,
    isOnAccount: (method) => onAccount.has(method),
    today,
    get,
    all,
    stores,
    tx: (work) => data.transaction(work),
    fail,
    invalid: (errors) => {
      if (Object.keys(errors).length > 0)
        fail("invalid", {}, { fields: errors });
    },
    cartRow,
    cartIn: (id, statuses) => {
      const row = cartRow(id);
      const status = row.status as CartStatus;
      return statuses.includes(status)
        ? row
        : fail(
            "cartStatus",
            { status: texts.statuses[status] },
            { details: { status } }
          );
    },
    assertVersion: (row, version) => {
      if (row.version !== version)
        throw new DataError(data.texts.versionConflict, "VERSION_CONFLICT", {
          details: { currentVersion: row.version as number },
        });
    },
    request: (value) => {
      const requestId = required("requestId", value, POS_LIMITS.id);
      return {
        requestId,
        before: get(
          `SELECT * FROM pos_cart WHERE request_id = ? AND deleted_at IS NULL`,
          requestId
        ),
      };
    },
    reason: (value) => required("reason", value, POS_LIMITS.text),
    lineRows,
    readCart: (row) => {
      const { lines, offers, totals, issues } = priced(row);
      return {
        ...toHead(row),
        discountRate: row.discount_rate as Cart["discountRate"],
        discountAmount: row.discount_amount as Kurus,
        discountReason: row.discount_reason as string,
        offers,
        totals,
        issues,
        lines,
        total: totals.total,
        lineCount: lines.length,
      };
    },
    summary: (row) => {
      if (row.total === null) {
        const { lines, totals } = priced(row);
        return {
          ...toHead(row),
          total: totals.total,
          lineCount: lines.length,
        };
      }
      const { count } = get(
        `SELECT COUNT(*) AS count FROM pos_cart_line WHERE cart_id = ?`,
        row.id as string
      ) as { count: number };
      return { ...toHead(row), total: row.total as Kurus, lineCount: count };
    },
    paymentsOf: (cartId) =>
      all(
        `SELECT * FROM pos_payment WHERE cart_id = ? ORDER BY seq`,
        cartId
      ).map(toPayment),
    within: (subject, reason, field) => {
      const warning = options.limits?.(subject) ?? null;
      if (warning !== null && reason === "")
        fail(
          "reasonRequired",
          { warning },
          {
            fields: { [field]: warning },
            details: {
              warning,
              subject: subject.subject,
              lineId: subject.subject === "line" ? subject.line.id : null,
            },
          }
        );
    },
    completion: (kind) => {
      const day = today();
      return {
        receipt_no:
          options.number?.({ kind, day }) ??
          sequences.next("pos.receipt", { width: 6 }).text,
        business_day: day,
        completed_at: data.now(),
        session_ref: options.session?.() ?? null,
      };
    },
    accountOf: ({ method, currency, account }, direction) =>
      account ??
      options.money?.account?.({ method, currency, direction }) ??
      null,
    writePayments: (cart, direction, payments) =>
      payments.map((payment, n) =>
        toPayment(
          stores.payment.insert({
            cart_id: cart.id,
            seq: n + 1,
            method: payment.method,
            direction,
            currency: payment.currency,
            rate: payment.rate,
            amount: payment.amount,
            change_amount: payment.change,
            amount_base: payment.amountBase,
            account_type: payment.account?.type ?? null,
            account_id: payment.account?.id ?? null,
            change_account_type: payment.changeAccount?.type ?? null,
            change_account_id: payment.changeAccount?.id ?? null,
            customer_type: payment.customer?.type ?? null,
            customer_id: payment.customer?.id ?? null,
            due_on: payment.dueOn,
            reason: payment.reason,
            detail: payment.detail,
            business_day: cart.businessDay,
            occurred_at: cart.completedAt,
            reverses_id: null,
            reversed_by: null,
          })
        )
      ),
  };
};

export { createContext };
export type { Context, NewPayment };
