import { allocate, BASE_CURRENCY, sum, toBase } from "@handijitcom/decimal";
import type { Kurus, Rate6 } from "@handijitcom/decimal";
import { minorUnitOf } from "@handijitcom/tr-codes";

import type { RefundShare } from "../types/api";
import type { MoneyMove, Payment, PaymentMethod } from "../types/model";
import { CASH_METHOD, EXCHANGE_METHOD } from "./constants";
import type { PosTexts } from "./texts";

/** A way to pay a program adds, or one of the package's with other words or rules. */
type PaymentMethodInput = Pick<PaymentMethod, "id"> &
  Partial<Omit<PaymentMethod, "id">>;

const SHIPPED: readonly PaymentMethodInput[] = [
  { id: CASH_METHOD, givesChange: true },
  { id: "card", isRefundCapped: true },
  { id: "transfer" },
  { id: "meal_card", isRefundCapped: true },
  { id: "account", isOnAccount: true },
  { id: "other" },
];

const METHOD_ID = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * The ways to pay of a program: the package's six (cash, card, transfer, meal card, on account,
 * other) with the program's over them, its new ones after. Throws a TypeError for a wrong id, a
 * new way without a label or a `refundAs` that is no way to pay.
 */
const paymentMethods = (
  texts: PosTexts,
  own: readonly PaymentMethodInput[] = []
): readonly PaymentMethod[] => {
  const given = new Map<string, PaymentMethodInput>(
    SHIPPED.map((method) => [method.id, method])
  );
  for (const method of own) {
    if (!METHOD_ID.test(method.id) || method.id === EXCHANGE_METHOD)
      throw new TypeError(`paymentMethods: "${method.id}" is not a method id`);
    given.set(method.id, { ...given.get(method.id), ...method });
  }
  const labels: Readonly<Record<string, string>> = texts.methods;
  const methods = [...given.values()].map((method) => {
    const label = method.label ?? labels[method.id];
    if (label === undefined)
      throw new TypeError(`paymentMethods: "${method.id}" needs a label`);
    return Object.freeze({
      givesChange: false,
      isOnAccount: false,
      isRefundCapped: false,
      refundAs: method.id,
      ...method,
      label,
    });
  });
  for (const { id, refundAs } of methods)
    if (!given.has(refundAs))
      throw new TypeError(
        `paymentMethods: "${id}" is refunded as "${refundAs}", which is no method`
      );
  return Object.freeze(methods);
};

/** A payment as it is typed: what `settlePayments` reads of it. */
type TenderInput = {
  method: string;
  amount: Kurus;
  currency?: string;
  rate?: Rate6 | null;
};

/** What a payment comes to: its lira, the change given out of it, what it counts for. */
type Tender = { tendered: Kurus; change: Kurus; amountBase: Kurus };

/** Where the payments stand against the total. */
type Settlement = {
  /** One per payment, in the order given. */
  tenders: Tender[];
  /** Everything handed over, in lira. */
  paid: Kurus;
  remaining: Kurus;
  /** Given back in lira cash. */
  change: Kurus;
  /** Paid over the total and not to be given back (a card's). */
  excess: Kurus;
  isSettled: boolean;
};

const kurus = (value: number): Kurus => value as Kurus;

/** What an amount is worth in lira. */
const inLira = ({
  amount,
  currency,
  rate,
}: Omit<TenderInput, "method">): Kurus =>
  currency === undefined || currency === BASE_CURRENCY
    ? amount
    : toBase(amount, rate as Rate6, { minorDigits: minorUnitOf(currency) });

/**
 * The payments against a total: what is still to pay, and the change. Change comes out of the
 * ways that give it, lira before foreign money and the last one first, so a foreign note is only
 * broken when the lira does not cover it. The service completes a cart with the same function.
 */
const settlePayments = (
  total: Kurus,
  payments: readonly TenderInput[],
  methods: readonly PaymentMethod[]
): Settlement => {
  const lira = payments.map(inLira);
  const paid = sum(lira);
  const givesChange = new Set(
    methods.filter((method) => method.givesChange).map((method) => method.id)
  );
  const isForeign = (n: number): boolean => {
    const { currency } = payments[n] as TenderInput;
    return currency !== undefined && currency !== BASE_CURRENCY;
  };
  const order = payments
    .map((_, n) => n)
    .filter((n) => givesChange.has((payments[n] as TenderInput).method))
    .sort((a, b) => Number(isForeign(a)) - Number(isForeign(b)) || b - a);
  let over = Math.max(0, paid - total);
  const change = payments.map(() => 0);
  for (const n of order) {
    const given = Math.min(over, lira[n] as number);
    change[n] = given;
    over -= given;
  }
  const remaining = Math.max(0, total - paid);
  return {
    tenders: lira.map((tendered, n) => ({
      tendered,
      change: kurus(change[n] as number),
      amountBase: kurus(tendered - (change[n] as number)),
    })),
    paid: kurus(paid),
    remaining: kurus(remaining),
    change: kurus(sum(change)),
    excess: kurus(over),
    isSettled: remaining === 0 && over === 0,
  };
};

