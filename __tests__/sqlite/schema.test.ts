import { DatabaseSync } from "node:sqlite";

import { columnsOf } from "@handijitcom/data";
import {
  createDataContext,
  initCompany,
  migrateDataTables,
} from "@handijitcom/data/sqlite";
import { describe, expect, test } from "vitest";

import {
  createPosService,
  migratePosSchema,
  POS_MODULE,
  POS_SCHEMA_SQL,
  POS_SCHEMA_STEPS,
  POS_SCHEMA_VERSION,
  POS_TABLES,
  posSchemaVersion,
} from "../../lib/sqlite";
import { checkPosLedger } from "../../lib/testing";
import {
  CUSTOMER,
  expectSound,
  item,
  openDb,
  pay,
  qty,
  request,
  sell,
  setup,
} from "../support/pos";

describe("the schema", () => {
  test("its steps, idempotent, inside the host's transaction", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    expect(posSchemaVersion(db)).toBe(0);
    let calls = 0;
    expect(
      migratePosSchema(db, {
        transaction: (work) => {
          calls += 1;
          return work();
        },
      })
    ).toEqual({ from: 0, to: 2 });
    expect(calls).toBe(1);
    expect(migratePosSchema(db)).toEqual({ from: 2, to: 2 });
    expect(posSchemaVersion(db)).toBe(POS_SCHEMA_VERSION);
    expect(POS_SCHEMA_STEPS[0]).toBe(POS_SCHEMA_SQL);
    // A line's place in its cart is asked for each line sold, the removed ones counted.
    expect(
      db
        .prepare(
          "EXPLAIN QUERY PLAN SELECT MAX(seq) FROM pos_cart_line WHERE cart_id = 'a'"
        )
        .all()
    ).toMatchObject([
      { detail: expect.stringContaining("pos_cart_line_cart_idx") },
    ]);
  });

  test("the module for an engine's chain declares every table with its columns", () => {
    expect(POS_MODULE).toEqual({
      name: "pos",
      layer: "domain",
      tables: Object.values(POS_TABLES),
      steps: POS_SCHEMA_STEPS,
      after: [],
    });
    const db = openDb();
    const made = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'pos_%'"
      )
      .all()
      .map(({ name }) => name as string);
    expect(POS_MODULE.tables.map(({ name }) => name).sort()).toEqual(
      made.sort()
    );
    for (const table of [POS_TABLES.cart, POS_TABLES.line, POS_TABLES.payment])
      expect(
        db
          .prepare(`PRAGMA table_info(${table.name})`)
          .all()
          .map(({ name }) => name)
          .sort()
      ).toEqual(Object.keys(columnsOf(table)).sort());
  });

  test("the lists run on an index", () => {
    const db = openDb();
    const plan = (sql: string): string =>
      db
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all()
        .map(({ detail }) => detail)
        .join("\n");
    expect(
      plan(
        `SELECT * FROM pos_cart WHERE deleted_at IS NULL
          ORDER BY COALESCE(completed_at, created_at) DESC, id DESC LIMIT 50`
      )
    ).toMatch(/^SCAN pos_cart USING INDEX pos_cart_newest_idx$/);
    expect(
      plan("SELECT * FROM pos_payment WHERE cart_id = 'x' ORDER BY seq")
    ).toContain("pos_payment_cart_idx");
  });

  test("today is the company's: its time zone from the file when none is given", () => {
    const db = openDb();
    const data = createDataContext(db, {
      now: () => Date.parse("2026-12-22T22:30:00.000Z"),
    });
    const day = (options = {}) =>
      sell(createPosService(data, options), [item("a", 1)]).cart.businessDay;
    expect(day()).toBe("2026-12-23");
    initCompany(data, {
      id: "0193a3c4-7e21-7a3b-9c4d-0000000000ff",
      name: "Firma",
      time_zone: "UTC",
    });
    expect(day()).toBe("2026-12-22");
    expect(day({ timeZone: "Asia/Tokyo" })).toBe("2026-12-23");
  });

  test("the rows carried to another file read the same there", () => {
    const from = setup();
    const { cart } = sell(
      from.pos,
      [item("a", 100, { quantity: qty(2) })],
      [pay("cash", 5_000), pay("account", 15_000)],
      { customer: CUSTOMER }
    );
    from.pos.returns.create({
      requestId: request(),
      saleId: cart.id,
      lines: [{ lineId: cart.lines[0]!.id, quantity: qty(1) }],
      reason: "x",
    });
    const to = setup();
    to.db.exec("PRAGMA foreign_keys = OFF");
    for (const { name } of [
      POS_TABLES.cart,
      POS_TABLES.line,
      POS_TABLES.payment,
    ])
      for (const row of from.db.prepare(`SELECT * FROM ${name}`).all())
        to.db
          .prepare(
            `INSERT INTO ${name} (${Object.keys(row).join(", ")})
             VALUES (${Object.keys(row)
               .map(() => "?")
               .join(", ")})`
          )
          .run(...Object.values(row));
    expect(to.pos.carts.list({})).toEqual(from.pos.carts.list({}));
    expect(to.pos.returns.returnable(cart.id)).toEqual(
      from.pos.returns.returnable(cart.id)
    );
    expectSound(to.db);
  });
});

test("checkPosLedger names a broken rule and its rows", () => {
  const { pos, db } = setup();
  const { cart, payments } = sell(pos, [item("a", 1)]);
  expectSound(db);
  db.exec("UPDATE pos_payment SET amount = 99, amount_base = 99");
  expect(checkPosLedger(db)).toEqual([
    {
      rule: "the payments of a completed cart add up to its total",
      ids: [cart.id],
    },
  ]);
  db.exec(
    "UPDATE pos_payment SET amount = 100, amount_base = 100, direction = -1"
  );
  expect(checkPosLedger(db)).toEqual([
    {
      rule: "money goes the way of its cart's kind, and back in a reversal",
      ids: [payments[0]?.id],
    },
  ]);
});
