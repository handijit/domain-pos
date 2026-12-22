import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import type { DataContext } from "@handijitcom/data/sqlite";
import type { Kurus, Pct2, Price4, Qty4, Rate6 } from "@handijitcom/decimal";
import { expect } from "vitest";

import { isPosError } from "../../lib/index";
import type {
  Cart,
  CompleteInput,
  LineInput,
  PaymentInput,
  PosRefusal,
  PosService,
  SaleResult,
} from "../../lib/index";
import { createPosService, migratePosSchema } from "../../lib/sqlite";
import type { SubjectMover } from "../../lib/sqlite";
import type { PosServiceOptions } from "../../lib/sqlite";
import { checkPosLedger } from "../../lib/testing";

/** 22 December 2026, 10:00 in Istanbul. */
const NOW = Date.parse("2026-12-22T07:00:00.000Z");

const openDb = (path = ":memory:"): DatabaseSync => {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migratePosSchema(db);
  return db;
};

/** What the ports were told, in order. */
type Told = {
  goods: string[];
  money: string[];
  credit: string[];
  /** The standing debt of each payment. */
  debts: Map<string, number>;
};

/** Ports that only write down what they are told. */
const listeners = (): { told: Told; ports: PosServiceOptions } => {
  const told: Told = { goods: [], money: [], credit: [], debts: new Map() };
  return {
    told,
    ports: {
      goods: {
        post: ({ cart, direction, lines }) => {
          told.goods.push(
            `${cart.kind} ${String(direction)} ${lines.map(({ name, quantity }) => `${name}:${String(quantity / 10_000)}`).join(",")}`
          );
        },
        reverse: ({ cart }) => told.goods.push(`undo ${cart.kind}`),
      },
      money: {
        account: ({ method, currency }) => ({
          type: "treasury.account",
          id: `${method}-${currency}`,
        }),
        post: ({ moves }) => {
          for (const move of moves)
            told.money.push(
              `${move.account?.id ?? "-"} ${String(move.direction * move.amount)}`
            );
        },
        reverse: ({ payment, reversal }) =>
          told.money.push(
            `undo ${payment.method} ${String(reversal.direction * reversal.amountBase)}`
          ),
      },
      credit: {
        set: ({ cart, payment, amount }) => {
          told.credit.push(`${cart.kind} ${String(amount)}`);
          told.debts.set(payment.id, amount);
        },
      },
    },
  };
};

type World = {
  db: DatabaseSync;
  data: DataContext;
  pos: PosService & SubjectMover;
  told: Told;
  /** Moves the clock to 10:00 in Istanbul of a day. */
  setDay: (day: string) => void;
};

const setup = (options: PosServiceOptions = {}, db = openDb()): World => {
  let now = NOW;
  const data = createDataContext(db, {
    now: () => (now += 1),
    actor: () => "kasiyer",
  });
  const { told, ports } = listeners();
  return {
    db,
    data,
    told,
    pos: createPosService(data, { ...ports, ...options }),
    setDay: (day) => {
      now = Date.parse(`${day}T07:00:00.000Z`);
    },
  };
};

const kurus = (value: number): Kurus => value as Kurus;
const qty = (value: number): Qty4 => Math.round(value * 10_000) as Qty4;
const price = (lira: number): Price4 => Math.round(lira * 10_000) as Price4;
const pct = (value: number): Pct2 => Math.round(value * 100) as Pct2;
const rate = (value: number): Rate6 => Math.round(value * 1_000_000) as Rate6;

const variant = (id: string) => ({ type: "product.variant", id });
const CUSTOMER = { type: "party.customer", id: "ayse" };

/** A line of an item named by its id. */
const item = (
  name: string,
  lira: number,
  more: Partial<LineInput> = {}
): LineInput => ({
  item: variant(name),
  code: `869-${name}`,
  name,
  unitPrice: price(lira),
  vatRate: pct(20),
  ...more,
});

const pay = (
  method: string,
  amount: number,
  more: Partial<PaymentInput> = {}
): PaymentInput => ({ method, amount: kurus(amount), ...more });

let requests = 0;
/** A new request id, as a screen makes one for each save. */
const request = (): string => `req-${String((requests += 1))}`;

/** A cart holding these lines. */
const fill = (
  pos: PosService,
  lines: readonly LineInput[],
  open: Parameters<PosService["carts"]["open"]>[0] = {}
): Cart => {
  let cart = pos.carts.open(open);
  for (const line of lines) ({ cart } = pos.carts.addLine(cart.id, line));
  return cart;
};

/** A completed sale of these lines; cash for the whole of it unless told. */
const sell = (
  pos: PosService,
  lines: readonly LineInput[],
  payments?: readonly PaymentInput[],
  open: Parameters<PosService["carts"]["open"]>[0] = {},
  more: Partial<CompleteInput> = {}
): SaleResult => {
  const cart = fill(pos, lines, open);
  return pos.carts.complete(cart.id, cart.version, {
    requestId: request(),
    payments: payments ?? [pay("cash", cart.total)],
    ...more,
  });
};

/** The refusal `work` throws. */
const refusal = (
  work: () => unknown
): {
  reason: PosRefusal;
  code: string;
  message: string;
  fields: Record<string, string>;
  details: Record<string, unknown>;
} => {
  try {
    work();
  } catch (error) {
    if (!isPosError(error)) throw error;
    const { reason, ...details } = error.details as { reason: PosRefusal };
    return {
      reason,
      code: error.code,
      message: error.message,
      fields: Object.fromEntries(
        error.fields.map(({ field, message }) => [field, message])
      ),
      details,
    };
  }
  throw new Error("nothing was refused");
};

/** The rows of the module's tables, to see that a refused write left nothing. */
const contents = (db: DatabaseSync): unknown =>
  ["pos_cart", "pos_cart_line", "pos_payment", "data_sequence"].map((table) =>
    db.prepare(`SELECT * FROM ${table}`).all()
  );

const expectSound = (db: DatabaseSync): void => {
  expect(checkPosLedger(db)).toEqual([]);
};

/** Method and lira of each payment, in short. */
const short = (
  payments: readonly { method: string; amountBase: number }[]
): Record<string, number> =>
  Object.fromEntries(
    payments.map(({ method, amountBase }) => [method, amountBase])
  );

export {
  contents,
  CUSTOMER,
  expectSound,
  fill,
  item,
  kurus,
  listeners,
  openDb,
  pay,
  pct,
  price,
  qty,
  rate,
  refusal,
  request,
  sell,
  setup,
  short,
  variant,
};
export type { Told, World };
