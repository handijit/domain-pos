import type { Kurus } from "@handijitcom/decimal";
import { formatMoney } from "@handijitcom/tr";

import {
  EXCHANGE_METHOD,
  MONEY_DIRECTION,
  settlePayments,
  validatePayments,
} from "@handijitcom/domain-pos";
import type {
  Cart,
  CartApi,
  CartKind,
  CartLine,
  PaymentValue,
  ReturnResult,
  SaleResult,
  Tender,
} from "@handijitcom/domain-pos";

import type { Context } from "./context";
import type { Returns } from "./returns";
import { amountColumns } from "./rows";
import { internalPayment } from "./settle";
import type { Settler } from "./settle";

/** Paying, numbering and voiding a cart. */
const createCompletion = (
  context: Context,
  settler: Settler,
  returns: Returns
): Pick<CartApi, "complete" | "void"> => {
  const { texts, fail, methods, isOnAccount, stores } = context;

  /** The return that went towards a sale in an exchange. */
  const exchangeOf = (saleId: string) =>
    context.get(`SELECT * FROM pos_cart WHERE exchange_sale_id = ?`, saleId);

  const saved = (cart: Cart): SaleResult => {
    const back = exchangeOf(cart.id);
    return {
      cart,
      payments: context.paymentsOf(cart.id),
      exchange:
        back === undefined
          ? null
          : {
              cart: context.readCart(back),
              payments: context.paymentsOf(back.id as string),
              isReplay: true,
            },
      isReplay: true,
    };
  };

  /** Everything a cart is checked for before its payments: its lines, prices and limits. */
  const checkCart = (cart: Cart): void => {
    if (cart.lines.length === 0) fail("cartEmpty");
    const issue = cart.issues[0];
    if (issue !== undefined)
      fail(
        "notPriced",
        { message: issue.message },
        { details: { issue: issue.code, lineId: issue.lineId } }
      );
    cart.lines.forEach((line, n) => {
      context.within(
        { subject: "line", cart, line },
        line.reason,
        `lines.${String(n)}.reason`
      );
    });
    if (cart.discountRate > 0 || cart.discountAmount > 0)
      context.within(
        { subject: "cart", cart },
        cart.discountReason,
        "discount.reason"
      );
  };

  /** The payments against what is to pay, or the refusal. */
  const settle = (
    cart: Cart,
    due: Kurus,
    payments: readonly PaymentValue[]
  ): Tender[] => {
    const debts = payments.filter(({ method }) => isOnAccount(method));
    if (debts.length > 1) fail("oneOnAccount");
    if (debts.length === 1 && cart.customer === null)
      fail(
        "customerRequired",
        {},
        { fields: { customer: texts.errors.customerRequired } }
      );
    const settled = settlePayments(due, payments, methods);
    const { remaining, excess, tenders } = settled;
    if (remaining > 0)
      fail(
        "paymentMissing",
        { remaining: formatMoney(remaining) },
        { details: { remaining } }
      );
    if (excess > 0)
      fail(
        "paymentOver",
        { excess: formatMoney(excess) },
        { details: { excess } }
      );
    payments.forEach((payment, n) => {
      context.within(
        {
          subject: "payment",
          cart,
          payment,
          amountBase: (tenders[n] as Tender).amountBase,
        },
        payment.reason,
        `payments.${String(n)}.reason`
      );
    });
    return tenders;
  };

  const complete: CartApi["complete"] = (id, version, input) =>
    context.tx(() => {
      const { requestId, before } = context.request(input.requestId);
      if (before !== undefined)
        return before.id === id
          ? saved(context.readCart(before))
          : fail("requestReused");
      const row = context.cartIn(id, ["open"]);
      // The lock before anything else is read out of the cart: a stale screen is told so.
      context.assertVersion(row, version);
      const cart = context.readCart(row);
      checkCart(cart);
      const checked = validatePayments(input.payments, methods, texts);
      context.invalid(checked.errors);

      let back: { result: ReturnResult; exchange: Kurus } | null = null;
      if (input.exchange !== undefined && input.exchange !== null) {
        if (cart.kind !== "sale")
          context.invalid({ exchange: texts.fields.exchangeSale });
        back = returns.write({
          terms: input.exchange,
          prefix: "exchange.",
          requestId: null,
          staff: { staff_id: cart.staffId, staff_name: cart.staffName },
          exchangeSaleId: id,
          towards: cart.total,
        });
      }
      const exchanged = back?.exchange ?? (0 as Kurus);
      const tenders = settle(
        cart,
        (cart.total - exchanged) as Kurus,
        checked.value
      );
      const direction = MONEY_DIRECTION[cart.kind];
      const payments = [
        ...(exchanged === 0
          ? []
          : [internalPayment(EXCHANGE_METHOD, exchanged)]),
        ...settler.rows(checked.value, tenders, direction, cart.customer),
      ];

      const written = stores.cart.update(id, version, {
        status: "completed",
        request_id: requestId,
        ...context.completion(cart.kind as CartKind),
        total: cart.total,
        offers: cart.offers,
      });
      for (const line of cart.lines) writeLine(line);
      const sale = context.readCart(written);
      const rows = context.writePayments(sale, direction, payments);
      settler.post("complete", sale, rows);
      return {
        cart: sale,
        payments: rows,
        exchange: back?.result ?? null,
        isReplay: false,
      };
    });

  /** Fixes a line's money. */
  const writeLine = (line: CartLine): void => {
    stores.line.update(line.id, line.version, {
      ...amountColumns(line),
      exemption_code: line.exemptionCode,
      special_vat_base: line.specialVatBase,
    });
  };

  return {
    complete,
    void: (id, version, reason) =>
      context.tx(() => {
        const row = context.cartIn(id, ["completed"]);
        context.assertVersion(row, version);
        const why = context.reason(reason);
        if (row.exchange_sale_id !== null)
          fail(
            "exchangeReturn",
            {},
            { details: { saleId: row.exchange_sale_id as string } }
          );
        const { session } = context.options;
        const isSameSession =
          session === undefined || row.session_ref === null
            ? row.business_day === context.today()
            : row.session_ref === session();
        if (!isSameSession) fail("otherSession");
        if (returns.liveOf(id).length > 0) fail("hasReturns");
        const cart = settler.reverse(row, why);
        const back = exchangeOf(id);
        if (back !== undefined) settler.reverse(back, why);
        return cart;
      }),
  };
};

export { createCompletion };
