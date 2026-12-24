import { describe, expect, test } from "vitest";

import type { ReturnInput } from "../../lib/index";
import {
  contents,
  CUSTOMER,
  expectSound,
  fill,
  item,
  kurus,
  pay,
  pct,
  qty,
  rate,
  refusal,
  request,
  sell,
  setup,
  short,
} from "../support/pos";
import type { World } from "../support/pos";

/** A return of some of a sale's lines, by their order. */
const giveBack = (
  { pos }: World,
  sale: { id: string; lines: readonly { id: string }[] },
  quantities: readonly number[],
  more: Partial<ReturnInput> = {}
) =>
  pos.returns.create({
    requestId: request(),
    saleId: sale.id,
    lines: quantities.flatMap((quantity, n) =>
      quantity === 0
        ? []
        : [{ lineId: sale.lines[n]!.id, quantity: qty(quantity) }]
    ),
    reason: "vazgeçti",
    ...more,
  });

describe("a partial return", () => {
  test("the parts add up to the sale to the kuruş, and no more comes back", () => {
    const world = setup();
    const { pos, db } = world;
    // 3 for 100,00 with a cart discount: thirds that do not divide.
    const filled = fill(pos, [
      item("a", 33.33, { quantity: qty(3), discount: { rate: pct(7) } }),
      item("b", 19.99, { vatRate: pct(1) }),
    ]);
    const cut = pos.carts.setDiscount(filled.id, filled.version, {
      amount: kurus(777),
    });
    const { cart: sale } = pos.carts.complete(cut.id, cut.version, {
      requestId: request(),
      payments: [pay("cash", cut.total)],
    });
    const parts = [
      giveBack(world, sale, [1, 0]),
      giveBack(world, sale, [1, 1]),
      giveBack(world, sale, [1, 0]),
    ];
    for (const key of [
      "total",
      "gross",
      "lineDiscount",
      "cartDiscount",
    ] as const)
      expect(parts.reduce((all, { cart }) => all + cart.totals[key], 0)).toBe(
        sale.totals[key]
      );
    expect(
      parts
        .flatMap(({ payments }) => payments)
        .every(({ method, direction }) => method === "cash" && direction === -1)
    ).toBe(true);
    expect(refusal(() => giveBack(world, sale, [1, 0]))).toMatchObject({
      reason: "returnExceeds",
      message: "“a” için en çok 0 iade alınabilir.",
      details: { returnable: 0 },
    });
    expect(pos.returns.returnable(sale.id)).toMatchObject([
      { returned: qty(3), returnable: 0, amount: 0 },
      { returned: qty(1), returnable: 0, amount: 0 },
    ]);
    expectSound(db);
  });

  test("weighed goods say what is left in their unit", () => {
    const world = setup();
    const { cart } = sell(world.pos, [
      item("kıyma", 650, {
        quantity: qty(1.25),
        unit: "kg",
        unitDecimals: 3,
        vatRate: pct(1),
      }),
    ]);
    const back = giveBack(world, cart, [0.5]);
    expect(back.cart).toMatchObject({
      kind: "return",
      returnOfId: cart.id,
      returnReason: "vazgeçti",
      total: 32_500,
    });
    expect(world.told.goods.at(-1)).toBe("return 1 kıyma:0.5");
    expect(refusal(() => giveBack(world, cart, [0.7501])).message).toBe(
      "“kıyma” için en çok 0,750 kg iade alınabilir."
    );
  });

  test("the inputs: lines of the sale, each once, and a reason when it is said", () => {
    const world = setup();
    const { cart } = sell(world.pos, [item("a", 10)]);
    const line = { lineId: cart.lines[0]!.id, quantity: qty(1) };
    expect(
      refusal(() => giveBack(world, cart, [], { lines: [line, line] })).fields
    ).toEqual({
      "lines.1.lineId": "Aynı satır iki kez yazılmış.",
    });
    const silent = sell(world.pos, [item("a", 10)]).cart;
    expect(giveBack(world, silent, [1], { reason: null }).cart).toMatchObject({
      status: "completed",
      returnReason: "",
    });
    expect(refusal(() => giveBack(world, cart, [])).fields).toHaveProperty(
      "lines"
    );
    expect(
      refusal(() =>
        giveBack(world, cart, [], { lines: [{ ...line, lineId: "yok" }] })
      )
    ).toMatchObject({ reason: "notFound", details: { record: "line" } });
    expect(
      refusal(() => giveBack(world, cart, [1], { staff: { id: "", name: "" } }))
        .fields
    ).toHaveProperty("staff");
    expect(
      refusal(() => world.pos.returns.preview({ saleId: cart.id, lines: [] }))
        .fields
    ).toHaveProperty("lines");
  });

  test("the same return sent twice is one; its id serves nothing else", () => {
    const world = setup();
    const { cart } = sell(world.pos, [item("a", 10, { quantity: qty(2) })]);
    const requestId = request();
    const first = giveBack(world, cart, [1], {
      requestId,
      staff: { id: "s1", name: "Derya" },
    });
    expect(first.cart.staffName).toBe("Derya");
    const after = contents(world.db);
    expect(giveBack(world, cart, [1], { requestId })).toEqual({
      ...first,
      isReplay: true,
    });
    expect(contents(world.db)).toEqual(after);
    const other = sell(world.pos, [item("a", 10)]).cart;
    expect(
      refusal(() => giveBack(world, other, [1], { requestId })).reason
    ).toBe("requestReused");
    const open = fill(world.pos, [item("a", 10)]);
    expect(
      refusal(() =>
        world.pos.carts.complete(open.id, open.version, {
          requestId,
          payments: [pay("cash", 1_000)],
        })
      ).reason
    ).toBe("requestReused");
  });
});

