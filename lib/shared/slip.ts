import type { TemplateDefinition } from "@handijitcom/doc-template";
import { BASE_CURRENCY, toDecimalText } from "@handijitcom/decimal";
import type { DocumentCompany } from "@handijitcom/document-theme";

import type { Cart, Payment, PaymentMethod } from "../types/model";
import { EXCHANGE_METHOD } from "./constants";
import { fillText, POS_TEXTS } from "./texts";
import type { PosTexts } from "./texts";

/** The key the slip is installed under in the program's template store. */
const SALE_SLIP_KEY = "pos.sale-slip";

/** What the slip's template reads (`saleSlipData`). */
type SaleSlipData = {
  company: DocumentCompany;
  document: { title: string; subtitle: string };
  /** "İPTAL EDİLDİ" once voided. */
  stamp: string;
  number: string;
  /** When it was completed. */
  completedAt: string;
  staff: string;
  customer: string;
  /** The number of the sale a return gives back. */
  returnOf: string;
  lines: {
    name: string;
    quantity: number;
    decimals: number;
    unit: string;
    unitPrice: number;
    amount: number;
    /** Below zero, or 0. */
    discount: number;
  }[];
  subtotal: number;
  /** The campaigns and the cart's discount, below zero. */
  discounts: { label: string; amount: number }[];
  total: number;
  vatRows: { label: string; vat: number }[];
  /** The part of the price outside the VAT base (özel matrah); 0 without one. */
  outsideVatBase: number;
  payments: {
    label: string;
    amount: number;
    currency: string;
    isForeign: boolean;
    amountBase: number;
    dueOn: string;
  }[];
  change: number;
  /** The program's own part (the account line of `@handijitcom/domain-party`), or null. */
  account: unknown;
};

/** The part of a slip that is born after it was given: `live` of doc-template's `createOutputs`. */
type SaleSlipLiveData = {
  document: Pick<SaleSlipData["document"], "subtitle">;
  stamp: string;
};

/** What `saleSlipData` takes beside the sale. */
type SaleSlipOptions = {
  company: DocumentCompany;
  methods: readonly PaymentMethod[];
  /** The number of the sale a return gives back. */
  returnOf?: string | null;
  account?: unknown;
  texts?: PosTexts;
};

/**
 * The stamp of a slip: that its sale was voided. Laid over a kept slip by `createOutputs`
 * (`frozen: () => true`), so an old slip printed again says it no longer counts.
 */
const saleSlipLive = (
  cart: Pick<Cart, "status" | "receiptNo">,
  texts: PosTexts = POS_TEXTS
): SaleSlipLiveData => {
  const stamp = cart.status === "voided" ? texts.print.voided : "";
  const number = cart.receiptNo ?? "";
  return {
    document: { subtitle: stamp === "" ? number : `${number} ${stamp}` },
    stamp,
  };
};

/** What the slip of a completed cart prints; every figure is the sale's own as it was completed. */
const saleSlipData = (
  cart: Cart,
  payments: readonly Payment[],
  {
    company,
    methods,
    returnOf = null,
    account = null,
    texts = POS_TEXTS,
  }: SaleSlipOptions
): SaleSlipData => {
  const { print } = texts;
  const live = saleSlipLive(cart, texts);
  const { totals } = cart;
  // A void's reversals are not the slip's: the stamp says it.
  const taken = payments.filter((payment) => payment.reversesId === null);
  const labelOf = (id: string): string =>
    id === EXCHANGE_METHOD
      ? texts.methods.exchange
      : (methods.find((method) => method.id === id)?.label ?? id);
  // A return's lines carry their share of the campaigns, whose names stay with the sale.
  const named = cart.offers.map(({ label, amount }) => ({
    label,
    amount: -amount,
  }));
  return {
    company,
    document: { title: print.titles[cart.kind], ...live.document },
    stamp: live.stamp,
    number: cart.receiptNo as string,
    completedAt: cart.completedAt as string,
    staff: cart.staffName,
    customer: cart.customerName,
    returnOf: returnOf ?? "",
    lines: cart.lines.map((line) => ({
      name: line.name,
      quantity: line.quantity,
      decimals: line.unitDecimals,
      unit: line.unit,
      unitPrice: line.unitPrice,
      amount: line.gross,
      discount: 0 - line.lineDiscount,
    })),
    subtotal: totals.gross - totals.lineDiscount,
    discounts: [
      ...(named.length > 0
        ? named
        : [{ label: print.discount, amount: 0 - totals.offerDiscount }]),
      { label: print.cartDiscount, amount: 0 - totals.cartDiscount },
    ].filter(({ amount }) => amount !== 0),
    total: cart.total,
    vatRows: totals.vatRows.map(({ rate, vat }) => ({
      label: fillText(print.vat, {
        rate: toDecimalText(rate, 2).replace(".", ","),
      }),
      vat,
    })),
    outsideVatBase: totals.vatRows.reduce(
      (all, row) => all + row.outsideVatBase,
      0
    ),
    payments: taken.map((payment) => ({
      label: labelOf(payment.method),
      amount: payment.amount,
      currency: payment.currency,
      isForeign: payment.currency !== BASE_CURRENCY,
      amountBase: payment.amountBase + payment.change,
      dueOn: payment.dueOn ?? "",
    })),
    change: taken.reduce((all, payment) => all + payment.change, 0),
    account,
  };
};

