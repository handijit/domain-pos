import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterAll, describe, expect, test } from "vitest";

import type { CompleteInput, PaymentInput } from "../../lib/index";
import {
  contents,
  CUSTOMER,
  expectSound,
  fill,
  item,
  kurus,
  openDb,
  pay,
  qty,
  rate,
  refusal,
  request,
  sell,
  setup,
  short,
} from "../support/pos";

describe("paying", () => {
  test("cash with change: the till gets the net, the slip knows the note", () => {
    const { pos, told } = setup();
    const { cart, payments, isReplay, exchange } = sell(
      pos,
      [item("a", 187.5)],
      [pay("cash", 20_000)]
    );
    expect(cart).toMatchObject({
      status: "completed",
      receiptNo: "000001",
      businessDay: "2026-12-22",
      total: 18_750,
    });
    expect(payments).toMatchObject([
      { amount: 20_000, change: 1_250, amountBase: 18_750, direction: 1 },
    ]);
    expect([isReplay, exchange]).toEqual([false, null]);
    expect(told.money).toEqual(["cash-TRY 18750"]);
    expect(told.goods).toEqual(["sale -1 a:1"]);
    expect(told.credit).toEqual([]);
  });

  test("split over card, dollars and gold: each into its own till, the change in lira", () => {
    const { pos, told, db } = setup({
      methods: [{ id: "gold", label: "Altın", refundAs: "cash" }],
    });
    const { payments } = sell(
      pos,
      [item("bilezik", 50_000)],
      [
        pay("card", 1_000_000),
        // 5,125 g of pure gold at 5 800 TL is 29 725 TL.
        pay("gold", 5_125, { currency: "HAS-G", rate: rate(5_800) }),
        // 250 dollars at 42,10 is 10 525 TL: 250 TL over.
        pay("cash", 25_000, { currency: "USD", rate: rate(42.1) }),
      ]
    );
    expect(
      payments.map(({ amountBase, change }) => [amountBase, change])
    ).toEqual([
      [1_000_000, 0],
      [2_972_500, 0],
      [1_027_500, 25_000],
    ]);
    expect(told.money).toEqual([
      "card-TRY 1000000",
      "gold-HAS-G 5125",
      "cash-USD 25000",
      "cash-TRY -25000",
    ]);
    expect(payments[2]?.changeAccount?.id).toBe("cash-TRY");
    expectSound(db);
  });

  test("lira is broken before a foreign note", () => {
    const { pos, told } = setup();
    sell(
      pos,
      [item("a", 500)],
      [
        pay("cash", 1_000, { currency: "USD", rate: rate(42) }),
        pay("cash", 10_000),
      ]
    );
    expect(told.money).toEqual(["cash-USD 1000", "cash-TRY 8000"]);
  });

  test("missing, over by card, wrong rows: refused and nothing written", () => {
    const { pos, db, told } = setup();
    const cart = fill(pos, [item("a", 100)], { customer: CUSTOMER });
    const before = contents(db);
    const tryPay = (payments: PaymentInput[], id = cart.id) =>
      refusal(() =>
        pos.carts.complete(id, cart.version, {
          requestId: request(),
          payments,
        })
      );
    expect(tryPay([pay("cash", 4_000)])).toMatchObject({
      reason: "paymentMissing",
      message: expect.stringMatching(
        /^Ödeme eksik: .*60,00.* daha alınmalı\.$/
      ) as string,
      details: { remaining: 6_000 },
    });
    expect(tryPay([pay("card", 10_001)])).toMatchObject({
      reason: "paymentOver",
      details: { excess: 1 },
    });
    // The cash covers what is over; a card's excess beyond it is refused.
    expect(tryPay([pay("card", 10_500), pay("cash", 100)]).details).toEqual({
      excess: 500,
    });
    expect(tryPay([pay("account", 5_000), pay("account", 5_000)]).reason).toBe(
      "oneOnAccount"
    );
    expect(
      tryPay([
        pay("senet", 1),
        pay("cash", 0),
        pay("cash", 5, { currency: "XXQ" }),
        pay("cash", 5, { currency: "EUR" }),
        pay("account", 5, { currency: "EUR", rate: rate(50) }),
        pay("cash", 5, { account: { type: "x", id: "" }, dueOn: "2026-02-30" }),
        pay("cash", 5, { detail: [] as unknown as Record<string, never> }),
      ]).fields
    ).toEqual({
      "payments.0.method": "Bu programda olmayan bir ödeme şekli.",
      "payments.1.amount": "1 ile 100000000000 arasında bir tam sayı girin.",
      "payments.2.currency": "Tanımlı bir para birimi seçin.",
      "payments.2.rate": "Kur girin.",
      "payments.3.rate": "Kur girin.",
      "payments.4.currency": "Veresiye yalnız lirayla yazılır.",
      "payments.5.account":
        "Kayıt türü <paket>.<varlık> biçiminde ve kimliğiyle birlikte olmalı.",
      "payments.5.dueOn": "Geçerli bir tarih girin (GG.AA.YYYY).",
      "payments.6.detail": "Geçerli bir değer girin.",
    });
    expect(
      refusal(() =>
        pos.carts.complete(
          cart.id,
          cart.version,
          {} as unknown as CompleteInput
        )
      ).fields
    ).toHaveProperty("requestId");
    expect(contents(db)).toEqual(before);
    expect(told).toMatchObject({ goods: [], money: [], credit: [] });
  });

  test("a free sale needs no payment", () => {
    const { pos, told, db } = setup();
    const { payments, cart } = sell(pos, [item("numune", 0)], []);
    expect([payments, cart.total]).toEqual([[], 0]);
    expect(told.money).toEqual([]);
    // A note put down for it is given back whole: no movement.
    sell(pos, [item("numune", 0)], [pay("cash", 100)]);
    expect(told.money).toEqual([]);
    expectSound(db);
  });

  test("a sale on account wants a customer and writes the debt, not the till", () => {
    const { pos, told } = setup();
    expect(
      refusal(() => sell(pos, [item("a", 100)], [pay("account", 10_000)]))
    ).toMatchObject({
      reason: "customerRequired",
      fields: { customer: "Veresiye için müşteri seçin." },
    });
    const { payments } = sell(
      pos,
      [item("a", 100)],
      [pay("cash", 4_000), pay("account", 6_000, { dueOn: "2027-01-22" })],
      { customer: CUSTOMER }
    );
    expect(payments[1]).toMatchObject({
      customer: CUSTOMER,
      account: null,
      dueOn: "2027-01-22",
      amountBase: 6_000,
    });
    expect(told.money).toEqual(["cash-TRY 4000"]);
    expect(told.credit).toEqual(["sale 6000"]);
  });

  test("a purchase over the counter: goods in, money out", () => {
    const { pos, told, db } = setup();
    const { cart, payments } = sell(
      pos,
      [item("hurda", 1_000)],
      [pay("transfer", 100_000, { detail: { gram: 3 } })],
      { kind: "purchase" }
    );
    expect(cart.kind).toBe("purchase");
    expect(payments[0]).toMatchObject({ direction: -1, detail: { gram: 3 } });
    expect(told.goods).toEqual(["purchase 1 hurda:1"]);
    expect(told.money).toEqual(["transfer-TRY -100000"]);
    // Paid with a 20 dollar note, the seller gives lira back into the till.
    sell(
      pos,
      [item("hurda", 800)],
      [pay("cash", 2_000, { currency: "USD", rate: rate(42) })],
      { kind: "purchase" }
    );
    expect(told.money.slice(1)).toEqual(["cash-USD -2000", "cash-TRY 4000"]);
    expect(refusal(() => pos.returns.returnable(cart.id)).reason).toBe(
      "notSale"
    );
    expectSound(db);
  });

  test("the account picked wins over the program's; the number may be the engine's", () => {
    const { pos } = setup({ number: ({ kind, day }) => `${kind}/${day}/1` });
    const till = { type: "treasury.account", id: "kasa-2" };
    const { cart, payments } = sell(
      pos,
      [item("a", 1)],
      [pay("cash", 100, { account: till })]
    );
    expect(payments[0]?.account).toEqual(till);
    expect(cart.receiptNo).toBe("sale/2026-12-22/1");
  });
});

