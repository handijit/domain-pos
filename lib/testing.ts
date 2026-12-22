// Test helpers: the module's rules checked over a file, for a program's property and sync tests.
// No provider here calls an outside system, so there is no fake server.
import { checkPosLedger } from "./testing/invariants";
import type { PosProblem } from "./testing/invariants";

export { checkPosLedger };
export type { PosProblem };
