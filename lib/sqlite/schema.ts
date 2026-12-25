import {
  COMMON_COLUMNS_SQL,
  migrateModule,
  moduleSchemaVersion,
  SEARCH_COLUMN_SQL,
} from "@handijitcom/data/sqlite";
import type {
  ModuleStep,
  SqlConnection,
  Transaction,
} from "@handijitcom/data/sqlite";

import { POS_TABLES } from "./tables";

const PAIR = (role: string): string =>
  `CHECK ((${role}_type IS NULL) = (${role}_id IS NULL))`;
const DAY = (column: string): string =>
  `CHECK (${column} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')`;

/**
 * The module's tables (declared in `POS_TABLES`), in one step: the first version.
 *
 * - A staff member, a customer, an item, a piece and a cash account are polymorphic references
 *   (ORTAK §2): the module needs no other package's tables. An engine's own table may point at
 *   `pos_cart`, `pos_cart_line` and `pos_payment`.
 * - A cart's and a line's money is written once, when the cart is completed; until then it is
 *   worked out from the lines at every read.
 * - `pos_payment` is only ever added to. Amounts are above zero and `direction` tells the way:
 *   what a cart's live payments count for adds up to its total.
 * - `request_id` is unique among live carts: one save writes one sale or return.
 */
const POS_SCHEMA_SQL = `
CREATE TABLE pos_cart (
  ${COMMON_COLUMNS_SQL},
  kind TEXT NOT NULL CHECK (kind IN ('sale', 'purchase', 'return')),
  status TEXT NOT NULL CHECK (status IN ('open', 'held', 'completed', 'voided', 'cancelled')),
  request_id TEXT,
  staff_id TEXT,
  staff_name TEXT NOT NULL DEFAULT '',
  customer_type TEXT,
  customer_id TEXT,
  customer_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 0,
  discount_rate INTEGER NOT NULL DEFAULT 0 CHECK (discount_rate BETWEEN 0 AND 10000),
  discount_amount INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  discount_reason TEXT NOT NULL DEFAULT '',
  held_at TEXT,
  completed_at TEXT,
  business_day TEXT ${DAY("business_day")},
  receipt_no TEXT,
  session_ref TEXT,
  total INTEGER CHECK (total >= 0),
  offers TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(offers)),
  voided_at TEXT,
  void_reason TEXT NOT NULL DEFAULT '',
  return_of_id TEXT REFERENCES pos_cart (id),
  return_reason TEXT NOT NULL DEFAULT '',
  exchange_sale_id TEXT REFERENCES pos_cart (id),
  ${SEARCH_COLUMN_SQL},
  ${PAIR("customer")},
  CHECK ((kind = 'return') = (return_of_id IS NOT NULL)),
  CHECK ((completed_at IS NULL) = (receipt_no IS NULL)),
  CHECK ((completed_at IS NULL) = (business_day IS NULL)),
  CHECK ((completed_at IS NULL) = (total IS NULL))
);
CREATE INDEX pos_cart_status_idx ON pos_cart (status, kind) WHERE deleted_at IS NULL;
CREATE INDEX pos_cart_newest_idx ON pos_cart (COALESCE(completed_at, created_at), id)
  WHERE deleted_at IS NULL;
CREATE INDEX pos_cart_day_idx ON pos_cart (business_day, kind) WHERE deleted_at IS NULL;
CREATE INDEX pos_cart_receipt_idx ON pos_cart (receipt_no) WHERE receipt_no IS NOT NULL;
CREATE INDEX pos_cart_customer_idx ON pos_cart (customer_id, customer_type)
  WHERE customer_id IS NOT NULL;
CREATE INDEX pos_cart_return_idx ON pos_cart (return_of_id) WHERE return_of_id IS NOT NULL;
CREATE INDEX pos_cart_exchange_idx ON pos_cart (exchange_sale_id)
  WHERE exchange_sale_id IS NOT NULL;
CREATE UNIQUE INDEX pos_cart_request_idx ON pos_cart (request_id)
  WHERE request_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE pos_cart_line (
  ${COMMON_COLUMNS_SQL},
  cart_id TEXT NOT NULL REFERENCES pos_cart (id),
  seq INTEGER NOT NULL,
  item_type TEXT,
  item_id TEXT,
  code TEXT,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL DEFAULT '',
  unit_decimals INTEGER NOT NULL DEFAULT 0 CHECK (unit_decimals BETWEEN 0 AND 4),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  list_price INTEGER NOT NULL CHECK (list_price >= 0),
  fixed_amount INTEGER CHECK (fixed_amount >= 0),
  vat_rate INTEGER NOT NULL CHECK (vat_rate BETWEEN 0 AND 10000),
  exemption_code TEXT,
  unit_ref_type TEXT,
  unit_ref_id TEXT,
  price_basis TEXT CHECK (price_basis IS NULL OR json_valid(price_basis)),
  discount_rate INTEGER NOT NULL DEFAULT 0 CHECK (discount_rate BETWEEN 0 AND 10000),
  discount_amount INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  reason TEXT NOT NULL DEFAULT '',
  return_of_line_id TEXT REFERENCES pos_cart_line (id),
  special_vat_base INTEGER,
  gross INTEGER,
  line_discount INTEGER,
  offer_discount INTEGER,
  cart_discount INTEGER,
  total INTEGER CHECK (total IS NULL OR total = gross - line_discount - offer_discount - cart_discount),
  vat INTEGER CHECK (vat IS NULL OR vat BETWEEN 0 AND total),
  vat_base INTEGER CHECK (vat_base IS NULL OR vat_base BETWEEN 0 AND total - vat),
  ${PAIR("item")},
  ${PAIR("unit_ref")}
);
CREATE INDEX pos_cart_line_cart_idx ON pos_cart_line (cart_id, seq) WHERE deleted_at IS NULL;
CREATE INDEX pos_cart_line_item_idx ON pos_cart_line (item_id, item_type)
  WHERE item_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX pos_cart_line_return_idx ON pos_cart_line (return_of_line_id)
  WHERE return_of_line_id IS NOT NULL;

CREATE TABLE pos_payment (
  ${COMMON_COLUMNS_SQL},
  cart_id TEXT NOT NULL REFERENCES pos_cart (id),
  seq INTEGER NOT NULL,
  method TEXT NOT NULL,
  direction INTEGER NOT NULL CHECK (direction IN (-1, 1)),
  currency TEXT NOT NULL,
  rate INTEGER CHECK (rate > 0),
  amount INTEGER NOT NULL CHECK (amount > 0),
  change_amount INTEGER NOT NULL DEFAULT 0 CHECK (change_amount >= 0),
  amount_base INTEGER NOT NULL CHECK (amount_base >= 0),
  account_type TEXT,
  account_id TEXT,
  change_account_type TEXT,
  change_account_id TEXT,
  customer_type TEXT,
  customer_id TEXT,
  due_on TEXT ${DAY("due_on")},
  reason TEXT NOT NULL DEFAULT '',
  detail TEXT CHECK (detail IS NULL OR json_valid(detail)),
  business_day TEXT NOT NULL ${DAY("business_day")},
  occurred_at TEXT NOT NULL,
  reverses_id TEXT REFERENCES pos_payment (id),
  reversed_by TEXT REFERENCES pos_payment (id),
  ${PAIR("account")},
  ${PAIR("change_account")},
  ${PAIR("customer")},
  CHECK ((currency = 'TRY') = (rate IS NULL)),
  CHECK (currency <> 'TRY' OR amount = amount_base + change_amount)
);
CREATE INDEX pos_payment_cart_idx ON pos_payment (cart_id, seq);
CREATE INDEX pos_payment_day_idx ON pos_payment (business_day, method);
`;

