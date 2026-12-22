#!/bin/sh
# The gate measures the source; this measures the tarball a consumer installs. It packs the built
# package, installs the tarball into an empty project with its peers from npm, loads every entry
# by its published name as an ES module and as CommonJS, and runs real work through each: a migrated
# file where a sale is paid in two ways with change, sent twice, returned in part, refused beyond
# what is left with its reason, and the module's rules hold.
# Run it after `npm run build`. Network access is needed for the peers.
set -e

ROOT="$(pwd)"
TARBALL="$ROOT/$(npm pack --silent | tail -n 1)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"; rm -f "$TARBALL"' EXIT
cd "$WORK"
npm init -y >/dev/null
npm install --ignore-scripts --no-audit --no-fund --loglevel=error \
  "$TARBALL" "@handijitcom/data@^2.6.1" "@handijitcom/date@^1.0.0" \
  "@handijitcom/decimal@^1.0.0" "@handijitcom/domain-tax@^1.2.0" \
  "@handijitcom/tr@^1.1.0" "@handijitcom/tr-codes@^1.0.0"

cat > esm.mjs <<'JS'
import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { isPosError, saleSlipTemplate, settlePayments } from "@handijitcom/domain-pos";
import { createPosService, migratePosSchema } from "@handijitcom/domain-pos/sqlite";
import { checkPosLedger } from "@handijitcom/domain-pos/testing";

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migratePosSchema(db);
const pos = createPosService(createDataContext(db, { now: () => Date.parse("2026-12-22T07:00:00.000Z") }));
const { cart } = pos.carts.addLine(pos.carts.open().id, {
  name: "Süt", unitPrice: 450_000, quantity: 30_000, vatRate: 100,
});
const input = {
  requestId: "r1",
  payments: [{ method: "card", amount: 5_000 }, { method: "cash", amount: 10_000 }],
};
const { cart: sale, payments } = pos.carts.complete(cart.id, cart.version, input);
const again = pos.carts.complete(cart.id, cart.version, input);
const terms = { saleId: sale.id, lines: [{ lineId: sale.lines[0].id, quantity: 20_000 }], reason: "x" };
const back = pos.returns.create({ requestId: "r2", ...terms });
let reason;
try {
  pos.returns.create({ requestId: "r3", ...terms });
} catch (error) {
  if (isPosError(error)) reason = error.details.reason;
}
if (
  payments[1].change !== 1_500 ||
  !again.isReplay ||
  back.cart.total !== 9_000 ||
  reason !== "returnExceeds" ||
  settlePayments(100, [], pos.methods).remaining !== 100 ||
  saleSlipTemplate().paper !== "receipt-80" ||
  checkPosLedger(db).length !== 0
)
  throw new Error("ESM: the entries do not work together");
console.log("@handijitcom/domain-pos and its /sqlite, /testing entries: ESM OK");
JS

cat > cjs.cjs <<'JS'
const { DatabaseSync } = require("node:sqlite");

const { migrateDataTables } = require("@handijitcom/data/sqlite");
const { PosError } = require("@handijitcom/domain-pos");
const { POS_SCHEMA_VERSION, migratePosSchema } = require("@handijitcom/domain-pos/sqlite");
const { checkPosLedger } = require("@handijitcom/domain-pos/testing");

if (new PosError("x", "BLOCKED").name !== "PosError")
  throw new Error("CJS: the pure entry is broken");
const db = new DatabaseSync(":memory:");
migrateDataTables(db);
if (migratePosSchema(db).to !== POS_SCHEMA_VERSION || checkPosLedger(db).length !== 0)
  throw new Error("CJS: the sqlite or testing entry is broken");
console.log("@handijitcom/domain-pos and its /sqlite, /testing entries: CJS OK");
JS

node esm.mjs
node cjs.cjs
