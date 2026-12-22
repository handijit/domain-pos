import { percentOf } from "@handijitcom/decimal";
import { calculateDocument, vatOfGross } from "@handijitcom/domain-tax";
import { describe, expect, test } from "vitest";

import {
  cartTotals,
  grossOf,
  mergePosTexts,
  moneyMoves,
  paymentMethods,
  paymentsLeft,
  POS_TEXTS,
  priceLines,
  readScan,
  refundPlan,
  returnShare,
  saleDocument,
  settlePayments,
} from "../../lib/index";
import type { Cart, LineAmounts, Payment, PricedInput } from "../../lib/index";
import { kurus, pay, pct, price, qty, rate } from "../support/pos";

const METHODS = paymentMethods(POS_TEXTS);

/** A repeatable stream of whole numbers below a bound (mulberry32). */
const random = (seed: number) => {
  let state = seed;
  return (below: number): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
};

const input = (id: string, more: Partial<PricedInput> = {}): PricedInput => ({
  id,
  quantity: qty(1),
  unitPrice: price(10),
  fixedAmount: null,
  discountRate: pct(0),
  discountAmount: kurus(0),
  vatRate: pct(20),
  exemptionCode: null,
  ...more,
});

describe("priceLines", () => {
  test("random carts: every figure adds up, no line goes below zero", () => {
    const next = random(7);
    for (let round = 0; round < 400; round += 1) {
      const lines = Array.from({ length: 1 + next(6) }, (_, n) =>
        input(String(n), {
          quantity: qty((1 + next(50_000)) / 1_000),
          unitPrice: price((1 + next(500_000)) / 100),
          discountRate: pct(next(30)),
          vatRate: pct([0, 1, 10, 20][next(4)] as number),
        })
      );
      const priced = priceLines(lines, {
        date: "2026-12-22",
        cartDiscount: { rate: pct(next(20)), amount: kurus(0) },
        offers: (nets) => [
          {
            label: "x",
            shares: nets.map(({ id, net }) => ({
              lineId: id,
              amount: kurus(next(net + 50)),
            })),
          },
        ],
      });
      const totals = cartTotals(
        priced.lines.map((line, n) => ({
          ...line,
          vatRate: (lines[n] as PricedInput).vatRate,
        }))
      );
      for (const line of priced.lines) {
        expect(
          line.gross -
            line.lineDiscount -
            line.offerDiscount -
            line.cartDiscount
        ).toBe(line.total);
        expect(line.vatBase + line.vat).toBe(line.total);
        expect(
          Math.min(line.total, line.vat, line.cartDiscount)
        ).toBeGreaterThanOrEqual(0);
      }
      expect(totals.gross - totals.discount).toBe(totals.total);
      expect(
        totals.vatRows.reduce((all, row) => all + row.base + row.vat, 0)
      ).toBe(totals.total);
    }
  });

  test("a campaign is cut to what is left of a line; an empty one is not named", () => {
    const priced = priceLines([input("a"), input("b")], {
      date: "2026-12-22",
      taxTexts: {},
      offers: () => [
        {
          label: "ilk",
          shares: [
            { lineId: "a", amount: kurus(900) },
            { lineId: "yok", amount: kurus(5) },
          ],
        },
        { label: "ikinci", shares: [{ lineId: "a", amount: kurus(900) }] },
        { label: "üçüncü", shares: [{ lineId: "a", amount: kurus(1) }] },
      ],
    });
    expect(priced.offers.map(({ label, amount }) => [label, amount])).toEqual([
      ["ilk", 900],
      ["ikinci", 100],
    ]);
    expect(priced.lines.map(({ total }) => total)).toEqual([0, 1_000]);
    const none = priceLines([], { date: "2026-12-22", offers: () => [] });
    expect([none.lines, none.offers]).toEqual([[], []]);
  });

  test("the sale's document comes to the sale's own total and VAT", () => {
    const next = random(11);
    for (let round = 0; round < 200; round += 1) {
      const lines = Array.from({ length: 1 + next(4) }, (_, n) => {
        const quantity = qty((1 + next(5_000)) / 1_000);
        return input(String(n), {
          quantity,
          unitPrice: price((1 + next(100_000)) / 100),
          fixedAmount: next(3) === 0 ? kurus(1 + next(90_000)) : null,
          discountRate: pct(next(3) * 5),
          vatRate: pct([1, 10, 20][next(3)] as number),
        });
      });
      const priced = priceLines(lines, {
        date: "2026-12-22",
        cartDiscount: { rate: pct(next(10)), amount: kurus(0) },
        ...(round % 2 === 0
          ? {}
          : {
              specialBase: ({ net }) => ({
                base: kurus(Math.floor(net / 4)),
                code: "805",
              }),
            }),
      });
      const cart = {
        lines: lines.map((line, n) => ({
          ...line,
          ...priced.lines[n],
          item: null,
          returnOfLineId: null,
          name: `ürün ${line.id}`,
        })),
      } as unknown as Cart;
      cart.totals = cartTotals(cart.lines);
      const document = saleDocument(cart);
      const result = calculateDocument({
        date: "2026-12-22",
        documentDiscount: document.documentDiscount,
        pricesIncludeVat: true,
        lines: document.lines,
      });
      expect(result.lines.map(({ total, vat }) => [total, vat])).toEqual(
        cart.lines.map(({ total, vat }) => [total, vat])
      );
    }
  });

  test("gross: the label's amount, else the product", () => {
    expect(grossOf(input("a", { quantity: qty(1.5) }))).toBe(1_500);
    expect(grossOf(input("a", { fixedAmount: kurus(7) }))).toBe(7);
  });
});

