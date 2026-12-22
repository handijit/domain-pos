import { defineTable, schemaTable } from "@handijitcom/data";

const PREFIX = "pos_";

// The module's tables as `@handijitcom/data`'s table registry knows them (ORTAK §2); the store, the
// export archive and the journal read these declarations and `POS_SCHEMA_SQL` makes the same
// tables.

const cart = defineTable({
  name: "pos_cart",
  prefix: PREFIX,
  class: "main",
  columns: {
    kind: { type: "text" },
    status: { type: "text" },
    // The screen's id of the save: the same save sent twice is written once.
    request_id: { type: "text", nullable: true, businessKey: true },
    staff_id: { type: "text", nullable: true },
    staff_name: { type: "text" },
    customer_type: { type: "text", nullable: true },
    customer_id: { type: "text", nullable: true },
    customer_name: { type: "text" },
    note: { type: "text" },
    // Goes up with every write of a line, so the cart's version covers its lines too.
    revision: { type: "integer" },
    discount_rate: { type: "integer", scale: "pct2" },
    discount_amount: { type: "integer", scale: "kurus" },
    discount_reason: { type: "text" },
    held_at: { type: "instant", nullable: true },
    completed_at: { type: "instant", nullable: true },
    business_day: { type: "date", nullable: true },
    receipt_no: { type: "text", nullable: true },
    session_ref: { type: "text", nullable: true },
    total: { type: "integer", scale: "kurus", nullable: true },
    offers: { type: "json" },
    voided_at: { type: "instant", nullable: true },
    void_reason: { type: "text" },
    return_of_id: { type: "id", nullable: true, references: "pos_cart" },
    return_reason: { type: "text" },
    exchange_sale_id: { type: "id", nullable: true, references: "pos_cart" },
  },
  search: ["receipt_no", "customer_name", "note"],
  description:
    "A cart (satış): a sale, a purchase over the counter or a return; filled, held, completed with its number and day, voided or cancelled. The total is written when it is completed.",
});

const line = defineTable({
  name: "pos_cart_line",
  prefix: PREFIX,
  class: "main",
  columns: {
    cart_id: { type: "id", references: "pos_cart" },
    seq: { type: "integer" },
    item_type: { type: "text", nullable: true },
    item_id: { type: "text", nullable: true },
    code: { type: "text", nullable: true },
    name: { type: "text" },
    quantity: { type: "integer", scale: "qty4" },
    unit: { type: "text" },
    unit_decimals: { type: "integer" },
    unit_price: { type: "integer", scale: "price4" },
    list_price: { type: "integer", scale: "price4" },
    fixed_amount: { type: "integer", scale: "kurus", nullable: true },
    vat_rate: { type: "integer", scale: "pct2" },
    exemption_code: { type: "text", nullable: true },
    unit_ref_type: { type: "text", nullable: true },
    unit_ref_id: { type: "text", nullable: true },
    price_basis: { type: "json", nullable: true },
    discount_rate: { type: "integer", scale: "pct2" },
    discount_amount: { type: "integer", scale: "kurus" },
    reason: { type: "text" },
    return_of_line_id: {
      type: "id",
      nullable: true,
      references: "pos_cart_line",
    },
    // The line's money, written when the cart is completed.
    special_vat_base: { type: "integer", scale: "kurus", nullable: true },
    gross: { type: "integer", scale: "kurus", nullable: true },
    line_discount: { type: "integer", scale: "kurus", nullable: true },
    offer_discount: { type: "integer", scale: "kurus", nullable: true },
    cart_discount: { type: "integer", scale: "kurus", nullable: true },
    total: { type: "integer", scale: "kurus", nullable: true },
    vat: { type: "integer", scale: "kurus", nullable: true },
    vat_base: { type: "integer", scale: "kurus", nullable: true },
  },
  description:
    "A line of a cart: the item, its quantity, price and discount, the one piece sold and how the price was made; its money is fixed when the cart is completed.",
});

const payment = defineTable({
  name: "pos_payment",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    cart_id: { type: "id", references: "pos_cart" },
    seq: { type: "integer" },
    method: { type: "text" },
    direction: { type: "integer" },
    currency: { type: "text" },
    rate: { type: "integer", scale: "rate6", nullable: true },
    amount: { type: "integer", scale: "kurus" },
    change_amount: { type: "integer", scale: "kurus" },
    amount_base: { type: "integer", scale: "kurus" },
    account_type: { type: "text", nullable: true },
    account_id: { type: "text", nullable: true },
    change_account_type: { type: "text", nullable: true },
    change_account_id: { type: "text", nullable: true },
    customer_type: { type: "text", nullable: true },
    customer_id: { type: "text", nullable: true },
    due_on: { type: "date", nullable: true },
    reason: { type: "text" },
    detail: { type: "json", nullable: true },
    business_day: { type: "date" },
    occurred_at: { type: "instant" },
    reverses_id: { type: "id", nullable: true, references: "pos_payment" },
    reversed_by: {
      type: "id",
      nullable: true,
      link: true,
      references: "pos_payment",
    },
  },
  description:
    "A payment of a completed cart in its own currency, its change and what it counts for in lira; a void adds a reversal, reversed_by its bond column.",
});

/** Every table of the module, a referenced table before its referrers. */
const POS_TABLES = Object.freeze({
  cart,
  line,
  payment,
  schema: schemaTable(PREFIX),
});

export { POS_TABLES };
