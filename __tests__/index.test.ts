import { expect, test } from "vitest";

import * as pure from "../lib/index";
import * as sqlite from "../lib/sqlite";
import * as testing from "../lib/testing";

const names = (module: object): string[] => Object.keys(module).sort();

// The sentinel of the public contract: a name that appears or disappears here is a release
// decision (minor or major), never an accident.
test("sentinel: the entries export exactly their documented names", () => {
  expect(names(pure)).toEqual(
    [
      "CART_KINDS",
      "CART_STATUSES",
      "EXCHANGE_METHOD",
      "MONEY_DIRECTION",
      "POS_LIMITS",
      "POS_RECORD_TYPES",
      "POS_REFUSAL_CODES",
      "POS_TEXTS",
      "PosError",
      "SALE_SLIP_KEY",
      "cartTotals",
      "checker",
      "fillText",
      "grossOf",
      "isPosError",
      "mergePosTexts",
      "moneyMoves",
      "paymentMethods",
      "paymentsLeft",
      "posError",
      "priceLines",
      "readScan",
      "refundPlan",
      "returnShare",
      "revivePosError",
      "saleDocument",
      "saleSlipData",
      "saleSlipLive",
      "saleSlipTemplate",
      "settlePayments",
      "validateDiscount",
      "validateHead",
      "validateLine",
      "validateLinePatch",
      "validatePayments",
      "validateReturnTerms",
    ].sort()
  );
  expect(names(sqlite)).toEqual(
    [
      "POS_MODULE",
      "POS_SCHEMA_SQL",
      "POS_SCHEMA_STEPS",
      "POS_SCHEMA_VERSION",
      "POS_TABLES",
      "createPosService",
      "migratePosSchema",
      "posSchemaVersion",
    ].sort()
  );
  expect(names(testing)).toEqual(["checkPosLedger"]);
});
