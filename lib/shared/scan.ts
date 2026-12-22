import { parseDecimalText } from "@handijitcom/decimal";
import type { Qty4 } from "@handijitcom/decimal";

import { POS_LIMITS } from "./constants";

/** What was typed or scanned at the register: the code, and how many when it was told. */
type Scan = { quantity: Qty4 | null; code: string };

const TIMES = /^(\d{1,6}(?:[.,]\d{1,4})?)\s*\*\s*(\S.*)$/;

/**
 * The quantity typed before a scan (adet çarpanı): `3*8690526012345` is three of that code,
 * `1,5*domates` one and a half. Anything else is a code as it stands; one that only looks like a
 * quantity (`0*…`) is too.
 */
const readScan = (text: string): Scan => {
  const code = text.trim();
  const match = TIMES.exec(code);
  if (match === null) return { quantity: null, code };
  const parsed = parseDecimalText((match[1] as string).replace(",", "."), 4);
  const quantity = (parsed as { value: number }).value as Qty4;
  return quantity > 0 && quantity <= POS_LIMITS.quantity
    ? { quantity, code: match[2] as string }
    : { quantity: null, code };
};

export { readScan };
export type { Scan };
