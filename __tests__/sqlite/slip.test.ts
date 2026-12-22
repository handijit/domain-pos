import {
  createDocTemplateStore,
  createOutputs,
  migrateDocTemplateSchema,
} from "@handijitcom/doc-template/sqlite";
import { accountLinePartial } from "@handijitcom/domain-party";
import { expect, test } from "vitest";

import {
  mergePosTexts,
  POS_TEXTS,
  SALE_SLIP_KEY,
  saleSlipData,
  saleSlipLive,
  saleSlipTemplate,
} from "../../lib/index";
import type { Cart } from "../../lib/index";
import {
  CUSTOMER,
  fill,
  item,
  kurus,
  pay,
  pct,
  qty,
  rate,
  request,
  setup,
} from "../support/pos";
import type { World } from "../support/pos";

const COMPANY = { name: "Köşe Market" };

/** The slip as a program prints it: through doc-template, kept as first printed. */
const printer = ({ db, data, pos }: World) => {
  migrateDocTemplateSchema(db);
  const outputs = createOutputs({
    data,
    store: createDocTemplateStore(data),
    company: () => COMPANY,
    stylesheet: "",
  });
  const cartOf = (id: string) => pos.carts.get(id) as Cart;
  outputs.register({
    code: "sale-slip",
    layouts: {
      "receipt-80": saleSlipTemplate({ beforeFooter: accountLinePartial() }),
    },
    data: (id, company) => {
      const cart = cartOf(id);
      return saleSlipData(cart, pos.payments.list({ cartId: id }), {
        company,
        methods: pos.methods,
        returnOf:
          cart.returnOfId === null ? null : cartOf(cart.returnOfId).receiptNo,
        account:
          cart.customer === null
            ? null
            : {
                previous: "100,00 TL",
                document: "50,00 TL",
                paid: null,
                total: "150,00 TL",
              },
      });
    },
    frozen: () => true,
    live: (id) => saleSlipLive(cartOf(id)),
  });
  outputs.install();
  return (record: string) => {
    const printed = outputs.render({ output: "sale-slip", record });
    expect(printed.missing).toEqual([]);
    expect([printed.paper, printed.widthMm]).toEqual(["receipt-80", 80]);
    return {
      html: printed.html,
      text: printed.html
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;|\u00a0/g, " ")
        .replace(/\s+/g, " "),
    };
  };
};

test("the slip says every figure of the sale, is kept as given and stamped once voided", () => {
  let label = "3 al 2 öde";
  const world = setup({
    methods: [{ id: "gold", label: "Altın", refundAs: "cash" }],
    offers: ({ lines }) => [
      { label, shares: [{ lineId: lines[0]!.id, amount: kurus(4_500) }] },
    ],
    specialBase: (line) =>
      line.name === "bilezik" ? { base: kurus(5_000), code: "805" } : null,
  });
  const { pos } = world;
  const print = printer(world);
  const cart = fill(
    pos,
    [
      item("Süt & kaymak", 45, { quantity: qty(3), vatRate: pct(1) }),
      item("kıyma", 650, {
        quantity: qty(0.456),
        unit: "kg",
        unitDecimals: 3,
        discount: { rate: pct(10) },
      }),
      item("bilezik", 1_000),
    ],
    {
      staff: { id: "s1", name: "Derya" },
      customer: CUSTOMER,
      customerName: "Ayşe {{total}} <b>",
    }
  );
  const cut = pos.carts.setDiscount(cart.id, cart.version, {
    amount: kurus(676),
  });
  expect(cut.total).toBe(135_000);
  const due = cut.total;
  const { cart: sale } = pos.carts.complete(cut.id, cut.version, {
    requestId: request(),
    payments: [
      pay("gold", 100, { currency: "HAS-G", rate: rate(5_800) }),
      pay("account", 10_000, { dueOn: "2027-01-22" }),
      pay("cash", due - 68_000 + 1_500),
    ],
  });
  const first = print(sale.id);
  for (const part of [
    "Köşe Market",
    "Satış 000001",
    "22.12.2026 10:00",
    "Kasiyer Derya",
    "Müşteri Ayşe {{total}} &lt;b&gt;",
    "Süt &amp; kaymak 3 × 45,00 135,00",
    "kıyma 0,456 kg × 650,00 296,40",
    "İndirim -29,64",
    "3 al 2 öde",
    "Satış indirimi",
    "KDV %20",
    "KDV %1",
    "KDV matrahı dışında",
    "Altın (",
    "Veresiye",
    "Son ödeme 22.01.2027",
    "Para üstü",
    "Önceki borcunuz 100,00 TL",
    "Mali değeri yoktur, bilgi amaçlıdır.",
  ])
    expect(first.text).toContain(part);
  expect(first.text).not.toContain("İPTAL");

  // The program's data moves on; the slip does not.
  label = "başka";
  expect(print(sale.id).html).toBe(first.html);
  pos.carts.void(sale.id, sale.version, "yanlış");
  const voided = print(sale.id);
  expect(voided.text).toContain("İPTAL EDİLDİ");
  expect(voided.text).toContain("Süt &amp; kaymak 3 × 45,00 135,00");
});

