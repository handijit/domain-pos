# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.2] - 2026-12-29

### Fixed

- No text runs off the slip: a long customer, staff, product, campaign, payment or company name, an address and a
  note go on to the next line on 80 and 58 mm; every amount keeps to one line. A guard measures the slip as drawn.

## [1.3.1] - 2026-12-25

### Fixed

- A cart's lines are read by its index when a line is added and when a closed cart is counted; each read
  every line ever sold. Schema step 2: `pos_cart_line_cart_idx` holds the removed lines too.

## [1.3.0] - 2026-12-24

### Changed

- A return needs no reason (`ReturnTerms.reason` may be left out); one that is said is kept as before.

## [1.2.0] - 2026-12-22

### Changed

- A return's VAT is worked out from its own amount, as its invoice works it out: the slip of a
  partial return and its return invoice agree to the kuruş. What it was sold for and its discounts
  still add up to the sale exactly. `returnShare` reads the sold line's `vatRate` and
  `specialVatBase`.

### Added

- `saleDocument` takes a return too: its lines hold their share of the cart's discount.

## [1.1.1] - 2026-12-22

### Fixed

- The slip's template is named "Satış fişi (80 mm)": "bilgi fişi" was the name of a document of the
  fiscal cash register, which VUK Genel Tebliği Sıra No: 598 and GİB's register formats guide of
  27/11/2026 end on 1/1/2027. The slip still says it has no fiscal value.

## [1.1.0] - 2026-12-22

### Added

- `moveSubject(type, fromId, toId, reason?)`: when two cards become one, moves the carts and
  payments of the customer inside the merge's transaction (`SubjectMover`, `SubjectMove`).

## [1.0.0] - 2026-12-22

First release under the `@handijitcom` scope: previously `@handijit/domain-pos` 0.1.0, unpublished
and used by no program, written again for the retail engine. The archive build and this one were run
side by side on 1,500 random carts and 500 whole refunds of what both do (line amounts, totals,
numbers, split payment, taking a sale back): no difference.

### Added

- Line, campaign and cart discounts with the VAT inside the prices, over
  `@handijitcom/domain-tax`; a special VAT base given by the engine.
- Payment in foreign currency and gold, change in lira, payment on account, a program's own ways
  to pay, the till of every movement.
- Partial returns to the kuruş, their refund off the debt and over the original payments;
  exchanges; purchases over the counter.
- `requestId`: a save sent twice is written once. `carts.current` restores the cart.
- Ports for goods, money, debt, campaigns, limits, the number and the cash session, all in the
  sale's transaction.
- Scale labels (`fixedAmount`), single pieces (`unitRef`), `readScan`, `saleDocument`, the 80 mm
  slip for doc-template, `checkPosLedger` in the new `/testing` entry.

### Removed

- Plates, subscribers and covered lines, `pos_day_end`, `links` and the bridge.