describe("the same save twice", () => {
  test("answers the same sale and writes nothing; the id serves no other cart", () => {
    const { pos, db, told } = setup();
    const cart = fill(pos, [item("a", 100)]);
    const input = { requestId: request(), payments: [pay("cash", 10_000)] };
    const first = pos.carts.complete(cart.id, cart.version, input);
    const after = contents(db);
    const again = pos.carts.complete(cart.id, cart.version, input);
    expect(again).toEqual({ ...first, isReplay: true });
    expect(contents(db)).toEqual(after);
    expect(told.goods).toHaveLength(1);
    // Another press with a new id finds the sale done.
    expect(
      refusal(() =>
        pos.carts.complete(cart.id, cart.version, {
          ...input,
          requestId: request(),
        })
      ).details
    ).toEqual({ status: "completed" });
    const other = fill(pos, [item("b", 1)]);
    expect(
      refusal(() => pos.carts.complete(other.id, other.version, input)).reason
    ).toBe("requestReused");
  });
});

describe("one transaction", () => {
  test("a refusal of any port undoes the sale, its number and what the others wrote", () => {
    for (const at of ["check", "goods", "money", "credit"]) {
      const { pos, db, data } = setup();
      db.exec("CREATE TABLE port_log (name TEXT) STRICT");
      const write = (name: string) => () => {
        db.prepare("INSERT INTO port_log VALUES (?)").run(name);
        if (name === at) throw new Error(`${name}: ALREADY_SOLD`);
      };
      const cart = fill(pos, [item("yüzük", 100)], { customer: CUSTOMER });
      const strict = setup(
        {
          check: write("check"),
          goods: { post: write("goods"), reverse: write("goods") },
          money: { post: write("money"), reverse: write("money") },
          credit: { set: write("credit") },
        },
        db
      ).pos;
      const before = contents(db);
      const input = {
        requestId: request(),
        payments: [pay("cash", 5_000), pay("account", 5_000)],
      };
      expect(() => strict.carts.complete(cart.id, cart.version, input)).toThrow(
        `${at}: ALREADY_SOLD`
      );
      expect(contents(db)).toEqual(before);
      expect(db.prepare("SELECT * FROM port_log").all()).toEqual([]);
      // The same request goes through once the cause is gone.
      expect(
        pos.carts.complete(cart.id, cart.version, input).cart.receiptNo
      ).toBe("000001");
      // The host's own transaction takes the sale with it.
      const next = fill(pos, [item("b", 1)]);
      expect(() =>
        data.transaction(() => {
          pos.carts.complete(next.id, next.version, {
            requestId: request(),
            payments: [pay("cash", 100)],
          });
          throw new Error("host");
        })
      ).toThrow("host");
      expect(pos.carts.get(next.id)?.status).toBe("open");
    }
  });
});