describe("returnShare", () => {
  test("any split of a line gives its money back exactly, each part taxed by its own amount", () => {
    const next = random(3);
    for (let round = 0; round < 500; round += 1) {
      const total = next(3_000);
      const vatRate = pct([0, 1, 10, 20][next(4)] as number);
      const whole = total - vatOfGross(kurus(total), vatRate);
      const isSpecial = next(2) === 1;
      const vatBase = isSpecial ? next(whole + 1) : whole;
      const vat = isSpecial
        ? Math.min(percentOf(kurus(vatBase), vatRate), total - vatBase)
        : total - whole;
      const [lineDiscount, offerDiscount, cartDiscount] = [
        next(500),
        next(500),
        next(500),
      ].map(kurus) as [
        LineAmounts["gross"],
        LineAmounts["gross"],
        LineAmounts["gross"],
      ];
      const quantity = 1 + next(40);
      const sold = {
        quantity: qty(quantity),
        total: kurus(total),
        vat: kurus(vat),
        vatBase: kurus(vatBase),
        lineDiscount,
        offerDiscount,
        cartDiscount,
        gross: kurus(total + lineDiscount + offerDiscount + cartDiscount),
      };
      const line = {
        ...sold,
        vatRate,
        specialVatBase: isSpecial ? kurus(vatBase) : null,
      };
      let parts = 0;
      let back = Object.fromEntries(
        Object.keys(sold).map((key) => [key, 0])
      ) as typeof sold;
      let left = quantity;
      while (left > 0) {
        const part = 1 + next(left);
        const share = returnShare(line, back, qty(part));
        for (const value of Object.values(share))
          expect(value).toBeGreaterThanOrEqual(0);
        expect(share.vat + share.vatBase).toBeLessThanOrEqual(share.total);
        if (!isSpecial)
          expect(share.vat).toBe(vatOfGross(share.total, vatRate));
        parts += 1;
        back = Object.fromEntries(
          Object.entries(back).map(([key, value]) => [
            key,
            value + { ...share, quantity: qty(part) }[key as keyof typeof sold],
          ])
        ) as typeof sold;
        left -= part;
      }
      const { vat: backVat, vatBase: backBase, ...money } = back;
      const { vat: soldVat, vatBase: soldBase, ...soldMoney } = sold;
      expect(money).toEqual(soldMoney);
      if (parts === 1) expect([backVat, backBase]).toEqual([soldVat, soldBase]);
      expect(Math.abs(backVat - soldVat)).toBeLessThanOrEqual(parts);
    }
  });
});

describe("returnShare of a special base", () => {
  test("a base and its VAT stay within the amount at a tie", () => {
    const nothing = {
      quantity: qty(0),
      gross: kurus(0),
      lineDiscount: kurus(0),
      offerDiscount: kurus(0),
      cartDiscount: kurus(0),
      total: kurus(0),
      vat: kurus(0),
      vatBase: kurus(0),
    };
    const sold = {
      ...nothing,
      quantity: qty(2),
      gross: kurus(100),
      total: kurus(100),
      vat: kurus(1),
      vatBase: kurus(99),
      vatRate: pct(1),
      specialVatBase: kurus(99),
    };
    expect(returnShare(sold, nothing, qty(1))).toMatchObject({
      total: 50,
      vatBase: 49,
      vat: 0,
    });
  });
});

