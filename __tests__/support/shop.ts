import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import type { Price4, Qty4 } from "@handijitcom/decimal";
import type { LedgerService } from "@handijitcom/domain-party";
import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import {
  createProductService,
  migrateProductSchema,
} from "@handijitcom/domain-product/sqlite";
import { productInput } from "@handijitcom/domain-product/testing";
import {
  createStockService,
  migrateStockSchema,
} from "@handijitcom/domain-stock/sqlite";
import type { StockService } from "@handijitcom/domain-stock/sqlite";
import {
  createTreasuryService,
  migrateTreasurySchema,
} from "@handijitcom/domain-treasury/sqlite";

import type { LineInput, Payment, RecordRef } from "../../lib/index";
import { createPosService, migratePosSchema } from "../../lib/sqlite";
import type { PosServiceOptions } from "../../lib/sqlite";
import { kurus, pct, price, qty } from "./pos";

type TreasuryId = Parameters<
  ReturnType<typeof createTreasuryService>["getAccount"]
>[0];
type PartyId = Parameters<LedgerService["balance"]>[0];
type VariantId = Parameters<StockService["averageCost"]>[0];

/**
 * A retail engine in small over one file: the real card, stock, treasury and customer packages
 * behind the register's ports, as a program wires them.
 */
const openShop = (path = ":memory:", options: PosServiceOptions = {}) => {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migratePartySchema(db);
  migrateProductSchema(db);
  migrateStockSchema(db);
  migrateTreasurySchema(db);
  migratePosSchema(db);
  let now = Date.parse("2026-12-22T07:00:00.000Z");
  const data = createDataContext(db, {
    now: () => (now += 1),
    actor: () => "kasiyer",
  });
  const party = createPartyStore(data);
  const treasury = createTreasuryService(data, {
    ledger: () => party.ledger,
    extraMovementKinds: [
      {
        id: "sale",
        label: "Satış",
        sign: "in",
        manual: true,
        internal: false,
        pnl: true,
      },
      {
        id: "sale_out",
        label: "Satıştan çıkış",
        sign: "out",
        manual: true,
        internal: false,
        pnl: true,
      },
    ],
  });
  let stock: StockService | null = null;
  const products = createProductService(data, {
    onEvent: (event) => stock?.onProductEvent(event),
  });
  stock = createStockService(data, { negativeStock: () => "forbid" });
  const ledger = stock;
  const store = ledger.warehouses.save({ id: null, code: "M", name: "Mağaza" });

  const tills = new Map<string, TreasuryId>();
  /** The account of a way to pay in a currency; made when the shop first needs it. */
  const till = (method: string, currency: string): TreasuryId => {
    const key = `${method}/${currency}`;
    const known = tills.get(key);
    if (known !== undefined) return known;
    const { id } = treasury.createAccount({
      kind: method === "card" ? "pos" : "cash",
      name: `Kasa ${key}`,
      currency,
      allowNegative: true,
    });
    tills.set(key, id);
    return id;
  };

  const sourceOf = (payment: Payment) => ({
    sourceType: "pos.payment",
    sourceId: payment.id,
  });
  const pos = createPosService(data, {
    methods: [{ id: "gold", label: "Hurda altın", refundAs: "cash" }],
    goods: {
      post: ({ cart, direction, lines }) => {
        ledger.post(
          { type: "pos.cart", id: cart.id },
          lines.flatMap((line) =>
            line.item === null
              ? []
              : [
                  {
                    variantId: line.item.id as VariantId,
                    warehouseId: store,
                    direction,
                    quantity: line.quantity,
                    kind: cart.kind === "return" ? "sales_return" : "issue",
                    sourceLineId: line.id,
                  },
                ]
          )
        );
      },
      reverse: ({ cart }) => {
        ledger.reverse({ type: "pos.cart", id: cart.id });
      },
    },
    money: {
      account: ({ method, currency }) => ({
        type: "treasury.account",
        id: till(method, currency),
      }),
      post: ({ cart, payment, moves }) => {
        for (const move of moves)
          treasury.recordMovement({
            accountId: move.account?.id as TreasuryId,
            kind: move.direction === 1 ? "sale" : "sale_out",
            amount: move.amount,
            ...(move.rate === null ? {} : { rate: move.rate }),
            date: cart.businessDay as string,
            ...sourceOf(payment),
          });
      },
      reverse: ({ payment }) => {
        for (const { id } of treasury.movements(sourceOf(payment)).rows)
          treasury.reverseMovement(id);
      },
    },
    credit: {
      set: ({ cart, payment, amount, date }) => {
        party.ledger.setSourceDebt({
          accountId: payment.customer?.id as PartyId,
          sourceType: "pos.cart",
          sourceId: cart.id,
          amount,
          date,
          dueOn: payment.dueOn,
          reference: cart.receiptNo as string,
        });
      },
      open: (payment) =>
        party.ledger.sourceDebts({
          sourceType: "pos.cart",
          sourceId: payment.cartId,
        })[0]?.movement.openAmount ?? kurus(0),
    },
    ...options,
  });

  let codes = 0;
  /** A card with goods in the shop, as a line sells it. */
  const stocked = (
    name: string,
    lira: number,
    units: number,
    vat = 20
  ): LineInput & { item: RecordRef } => {
    codes += 1;
    const id = products.products.save(
      productInput(`K${String(codes)}`, { name })
    );
    const variantId = products.products.get(id)?.variants[0]?.id as VariantId;
    ledger.post(null, [
      {
        variantId,
        warehouseId: store,
        direction: 1,
        quantity: qty(units),
        unitCost: price(lira / 2),
        kind: "opening",
      },
    ]);
    return {
      item: { type: "product.variant", id: variantId },
      name,
      unitPrice: price(lira),
      vatRate: pct(vat),
    };
  };
  /** A customer's account. */
  const customer = (name: string): RecordRef => ({
    type: "party.account",
    id: party.accounts.ensure(
      party.contacts.save({ kind: "customer", name }).id
    ).id,
  });

  return {
    db,
    data,
    pos,
    party,
    treasury,
    stock: ledger,
    stocked,
    customer,
    onHand: (line: { item: RecordRef }): number =>
      (
        db
          .prepare(
            "SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_balance WHERE variant_id = ? AND warehouse_id = ?"
          )
          .get(line.item.id, store) as { q: Qty4 }
      ).q / 10_000,
    cashIn: (method: string, currency = "TRY"): number =>
      treasury.getAccount(till(method, currency)).balance,
    owes: (account: RecordRef): number =>
      party.ledger.balance(account.id as PartyId).balance,
    collect: (account: RecordRef, amount: number): void => {
      treasury.recordReceipt({
        accountId: till("cash", "TRY"),
        amount: kurus(amount),
        date: "2026-12-22",
        method: "cash",
        partyAccountId: account.id as PartyId,
      });
      party.ledger.settle(account.id as PartyId);
    },
  };
};

type Shop = ReturnType<typeof openShop>;

export { openShop };
export type { Price4, Shop };
