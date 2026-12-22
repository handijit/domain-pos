import {
  createCommercialDocumentService,
  createSalesInvoices,
  migrateCommercialDocumentSchema,
} from "@handijitcom/domain-commercial-document/sqlite";
import { describe, expect, test } from "vitest";

import { saleDocument } from "../../lib/index";
import type { Cart, PaymentInput } from "../../lib/index";
import {
  expectSound,
  fill,
  kurus,
  pay,
  pct,
  qty,
  rate,
  request,
  sell,
  short,
} from "../support/pos";
import { openShop } from "../support/shop";

// The register over the real card, stock, treasury, customer and document packages.

describe("a shop's day", () => {
  test("two rings paid by card, scrap gold, dollars and on account; one comes back", () => {
    const shop = openShop();
    const { pos } = shop;
    const ring = shop.stocked("yüzük", 20_000, 3);
    const box = shop.stocked("kutu", 250, 10);
    const ayse = shop.customer("Ayşe Işık");
    // 40 250 = 10 000 card + 11 600 gold (2 g) + 8 650 of 210 dollars (8 820) + 10 000 debt.
    const { cart, payments } = sell(
      pos,
      [{ ...ring, quantity: qty(2) }, box],
      [
        pay("card", 1_000_000),
        pay("gold", 2_000, { currency: "HAS-G", rate: rate(5_800) }),
        pay("cash", 21_000, { currency: "USD", rate: rate(42) }),
        pay("account", 1_000_000, { dueOn: "2027-01-22" }),
      ],
      { customer: ayse }
    );
    expect(payments.map(({ amountBase }) => amountBase)).toEqual([
      1_000_000, 1_160_000, 865_000, 1_000_000,
    ]);
    expect([shop.onHand(ring), shop.onHand(box)]).toEqual([1, 9]);
    expect(shop.cashIn("card")).toBe(1_000_000);
    expect(shop.cashIn("gold", "HAS-G")).toBe(2_000);
    expect(shop.cashIn("cash", "USD")).toBe(21_000);
    expect(shop.cashIn("cash")).toBe(-17_000);
    expect(shop.owes(ayse)).toBe(1_000_000);

    // She pays 4 000 of it; then a ring comes back: 6 000 off the debt, 14 000 in money.
    shop.collect(ayse, 400_000);
    const back = pos.returns.create({
      requestId: request(),
      saleId: cart.id,
      lines: [{ lineId: cart.lines[0]!.id, quantity: qty(1) }],
      reason: "beğenilmedi",
    });
    const paid = short(back.payments);
    expect(paid.account).toBe(600_000);
    expect(Object.values(paid).reduce((a, b) => a + b, 0)).toBe(2_000_000);
    expect(shop.owes(ayse)).toBe(0);
    expect(shop.onHand(ring)).toBe(2);
    expect(shop.cashIn("card")).toBe(1_000_000 - (paid.card ?? 0));

    // The return was a mistake: everything stands as before it.
    pos.carts.void(back.cart.id, back.cart.version, "yanlış");
    expect(shop.owes(ayse)).toBe(600_000);
    expect(shop.onHand(ring)).toBe(1);
    expect(shop.cashIn("card")).toBe(1_000_000);
    expect(shop.cashIn("cash")).toBe(383_000);
    expectSound(shop.db);
    expect(shop.stock.verify(false)).toMatchObject({});
  });

  test("not enough stock refuses the sale whole; the last piece is sold once", () => {
    const shop = openShop();
    const { pos } = shop;
    const ring = shop.stocked("yüzük", 20_000, 1);
    const first = fill(pos, [ring]);
    const second = fill(pos, [ring]);
    const input = () => ({
      requestId: request(),
      payments: [pay("card", 2_000_000)],
    });
    pos.carts.complete(first.id, first.version, input());
    expect(() =>
      pos.carts.complete(second.id, second.version, input())
    ).toThrow();
    expect(pos.carts.get(second.id)).toEqual(second);
    expect([shop.onHand(ring), shop.cashIn("card")]).toEqual([0, 2_000_000]);
    expectSound(shop.db);
  });

  test("the sale's invoice comes to the sale's total and VAT", () => {
    const shop = openShop();
    migrateCommercialDocumentSchema(shop.db);
    const documents = createCommercialDocumentService(shop.data, {
      ledger: shop.party.ledger,
      partyOf: () => ({ name: "Ayşe Işık" }),
      items: { "product.variant": { get: () => null } },
    });
    const invoices = createSalesInvoices(documents, {
      contactOf: () => null,
      company: () => null,
      eInvoice: false,
    });
    invoices.ensureSeries();
    const cart = fill(shop.pos, [
      { ...shop.stocked("süt", 45.45, 9, 1), quantity: qty(3) },
      {
        ...shop.stocked("kıyma", 649.9, 9, 10),
        quantity: qty(0.456),
        discount: { rate: pct(7) },
      },
      shop.stocked("deterjan", 189.99, 9),
    ]);
    const cut = shop.pos.carts.setDiscount(cart.id, cart.version, {
      amount: kurus(1_001),
    });
    const { cart: sale } = shop.pos.carts.complete(cut.id, cut.version, {
      requestId: request(),
      payments: [pay("cash", cut.total)],
    });
    const { lines, ...head } = saleDocument(sale);
    const draft = documents.createDraft({
      type: "sales_invoice",
      date: "2026-12-22",
      accountId: shop.customer("Ayşe").id,
      ...head,
      lines: lines.map((line) => ({ ...line, item: null })),
    });
    const invoice = invoices.issue(draft.id, draft.version);
    expect(invoice.totals.payable).toBe(sale.total);
    expect(invoice.totals.vatTotal).toBe(sale.totals.vat);

    // Given back piece by piece: each return's invoice is its slip's to the kuruş.
    const [milk, meat] = sale.lines;
    for (const quantities of [
      [1, 0.1],
      [1, 0.123],
      [1, 0.233],
    ]) {
      const { cart: back } = shop.pos.returns.create({
        requestId: request(),
        saleId: sale.id,
        reason: "vazgeçti",
        lines: [milk, meat].map((line, n) => ({
          lineId: line!.id,
          quantity: qty(quantities[n] as number),
        })),
      });
      const { lines: returned, ...terms } = saleDocument(back);
      const { totals } = documents.createDraft({
        type: "sales_return",
        date: "2026-12-22",
        accountId: invoice.accountId,
        ...terms,
        lines: returned.map((line) => ({ ...line, item: null })),
      });
      expect([totals.payable, totals.vatTotal]).toEqual([
        back.total,
        back.totals.vat,
      ]);
    }
  });
});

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

