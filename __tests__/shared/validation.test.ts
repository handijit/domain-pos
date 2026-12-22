import { describe, expect, test } from "vitest";

import {
  fillText,
  isPosError,
  paymentMethods,
  POS_TEXTS,
  PosError,
  posError,
  revivePosError,
  validateDiscount,
  validateHead,
  validateLine,
  validateLinePatch,
  validatePayments,
  validateReturnTerms,
} from "../../lib/index";
import { CUSTOMER, item, pay, pct, price, qty } from "../support/pos";

const METHODS = paymentMethods(POS_TEXTS);
const WRONG = "Geçerli bir değer girin.";

describe("inputs from a screen: a wrong type is a field error, never a crash", () => {
  test("a line", () => {
    const good = validateLine(
      item("a", 1, {
        quantity: qty(1),
        unitRef: CUSTOMER,
        exemptionCode: " 351 ",
        fixedAmount: null,
        code: null,
        discount: { rate: pct(5), reason: "x" },
      }),
      POS_TEXTS
    );
    expect(good.errors).toEqual({});
    expect(good.value).toMatchObject({
      quantity: 10_000,
      exemptionCode: "351",
      code: null,
      discountRate: 500,
      reason: "x",
    });
    for (const wrong of [null, "metin", [1], 5])
      expect(Object.keys(validateLine(wrong, POS_TEXTS).errors)).toEqual([
        "name",
        "unitPrice",
        "vatRate",
      ]);
    expect(
      validateLine(
        {
          item: "süt",
          code: 869,
          name: "x".repeat(201),
          quantity: 1.5,
          unit: "x".repeat(21),
          unitDecimals: 5,
          unitPrice: -1,
          fixedAmount: "1",
          vatRate: 10_001,
          unitRef: { type: "Yüzük", id: "1" },
          priceBasis: { uzun: "x".repeat(20_001) },
          discount: { rate: 10_001, amount: -1, reason: 5 },
        },
        POS_TEXTS
      ).errors
    ).toMatchObject({
      item: expect.any(String) as string,
      code: WRONG,
      name: "En çok 200 karakter olabilir.",
      quantity: "1 ile 1000000000 arasında bir tam sayı girin.",
      unit: "En çok 20 karakter olabilir.",
      unitDecimals: expect.any(String) as string,
      unitPrice: expect.any(String) as string,
      fixedAmount: expect.any(String) as string,
      vatRate: expect.any(String) as string,
      unitRef: expect.any(String) as string,
      priceBasis: WRONG,
      "discount.rate": expect.any(String) as string,
      "discount.amount": expect.any(String) as string,
      "discount.reason": WRONG,
    });
    expect(
      validateLine(
        item("a", 1, { quantity: qty(2), unitRef: CUSTOMER }),
        POS_TEXTS
      ).errors
    ).toEqual({ quantity: "Tekil ürün bir adettir." });
  });

  test("a line's change and a discount", () => {
    expect(validateLinePatch({}, POS_TEXTS).value).toEqual({});
    expect(
      validateLinePatch(
        {
          quantity: qty(2),
          unitPrice: price(3),
          priceBasis: null,
          discount: null,
        },
        POS_TEXTS
      ).value
    ).toEqual({
      quantity: 20_000,
      unit_price: 30_000,
      price_basis: null,
      discount_rate: 0,
      discount_amount: 0,
      reason: "",
    });
    expect(
      validateLinePatch({ reason: "a", discount: { reason: "b" } }, POS_TEXTS)
        .value.reason
    ).toBe("a");
    expect(validateDiscount(undefined, POS_TEXTS).errors).toEqual({});
  });

  test("a head: only what is given", () => {
    expect(validateHead(undefined, POS_TEXTS).value).toEqual({});
    expect(
      validateHead(
        { staff: { id: "s" }, customer: null, customerName: null },
        POS_TEXTS
      ).value
    ).toEqual({
      staff_id: "s",
      staff_name: "",
      customer_type: null,
      customer_id: null,
      customer_name: "",
    });
    expect(validateHead({ customer: 5 }, POS_TEXTS).errors).toHaveProperty(
      "customer"
    );
  });

  test("payments and a return", () => {
    expect(validatePayments("x", METHODS, POS_TEXTS).errors).toEqual({
      payments: "En az bir satır, en çok 20 satır girin.",
    });
    expect(
      validatePayments(
        Array.from({ length: 21 }, () => pay("cash", 1)),
        METHODS,
        POS_TEXTS
      ).errors
    ).toHaveProperty("payments");
    expect(
      validatePayments(
        [{ method: "cash", amount: 1, currency: 5 }],
        METHODS,
        POS_TEXTS
      ).errors
    ).toHaveProperty("payments.0.currency");
    expect(validateReturnTerms(null, POS_TEXTS).errors).toEqual({
      saleId: "Bu alan zorunlu.",
      lines: "En az bir satır, en çok 500 satır girin.",
      reason: "Bu alan zorunlu.",
    });
  });
});

describe("a refusal", () => {
  test("crosses a process whole", () => {
    const error = posError(
      POS_TEXTS,
      "unitTwice",
      { name: "Yüzük" },
      { fields: { item: "x" }, details: { unitId: "1" } }
    );
    expect(error).toMatchObject({
      name: "PosError",
      code: "CONFLICT",
      message: "“Yüzük” bu satışta zaten var.",
      details: { reason: "unitTwice", unitId: "1" },
    });
    const { message, code, fields, details } = error;
    const revived = revivePosError({
      ...JSON.parse(JSON.stringify({ message, code, fields, details })),
    });
    expect(revived).toBeInstanceOf(PosError);
    expect(isPosError(revived)).toBe(true);
    expect(isPosError(new Error("x"))).toBe(false);
    expect(revived.details).toEqual(error.details);
  });

  test("a mark without a value stays", () => {
    expect(fillText("{a} {b}", { a: 1 })).toBe("1 {b}");
    expect(fillText("düz")).toBe("düz");
  });
});
