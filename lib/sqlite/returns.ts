import type { Row } from "@handijitcom/data";
import {
  BASE_CURRENCY,
  lineAmount,
  sum,
  toDecimalText,
} from "@handijitcom/decimal";
import type { Kurus, Qty4 } from "@handijitcom/decimal";
import { formatMoney } from "@handijitcom/tr";

import {
  EXCHANGE_METHOD,
  paymentsLeft,
  refundPlan,
  returnShare,
  settlePayments,
  validateHead,
  validatePayments,
  validateReturnTerms,
} from "@handijitcom/domain-pos";
import type {
  CartLine,
  LineAmounts,
  Measured,
  Payment,
  PaymentValue,
  ReturnableLine,
  ReturnApi,
  ReturnPreview,
  ReturnResult,
  ReturnTermsValue,
} from "@handijitcom/domain-pos";

import type { Context, NewPayment } from "./context";
import { amountColumns } from "./rows";
import { internalPayment } from "./settle";
import type { Settler } from "./settle";

/** What writes a return: a request, and in an exchange the sale its worth goes towards. */
type ReturnWrite = {
  terms: unknown;
  /** The fields' prefix in a refusal. */
  prefix: string;
  requestId: string | null;
  staff: { staff_id: string | null; staff_name: string };
  exchangeSaleId: string | null;
  towards: Kurus;
};

type Returns = {
  api: ReturnApi;
  /** Writes a return in the caller's transaction and answers it with what went to the exchange. */
  write: (input: ReturnWrite) => { result: ReturnResult; exchange: Kurus };
  /** The live returns of a sale. */
  liveOf: (saleId: string) => Row[];
};

const NOTHING: Measured = Object.freeze({
  quantity: 0 as Qty4,
  gross: 0 as Kurus,
  lineDiscount: 0 as Kurus,
  offerDiscount: 0 as Kurus,
  cartDiscount: 0 as Kurus,
  total: 0 as Kurus,
  vat: 0 as Kurus,
  vatBase: 0 as Kurus,
});

/** What a preview says, and what writing it needs beside. */
type Computed = {
  preview: ReturnPreview;
  sale: Row;
  lines: { sold: CartLine; quantity: Qty4; amounts: LineAmounts }[];
  debt: Payment | undefined;
  /** What each way to pay still holds of the sale. */
  leftBy: Map<string, number>;
};