/** A cart's lines by its index, the removed ones too: a line's place and a closed cart's count ask both. */
const POS_CART_LINES_SQL = `DROP INDEX pos_cart_line_cart_idx;
CREATE INDEX pos_cart_line_cart_idx ON pos_cart_line (cart_id, seq);`;

/** The steps, in order: step `n` takes the tables from version `n - 1` to `n`. */
const POS_SCHEMA_STEPS: readonly ModuleStep[] = Object.freeze([
  POS_SCHEMA_SQL,
  POS_CART_LINES_SQL,
]);

/** The version this package's service expects. */
const POS_SCHEMA_VERSION = POS_SCHEMA_STEPS.length;

/** Options of `migratePosSchema`. */
type MigratePosOptions = {
  /** The host's transaction helper; default savepoints, which nest in the host's transaction. */
  transaction?: Transaction;
};

/**
 * Brings the module's tables to `POS_SCHEMA_VERSION` with `@handijitcom/data`'s module migration
 * (version in `pos_schema`), inside one transaction. Idempotent. Call it from a step of the host's
 * migration chain after `migrateDataTables`. A database newer than this package throws data's
 * `SchemaTooNewError` instead of being changed.
 */
const migratePosSchema = (
  db: SqlConnection,
  { transaction }: MigratePosOptions = {}
): { from: number; to: number } =>
  migrateModule(db, {
    name: "pos",
    steps: POS_SCHEMA_STEPS,
    ...(transaction === undefined ? {} : { transaction }),
  });

/**
 * The module as an engine's migration chain takes it (`@handijitcom/engine-kit`'s
 * `defineEngineModule`). It references no other module's tables.
 */
const POS_MODULE = Object.freeze({
  name: "pos",
  layer: "domain",
  tables: Object.freeze(Object.values(POS_TABLES)),
  steps: POS_SCHEMA_STEPS,
  after: Object.freeze([]),
} as const);

/** The version of the module's tables in `db` (0: none). Reads only. */
const posSchemaVersion = (db: SqlConnection): number =>
  moduleSchemaVersion(db, "pos");

export {
  migratePosSchema,
  POS_MODULE,
  POS_SCHEMA_SQL,
  POS_SCHEMA_STEPS,
  POS_SCHEMA_VERSION,
  posSchemaVersion,
};
export type { MigratePosOptions };
