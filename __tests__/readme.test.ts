import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { asKurus, asPct2, asPrice4, asQty4 } from "@handijitcom/decimal";
import { expect, test } from "vitest";

import { createPosService, migratePosSchema } from "../lib/sqlite";

// The README's quick start, as written there.
test("quick start", () => {
  const db = new DatabaseSync(":memory:");
  migrateDataTables(db);
  migratePosSchema(db);
  const pos = createPosService(createDataContext(db));

  const { id } = pos.carts.current().cart;
  const { line } = pos.carts.addLine(id, {
    item: {
      type: "product.variant",
      id: "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c71",
    },
    code: "8690526012345",
    name: "Süt 1 L",
    unitPrice: asPrice4(450_000),
    quantity: asQty4(30_000),
    vatRate: asPct2(100),
  });
  const { cart } = pos.carts.addLine(id, {
    name: "Çay 1 kg",
    unitPrice: asPrice4(1_899_000),
    vatRate: asPct2(1_000),
  });
  expect(cart.total).toBe(32_490);

  const input = {
    requestId: "9f0c6a0e",
    payments: [
      { method: "card", amount: asKurus(20_000) },
      { method: "cash", amount: asKurus(20_000) },
    ],
  };
  const sale = pos.carts.complete(id, cart.version, input);
  expect(sale.payments[1]?.change).toBe(7_510);
  expect(sale.cart.receiptNo).toBe("000001");
  expect(pos.carts.complete(id, cart.version, input).isReplay).toBe(true);

  const back = pos.returns.create({
    requestId: "9f0c6a0f",
    saleId: id,
    lines: [{ lineId: line.id, quantity: asQty4(20_000) }],
    reason: "Tarihi geçmiş",
  });
  expect(back.cart.total).toBe(9_000);
  expect(pos.returns.returnable(id)[0]?.returnable).toBe(10_000);
});