describe("a power cut", () => {
  const folder = mkdtempSync(join(tmpdir(), "pos-"));
  afterAll(() => {
    rmSync(folder, { recursive: true });
  });

  test("the cart is there again; a sale cut in the middle never was", () => {
    const path = join(folder, "a.db");
    const cut = join(folder, "b.db");
    const db = openDb(path);
    db.exec("PRAGMA journal_mode = WAL");
    // The power goes while the money is being written: the disk as it is at that moment.
    const { pos } = setup(
      {
        money: {
          post: () => {
            copyFileSync(path, cut);
            copyFileSync(`${path}-wal`, `${cut}-wal`);
          },
          reverse: () => undefined,
        },
      },
      db
    );
    const cart = fill(pos, [item("süt", 45), item("çay", 90)]);
    const input = { requestId: request(), payments: [pay("cash", 13_500)] };
    pos.carts.complete(cart.id, cart.version, input);
    db.close();

    const reopened = new DatabaseSync(cut);
    const after = setup({}, reopened);
    const restored = after.pos.carts.current();
    expect(restored.isRestored).toBe(true);
    expect(restored.cart).toEqual(cart);
    expect(after.pos.payments.list({})).toEqual([]);
    // The screen sends the save it never got an answer to.
    expect(
      after.pos.carts.complete(cart.id, cart.version, input)
    ).toMatchObject({ isReplay: false, cart: { receiptNo: "000001" } });
    expectSound(reopened);
    reopened.close();
  });
});

