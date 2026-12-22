// The module's record ids: UUIDv7 text (ORTAK §2), branded so one kind of id is never passed
// where another is expected.

type Brand<T extends string> = string & { readonly __brand: T };

/** A cart, a sale once completed (`pos_cart`). */
type CartId = Brand<"PosCartId">;
/** A line of a cart (`pos_cart_line`). */
type LineId = Brand<"PosCartLineId">;
/** A payment row (`pos_payment`). */
type PaymentId = Brand<"PosPaymentId">;

export type { CartId, LineId, PaymentId };