describe("how the money goes back", () => {
  test("over the ways it was paid, in their proportion, to the kuruş", () => {
    const world = setup();
    const { cart } = sell(
      world.pos,
      [item("a", 100, { quantity: qty(3) })],
      [pay("card", 20_000), pay("cash", 10_000)]
    );
    const parts = [1, 1, 1].map(() =>
      short(giveBack(world, cart, [1]).payments)
    );
    expect(parts[0]).toEqual({ card: 6_667, cash: 3_333 });
    const total = (method: string) =>
      parts.reduce((all, part) => all + (part[method] ?? 0), 0);
    expect([total("card"), total("cash")]).toEqual([20_000, 10_000]);
    expectSound(world.db);
  });

  test("dollars and gold go back in lira cash", () => {
    const world = setup({
      methods: [{ id: "gold", label: "Altın", refundAs: "cash" }],
    });
    const { cart } = sell(
      world.pos,
      [item("a", 1_000, { quantity: qty(2) })],
      [
        pay("gold", 100, { currency: "HAS-G", rate: rate(6_000) }),
        pay("cash", 2_000, { currency: "USD", rate: rate(40) }),
        pay("card", 60_000),
      ]
    );
    const { payments } = giveBack(world, cart, [1]);
    expect(short(payments)).toEqual({ cash: 70_000, card: 30_000 });
    expect(payments.every(({ currency }) => currency === "TRY")).toBe(true);
  });

  test("the user may choose; a card never gets back more than it paid", () => {
    const world = setup();
    const { cart } = sell(
      world.pos,
      [item("a", 100, { quantity: qty(2) })],
      [pay("card", 5_000), pay("cash", 15_000)]
    );
    expect(
      refusal(() =>
        giveBack(world, cart, [1], { payments: [pay("card", 10_000)] })
      )
    ).toMatchObject({
      reason: "refundOverPaid",
      code: "BLOCKED",
      details: { method: "card", left: 5_000 },
    });
    expect(
      refusal(() =>
        giveBack(world, cart, [1], { payments: [pay("meal_card", 10_000)] })
      ).details
    ).toEqual({ method: "meal_card", left: 0 });
    expect(
      refusal(() =>
        giveBack(world, cart, [1], { payments: [pay("cash", 9_999)] })
      )
    ).toMatchObject({
      reason: "paymentMismatch",
      details: { total: 10_000, paid: 9_999 },
    });
    // Nothing is given back over it as change.
    expect(
      refusal(() =>
        giveBack(world, cart, [1], { payments: [pay("cash", 10_001)] })
      ).reason
    ).toBe("paymentMismatch");
    // Nor written on an account: an open debt has come off by itself.
    expect(
      refusal(() =>
        giveBack(world, cart, [1], { payments: [pay("account", 10_000)] })
      ).fields
    ).toHaveProperty("payments.0.method");
    const { payments } = giveBack(world, cart, [1], {
      payments: [
        pay("transfer", 5_800),
        pay("cash", 100, { currency: "USD", rate: rate(42) }),
      ],
    });
    expect(short(payments)).toEqual({ transfer: 5_800, cash: 4_200 });
    expect(world.told.money.slice(-2)).toEqual([
      "transfer-TRY -5800",
      "cash-USD -100",
    ]);
    // 5 000 of the card is still there; cash and transfer took from the cash.
    expect(short(giveBack(world, cart, [1]).payments)).toEqual({
      card: 5_000,
      cash: 5_000,
    });
  });

  test("a debt comes off first, as far as it is open; the rest in money", () => {
    const world = setup();
    const { pos, told, db } = world;
    const { cart } = sell(
      pos,
      [item("a", 100, { quantity: qty(3) })],
      [pay("cash", 10_000), pay("account", 20_000)],
      { customer: CUSTOMER }
    );
    expect(
      pos.returns.preview({
        saleId: cart.id,
        lines: [{ lineId: cart.lines[0]!.id, quantity: qty(1) }],
      })
    ).toMatchObject({
      total: 10_000,
      debt: 10_000,
      exchange: 0,
      due: 0,
      plan: [],
    });
    const first = giveBack(world, cart, [1]);
    expect(short(first.payments)).toEqual({ account: 10_000 });
    expect(first.payments[0]?.customer).toEqual(CUSTOMER);
    expect(told.credit.at(-1)).toBe("sale 10000");
    const second = giveBack(world, cart, [1]);
    expect(told.credit.at(-1)).toBe("sale 0");
    expect(short(second.payments)).toEqual({ account: 10_000 });
    expect(short(giveBack(world, cart, [1]).payments)).toEqual({
      cash: 10_000,
    });
    expectSound(db);
  });

  test("what the customer paid off the debt goes back in cash", () => {
    let open = 20_000;
    const world = setup();
    const { ports } = { ports: world };
    const strict = setup(
      {
        credit: {
          set: ({ payment, amount }) => {
            ports.told.debts.set(payment.id, amount);
          },
          open: () => kurus(open),
        },
      },
      world.db
    );
    const { cart } = sell(
      strict.pos,
      [item("a", 200)],
      [pay("account", 20_000)],
      { customer: CUSTOMER }
    );
    open = 5_000;
    const { payments } = giveBack(strict, cart, [1]);
    expect(short(payments)).toEqual({ account: 5_000, cash: 15_000 });
    // What stays written is what was collected: 150 lira of debt, 150 paid.
    expect([...ports.told.debts.values()]).toEqual([15_000]);
    expectSound(world.db);
  });
});