const createReturns = (context: Context, settler: Settler): Returns => {
  const { texts, fail, methods, isOnAccount, stores } = context;
  // A refund never goes on an account: the open debt was taken off already.
  const refundMethods = methods.filter((method) => !method.isOnAccount);

  const liveOf: Returns["liveOf"] = (saleId) =>
    context.all(
      `SELECT * FROM pos_cart WHERE return_of_id = ? AND status = 'completed' ORDER BY created_at, id`,
      saleId
    );

  const saleRow = (id: string): Row => {
    const row = context.cartRow(id);
    return row.kind === "sale" && row.status === "completed"
      ? row
      : fail("notSale", {}, { details: { cartId: id } });
  };

  const returnableOf = (
    sale: Row
  ): (ReturnableLine & { taken: Measured })[] => {
    const taken = new Map<string, Measured>();
    for (const back of liveOf(sale.id as string))
      for (const line of context.readCart(back).lines) {
        const id = line.returnOfLineId as string;
        const before = taken.get(id) ?? NOTHING;
        taken.set(
          id,
          Object.fromEntries(
            Object.entries(before).map(([key, value]) => [
              key,
              value + line[key as keyof Measured],
            ])
          ) as Measured
        );
      }
    return context.readCart(sale).lines.map((line) => {
      const gone = taken.get(line.id) ?? NOTHING;
      return {
        line,
        returned: gone.quantity,
        returnable: (line.quantity - gone.quantity) as Qty4,
        amount: (line.total - gone.total) as Kurus,
        taken: gone,
      };
    });
  };

  const compute = (terms: ReturnTermsValue, towards: number): Computed => {
    const sale = saleRow(terms.saleId);
    const rows = new Map(
      returnableOf(sale).map((row) => [row.line.id as string, row])
    );
    const lines = terms.lines.map(({ lineId, quantity }) => {
      const row =
        rows.get(lineId) ??
        fail(
          "notFound",
          { record: texts.records.line },
          { details: { record: "line", lineId } }
        );
      if (quantity > row.returnable)
        fail(
          "returnExceeds",
          {
            name: row.line.name,
            left: `${toDecimalText(row.returnable, 4, {
              minFractionDigits: row.line.unitDecimals,
            }).replace(".", ",")} ${row.line.unit}`.trim(),
          },
          { details: { lineId, returnable: row.returnable } }
        );
      return {
        sold: row.line,
        quantity,
        amounts: returnShare(row.line, row.taken, quantity),
      };
    });
    const total = sum(lines.map(({ amounts }) => amounts.total));
    const debt = settler.debtOf(sale.id as string);
    const open =
      debt === undefined
        ? 0
        : Math.min(
            settler.standing(debt),
            context.options.credit?.open?.(debt) ?? Infinity
          );
    const offDebt = Math.max(0, Math.min(total, open));
    const exchange = Math.min(total - offDebt, towards);
    const due = (total - offDebt - exchange) as Kurus;
    const tendered = (id: unknown): Payment[] =>
      context
        .paymentsOf(id as string)
        .filter(({ method }) => !isOnAccount(method));
    const paid = tendered(sale.id);
    const refunded = liveOf(sale.id as string).flatMap(({ id }) =>
      tendered(id)
    );
    const leftBy = new Map<string, number>();
    paymentsLeft(paid, refunded, methods).forEach((left, n) => {
      const { method } = paid[n] as Payment;
      leftBy.set(method, (leftBy.get(method) ?? 0) + left);
    });
    return {
      sale,
      lines,
      debt,
      leftBy,
      preview: {
        lines: lines.map(({ sold, quantity, amounts }) => ({
          lineId: sold.id,
          quantity,
          ...amounts,
        })),
        total,
        debt: offDebt as Kurus,
        exchange: exchange as Kurus,
        due,
        plan: refundPlan(due, paid, refunded, methods),
      },
    };
  };

  /** The refund as the user gave it: it comes to what is due, and no card gets more than it paid. */
  const refundRows = (
    { preview, leftBy }: Computed,
    input: unknown,
    field: string
  ): NewPayment[] => {
    let payments: PaymentValue[];
    if (input === undefined)
      payments = preview.plan.map(({ method, amount }) => ({
        method,
        amount,
        currency: BASE_CURRENCY,
        rate: null,
        account: null,
        dueOn: null,
        reason: "",
        detail: null,
      }));
    else {
      const checked = validatePayments(input, refundMethods, texts, field);
      context.invalid(checked.errors);
      payments = checked.value;
      for (const method of refundMethods.filter(
        (each) => each.isRefundCapped
      )) {
        const left = leftBy.get(method.id) ?? 0;
        // Only lira goes back on a card, so the amount is its worth.
        const back = sum(
          settlePayments(
            preview.due,
            payments.filter((payment) => payment.method === method.id),
            []
          ).tenders.map(({ tendered }) => tendered)
        );
        if (back > left)
          fail(
            "refundOverPaid",
            { method: method.label, left: formatMoney(left as Kurus) },
            { details: { method: method.id, left } }
          );
      }
    }
    // Nothing is given as change out of a refund.
    const settled = settlePayments(preview.due, payments, []);
    if (!settled.isSettled)
      fail(
        "paymentMismatch",
        {
          total: formatMoney(preview.due),
          paid: formatMoney(settled.paid),
        },
        { details: { total: preview.due, paid: settled.paid } }
      );
    return settler.rows(payments, settled.tenders, -1, null);
  };

  const write: Returns["write"] = (input) => {
    const checked = validateReturnTerms(input.terms, texts, {
      prefix: input.prefix,
    });
    context.invalid(checked.errors);
    const computed = compute(checked.value, input.towards);
    const { preview, sale, lines, debt } = computed;
    const customer = context.readCart(sale).customer;
    const payments = [
      ...(debt === undefined || preview.debt === 0
        ? []
        : [internalPayment(debt.method, preview.debt, debt.customer)]),
      ...(preview.exchange === 0
        ? []
        : [internalPayment(EXCHANGE_METHOD, preview.exchange)]),
      ...refundRows(
        computed,
        (input.terms as { payments?: unknown }).payments,
        `${input.prefix}payments`
      ),
    ];
    const row = stores.cart.insert({
      kind: "return",
      status: "completed",
      request_id: input.requestId,
      ...input.staff,
      customer_type: customer?.type ?? null,
      customer_id: customer?.id ?? null,
      customer_name: sale.customer_name,
      note: "",
      revision: 0,
      discount_rate: 0,
      discount_amount: 0,
      discount_reason: "",
      ...context.completion("return"),
      total: preview.total,
      offers: [],
      void_reason: "",
      return_of_id: sale.id,
      return_reason: checked.value.reason,
      exchange_sale_id: input.exchangeSaleId,
    });
    lines.forEach(({ sold, quantity, amounts }, n) => {
      const isProduct = lineAmount(quantity, sold.unitPrice) === amounts.gross;
      stores.line.insert({
        cart_id: row.id,
        seq: n + 1,
        item_type: sold.item?.type ?? null,
        item_id: sold.item?.id ?? null,
        code: sold.code,
        name: sold.name,
        quantity,
        unit: sold.unit,
        unit_decimals: sold.unitDecimals,
        unit_price: sold.unitPrice,
        list_price: sold.listPrice,
        fixed_amount: isProduct ? null : amounts.gross,
        vat_rate: sold.vatRate,
        exemption_code: sold.exemptionCode,
        unit_ref_type: sold.unitRef?.type ?? null,
        unit_ref_id: sold.unitRef?.id ?? null,
        price_basis: sold.priceBasis,
        discount_rate: 0,
        discount_amount: amounts.lineDiscount,
        reason: "",
        return_of_line_id: sold.id,
        special_vat_base: sold.specialVatBase === null ? null : amounts.vatBase,
        ...amountColumns(amounts),
      });
    });
    const cart = context.readCart(row);
    const written = context.writePayments(cart, -1, payments);
    settler.post("return", cart, written);
    return {
      result: { cart, payments: written, isReplay: false },
      exchange: preview.exchange,
    };
  };

  const api: ReturnApi = {
    returnable: (saleId) =>
      returnableOf(saleRow(saleId)).map(
        ({ line, returned, returnable, amount }) => ({
          line,
          returned,
          returnable,
          amount,
        })
      ),
    preview: (input) => {
      const checked = validateReturnTerms(input, texts, { hasReason: false });
      context.invalid(checked.errors);
      return compute(checked.value, input.towards ?? 0).preview;
    },
    create: (input) =>
      context.tx(() => {
        const { requestId, before } = context.request(input.requestId);
        if (before !== undefined) {
          if (before.kind !== "return" || before.return_of_id !== input.saleId)
            fail("requestReused");
          return {
            cart: context.readCart(before),
            payments: context.paymentsOf(before.id as string),
            isReplay: true,
          };
        }
        const head = validateHead({ staff: input.staff ?? null }, texts);
        context.invalid(head.errors);
        return write({
          terms: input,
          prefix: "",
          requestId,
          staff: head.value as ReturnWrite["staff"],
          exchangeSaleId: null,
          towards: 0 as Kurus,
        }).result;
      }),
  };
  return { api, write, liveOf };
};

export { createReturns };
export type { Returns };
