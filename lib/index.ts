// The pure entry: a cart's money, the payments against a total with their change, how a refund goes
// back, a returned part's share, what a scan says, the 80 mm slip, the error class and the Turkish
// texts, and every type the other entries share. It imports neither `node:*` nor React, so it
// loads in Electron's main process, the data process, a renderer and Node alike.
import {
  CART_KINDS,
  CART_STATUSES,
  EXCHANGE_METHOD,
  MONEY_DIRECTION,
  POS_LIMITS,
  POS_RECORD_TYPES,
} from "./shared/constants";
import {
  isPosError,
  POS_REFUSAL_CODES,
  PosError,
  posError,
  revivePosError,
} from "./shared/errors";
import {
  moneyMoves,
  paymentMethods,
  paymentsLeft,
  refundPlan,
  settlePayments,
} from "./shared/payments";
import {
  cartTotals,
  grossOf,
  priceLines,
  saleDocument,
} from "./shared/pricing";
import { returnShare } from "./shared/return-share";
import { readScan } from "./shared/scan";
import {
  SALE_SLIP_KEY,
  saleSlipData,
  saleSlipLive,
  saleSlipTemplate,
} from "./shared/slip";
import { fillText, mergePosTexts, POS_TEXTS } from "./shared/texts";
import {
  checker,
  validateDiscount,
  validateHead,
  validateLine,
  validateLinePatch,
  validatePayments,
  validateReturnTerms,
} from "./shared/validation";

export {
  CART_KINDS,
  CART_STATUSES,
  cartTotals,
  checker,
  EXCHANGE_METHOD,
  fillText,
  grossOf,
  isPosError,
  mergePosTexts,
  MONEY_DIRECTION,
  moneyMoves,
  paymentMethods,
  paymentsLeft,
  POS_LIMITS,
  POS_RECORD_TYPES,
  POS_REFUSAL_CODES,
  POS_TEXTS,
  PosError,
  posError,
  priceLines,
  readScan,
  refundPlan,
  returnShare,
  revivePosError,
  SALE_SLIP_KEY,
  saleDocument,
  saleSlipData,
  saleSlipLive,
  saleSlipTemplate,
  settlePayments,
  validateDiscount,
  validateHead,
  validateLine,
  validateLinePatch,
  validatePayments,
  validateReturnTerms,
};
export type { FieldErrors, PosErrorCode, PosRefusal } from "./shared/errors";
export type {
  PaidRow,
  PaymentMethodInput,
  Settlement,
  Tender,
  TenderInput,
} from "./shared/payments";
export type {
  PricedCart,
  PricedInput,
  PricedLine,
  PriceOptions,
  SaleDocument,
  SaleDocumentLine,
  SpecialBase,
} from "./shared/pricing";
export type { Measured } from "./shared/return-share";
export type { Scan } from "./shared/scan";
export type {
  SaleSlipData,
  SaleSlipLiveData,
  SaleSlipOptions,
} from "./shared/slip";
export type { PosTextOverrides, PosTexts } from "./shared/texts";
export type {
  Checked,
  Checker,
  DiscountValue,
  HeadValue,
  LinePatchValue,
  LineValue,
  PaymentValue,
  ReturnTermsValue,
} from "./shared/validation";
export type * from "./types/api";
export type * from "./types/ids";
export type * from "./types/model";
