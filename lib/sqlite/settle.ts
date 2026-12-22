import type { Row } from "@handijitcom/data";
import { sum } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";

import { MONEY_DIRECTION, moneyMoves } from "@handijitcom/domain-pos";
import type {
  Cart,
  Direction,
  JsonObject,
  Payment,
  PaymentValue,
  Tender,
} from "@handijitcom/domain-pos";

import type { Context, NewPayment } from "./context";
import type { CheckedAction, CreditPort } from "./options";

// What completing, returning and voiding share: the payment rows with their accounts, and the
// ports called in one order (the program's condition, goods, money, debt). Everything runs in the
// caller's transaction, so a throw of any of them leaves nothing written.

/** The columns a reversal does not copy from the row it reverses. */
const OWN_COLUMNS = new Set([
  "id",
  "version",
  "created_at",
  "updated_at",
  "deleted_at",
]);

/** The parts of the service that write a cart's money. */
type Settler = {
  /** The tenders as rows: the accounts picked, the customer on a debt. */
  rows: (
    payments: readonly PaymentValue[],
    tenders: readonly Tender[],
    direction: Direction,
    customer: Cart["customer"]
  ) => NewPayment[];
  /** The live debt row of a sale, if it was sold on account. */
  debtOf: (saleId: string) => Payment | undefined;
  /** What of a sale's debt is left after its returns. */
  standing: (debt: Payment) => Kurus;
  /** Calls the ports for a cart just written. */
  post: (
    action: CheckedAction["action"],
    cart: Cart,
    payments: readonly Payment[]
  ) => void;
  /** Marks a completed cart voided, reverses its payments and calls the ports. */
  reverse: (row: Row, reason: string) => Cart;
};

/** A payment row that is not a customer's tender: a debt taken off or an exchange. */
const internalPayment = (
  method: string,
  amount: Kurus,
  customer: Cart["customer"] = null,
  detail: JsonObject | null = null
): NewPayment => ({
  method,
  amount,
  currency: "TRY",
  rate: null,
  change: 0 as Kurus,
  amountBase: amount,
  account: null,
  changeAccount: null,
  customer,
  dueOn: null,
  reason: "",
  detail,
});

const createSettler = (context: Context): Settler => {
  const { options, stores, isOnAccount } = context;
  // Without the port no payment is on an account, and nothing below is reached.
  const credit = options.credit as CreditPort;

  const debtOf: Settler["debtOf"] = (saleId) =>
    context
      .paymentsOf(saleId)
      .find(
        ({ method, reversesId, reversedBy }) =>
          isOnAccount(method) && reversesId === null && reversedBy === null
      );

  const standing: Settler["standing"] = (debt) => {
    const taken = context
      .all(
        `SELECT p.method, p.amount_base FROM pos_payment p
           JOIN pos_cart c ON c.id = p.cart_id
          WHERE c.return_of_id = ? AND c.status = 'completed'`,
        debt.cartId
      )
      .filter(({ method }) => isOnAccount(method as string))
      .map(({ amount_base }) => amount_base as number);
    return (debt.amountBase - sum(taken)) as Kurus;
  };

  /** Tells the customer's account what a sale's debt is now. */
  const setDebt = (cart: Cart, date: string): void => {
    // A return changes the debt of the sale it gives back.
    const sale =
      cart.returnOfId === null
        ? cart
        : context.readCart(context.cartRow(cart.returnOfId));
    const debt = debtOf(sale.id) as Payment;
    credit.set({
      cart: sale,
      payment: debt,
      amount: standing(debt),
      date,
    });
  };

  return {
    rows: (payments, tenders, direction, customer) =>
      payments.map((payment, n) => {
        const { change, amountBase } = tenders[n] as Tender;
        const isDebt = isOnAccount(payment.method);
        return {
          ...payment,
          change,
          amountBase,
          account: isDebt ? null : context.accountOf(payment, direction),
          changeAccount:
            change === 0 || payment.currency === "TRY"
              ? null
              : context.accountOf(
                  { method: "cash", currency: "TRY", account: null },
                  direction === 1 ? -1 : 1
                ),
          customer: isDebt ? customer : null,
        };
      }),
    debtOf,
    standing,
    post: (action, cart, payments) => {
      options.check?.({ action, cart, payments });
      options.goods?.post({
        cart,
        direction: MONEY_DIRECTION[cart.kind] === 1 ? -1 : 1,
        lines: cart.lines,
      });
      for (const payment of payments) {
        const moves = moneyMoves(payment, context.methods);
        if (moves.length > 0) options.money?.post({ cart, payment, moves });
      }
      if (payments.some(({ method }) => isOnAccount(method)))
        setDebt(cart, cart.businessDay as string);
    },
    reverse: (row, reason) => {
      const id = row.id as string;
      const day = context.today();
      const now = context.data.now();
      const originals = context.paymentsOf(id);
      const debt = originals.find(({ method }) => isOnAccount(method));
      const reversals = originals.map((payment, n) => {
        const source = stores.payment.require(payment.id);
        const reversal = stores.payment.insert({
          ...Object.fromEntries(
            Object.entries(source).filter(([key]) => !OWN_COLUMNS.has(key))
          ),
          seq: originals.length + n + 1,
          direction: -payment.direction,
          business_day: day,
          occurred_at: now,
          reverses_id: payment.id,
          reversed_by: null,
        });
        stores.payment.link(payment.id, "reversed_by", reversal.id as string);
        return reversal.id as string;
      });
      const voided = stores.cart.update(id, row.version as number, {
        status: "voided",
        voided_at: now,
        void_reason: reason,
      });
      const cart = context.readCart(voided);
      const payments = context.paymentsOf(id);
      options.check?.({ action: "void", cart, payments });
      options.goods?.reverse({ cart });
      originals.forEach((payment, n) => {
        if (moneyMoves(payment, context.methods).length > 0)
          options.money?.reverse({
            cart,
            payment,
            reversal: payments.find(
              (each) => each.id === reversals[n]
            ) as Payment,
          });
      });
      if (debt !== undefined)
        if (cart.kind === "return") setDebt(cart, day);
        else
          credit.set({
            cart,
            payment: debt,
            amount: 0 as Kurus,
            date: day,
          });
      return cart;
    },
  };
};

export { createSettler, internalPayment };
export type { Settler };
