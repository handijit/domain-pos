# @handijitcom/domain-pos

[![npm version](https://img.shields.io/npm/v/@handijitcom/domain-pos.svg)](https://www.npmjs.com/package/@handijitcom/domain-pos)
[![license](https://img.shields.io/npm/l/@handijitcom/domain-pos.svg)](./LICENSE)

The sales register of Han Dijit programs, in plain TypeScript on `@handijitcom/data`: a **cart**
filled by barcode, **discounts** with the VAT inside the prices, **split payment** in lira, foreign
currency and gold with its change, sale **on account**, **held** carts, **partial returns**,
**exchanges** and **voids**, and an 80 mm **slip**.

- **Every figure adds up to the kuruş.** The lines to the total, the payments to the total, any
  number of partial returns to the sale. The arithmetic is `@handijitcom/domain-tax`'s, so a sale's
  invoice (`saleDocument`) comes to the same total and VAT.
- **One transaction.** The sale, its number, the stock, the cash and the debt are written together
  through ports; a refusal of any of them leaves nothing behind.
- **Once per save.** Completing and returning take the screen's `requestId`: the same save sent
  twice answers the first one and writes nothing.
- **Nothing is lost in a power cut.** Every scan is saved; `carts.current()` brings the cart back.
- **The engine's rules stay the engine's.** Campaigns, prices, special VAT bases, limits, scale
  labels and single pieces come in through ports and line fields; no table of another package is
  read.

## Table of contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Concepts](#concepts)
- [Ports](#ports)
- [Common uses](#common-uses)
- [API reference](#api-reference)
- [Tables](#tables)
- [Errors](#errors)
- [Merged cards](#merged-cards)
- [Contributing](#contributing)
- [Releasing](#releasing)
- [Migrating from @handijit/domain-pos](#migrating-from-handijitdomain-pos)
- [License](#license)

## Requirements

- Node.js 24 or later (`node:sqlite`); in a program, the data process of Electron. The main entry
  also runs in a page.
- Peers: `@handijitcom/data` 2.6, `date` 1, `decimal` 1, `domain-tax` 1.2, `tr` 1.1, `tr-codes` 1.
  `doc-template` 1.5 and `document-theme` 1.4 are optional: they print the slip.

## Installation

```sh
npm install @handijitcom/domain-pos @handijitcom/data @handijitcom/date @handijitcom/decimal \
  @handijitcom/domain-tax @handijitcom/tr @handijitcom/tr-codes
```

## Quick start

```ts
import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { asKurus, asPct2, asPrice4, asQty4 } from "@handijitcom/decimal";
import {
  createPosService,
  migratePosSchema,
} from "@handijitcom/domain-pos/sqlite";

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migratePosSchema(db);
const pos = createPosService(createDataContext(db));

// Three cartons of milk at 45,00 and a tea at 189,90; the prices hold the VAT.
const { id } = pos.carts.current().cart;
const { line } = pos.carts.addLine(id, {
  item: { type: "product.variant", id: "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c71" },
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
cart.total; // 32 490

// 200 lira by card, the rest from a 200 lira note.
const input = {
  requestId: "9f0c6a0e",
  payments: [
    { method: "card", amount: asKurus(20_000) },
    { method: "cash", amount: asKurus(20_000) },
  ],
};
const sale = pos.carts.complete(id, cart.version, input);
sale.payments[1]?.change; // 7 510
sale.cart.receiptNo; // "000001"
pos.carts.complete(id, cart.version, input).isReplay; // true

// Two of the three cartons come back: 90 lira, over the ways it was paid.
const back = pos.returns.create({
  requestId: "9f0c6a0f",
  saleId: id,
  lines: [{ lineId: line.id, quantity: asQty4(20_000) }],
  reason: "Tarihi geçmiş",
});
back.cart.total; // 9 000
pos.returns.returnable(id)[0]?.returnable; // 10 000: one carton
```

`__tests__/readme.test.ts` runs this example.

## Concepts

- **Cart.** `sale` (goods out, money in), `purchase` (goods bought over the counter) or `return`.
  `open` ⇄ `held` → `completed` → `voided`; `open` or `held` → `cancelled`. A completed cart has its
  number, day and money written and never changes. A write of a line moves the cart's `version`, so
  a screen that has not seen the line cannot pay the cart.
- **Line.** The same item at the same price goes on its line, unless `isSeparate`. `fixedAmount` is
  the amount of a scale's label: the line is worth exactly that and is not remeasured. `unitRef` is
  a single piece (a serial number, a jewel): once in a cart, quantity one. `priceBasis` keeps how the
  price was made. `listPrice` is the price the line came with.
- **Discounts.** In order: the line's rate, the line's amount, the campaigns, then the cart's rate
  and amount spread over the lines by their worth.
- **Payment.** A way to pay, an amount in its currency's minor unit (gold in milligrams, `HAS-G`)
  and the lira rate of a foreign one. Change is given only out of ways that give it (`cash`), in
  lira, out of lira before a foreign note. A card over the total is refused.
- **On account (veresiye).** One such payment a sale, in lira, with a customer; offered only with
  the `credit` port.
- **Return.** A return's money goes, in order: off the customer's open debt of that sale; towards
  the new sale in an exchange; and what is left back over the ways the sale was paid, in proportion
  to what is left of each. Foreign money and gold are suggested back in lira cash. The user may give
  other ways with `payments`; a card or meal card never gets back more than it paid.
- **Exchange (değişim).** `complete` with `exchange`: the return and the sale are one save, tied by
  an `exchange` payment row on both, and voided together from the sale.
- **Void.** Takes a completed cart back whole with reversal rows, in its own cash session (without
  the `session` port, on its own day); later, and once goods came back, it is a return's job.

## Ports

Options of `createPosService(data, options)`; all are optional.

| Option              | What the engine gives                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `methods`           | ways to pay over the package's `cash`, `card`, `transfer`, `meal_card`, `account`, `other`                |
| `goods`             | `post({ cart, direction, lines })`, `reverse({ cart })`: stock; a throw (`ALREADY_SOLD`) refuses the sale |
| `money`             | `account(…)`: the till of a payment; `post({ cart, payment, moves })`, `reverse(…)`: the cash movements   |
| `credit`            | `set({ cart, payment, amount, date })`: what a debt stands at now; `open(payment)`: what of it is unpaid  |
| `offers`            | campaigns: what each takes off which line, asked at every read of an open sale                            |
| `specialBase`       | the special VAT base (özel matrah) of a line and its GİB code; the package assumes no rule                |
| `limits`            | a warning when a discount, price or debt passes a limit; it then wants a reason                           |
| `check`             | the program's own condition; a throw refuses completing, returning or voiding                             |
| `number`            | the slip's number; default six digits from `pos.receipt`                                                  |
| `session`           | the running cash session                                                                                  |
| `texts`, `timeZone` | words over `POS_TEXTS`; the company's time zone                                                           |

The order is: accounts, number, session, the rows, `check`, `goods`, `money`, `credit`. All of it is
one transaction and nests in the host's.

With `@handijitcom/domain-treasury`, `-stock` and `-party`
(`__tests__/support/shop.ts` is a whole wiring):

```ts
const pos = createPosService(data, {
  goods: {
    post: ({ cart, direction, lines }) =>
      stock.post(
        { type: "pos.cart", id: cart.id },
        movementsOf(lines, direction)
      ),
    reverse: ({ cart }) => stock.reverse({ type: "pos.cart", id: cart.id }),
  },
  money: { account: tillOf, post: recordMoves, reverse: reverseMoves },
  credit: {
    set: ({ cart, payment, amount, date }) =>
      party.ledger.setSourceDebt({
        accountId: payment.customer.id,
        sourceType: "pos.cart",
        sourceId: cart.id,
        amount,
        date,
        dueOn: payment.dueOn,
      }),
    open: (payment) => openDebtOf(payment.cartId),
  },
});
```

`payment.direction` is -1 when a purchase was written on account: the business owes.

## Common uses

- **A barcode reader and the keyboard:** `readScan("3*8690526012345")` is three of that code; look
  the code up in the card and `addLine`. A code the program knows as a scale's label gives
  `quantity` and `fixedAmount`.
- **What is still to pay, while typing:** `settlePayments(cart.total, payments, methods)` answers
  `remaining`, `change` and `excess`; `complete` uses the same function.
- **A return's screen:** `returns.returnable(saleId)` for the lines, `returns.preview(…)` for the
  debt, the refund and its plan; `carts.list({ receiptNo })` or `carts.list({ item })` finds the
  sale.
- **The slip:** install `saleSlipTemplate({ beforeFooter })` in the program's template store and
  give `createOutputs` `data: saleSlipData(…)`, `frozen: () => true` and `live: saleSlipLive(…)`.
  The slip is printed again as it was given, stamped once voided. `beforeFooter` takes
  `accountLinePartial()` of `@handijitcom/domain-party`, with its line in `account`.
- **An invoice of a sale or of a return:** spread `saleDocument(cart)` into `createDraft` of
  `@handijitcom/domain-commercial-document`.

## API reference

### `@handijitcom/domain-pos`

| Name                                                                                                                          | What                                                      |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `priceLines(lines, options)`, `cartTotals(lines)`, `grossOf(line)`                                                            | a cart's money                                            |
| `settlePayments(total, payments, methods)`                                                                                    | remaining, change, excess, each payment's worth           |
| `moneyMoves(payment, methods)`                                                                                                | the cash movements a payment makes                        |
| `paymentsLeft(paid, refunded, methods)`, `refundPlan(due, …)`                                                                 | what is left of a sale's payments; how a refund goes back |
| `returnShare(sold, returned, quantity)`                                                                                       | the money of a part of a line                             |
| `paymentMethods(texts, own)`                                                                                                  | the ways to pay                                           |
| `readScan(text)`                                                                                                              | a quantity and a code                                     |
| `saleDocument(cart)`                                                                                                          | a sale or a return as an invoice's draft                  |
| `saleSlipTemplate`, `saleSlipData`, `saleSlipLive`, `SALE_SLIP_KEY`                                                           | the 80 mm slip                                            |
| `validateLine`, `validateLinePatch`, `validateHead`, `validateDiscount`, `validatePayments`, `validateReturnTerms`, `checker` | the checks of the inputs                                  |
| `PosError`, `posError`, `isPosError`, `revivePosError`, `POS_REFUSAL_CODES`                                                   | the refusals                                              |
| `POS_TEXTS`, `mergePosTexts`, `fillText`                                                                                      | the Turkish words                                         |
| `POS_RECORD_TYPES`, `CART_KINDS`, `CART_STATUSES`, `MONEY_DIRECTION`, `EXCHANGE_METHOD`, `POS_LIMITS`                         | constants                                                 |

### `@handijitcom/domain-pos/sqlite`

`createPosService(data, options)` answers:

| Method                                                            | What                                                  |
| ----------------------------------------------------------------- | ----------------------------------------------------- |
| `carts.open`, `current`, `get`, `list`, `update`                  | a new cart; the one last worked on; reading; the head |
| `carts.addLine`, `updateLine`, `removeLine`, `setDiscount`        | filling an open cart                                  |
| `carts.hold`, `resume`, `cancel`                                  | askıya alma, geri alma, vazgeçme                      |
| `carts.complete(id, version, { requestId, payments, exchange? })` | pays, numbers and moves goods, cash and debt          |
| `carts.void(id, version, reason)`                                 | takes it back whole                                   |
| `returns.returnable`, `preview`, `create`                         | partial returns                                       |
| `payments.list({ cartId?, from?, to? })`, `methods`               | the payment rows; the ways to pay                     |

`POS_MODULE` goes into an engine's migration chain; `migratePosSchema(db)` migrates alone.
`POS_TABLES`, `POS_SCHEMA_SQL`, `POS_SCHEMA_STEPS`, `POS_SCHEMA_VERSION`, `posSchemaVersion(db)`.

### `@handijitcom/domain-pos/testing`

`checkPosLedger(db)` checks the module's rules over a file and answers the broken ones: call it
after random sales, a sync or a restore.

## Tables

| Table           | Class  | What                                                                  |
| --------------- | ------ | --------------------------------------------------------------------- |
| `pos_cart`      | main   | the head: kind, status, staff, customer, number, day, session, total  |
| `pos_cart_line` | main   | the lines; their money is written when the cart is completed          |
| `pos_payment`   | ledger | the payments, only ever added to; `reversed_by` is the bond of a void |

Items, pieces, customers, staff and accounts are polymorphic references (`{ type, id }`).

## Errors

A refusal is a `PosError` with a Turkish sentence, a code (`INVALID`, `NOT_FOUND`, `CONFLICT`,
`WRONG_STATUS`, `BLOCKED`), the fields to correct and `details.reason`:

`invalid`, `notFound`, `cartStatus`, `cartEmpty`, `tooManyLines`, `unitTwice`, `fixedQuantity`,
`notPriced`, `paymentMissing`, `paymentOver`, `paymentMismatch`, `customerRequired`,
`oneOnAccount`, `reasonRequired`, `requestReused`, `notSale`, `returnExceeds`, `refundOverPaid`,
`otherSession`, `hasReturns`, `exchangeReturn`.

A stale version is data's `VERSION_CONFLICT`. What a port throws goes through as it is.

## Merged cards

When two cards become one, `moveSubject(type, fromId, toId, reason?)` moves the carts and payments
of the customer. Call it from domain-party's hooks, inside the merge's transaction; a merge refused
later takes everything back.

```ts
const party = createPartyStore(data, {
  onContactMerge: (from, to) => {
    pos.moveSubject("party.contact", from, to);
  },
  onAccountMerge: (from, to) => {
    pos.moveSubject("party.account", from, to);
  },
});
```

It answers `{ moved, merged }`; each moved row is journaled and keeps its version.

## Contributing

```sh
npm ci
npm run verify   # lint, architecture, typecheck, tests (100 %), build, build checks, size, publint, attw, smoke
```

## Releasing

A push to `master` with a version not yet on npm publishes it with provenance, tags it and
creates the GitHub Release from this package's `CHANGELOG.md`.

## Migrating from @handijit/domain-pos

- `carts.pay` is `carts.complete` with a `requestId`; `carts.refund` is `carts.void`, and a part of
  a sale comes back with `returns.create`.
- `addService` and `setQuantity` are `addLine` (with a `vatRate`) and `updateLine`.
- Statuses `paid` and `refunded` are `completed` and `voided`.
- Plates, subscribers and covered lines, `links`, the day end and the bridge are not here: the cash
  day is `@handijitcom/domain-treasury`'s, a record made from a sale names it as its source.

## License

[MIT](./LICENSE)
