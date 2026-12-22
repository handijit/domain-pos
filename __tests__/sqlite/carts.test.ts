import { describe, expect, test } from "vitest";

import {
  contents,
  CUSTOMER,
  expectSound,
  fill,
  item,
  kurus,
  openDb,
  pay,
  pct,
  price,
  qty,
  refusal,
  request,
  sell,
  setup,
} from "../support/pos";

describe("filling a cart", () => {
  test("the same item goes on its line; another price, a discount or isSeparate has its own", () => {
    const { pos } = setup();
    let cart = fill(pos, [
      item("süt", 45),
      item("süt", 45, { quantity: qty(2) }),
    ]);
    expect(cart.lines.map(({ quantity }) => quantity)).toEqual([qty(3)]);
    expect(cart.total).toBe(13_500);
    cart = fill(pos, [
      item("süt", 45),
      item("süt", 44),
      item("süt", 45, { discount: { rate: pct(10) } }),
      item("süt", 45, { isSeparate: true }),
      item("süt", 45, { priceBasis: { gram: 1 } }),
      item("süt", 45, { priceBasis: { gram: 1 } }),
      item("elle", 5, { item: null }),
      item("elle", 5, { item: null }),
    ]);
    expect(cart.lines.map(({ quantity }) => quantity / 10_000)).toEqual([
      1, 1, 1, 1, 2, 1, 1,
    ]);
    // A line someone repriced no longer takes more of the item.
    const { pos: other } = setup();
    const { cart: held, line } = other.carts.addLine(
      other.carts.open().id,
      item("süt", 45)
    );
    const { line: cheap } = other.carts.updateLine(line.id, line.version, {
      unitPrice: price(40),
      reason: "son gün",
    });
    expect([cheap.unitPrice, cheap.listPrice]).toEqual([price(40), price(45)]);
    expect(other.carts.addLine(held.id, item("süt", 45)).cart.lineCount).toBe(
      2
    );
  });

  test("a single piece is in a cart once and stays one", () => {
    const { pos } = setup();
    const ring = item("yüzük", 15_000, {
      unitRef: { type: "jewelry.item", id: "Y-1" },
    });
    const cart = fill(pos, [ring]);
    const line = cart.lines[0]!;
    expect(refusal(() => pos.carts.addLine(cart.id, ring))).toMatchObject({
      reason: "unitTwice",
      code: "CONFLICT",
      details: { unitId: "Y-1" },
    });
    expect(
      refusal(() =>
        pos.carts.updateLine(line.id, line.version, { quantity: qty(2) })
      ).fields
    ).toHaveProperty("quantity");
    expect(
      pos.carts.updateLine(line.id, line.version, { quantity: qty(1) }).cart
        .total
    ).toBe(1_500_000);
    expect(
      pos.carts.addLine(cart.id, {
        ...ring,
        unitRef: { type: "jewelry.item", id: "Y-2" },
      }).cart.lineCount
    ).toBe(2);
  });

  test("a scale's label is worth what it says; its line is not remeasured", () => {
    const { pos } = setup();
    const cart = fill(pos, [
      item("peynir", 389.9, {
        quantity: qty(0.456),
        unit: "kg",
        unitDecimals: 3,
        fixedAmount: kurus(17_778),
        vatRate: pct(1),
      }),
    ]);
    const line = cart.lines[0]!;
    expect(cart.total).toBe(17_778);
    for (const patch of [{ quantity: qty(1) }, { unitPrice: price(1) }])
      expect(
        refusal(() => pos.carts.updateLine(line.id, line.version, patch)).reason
      ).toBe("fixedQuantity");
    const cut = pos.carts.updateLine(line.id, line.version, {
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discount: { amount: kurus(778) },
    });
    expect(cut.cart.total).toBe(17_000);
    expect(
      pos.carts.addLine(cart.id, item("peynir", 389.9, { unit: "kg" })).cart
        .lineCount
    ).toBe(2);
  });

  test("lines change under their version and move the cart's; a stale screen cannot pay", () => {
    const { pos } = setup();
    const cart = fill(pos, [item("çay", 10)]);
    const line = cart.lines[0]!;
    const more = pos.carts.updateLine(line.id, line.version, {
      quantity: qty(3),
      priceBasis: { liste: "A" },
    });
    expect(more.cart.version).toBeGreaterThan(cart.version);
    expect(more.line.priceBasis).toEqual({ liste: "A" });
    expect(() =>
      pos.carts.complete(cart.id, cart.version, {
        requestId: request(),
        payments: [pay("cash", 1_000)],
      })
    ).toThrow(expect.objectContaining({ code: "VERSION_CONFLICT" }));
    expect(() => pos.carts.updateLine(line.id, line.version, {})).toThrow(
      expect.objectContaining({ code: "VERSION_CONFLICT" })
    );
    const empty = pos.carts.removeLine(line.id, more.line.version);
    expect([empty.lineCount, empty.total]).toEqual([0, 0]);
    expect(refusal(() => pos.carts.removeLine(line.id, 3))).toMatchObject({
      reason: "notFound",
      details: { record: "line" },
    });
    // A removed line's place is not given again.
    pos.carts.addLine(cart.id, item("çay", 10));
    expect(pos.carts.get(cart.id)?.lines).toHaveLength(1);
  });

  test("line, then cart discount; not a kuruş is lost and the VAT is inside", () => {
    const { pos } = setup();
    const cart = fill(pos, [
      item("a", 33.33, { discount: { rate: pct(10) } }),
      item("b", 33.33, { vatRate: pct(10) }),
      item("c", 33.34, { vatRate: pct(1), discount: { amount: kurus(1) } }),
    ]);
    const cut = pos.carts.setDiscount(cart.id, cart.version, {
      rate: pct(5),
      amount: kurus(100),
      reason: "tanıdık",
    });
    const { totals } = cut;
    expect(totals.gross).toBe(10_000);
    expect(totals.lineDiscount).toBe(334);
    // 5 % of 96,66 is 4,83, and 1 lira more.
    expect(totals.cartDiscount).toBe(583);
    expect(cut.total).toBe(9_083);
    expect(cut.lines.reduce((all, line) => all + line.total, 0)).toBe(9_083);
    expect(cut.discountReason).toBe("tanıdık");
    expect(totals.vatRows.map(({ rate }) => rate)).toEqual([2_000, 1_000, 100]);
    for (const row of totals.vatRows)
      expect(row.base + row.vat).toBe(
        cut.lines
          .filter(({ vatRate }) => vatRate === row.rate)
          .reduce((all, line) => all + line.total, 0)
      );
    expect(pos.carts.setDiscount(cart.id, cut.version, null).total).toBe(9_666);
  });

  test("a discount over the amount stops the sale with its sentence", () => {
    const { pos, db } = setup();
    const cart = fill(pos, [
      item("a", 10, { discount: { amount: kurus(1_500) } }),
    ]);
    expect(cart.issues).toHaveLength(1);
    expect(cart.issues[0]?.lineId).toBe(cart.lines[0]?.id);
    const before = contents(db);
    const refused = refusal(() =>
      pos.carts.complete(cart.id, cart.version, {
        requestId: request(),
        payments: [],
      })
    );
    expect(refused.reason).toBe("notPriced");
    expect(refused.message).toBe(cart.issues[0]?.message);
    expect(contents(db)).toEqual(before);
    const small = fill(pos, [item("a", 10)]);
    const over = pos.carts.setDiscount(small.id, small.version, {
      amount: kurus(5_000),
    });
    expect(over.issues[0]?.lineId).toBeNull();
  });

  // 500 lines, each read back whole: a CI runner needs more than the default five seconds.
  test(
    "bounds: 500 lines, an amount no slip holds",
    { timeout: 30_000 },
    () => {
      const { pos } = setup();
      const cart = pos.carts.open();
      for (let n = 0; n < 500; n += 1)
        pos.carts.addLine(cart.id, item(`ü${String(n)}`, 1));
      expect(
        refusal(() => pos.carts.addLine(cart.id, item("fazla", 1))).reason
      ).toBe("tooManyLines");
      expect(pos.carts.addLine(cart.id, item("ü0", 1)).cart.lineCount).toBe(
        500
      );
      const big = item("altın", 9_000_000);
      expect(
        refusal(() => fill(pos, [{ ...big, quantity: qty(200) }])).fields
      ).toHaveProperty("quantity");
      const one = fill(pos, [{ ...big, quantity: qty(100) }]);
      expect(
        refusal(() => pos.carts.addLine(one.id, { ...big, quantity: qty(100) }))
          .fields
      ).toHaveProperty("quantity");
    }
  );
});