describe("an exchange", () => {
  const swap = (
    world: World,
    lira: number,
    paid: Parameters<typeof sell>[2]
  ) => {
    const old = sell(
      world.pos,
      [item("eski", 100)],
      [pay("card", 10_000)]
    ).cart;
    const next = fill(world.pos, [item("yeni", lira)], {
      staff: { id: "s1", name: "Derya" },
    });
    const requestId = request();
    const input = {
      requestId,
      payments: paid ?? [],
      exchange: {
        saleId: old.id,
        lines: [{ lineId: old.lines[0]!.id, quantity: qty(1) }],
        reason: "beden",
      },
    };
    return {
      old,
      next,
      input,
      done: () => world.pos.carts.complete(next.id, next.version, input),
    };
  };

  test("dearer goods: the difference is paid", () => {
    const world = setup();
    const { done, old } = swap(world, 150, [pay("cash", 5_000)]);
    const result = done();
    expect(short(result.payments)).toEqual({ exchange: 10_000, cash: 5_000 });
    expect(result.exchange?.cart).toMatchObject({
      returnOfId: old.id,
      exchangeSaleId: result.cart.id,
      staffName: "Derya",
      returnReason: "beden",
    });
    expect(short(result.exchange?.payments ?? [])).toEqual({
      exchange: 10_000,
    });
    expect(world.told.goods.slice(-2)).toEqual([
      "return 1 eski:1",
      "sale -1 yeni:1",
    ]);
    expect(world.told.money).toEqual(["card-TRY 10000", "cash-TRY 5000"]);
    const again = done();
    expect(again.isReplay).toBe(true);
    expect(again.exchange?.cart).toEqual(result.exchange?.cart);
    expectSound(world.db);
  });

  test("cheaper goods: what is over goes back the way it was paid", () => {
    const world = setup();
    const { done, old } = swap(world, 60, []);
    expect(
      world.pos.returns.preview({
        saleId: old.id,
        lines: [{ lineId: old.lines[0]!.id, quantity: qty(1) }],
        towards: kurus(6_000),
      })
    ).toMatchObject({
      exchange: 6_000,
      due: 4_000,
      plan: [{ method: "card", amount: 4_000 }],
    });
    const result = done();
    expect(short(result.payments)).toEqual({ exchange: 6_000 });
    expect(short(result.exchange?.payments ?? [])).toEqual({
      exchange: 6_000,
      card: 4_000,
    });
    expectSound(world.db);
  });

  test("voided as one, from the sale; the goods given back later are worth cash", () => {
    const world = setup();
    const result = swap(world, 150, [pay("cash", 5_000)]).done();
    const back = result.exchange!.cart;
    expect(
      refusal(() => world.pos.carts.void(back.id, back.version, "x"))
    ).toMatchObject({
      reason: "exchangeReturn",
      details: { saleId: result.cart.id },
    });
    world.pos.carts.void(result.cart.id, result.cart.version, "vazgeçti");
    expect(world.pos.carts.get(back.id)?.status).toBe("voided");
    expect(world.told.goods.slice(-2)).toEqual(["undo sale", "undo return"]);
    expectSound(world.db);

    const other = swap(world, 150, [pay("cash", 5_000)]).done();
    expect(short(giveBack(world, other.cart, [1]).payments)).toEqual({
      cash: 15_000,
    });
    expectSound(world.db);
  });

  test("refused whole: its fields, a purchase, a missing difference", () => {
    const world = setup();
    const { next, input, done } = swap(world, 150, [pay("cash", 4_999)]);
    const before = contents(world.db);
    expect(refusal(done).details).toEqual({ remaining: 1 });
    expect(
      refusal(() =>
        world.pos.carts.complete(next.id, next.version, {
          ...input,
          exchange: { ...input.exchange, reason: "", lines: [] },
        })
      ).fields
    ).toEqual({
      "exchange.lines": "En az bir satır, en çok 500 satır girin.",
    });
    expect(contents(world.db)).toEqual(before);
    const bought = fill(world.pos, [item("hurda", 1)], { kind: "purchase" });
    expect(
      refusal(() => world.pos.carts.complete(bought.id, bought.version, input))
        .fields
    ).toEqual({ exchange: "Değişim yalnız satışta yapılır." });
  });
});