/**
 * The movements of the cash accounts a payment makes: none on account or in an exchange, the net
 * in lira, and for a foreign note its whole amount beside the lira change.
 */
const moneyMoves = (
  payment: Payment,
  methods: readonly PaymentMethod[]
): MoneyMove[] => {
  const { method, direction, currency, rate, account } = payment;
  if (
    method === EXCHANGE_METHOD ||
    methods.some(({ id, isOnAccount }) => id === method && isOnAccount)
  )
    return [];
  const common = {
    method,
    direction,
    currency,
    rate,
    account,
    isChange: false,
  };
  if (currency === BASE_CURRENCY)
    return payment.amountBase === 0
      ? []
      : [
          {
            ...common,
            amount: payment.amountBase,
            amountBase: payment.amountBase,
          },
        ];
  const note: MoneyMove = {
    ...common,
    amount: payment.amount,
    amountBase: kurus(payment.amountBase + payment.change),
  };
  return payment.change === 0
    ? [note]
    : [
        note,
        {
          direction: direction === 1 ? -1 : 1,
          method,
          account: payment.changeAccount,
          currency: BASE_CURRENCY,
          amount: payment.change,
          rate: null,
          amountBase: payment.change,
          isChange: true,
        },
      ];
};

/** What refunds read of a payment row. */
type PaidRow = Pick<Payment, "method" | "currency" | "amountBase">;

/** How a payment's worth is suggested to go back: foreign money and goods in lira. */
const refundMethodOf = (
  { method, currency }: PaidRow,
  methods: readonly PaymentMethod[]
): string => {
  const refundAs = methods.find(({ id }) => id === method)?.refundAs;
  return refundAs === undefined ||
    (currency !== BASE_CURRENCY && refundAs === method)
    ? CASH_METHOD
    : refundAs;
};

/**
 * What is left of each payment of a sale after its refunds. Every refund comes off the payments
 * made the same way first; then off those that go back that way; then off the ones anything can
 * go back through; a card's last, as only it can take its own money back.
 */
const paymentsLeft = (
  paid: readonly PaidRow[],
  refunded: readonly PaidRow[],
  methods: readonly PaymentMethod[]
): Kurus[] => {
  const left = paid.map((row) => row.amountBase as number);
  const rest = refunded.map((row) => row.amountBase as number);
  const capped = new Set(
    methods.filter((method) => method.isRefundCapped).map(({ id }) => id)
  );
  const passes: ((row: PaidRow, refund: PaidRow) => boolean)[] = [
    (row, refund) => row.method === refund.method,
    (row, refund) => refundMethodOf(row, methods) === refund.method,
    (row) => !capped.has(row.method),
    () => true,
  ];
  for (const takes of passes)
    refunded.forEach((refund, r) => {
      paid.forEach((row, n) => {
        if (!takes(row, refund)) return;
        const taken = Math.min(rest[r] as number, left[n] as number);
        left[n] = (left[n] as number) - taken;
        rest[r] = (rest[r] as number) - taken;
      });
    });
  return left.map(kurus);
};

/**
 * How a refund goes back: over what is left of the sale's payments in their proportion, to the
 * kuruş; what the customer paid off a debt later, and so no payment of the sale holds, in cash.
 */
const refundPlan = (
  due: Kurus,
  paid: readonly PaidRow[],
  refunded: readonly PaidRow[],
  methods: readonly PaymentMethod[]
): RefundShare[] => {
  const left = paymentsLeft(paid, refunded, methods);
  const spread = Math.min(due, sum(left));
  const byMethod = new Map<string, number>();
  const add = (method: string, amount: number): void => {
    if (amount > 0) byMethod.set(method, (byMethod.get(method) ?? 0) + amount);
  };
  if (spread > 0)
    allocate(spread, left, "largestShare").forEach((share, n) => {
      add(refundMethodOf(paid[n] as PaidRow, methods), share);
    });
  add(CASH_METHOD, due - spread);
  return [...byMethod].map(([method, amount]) => ({
    method,
    amount: kurus(amount),
  }));
};

export { moneyMoves, paymentMethods, paymentsLeft, refundPlan, settlePayments };
export type { PaidRow, PaymentMethodInput, Settlement, Tender, TenderInput };