test("a return names its sale and prints its share of the campaign unnamed", () => {
  const world = setup({
    offers: ({ lines }) => [
      {
        label: "kampanya",
        shares: [{ lineId: lines[0]!.id, amount: kurus(1_000) }],
      },
    ],
  });
  const print = printer(world);
  const { pos } = world;
  const cart = fill(pos, [
    item("a", 100),
    item("elle yazılan", 5, { item: null }),
  ]);
  const { cart: sale } = pos.carts.complete(cart.id, cart.version, {
    requestId: request(),
    payments: [pay("cash", 9_500)],
  });
  const back = pos.returns.create({
    requestId: request(),
    saleId: sale.id,
    lines: sale.lines.map(({ id, quantity }) => ({ lineId: id, quantity })),
    reason: "x",
  });
  expect(back.cart.lines[1]?.item).toBeNull();
  const { text } = print(back.cart.id);
  expect(text).toContain("İade edilen satış 000001");
  expect(text).toContain(
    "Ara toplam 105,00 TL İndirim -10,00 TL Toplam 95,00 TL"
  );
  expect(text).not.toContain("kampanya");
});

test("an exchange's row is named; a way the program dropped keeps its id; own words", () => {
  const { pos } = setup();
  const cart = fill(pos, [item("a", 1)]);
  const { cart: sale, payments } = pos.carts.complete(cart.id, cart.version, {
    requestId: request(),
    payments: [pay("cash", 100)],
  });
  const texts = mergePosTexts({
    methods: { exchange: "Takas" },
    print: { notice: "a & <b> {{c}}", total: "GENEL" },
  });
  const [cash] = payments;
  const data = saleSlipData(
    sale,
    [
      { ...cash!, method: "exchange" },
      { ...cash!, method: "eski" },
    ],
    { company: COMPANY, methods: pos.methods, texts }
  );
  expect(data.payments.map(({ label }) => label)).toEqual(["Takas", "eski"]);
  const template = saleSlipTemplate({ texts });
  expect(template.key).toBe(SALE_SLIP_KEY);
  expect(template.source).toContain("a &amp; &lt;b&gt; \\{{c}}");
  expect(template.source).toContain("GENEL");
  // A cart not completed has no number to stamp.
  expect(saleSlipLive({ status: "open", receiptNo: null })).toEqual({
    document: { subtitle: "" },
    stamp: "",
  });
});

// "Bilgi fişi" is a fiscal cash register's own document, ended on 1/1/2027 (VUK Genel Tebliği
// Sıra No: 598): nothing the package says may carry its name.
test("the slip never takes the name of a cash register's document", () => {
  expect(saleSlipTemplate().name).toBe("Satış fişi (80 mm)");
  expect(saleSlipTemplate().source).toContain(
    "Mali değeri yoktur, bilgi amaçlıdır."
  );
  expect(JSON.stringify(POS_TEXTS).toLocaleLowerCase("tr")).not.toContain(
    "bilgi fişi"
  );
});