// A label goes into the template's text: written as HTML, never read as a tag of its language.
const escaped = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{\{/g, "\\{{");

/**
 * The 80 mm slip of a sale, a purchase or a return, for `@handijitcom/doc-template`: install it in
 * the program's template store and render `saleSlipData` with it. The look is
 * `@handijitcom/document-theme`'s. `beforeFooter` is template source the program puts in before
 * the notice (the account line: "Önceki borcunuz + Bu belge − Ödenen = Toplam borcunuz").
 */
const saleSlipTemplate = ({
  texts = POS_TEXTS,
  beforeFooter = "",
}: { texts?: PosTexts; beforeFooter?: string } = {}): TemplateDefinition => {
  const p = texts.print;
  // Only an amount keeps to one line: a word longer than the roll goes on to the next.
  const amount = (value: string): string => `<span class="num">${value}</span>`;
  // A label beside a long name breaks between its words only.
  const said = (label: string, value: string): string =>
    `<tr><td style="overflow-wrap: normal">${label}</td>${value}</tr>`;
  const row = (label: string, value: string): string =>
    `<tr><td>${label}</td><td class="num">${value}</td></tr>`;
  const fact = (field: string, label: string): string =>
    `{{#if ${field}}}${said(escaped(label), `<td>{{${field}}}</td>`)}{{/if}}`;
  return Object.freeze({
    key: SALE_SLIP_KEY,
    name: p.slipName,
    kind: "receipt",
    paper: "receipt-80",
    source: `<div style="overflow-wrap: anywhere">
{{> letterhead}}
{{#if stamp}}<p class="hd-note"><strong>{{stamp}}</strong></p>{{/if}}
<table class="hd-table">
<tbody>
${said(escaped(p.date), '<td class="num">{{completedAt | datetime}}</td>')}
${fact("returnOf", p.returnOf)}
${fact("staff", p.staff)}
${fact("customer", p.customer)}
</tbody>
</table>
<table class="hd-table">
<tbody>
{{#each lines as line}}<tr><td>{{line.name}}<br>{{line.quantity | quantity:line.decimals:line.unit}} × ${amount("{{line.unitPrice | price}}")}</td><td class="num">{{line.amount | amount}}</td></tr>
{{#if line.discount}}${row(escaped(p.discount), "{{line.discount | amount}}")}{{/if}}{{/each}}
</tbody>
</table>
<table class="hd-totals">
{{#if discounts}}${row(escaped(p.subtotal), "{{subtotal | money}}")}
{{#each discounts as discount}}${row("{{discount.label}}", "{{discount.amount | money}}")}{{/each}}{{/if}}
${row(escaped(p.total), "{{total | money}}")}
</table>
<table class="hd-table">
<tbody>
{{#each vatRows as vatRow}}${row("{{vatRow.label}}", "{{vatRow.vat | amount}}")}{{/each}}
{{#if outsideVatBase}}${row(escaped(p.outsideVatBase), "{{outsideVatBase | amount}}")}{{/if}}
</tbody>
</table>
<table class="hd-table">
<tbody>
{{#each payments as payment}}${row(`{{payment.label}}{{#if payment.isForeign}} (${amount("{{payment.amount | money:payment.currency}}")}){{/if}}`, "{{payment.amountBase | money}}")}
{{#if payment.dueOn}}${row(escaped(p.dueOn), "{{payment.dueOn | day}}")}{{/if}}{{/each}}
{{#if change}}${row(escaped(p.change), "{{change | money}}")}{{/if}}
</tbody>
</table>
${beforeFooter}
<p class="hd-note">${escaped(p.notice)}</p>
{{> footer}}
</div>`,
  });
};

export { SALE_SLIP_KEY, saleSlipData, saleSlipLive, saleSlipTemplate };
export type { SaleSlipData, SaleSlipLiveData, SaleSlipOptions };
