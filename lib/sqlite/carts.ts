import { isCalendarDate, searchWords } from "@handijitcom/data";
import type { Row } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";
import type { Kurus, Qty4 } from "@handijitcom/decimal";

import {
  grossOf,
  POS_LIMITS,
  validateDiscount,
  validateHead,
  validateLine,
  validateLinePatch,
} from "@handijitcom/domain-pos";
import type {
  Cart,
  CartApi,
  CartLine,
  CartQuery,
  LineResult,
  LineValue,
  OpenInput,
} from "@handijitcom/domain-pos";

import type { Context } from "./context";

/** Filling, holding and finding carts. */
const createCarts = (context: Context): Omit<CartApi, "complete" | "void"> => {
  const { texts, fail, stores } = context;

  const open = (input: OpenInput = {}): Cart => {
    const { value, errors } = validateHead(input, texts);
    if (input.kind !== undefined && !["sale", "purchase"].includes(input.kind))
      errors.kind = texts.fields.invalidValue;
    context.invalid(errors);
    return context.readCart(
      stores.cart.insert({
        kind: input.kind ?? "sale",
        status: "open",
        staff_name: "",
        customer_name: "",
        note: "",
        revision: 0,
        discount_rate: 0,
        discount_amount: 0,
        discount_reason: "",
        offers: [],
        void_reason: "",
        return_reason: "",
        ...value,
      })
    );
  };

  /** Moves the cart's version with its lines': a screen that has not seen a line cannot pay it. */
  const touch = (cart: Row): Row =>
    stores.cart.update(cart.id as string, cart.version as number, {
      revision: (cart.revision as number) + 1,
    });

  /** The cart after a line was written, and the line; a passed limit undoes the write. */
  const written = (cartRow: Row, lineId: string): LineResult => {
    const cart = context.readCart(touch(cartRow));
    const line = cart.lines.find(({ id }) => id === lineId) as CartLine;
    context.within({ subject: "line", cart, line }, line.reason, "reason");
    return { cart, line };
  };

  /** Refuses an amount no slip could hold. */
  const checkAmount = (
    line: Pick<CartLine, "quantity" | "unitPrice" | "fixedAmount">
  ): void => {
    if (grossOf(line) > POS_LIMITS.amount)
      context.invalid({ quantity: texts.fields.amountTooLarge });
  };

  /** The line more of the same item goes on: same price, rate and basis, nothing of its own. */
  const sameLine = (
    lines: readonly Row[],
    value: LineValue
  ): Row | undefined =>
    value.isSeparate ||
    value.item === null ||
    value.unitRef !== null ||
    value.fixedAmount !== null ||
    value.discountRate > 0 ||
    value.discountAmount > 0 ||
    value.reason !== ""
      ? undefined
      : lines.find(
          (row) =>
            row.item_id === value.item?.id &&
            row.item_type === value.item?.type &&
            row.name === value.name &&
            row.unit === value.unit &&
            row.unit_price === value.unitPrice &&
            row.list_price === value.unitPrice &&
            row.vat_rate === value.vatRate &&
            row.exemption_code === value.exemptionCode &&
            row.unit_ref_id === null &&
            row.fixed_amount === null &&
            row.discount_rate === 0 &&
            row.discount_amount === 0 &&
            row.reason === "" &&
            row.price_basis ===
              (value.priceBasis === null
                ? null
                : JSON.stringify(value.priceBasis)) &&
            (row.quantity as number) + value.quantity <= POS_LIMITS.quantity
        );

  const addLine: CartApi["addLine"] = (cartId, input) =>
    context.tx(() => {
      const cart = context.cartIn(cartId, ["open"]);
      const { value, errors } = validateLine(input, texts);
      context.invalid(errors);
      const lines = context.lineRows(cartId);
      const { unitRef } = value;
      if (
        unitRef !== null &&
        lines.some(
          (row) =>
            row.unit_ref_id === unitRef.id && row.unit_ref_type === unitRef.type
        )
      )
        fail(
          "unitTwice",
          { name: value.name },
          { details: { unitId: unitRef.id } }
        );
      const same = sameLine(lines, value);
      if (same !== undefined) {
        const quantity = ((same.quantity as number) + value.quantity) as Qty4;
        checkAmount({ ...value, quantity });
        stores.line.update(same.id as string, same.version as number, {
          quantity,
        });
        return written(cart, same.id as string);
      }
      if (lines.length >= POS_LIMITS.lines)
        fail("tooManyLines", { max: POS_LIMITS.lines });
      checkAmount(value);
      const { last } = context.get(
        `SELECT COALESCE(MAX(seq), 0) AS last FROM pos_cart_line WHERE cart_id = ?`,
        cartId
      ) as { last: number };
      const row = stores.line.insert({
        cart_id: cartId,
        seq: last + 1,
        item_type: value.item?.type ?? null,
        item_id: value.item?.id ?? null,
        code: value.code,
        name: value.name,
        quantity: value.quantity,
        unit: value.unit,
        unit_decimals: value.unitDecimals,
        unit_price: value.unitPrice,
        list_price: value.unitPrice,
        fixed_amount: value.fixedAmount,
        vat_rate: value.vatRate,
        exemption_code: value.exemptionCode,
        unit_ref_type: unitRef?.type ?? null,
        unit_ref_id: unitRef?.id ?? null,
        price_basis: value.priceBasis,
        discount_rate: value.discountRate,
        discount_amount: value.discountAmount,
        reason: value.reason,
      });
      return written(cart, row.id as string);
    });

  /** A line of an open cart, and the cart. */
  const openLine = (lineId: string): { line: Row; cart: Row } => {
    const line =
      stores.line.get(lineId) ??
      fail(
        "notFound",
        { record: texts.records.line },
        { details: { record: "line" } }
      );
    return { line, cart: context.cartIn(line.cart_id as string, ["open"]) };
  };

  const updateLine: CartApi["updateLine"] = (lineId, version, patch) =>
    context.tx(() => {
      const { line, cart } = openLine(lineId);
      const { value, errors } = validateLinePatch(patch, texts);
      if (
        line.unit_ref_id !== null &&
        value.quantity !== undefined &&
        value.quantity !== line.quantity
      )
        errors.quantity ??= texts.fields.oneUnit;
      context.invalid(errors);
      const isRemeasured = [
        [value.quantity, line.quantity],
        [value.unit_price, line.unit_price],
      ].some(([after, before]) => after !== undefined && after !== before);
      if (line.fixed_amount !== null && isRemeasured)
        fail("fixedQuantity", { name: line.name as string });
      checkAmount({
        quantity: value.quantity ?? (line.quantity as Qty4),
        unitPrice:
          value.unit_price ?? (line.unit_price as CartLine["unitPrice"]),
        fixedAmount: line.fixed_amount as Kurus | null,
      });
      stores.line.update(lineId, version, value);
      return written(cart, lineId);
    });

  const move = (
    id: string,
    version: number,
    from: readonly ("open" | "held")[],
    patch: Readonly<Record<string, unknown>>
  ): Cart =>
    context.tx(() => {
      context.cartIn(id, from);
      return context.readCart(stores.cart.update(id, version, patch));
    });

  const list = (query: CartQuery): ReturnType<CartApi["list"]> => {
    const where = ["deleted_at IS NULL"];
    const params: SqlValue[] = [];
    const add = (sql: string, ...values: SqlValue[]): void => {
      where.push(sql);
      params.push(...values);
    };
    const { kind, statuses, item, customer, returnOfId, receiptNo } = query;
    if (kind) add("kind = ?", kind);
    if (statuses)
      add(`status IN (${statuses.map(() => "?").join(", ")})`, ...statuses);
    for (const [field, sql] of [
      ["from", "business_day >= ?"],
      ["to", "business_day <= ?"],
    ] as const) {
      const day = query[field] ?? null;
      if (day === null) continue;
      if (!isCalendarDate(day))
        context.invalid({ [field]: texts.fields.invalidDate });
      add(sql, day);
    }
    if (receiptNo) add("receipt_no = ?", receiptNo);
    if (customer)
      add("customer_id = ? AND customer_type = ?", customer.id, customer.type);
    if (returnOfId) add("return_of_id = ?", returnOfId);
    if (item)
      add(
        `id IN (SELECT cart_id FROM pos_cart_line
           WHERE item_id = ? AND item_type = ? AND deleted_at IS NULL)`,
        item.id,
        item.type
      );
    for (const word of searchWords(query.search ?? ""))
      add("search LIKE ?", `%${word}%`);
    const condition = where.join(" AND ");
    const { total } = context.get(
      `SELECT COUNT(*) AS total FROM pos_cart WHERE ${condition}`,
      ...params
    ) as { total: number };
    const rows = context.all(
      `SELECT * FROM pos_cart WHERE ${condition}
        ORDER BY COALESCE(completed_at, created_at) DESC, id DESC LIMIT ? OFFSET ?`,
      ...params,
      Math.max(1, Math.min(500, query.limit ?? 50)),
      Math.max(0, query.offset ?? 0)
    );
    return { rows: rows.map(context.summary), total };
  };

  return {
    open,
    current: (input = {}) =>
      context.tx(() => {
        const row = context.get(
          `SELECT * FROM pos_cart
            WHERE status = 'open' AND kind = ? AND deleted_at IS NULL
            ORDER BY updated_at DESC, id DESC LIMIT 1`,
          input.kind ?? "sale"
        );
        const cart = row === undefined ? open(input) : context.readCart(row);
        return { cart, isRestored: cart.lines.length > 0 };
      }),
    get: (id) => {
      const row = stores.cart.get(id);
      return row === undefined ? null : context.readCart(row);
    },
    list: (query = {}) => list(query),
    update: (id, version, patch) =>
      context.tx(() => {
        context.cartIn(id, ["open", "held"]);
        const { value, errors } = validateHead(patch, texts);
        context.invalid(errors);
        return context.readCart(stores.cart.update(id, version, value));
      }),
    addLine,
    updateLine,
    removeLine: (lineId, version) =>
      context.tx(() => {
        const { cart } = openLine(lineId);
        stores.line.remove(lineId, version);
        return context.readCart(touch(cart));
      }),
    setDiscount: (id, version, discount) =>
      context.tx(() => {
        context.cartIn(id, ["open"]);
        const { value, errors } = validateDiscount(discount, texts);
        context.invalid(errors);
        const cart = context.readCart(
          stores.cart.update(id, version, {
            discount_rate: value.discountRate,
            discount_amount: value.discountAmount,
            discount_reason: value.reason,
          })
        );
        if (cart.discountRate > 0 || cart.discountAmount > 0)
          context.within({ subject: "cart", cart }, value.reason, "reason");
        return cart;
      }),
    hold: (id, version) =>
      context.tx(() => {
        context.cartIn(id, ["open"]);
        if (context.lineRows(id).length === 0) fail("cartEmpty");
        return move(id, version, ["open"], {
          status: "held",
          held_at: context.data.now(),
        });
      }),
    resume: (id, version) =>
      move(id, version, ["held"], { status: "open", held_at: null }),
    cancel: (id, version) =>
      move(id, version, ["open", "held"], {
        status: "cancelled",
        held_at: null,
      }),
  };
};

export { createCarts };