describe("random days", () => {
  test.each([1, 2, 3, 4])(
    "stock, tills and debts are what the live slips say (seed %i)",
    (seed) => {
      const next = random(seed);
      const shop = openShop();
      const { pos } = shop;
      const goods = [
        shop.stocked("a", 33.33, 100),
        shop.stocked("b", 7.77, 100, 10),
        shop.stocked("c", 199.99, 100, 1),
      ];
      const ayse = shop.customer("Ayşe");
      const sales: string[] = [];
      let collected = 0;

      const split = (total: number): PaymentInput[] => {
        const card = next(total + 1);
        const debt = next(total - card + 1);
        const cash = total - card - debt;
        return [
          ...(card > 0 ? [pay("card", card)] : []),
          ...(debt > 0 ? [pay("account", debt)] : []),
          // A round note, its change given back.
          ...(cash > 0 ? [pay("cash", Math.ceil(cash / 5_000) * 5_000)] : []),
        ];
      };
      const build = (): Cart => {
        const cart = fill(
          pos,
          Array.from({ length: 1 + next(3) }, () => ({
            ...goods[next(3)]!,
            quantity: qty(1 + next(3)),
            discount: { rate: pct(next(3) * 5) },
          })),
          { customer: ayse }
        );
        return pos.carts.setDiscount(cart.id, cart.version, {
          rate: pct(next(4)),
        });
      };
      const someOf = (saleId: string) =>
        pos.returns
          .returnable(saleId)
          .filter(({ returnable }) => returnable > 0 && next(2) === 0)
          .map(({ line, returnable }) => ({
            lineId: line.id,
            quantity: qty(1 + next(returnable / 10_000)),
          }));

      for (let step = 0; step < 60; step += 1) {
        const saleId = sales[next(Math.max(1, sales.length))];
        const what = next(10);
        if (what < 4 || saleId === undefined) {
          const cart = build();
          sales.push(
            pos.carts.complete(cart.id, cart.version, {
              requestId: request(),
              payments: split(cart.total),
            }).cart.id
          );
        } else if (what < 7) {
          const lines = someOf(saleId);
          if (lines.length === 0) continue;
          const terms = { saleId, lines, reason: "x" };
          if (what === 6) {
            const cart = build();
            const { exchange } = pos.returns.preview({
              saleId,
              lines,
              towards: cart.total,
            });
            sales.push(
              pos.carts.complete(cart.id, cart.version, {
                requestId: request(),
                payments: split(cart.total - exchange),
                exchange: terms,
              }).cart.id
            );
          } else pos.returns.create({ requestId: request(), ...terms });
        } else if (what < 8 && shop.owes(ayse) > 0) {
          const amount = 1 + next(shop.owes(ayse));
          shop.collect(ayse, amount);
          collected += amount;
        } else {
          const rows = pos.carts
            .list({ statuses: ["completed"], limit: 500 })
            .rows.filter(({ exchangeSaleId }) => exchangeSaleId === null);
          const row = rows[next(rows.length)]!;
          if (
            pos.carts.list({ returnOfId: row.id, statuses: ["completed"] })
              .total > 0
          )
            continue;
          pos.carts.void(row.id, row.version, "x");
          const at = sales.indexOf(row.id);
          if (at >= 0) sales.splice(at, 1);
        }

        expectSound(shop.db);
        const live = pos.payments
          .list({})
          .filter((p) => p.reversesId === null && p.reversedBy === null);
        const net = (method: string) =>
          live
            .filter((p) => p.method === method)
            .reduce((all, p) => all + p.direction * p.amountBase, 0);
        expect(shop.cashIn("card")).toBe(net("card"));
        expect(shop.cashIn("card")).toBeGreaterThanOrEqual(0);
        expect(shop.cashIn("cash")).toBe(net("cash") + collected);
        expect(shop.owes(ayse)).toBe(net("account") - collected);
      }
      for (const line of goods) {
        const sold = pos.carts
          .list({ statuses: ["completed"], limit: 500 })
          .rows.flatMap(({ id }) => {
            const cart = pos.carts.get(id)!;
            return cart.lines
              .filter(({ item }) => item?.id === line.item.id)
              .map(({ quantity }) =>
                cart.kind === "sale" ? quantity : -quantity
              );
          })
          .reduce((a, b) => a + b, 0);
        expect(shop.onHand(line)).toBe(100 - sold / 10_000);
      }
    }
  );
});
