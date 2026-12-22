// The data process's entry: the module's tables (`POS_TABLES`, their SQL, `POS_MODULE` for an
// engine's chain and the migration over `@handijitcom/data`'s module migration) and the service
// over the host's data context, with the ports it moves goods, money and debt through.
import type {
  CheckedAction,
  CreditPort,
  DraftLine,
  GoodsPort,
  LimitSubject,
  MoneyPort,
  NetLine,
  PosServiceOptions,
} from "./sqlite/options";
import {
  migratePosSchema,
  POS_MODULE,
  POS_SCHEMA_SQL,
  POS_SCHEMA_STEPS,
  POS_SCHEMA_VERSION,
  posSchemaVersion,
} from "./sqlite/schema";
import type { MigratePosOptions } from "./sqlite/schema";
import { createPosService } from "./sqlite/service";
import { POS_TABLES } from "./sqlite/tables";

export {
  createPosService,
  migratePosSchema,
  POS_MODULE,
  POS_SCHEMA_SQL,
  POS_SCHEMA_STEPS,
  POS_SCHEMA_VERSION,
  POS_TABLES,
  posSchemaVersion,
};
export type {
  CheckedAction,
  CreditPort,
  DraftLine,
  GoodsPort,
  LimitSubject,
  MigratePosOptions,
  MoneyPort,
  NetLine,
  PosServiceOptions,
};
export type { SubjectMove, SubjectMover } from "./sqlite/subject-move";