describe("the head and the list", () => {
  test("staff, customer and note; a new customer never keeps the old name", () => {
    const { pos } = setup();
    let cart = pos.carts.open({
      staff: { id: "s1", name: "Derya" },
      customer: CUSTOMER,
      customerName: "Ayşe Işık",
      note: "paket",
    });
    expect(cart).toMatchObject({
      staffId: "s1",
      staffName: "Derya",
      customer: CUSTOMER,
      customerName: "Ayşe Işık",
      note: "paket",
      status: "open",
    });
    cart = pos.carts.update(cart.id, cart.version, {
      customer: { type: "party.customer", id: "ali" },
    });
    expect(cart.customerName).toBe("");
    cart = pos.carts.update(cart.id, cart.version, {
      staff: null,
      customer: null,
    });
    expect([cart.staffId, cart.customer]).toEqual([null, null]);
    expect(
      refusal(() =>
        pos.carts.open({ kind: "return" as "sale", note: "x".repeat(501) })
      ).fields
    ).toEqual({
      kind: "Geçerli bir değer girin.",
      note: "En çok 500 karakter olabilir.",
    });
  });

  test("held, resumed and cancelled carts; each step only from its own status", () => {
    const { pos } = setup();
    expect(
      refusal(() => {
        const empty = pos.carts.open();
        pos.carts.hold(empty.id, empty.version);
      }).reason
    ).toBe("cartEmpty");
    const cart = fill(pos, [item("ekmek", 12.5)]);
    const held = pos.carts.hold(cart.id, cart.version);
    expect(held.status).toBe("held");
    expect(held.heldAt).not.toBeNull();
    expect(
      refusal(() => pos.carts.addLine(cart.id, item("ekmek", 12.5)))
    ).toMatchObject({
      reason: "cartStatus",
      code: "WRONG_STATUS",
      message: "Bu satış beklemede; bu işlem yapılamaz.",
      details: { status: "held" },
    });
    // The next customer is served meanwhile.
    sell(pos, [item("su", 5)]);
    expect(pos.carts.list({ statuses: ["held"] }).rows[0]).toMatchObject({
      id: cart.id,
      total: 1_250,
      lineCount: 1,
    });
    const back = pos.carts.resume(cart.id, held.version);
    expect([back.status, back.heldAt, back.total]).toEqual([
      "open",
      null,
      1_250,
    ]);
    const gone = pos.carts.cancel(cart.id, back.version);
    expect(gone.status).toBe("cancelled");
    expect(refusal(() => pos.carts.resume(cart.id, gone.version)).reason).toBe(
      "cartStatus"
    );
  });

  test("current opens a cart, then answers the one last worked on", () => {
    const { pos } = setup();
    const first = pos.carts.current({ note: "ilk" });
    expect([first.isRestored, first.cart.note]).toEqual([false, "ilk"]);
    const second = fill(pos, [item("a", 1)]);
    expect(pos.carts.current()).toMatchObject({
      isRestored: true,
      cart: { id: second.id },
    });
    pos.carts.addLine(first.cart.id, item("b", 1));
    expect(pos.carts.current().cart.id).toBe(first.cart.id);
    expect(pos.carts.current({ kind: "purchase" }).cart.kind).toBe("purchase");
  });

  test("the list finds by day, number, item, customer, kind and words, newest first", () => {
    const { pos, setDay } = setup();
    const one = sell(pos, [item("süt", 45)], undefined, {
      customer: CUSTOMER,
      customerName: "Ayşe Işık",
      note: "gazlı",
    });
    setDay("2026-12-23");
    const two = sell(pos, [item("çay", 90)]);
    const back = pos.returns.create({
      requestId: request(),
      saleId: one.cart.id,
      lines: [{ lineId: one.cart.lines[0]!.id, quantity: qty(1) }],
      reason: "bozuk",
    });
    const ids = (query: Parameters<typeof pos.carts.list>[0]) =>
      pos.carts.list(query).rows.map(({ id }) => id);
    expect(ids({})).toEqual([back.cart.id, two.cart.id, one.cart.id]);
    expect(ids({ kind: "sale", from: "2026-12-23" })).toEqual([two.cart.id]);
    expect(ids({ to: "2026-12-22" })).toEqual([one.cart.id]);
    expect(ids({ receiptNo: "000002" })).toEqual([two.cart.id]);
    expect(ids({ item: { type: "product.variant", id: "süt" } })).toEqual([
      back.cart.id,
      one.cart.id,
    ]);
    expect(ids({ customer: CUSTOMER, kind: "sale" })).toEqual([one.cart.id]);
    expect(ids({ returnOfId: one.cart.id })).toEqual([back.cart.id]);
    expect(ids({ search: "isik GAZLI" })).toEqual([one.cart.id]);
    expect(pos.carts.list({ limit: 1, offset: 1 })).toMatchObject({
      total: 3,
      rows: [{ id: two.cart.id, total: 9_000, lineCount: 1 }],
    });
    expect(
      refusal(() => pos.carts.list({ from: "22.12.2026" })).fields
    ).toEqual({ from: "Geçerli bir tarih girin (GG.AA.YYYY)." });
    expect(pos.carts.get("yok")).toBeNull();
    expect(refusal(() => pos.carts.hold("yok", 1))).toMatchObject({
      code: "NOT_FOUND",
      message: "Satış bulunamadı. Liste yenilenmiş olabilir; yeniden açın.",
    });
    expect(pos.payments.list({ from: "2026-12-23" })).toHaveLength(2);
    expect(
      pos.payments.list({ to: "2026-12-22", cartId: null }).map((p) => p.cartId)
    ).toEqual([one.cart.id]);
    expect(refusal(() => pos.payments.list({ to: "x" })).fields).toHaveProperty(
      "to"
    );
  });
});

