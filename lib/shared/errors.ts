import { isServiceError, ServiceError } from "@handijitcom/data";
import type {
  JsonValue,
  ServiceErrorOptions,
  ServiceFailure,
} from "@handijitcom/data";

import { fillText } from "./texts";
import type { PosTexts } from "./texts";

/**
 * Why an operation was refused, in the refusal codes every package shares (ORTAK §10); the
 * refusal itself is `details.reason` (`PosRefusal`). A stale `version` is data's
 * `VERSION_CONFLICT`; a refusal of the engine's ports (`ALREADY_SOLD`, `RESTRICTED`) goes through
 * as it was thrown.
 */
type PosErrorCode =
  "INVALID" | "NOT_FOUND" | "CONFLICT" | "WRONG_STATUS" | "BLOCKED";

/** The code of each refusal (`details.reason`). */
const POS_REFUSAL_CODES = Object.freeze({
  invalid: "INVALID",
  notFound: "NOT_FOUND",
  cartStatus: "WRONG_STATUS",
  cartEmpty: "INVALID",
  tooManyLines: "BLOCKED",
  unitTwice: "CONFLICT",
  fixedQuantity: "WRONG_STATUS",
  notPriced: "INVALID",
  paymentMissing: "INVALID",
  paymentOver: "INVALID",
  paymentMismatch: "INVALID",
  customerRequired: "INVALID",
  oneOnAccount: "INVALID",
  reasonRequired: "INVALID",
  requestReused: "CONFLICT",
  notSale: "WRONG_STATUS",
  returnExceeds: "BLOCKED",
  refundOverPaid: "BLOCKED",
  otherSession: "WRONG_STATUS",
  hasReturns: "BLOCKED",
  exchangeReturn: "BLOCKED",
} as const satisfies Record<keyof PosTexts["errors"], PosErrorCode>);

/** The refusal behind an error, in its `details.reason`. */
type PosRefusal = keyof typeof POS_REFUSAL_CODES;

/** The field errors of a form: field name to the sentence shown under it. */
type FieldErrors = Record<string, string>;

/**
 * A refusal with a sentence for the user, a `code` (ORTAK §10), the fields to correct and
 * `details.reason` beside what a screen needs: `@handijitcom/data`'s `ServiceError`, so the data
 * process's bridge carries it to a screen whole.
 */
class PosError extends ServiceError<PosErrorCode> {
  constructor(
    message: string,
    code: PosErrorCode,
    options: ServiceErrorOptions = {}
  ) {
    super(message, code, options);
    this.name = "PosError";
  }
}

/** True for a `PosError`, also one from another copy of this package or process. */
const isPosError = (value: unknown): value is PosError =>
  isServiceError(value, "PosError");

/** A `PosError` for a refusal: its sentence filled in, its code, its fields and details. */
const posError = (
  texts: PosTexts,
  reason: PosRefusal,
  values: Readonly<Record<string, string | number>> = {},
  {
    fields = {},
    details = {},
  }: {
    fields?: FieldErrors;
    details?: Readonly<Record<string, JsonValue>>;
  } = {}
): PosError =>
  new PosError(
    fillText(texts.errors[reason], values),
    POS_REFUSAL_CODES[reason],
    {
      fields: Object.entries(fields).map(([field, message]) => ({
        field,
        message,
      })),
      details: { ...details, reason },
    }
  );

/** A `PosError` rebuilt from a failure that crossed a process (data's client). */
const revivePosError = (failure: ServiceFailure): PosError =>
  new PosError(failure.message, failure.code as PosErrorCode, {
    fields: failure.fields,
    details: failure.details,
  });

export { isPosError, POS_REFUSAL_CODES, PosError, posError, revivePosError };
export type { FieldErrors, PosErrorCode, PosRefusal };