describe("payments", () => {
  test("settling: paid, remaining, change and excess", () => {
    expect(settlePayments(kurus(100), [], METHODS)).toMatchObject({
      remaining: 100,
      isSettled: false,
    });
    expect(
      settlePayments(
        kurus(1_000),
        [pay("cash", 600), pay("card", 300), pay("cash", 500)],
        METHODS
      )
    ).toMatchObject({
      paid: 1_400,
      change: 400,
      excess: 0,
      isSettled: true,
      tenders: [
        { change: 0, amountBase: 600 },
        { change: 0, amountBase: 300 },
        { change: 400, amountBase: 100 },
      ],
    });
  });

  test("the methods: a wrong id, no label, a refund way that is not one", () => {
    expect(() => paymentMethods(POS_TEXTS, [{ id: "Gold" }])).toThrow(
      TypeError
    );
    expect(() => paymentMethods(POS_TEXTS, [{ id: "exchange" }])).toThrow(
      '"exchange" is not a method id'
    );
    expect(() => paymentMethods(POS_TEXTS, [{ id: "gold" }])).toThrow(
      "needs a label"
    );
    expect(() =>
      paymentMethods(POS_TEXTS, [{ id: "gold", label: "A", refundAs: "gram" }])
    ).toThrow("which is no method");
  });

  test("moves: none in an exchange or on account, the net, the note and its change", () => {
    const row = {
      method: "cash",
      direction: -1,
      currency: "TRY",
      rate: null,
      amount: 500,
      change: 0,
      amountBase: 500,
      account: null,
      changeAccount: null,
    } as unknown as Payment;
    expect(moneyMoves({ ...row, method: "exchange" }, METHODS)).toEqual([]);
    expect(moneyMoves({ ...row, method: "account" }, METHODS)).toEqual([]);
    expect(moneyMoves({ ...row, amountBase: kurus(0) }, METHODS)).toEqual([]);
    expect(moneyMoves(row, METHODS)).toMatchObject([
      { direction: -1, amount: 500, isChange: false },
    ]);
    // Buying with a foreign note: the change comes in.
    expect(
      moneyMoves(
        {
          ...row,
          currency: "USD",
          rate: rate(40),
          amount: kurus(20),
          change: kurus(300),
        },
        METHODS
      )
    ).toMatchObject([
      { direction: -1, currency: "USD", amount: 20, amountBase: 800 },
      { direction: 1, currency: "TRY", amount: 300, isChange: true },
    ]);
  });

  test("what is left of the payments; a way the program dropped goes back in cash", () => {
    const paid = [
      { method: "card", currency: "TRY", amountBase: kurus(500) },
      { method: "eski", currency: "TRY", amountBase: kurus(300) },
      { method: "cash", currency: "TRY", amountBase: kurus(200) },
    ];
    const back = (method: string, amount: number) => ({
      method,
      currency: "TRY",
      amountBase: kurus(amount),
    });
    expect(
      paymentsLeft(paid, [back("transfer", 100), back("cash", 200)], METHODS)
    ).toEqual([500, 200, 0]);
    expect(paymentsLeft(paid, [back("cash", 900)], METHODS)).toEqual([
      100, 0, 0,
    ]);
    expect(refundPlan(kurus(100), paid, [], METHODS)).toEqual([
      { method: "card", amount: 50 },
      { method: "cash", amount: 50 },
    ]);
    // More than any payment holds (a debt collected later): the rest in cash.
    expect(refundPlan(kurus(50), [], [], METHODS)).toEqual([
      { method: "cash", amount: 50 },
    ]);
    expect(refundPlan(kurus(0), paid, [], METHODS)).toEqual([]);
  });
});

test("readScan: a quantity before the star, else the code as it is", () => {
  expect(readScan(" 3*8690526012345 ")).toEqual({
    quantity: qty(3),
    code: "8690526012345",
  });
  expect(readScan("1,5 * domates")).toEqual({
    quantity: qty(1.5),
    code: "domates",
  });
  expect(readScan("0*869")).toEqual({ quantity: null, code: "0*869" });
  expect(readScan("999999*869")).toEqual({
    quantity: null,
    code: "999999*869",
  });
  expect(readScan("A*B")).toEqual({ quantity: null, code: "A*B" });
});

test("a program's words lie over the package's, group by group", () => {
  const texts = mergePosTexts({
    print: { titles: { sale: "Satış fişi" }, total: "TOPLAM" },
  });
  expect(texts.print.titles).toEqual({
    ...POS_TEXTS.print.titles,
    sale: "Satış fişi",
  });
  expect(texts.print.total).toBe("TOPLAM");
  expect(texts.errors).toEqual(POS_TEXTS.errors);
});

test("a label's amount no unit price gives goes on the invoice as one unit", () => {
  const line = {
    ...input("un", { quantity: qty(5_000), fixedAmount: kurus(1_234_567) }),
    gross: kurus(1_234_567),
    offerDiscount: kurus(0),
    specialVatBase: null,
    item: null,
    name: "un",
  };
  const document = saleDocument({
    lines: [line],
    totals: { cartDiscount: 0 },
  } as unknown as Cart);
  expect(document).toMatchObject({
    documentDiscount: null,
    lines: [{ quantity: qty(1), unitPrice: price(12_345.67) }],
  });
});