describe("the engine's rules on a cart", () => {
  test("campaigns are asked at every read, printed by name and fixed with the sale", () => {
    let isOn = true;
    const { pos, db } = setup({
      offers: ({ day, customer, lines }) => {
        expect([day, customer]).toEqual(["2026-12-22", null]);
        return isOn
          ? [
              {
                ref: { type: "promotion.promotion", id: "3al2" },
                label: "3 al 2 öde",
                shares: lines
                  .filter(({ quantity }) => quantity >= 30_000)
                  .map(({ id, net }) => ({
                    lineId: id,
                    amount: kurus(Math.round(net / 3)),
                  })),
              },
            ]
          : [];
      },
    });
    const cart = fill(pos, [
      item("süt", 45, { quantity: qty(3) }),
      item("su", 5),
    ]);
    expect(cart.total).toBe(9_500);
    const sale = pos.carts.complete(cart.id, cart.version, {
      requestId: request(),
      payments: [pay("card", 9_500)],
    }).cart;
    isOn = false;
    expect(pos.carts.get(sale.id)).toEqual(sale);
    expect(sale.offers).toEqual([
      {
        ref: { type: "promotion.promotion", id: "3al2" },
        label: "3 al 2 öde",
        amount: 4_500,
        shares: [{ lineId: sale.lines[0]?.id, amount: 4_500 }],
      },
    ]);
    // A purchase has no campaign.
    expect(
      fill(pos, [item("hurda", 45, { quantity: qty(3) })], { kind: "purchase" })
        .total
    ).toBe(13_500);
    expectSound(db);
  });

  test("the special VAT base is the engine's; the sale only carries it", () => {
    const { pos, db } = setup({
      specialBase: (line) =>
        line.priceBasis === null
          ? null
          : { base: kurus(Math.round((line.net * 10) / 100)), code: "805" },
    });
    const { cart } = sell(pos, [
      item("bilezik", 1_000, { priceBasis: { has: 5 } }),
      item("kutu", 120),
    ]);
    const bracelet = cart.lines[0]!;
    expect(bracelet).toMatchObject({
      exemptionCode: "805",
      specialVatBase: 10_000,
      vatBase: 10_000,
      vat: 2_000,
      total: 100_000,
    });
    expect(cart.totals.vatRows).toHaveLength(2);
    const back = pos.returns.create({
      requestId: request(),
      saleId: cart.id,
      lines: [{ lineId: bracelet.id, quantity: qty(1) }],
      reason: "beğenilmedi",
    });
    expect(back.cart.lines[0]).toMatchObject({
      specialVatBase: 10_000,
      vat: 2_000,
      total: 100_000,
    });
    expectSound(db);
  });

  test("a passed limit wants a reason, on the line, the cart and the payment, again at the end", () => {
    let max = 10;
    const { pos, db } = setup({
      limits: (subject) => {
        if (subject.subject === "line")
          return subject.line.discountRate > max * 100
            ? `Kampanyasız indirim sınırı %${String(max)}.`
            : null;
        if (subject.subject === "cart")
          return subject.cart.totals.cartDiscount > 500
            ? "Sınır 5 lira."
            : null;
        return subject.payment.method === "account" &&
          subject.amountBase > 1_000
          ? "Limit 10 lira."
          : null;
      },
    });
    const before = contents(db);
    const cart = pos.carts.open({ customer: CUSTOMER });
    expect(
      refusal(() =>
        pos.carts.addLine(
          cart.id,
          item("a", 100, { discount: { rate: pct(15) } })
        )
      )
    ).toMatchObject({
      reason: "reasonRequired",
      message:
        "Kampanyasız indirim sınırı %10. Devam etmek için gerekçe yazın.",
      fields: { reason: "Kampanyasız indirim sınırı %10." },
    });
    expect(pos.carts.get(cart.id)?.lineCount).toBe(0);
    expect(contents(db)).not.toEqual(before);
    let { cart: filled } = pos.carts.addLine(
      cart.id,
      item("a", 100, { discount: { rate: pct(10) } })
    );
    expect(
      refusal(() =>
        pos.carts.setDiscount(cart.id, filled.version, { amount: kurus(600) })
      ).details
    ).toMatchObject({ subject: "cart", lineId: null });
    filled = pos.carts.setDiscount(cart.id, filled.version, {
      amount: kurus(600),
      reason: "sadık müşteri",
    });
    const input = {
      requestId: request(),
      payments: [pay("account", 8_400)],
    };
    // The limit was lowered while the cart waited.
    max = 5;
    expect(
      refusal(() => pos.carts.complete(cart.id, filled.version, input)).fields
    ).toHaveProperty("lines.0.reason");
    max = 10;
    expect(
      refusal(() => pos.carts.complete(cart.id, filled.version, input)).fields
    ).toHaveProperty("payments.0.reason");
    const done = pos.carts.complete(cart.id, filled.version, {
      ...input,
      payments: [pay("account", 8_400, { reason: "patron onayladı" })],
    });
    expect(done.payments[0]?.reason).toBe("patron onayladı");
  });

  test("without a credit port no way to pay on account is offered", () => {
    const { pos } = setup({ credit: undefined });
    expect(pos.methods.map(({ id }) => id)).toEqual([
      "cash",
      "card",
      "transfer",
      "meal_card",
      "other",
    ]);
  });

  test("a service without ports only keeps the sale", () => {
    const { pos, db } = setup({
      goods: undefined,
      money: undefined,
      credit: undefined,
      timeZone: "Pacific/Auckland",
      texts: { errors: { cartEmpty: "Boş." } },
    });
    const { cart, payments } = sell(pos, [item("a", 1)]);
    expect([cart.businessDay, payments[0]?.account]).toEqual([
      "2026-12-22",
      null,
    ]);
    expect(pos.carts.void(cart.id, cart.version, "yanlış").status).toBe(
      "voided"
    );
    const empty = pos.carts.open();
    expect(
      refusal(() =>
        pos.carts.complete(empty.id, empty.version, {
          requestId: request(),
          payments: [],
        })
      ).message
    ).toBe("Boş.");
    expectSound(db);
  });
});

test("a service over a file opened twice reads the same cart", () => {
  const db = openDb();
  const { pos } = setup({}, db);
  const cart = fill(pos, [item("a", 3)]);
  expect(setup({}, db).pos.carts.current().cart).toEqual(cart);
});
