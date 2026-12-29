/// <reference lib="dom" />
// Every free text of the slip goes on to the next line and every amount keeps to one, as drawn on
// both widths of a receipt roll.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import {
  createDocTemplateStore,
  createOutputs,
  migrateDocTemplateSchema,
} from "@handijitcom/doc-template/sqlite";
import { accountLinePartial } from "@handijitcom/domain-party";
import { chromium } from "@playwright/test";
import type { Browser } from "@playwright/test";
import { afterAll, beforeAll, expect, test } from "vitest";

import { mergePosTexts, saleSlipData, saleSlipTemplate } from "../../lib/index";
import type { Cart } from "../../lib/index";
import {
  CUSTOMER,
  fill,
  item,
  kurus,
  pay,
  rate,
  request,
  setup,
} from "../support/pos";

const STYLES = [
  "@handijitcom/ui/tokens.css",
  "@handijitcom/document-theme/styles.css",
]
  .map((file) =>
    readFileSync(createRequire(import.meta.url).resolve(file), "utf8")
  )
  .join("\n");

const WORDS = "Güneydoğu Anadolu Kırtasiye Oyuncak ve Hediyelik Eşya ";
const UNBROKEN = "Çokuzunboşluksuzyazılmışbirad".repeat(5);
const LONG = `${WORDS}${UNBROKEN}`;

let browser: Browser;
beforeAll(async () => {
  // Playwright's own browser without a window, or the machine's Chrome.
  browser = await chromium
    .launch()
    .catch(() => chromium.launch({ channel: "chrome" }));
}, 60_000);
afterAll(() => browser.close());

/** A slip whose every free text is long, as the program prints it on a roll. */
const slip = (paper: "receipt-80" | "receipt-58"): string => {
  const { db, data, pos } = setup({
    methods: [{ id: "gold", label: LONG, refundAs: "cash" }],
    offers: ({ lines }) => [
      { label: LONG, shares: [{ lineId: lines[0]!.id, amount: kurus(4_500) }] },
    ],
  });
  migrateDocTemplateSchema(db);
  const cart = fill(
    pos,
    [
      item(LONG, 1_234_567, { item: null, code: "", unit: "metrekare" }),
      item("Kalem", 45),
    ],
    {
      staff: { id: "s1", name: LONG },
      customer: CUSTOMER,
      customerName: LONG,
    }
  );
  const { cart: sale } = pos.carts.complete(cart.id, cart.version, {
    requestId: request(),
    payments: [
      pay("gold", 100, { currency: "HAS-G", rate: rate(5_800) }),
      pay("cash", cart.total - 58_000),
    ],
  });
  const outputs = createOutputs({
    data,
    store: createDocTemplateStore(data),
    company: () => ({
      name: LONG,
      address: LONG,
      email: `${UNBROKEN}@ornek.com`,
      web: `${UNBROKEN}.com`,
      note: LONG,
    }),
    stylesheet: STYLES,
  });
  outputs.register({
    code: "sale-slip",
    layouts: {
      [paper]: {
        ...saleSlipTemplate({
          texts: mergePosTexts({ print: { notice: LONG } }),
          beforeFooter: accountLinePartial(),
        }),
        paper,
      },
    },
    data: (id, company) =>
      saleSlipData(
        pos.carts.get(id) as Cart,
        pos.payments.list({ cartId: id }),
        {
          company,
          methods: pos.methods,
          returnOf: LONG,
          account: {
            previous: "1.234.567,00 TL",
            document: "1.234.612,00 TL",
            paid: null,
            total: "2.469.179,00 TL",
          },
        }
      ),
  });
  outputs.install();
  const printed = outputs.render({ output: "sale-slip", record: sale.id });
  expect(printed.missing).toEqual([]);
  return printed.html;
};

test.each([
  ["receipt-80", 80],
  ["receipt-58", 58],
] as const)(
  "%s: no text runs off the roll and no amount or label breaks",
  async (paper, mm) => {
    const page = await browser.newPage();
    await page.emulateMedia({ media: "print" });
    await page.setContent(slip(paper));
    const drawn = await page.evaluate((width) => {
      const body = document.body;
      // The room between the page's margins, in which the print engine lays the slip out.
      const margin = [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules])
        .filter((rule) => rule instanceof CSSPageRule)
        .map((rule) => rule.style)
        .find((style) => style.marginLeft !== "");
      if (margin === undefined) throw new Error("the page has no margins");
      body.style.width = `calc(${width}mm - ${margin.marginLeft} - ${margin.marginRight})`;
      const { left, right } = body.getBoundingClientRect();
      const outside: string[] = [];
      const broken: string[] = [];
      const labels = ["Tarih", "Kasiyer", "Müşteri"];
      let whole = 0;
      const texts = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const text = node.nodeValue?.trim() ?? "";
        const range = document.createRange();
        range.selectNodeContents(node);
        const boxes = [...range.getClientRects()].filter(
          (box) => box.width > 0
        );
        if (text === "" || boxes.length === 0) continue;
        if (
          boxes.some((box) => box.left < left - 0.5 || box.right > right + 0.5)
        )
          outside.push(text.slice(0, 40));
        if (labels.includes(text) || /^-?[\d.]+,\d\d\b/.test(text)) {
          whole += 1;
          if (new Set(boxes.map((box) => Math.round(box.top))).size > 1)
            broken.push(text);
        }
      }
      return { room: right - left, outside, broken, whole };
    }, mm);
    await page.close();
    expect(drawn.room).toBeGreaterThan(((mm - 15) * 96) / 25.4);
    expect(drawn.room).toBeLessThan((mm * 96) / 25.4);
    expect(drawn.whole).toBeGreaterThan(11);
    expect(drawn).toMatchObject({ outside: [], broken: [] });
  }
);