describe("voiding", () => {
  test("reverses goods, money and debt once, with a reason", () => {
    const { pos, told, db } = setup();
    const { cart } = sell(
      pos,
      [item("a", 100)],
      [
        pay("cash", 100, { currency: "USD", rate: rate(42) }),
        pay("account", 5_800),
      ],
      { customer: CUSTOMER }
    );
    expect(
      refusal(() => pos.carts.void(cart.id, cart.version, " ")).fields
    ).toHaveProperty("reason");
    expect(() => pos.carts.void(cart.id, 1, "x")).toThrow(
      expect.objectContaining({ code: "VERSION_CONFLICT" })
    );
    const voided = pos.carts.void(cart.id, cart.version, "yanlış müşteri");
    expect(voided).toMatchObject({
      status: "voided",
      voidReason: "yanlış müşteri",
      total: 10_000,
    });
    expect(told.goods.at(-1)).toBe("undo sale");
    expect(told.money.at(-1)).toBe("undo cash -4200");
    expect(told.credit).toEqual(["sale 5800", "sale 0"]);
    const rows = pos.payments.list({ cartId: cart.id });
    expect(rows.map(({ direction }) => direction)).toEqual([1, 1, -1, -1]);
    expect(rows[0]?.reversedBy).toBe(rows[2]?.id);
    expect(
      refusal(() => pos.carts.void(cart.id, voided.version, "x")).reason
    ).toBe("cartStatus");
    expect(refusal(() => pos.returns.returnable(cart.id)).reason).toBe(
      "notSale"
    );
    expectSound(db);
  });

  test("only in its own cash session; without one, on its own day", () => {
    let session: string | null = "gün-1";
    const { pos, setDay } = setup({ session: () => session });
    const one = sell(pos, [item("a", 1)]).cart;
    session = "gün-2";
    expect(refusal(() => pos.carts.void(one.id, one.version, "x")).reason).toBe(
      "otherSession"
    );
    session = "gün-1";
    setDay("2026-12-23");
    // A session that runs past midnight is still its own.
    expect(pos.carts.void(one.id, one.version, "x").status).toBe("voided");
    session = null;
    const card = sell(pos, [item("a", 1)], [pay("card", 100)]).cart;
    expect(card.sessionRef).toBeNull();
    session = "gün-3";
    expect(pos.carts.void(card.id, card.version, "x").status).toBe("voided");

    const plain = setup();
    const late = sell(plain.pos, [item("a", 1)]).cart;
    plain.setDay("2026-12-23");
    expect(
      refusal(() => plain.pos.carts.void(late.id, late.version, "x")).message
    ).toBe(
      "Satışın kasa günü kapanmış; iptal edilemez. Bunun yerine iade alın."
    );
  });

  test("not once goods came back; a return is voided first", () => {
    const { pos, told, db } = setup();
    const { cart } = sell(
      pos,
      [item("a", 100, { quantity: qty(2) })],
      [pay("account", 20_000)],
      { customer: CUSTOMER }
    );
    const back = pos.returns.create({
      requestId: request(),
      saleId: cart.id,
      lines: [{ lineId: cart.lines[0]!.id, quantity: qty(1) }],
      reason: "fazla",
    });
    expect(told.credit.at(-1)).toBe("sale 10000");
    expect(
      refusal(() => pos.carts.void(cart.id, cart.version, "x")).reason
    ).toBe("hasReturns");
    pos.carts.void(back.cart.id, back.cart.version, "yanlış");
    expect(told.credit.at(-1)).toBe("sale 20000");
    expect(pos.returns.returnable(cart.id)[0]?.returnable).toBe(qty(2));
    pos.carts.void(cart.id, cart.version, "x");
    expect(told.credit.at(-1)).toBe("sale 0");
    expectSound(db);
  });
});

describe("the methods of a program", () => {
  test("the shipped six under other words, new ones after", () => {
    const { pos } = setup({
      methods: [{ id: "transfer", label: "EFT" }],
      texts: { methods: { cash: "Peşin" } },
    });
    expect(pos.methods.map(({ label }) => label)).toEqual([
      "Peşin",
      "Kart",
      "EFT",
      "Yemek kartı",
      "Veresiye",
      "Diğer",
    ]);
  });

  test("payment totals of a day by method are a plain sum", () => {
    const { pos } = setup();
    const { payments } = sell(
      pos,
      [item("a", 3)],
      [pay("cash", 100), pay("card", 200)]
    );
    expect(short(payments)).toEqual({ cash: 100, card: 200 });
    expect(kurus(300)).toBe(300);
  });
});
