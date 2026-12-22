import { SalesRegister } from "@handijitcom/app-kit/react";
import { UiProvider } from "@handijitcom/ui";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import type { ReactElement } from "react";
import { expect, test } from "vitest";

import { readScan } from "../../lib/index";
import type { Cart, LineInput, PosService, SaleResult } from "../../lib/index";
import {
  expectSound,
  item,
  kurus,
  pay,
  qty,
  request,
  setup,
} from "../support/pos";

// A sale without a mouse: app-kit's register over the service, a barcode reader typing its code
// and Enter, the function keys paying.

const SHELF: Readonly<Record<string, LineInput>> = {
  "8690526012345": item("Süt", 45),
  "8690526054321": item("Çay", 189.9),
};

/** The least a program's sale screen does with the service. */
const Register = ({
  pos,
  onSold,
}: {
  pos: PosService;
  onSold: (result: SaleResult) => void;
}): ReactElement => {
  const [cart, setCart] = useState<Cart>(() => pos.carts.current().cart);
  // One id a cart, so a key pressed twice pays once.
  const [requestId, setRequestId] = useState(request);
  const payBy = (method: string) => () => {
    onSold(
      pos.carts.complete(cart.id, cart.version, {
        requestId,
        payments: [pay(method, cart.total)],
      })
    );
    setCart(pos.carts.current().cart);
    setRequestId(request());
  };
  return (
    <SalesRegister
      lines={cart.lines}
      totals={[{ label: "Toplam", amount: cart.total, isGrand: true }]}
      onScan={(text) => {
        const { quantity, code } = readScan(text);
        const found = SHELF[code];
        if (found === undefined) return false;
        setCart(
          pos.carts.addLine(cart.id, {
            ...found,
            ...(quantity === null ? {} : { quantity }),
          }).cart
        );
        return true;
      }}
      onQuantityChange={(id, quantity) => {
        const line = cart.lines.find((each) => each.id === id)!;
        setCart(pos.carts.updateLine(id, line.version, { quantity }).cart);
      }}
      onRemove={(id) => {
        const line = cart.lines.find((each) => each.id === id)!;
        setCart(pos.carts.removeLine(id, line.version));
      }}
      payments={[
        { id: "cash", label: "Nakit", shortcut: "F8", onPay: payBy("cash") },
        { id: "card", label: "Kart", shortcut: "F9", onPay: payBy("card") },
      ]}
    />
  );
};

test("scan, times, plus, delete and pay from the keyboard; the next sale begins", async () => {
  const { pos, db } = setup();
  const sold: SaleResult[] = [];
  render(
    <UiProvider
      labels={{
        close: "Kapat",
        cancel: "Vazgeç",
        submit: "Tamam",
        loading: "Yükleniyor",
      }}
    >
      <main>
        <Register pos={pos} onSold={(result) => sold.push(result)} />
      </main>
    </UiProvider>
  );
  const bar = (): HTMLElement => document.activeElement as HTMLElement;
  const settle = () =>
    act(async () => {
      await Promise.resolve();
    });
  const press = async (key: string): Promise<void> => {
    fireEvent.keyDown(bar(), { key });
    await settle();
  };
  const scan = async (text: string): Promise<void> => {
    fireEvent.change(bar(), { target: { value: text } });
    await press("Enter");
  };
  const lines = () =>
    pos.carts
      .current()
      .cart.lines.map(({ name, quantity }) => [name, quantity]);

  // The scan bar has the focus from the start and never loses it.
  const first = bar();
  expect(first.tagName).toBe("INPUT");
  await scan("8690526012345");
  await scan("3*8690526054321");
  await scan("8690526012345");
  expect(lines()).toEqual([
    ["Süt", qty(2)],
    ["Çay", qty(3)],
  ]);
  await scan("123");
  expect(screen.getByRole("alert")).toBeDefined();
  expect(bar()).toBe(first);

  fireEvent.change(bar(), { target: { value: "" } });
  await press("+");
  await press("Delete");
  expect(lines()).toHaveLength(1);
  const due = pos.carts.current().cart.total;
  await press("F8");
  expect(sold).toHaveLength(1);
  expect(sold[0]).toMatchObject({
    cart: { status: "completed", total: due },
    payments: [{ method: "cash", amountBase: due }],
  });
  expect(lines()).toEqual([]);
  await scan("8690526012345");
  await press("F9");
  expect(sold[1]?.payments[0]).toMatchObject({
    method: "card",
    amountBase: kurus(4_500),
  });
  expectSound(db);
});
