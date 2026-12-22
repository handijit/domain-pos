import type { DataContext } from "@handijitcom/data/sqlite";
import { isCalendarDate } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";

import type { PaymentQuery, PosService } from "@handijitcom/domain-pos";

import { createCarts } from "./carts";
import { createCompletion } from "./complete";
import { createContext } from "./context";
import type { PosServiceOptions } from "./options";
import { createReturns } from "./returns";
import { toPayment } from "./rows";
import { createSettler } from "./settle";
import { createSubjectMover } from "./subject-move";
import type { SubjectMover } from "./subject-move";

/**
 * The sales register over the host's data context (the data process): carts, completing them with
 * their payments, returns, exchanges and voids. Every write runs in one transaction (data's
 * savepoints, so it nests in the host's own) with the goods, money and debt its ports write, and
 * is journaled by data's record store. `migratePosSchema` must have run.
 */
const createPosService = (
  data: DataContext,
  options: PosServiceOptions = {}
): PosService & SubjectMover => {
  const context = createContext(data, options);
  const settler = createSettler(context);
  const returns = createReturns(context, settler);
  return {
    ...createSubjectMover(data),
    methods: context.methods,
    carts: {
      ...createCarts(context),
      ...createCompletion(context, settler, returns),
    },
    returns: returns.api,
    payments: {
      list: ({ cartId, from, to }: PaymentQuery) => {
        const where = ["1 = 1"];
        const params: SqlValue[] = [];
        if (cartId) {
          where.push("cart_id = ?");
          params.push(cartId);
        }
        for (const [field, day, sql] of [
          ["from", from, "business_day >= ?"],
          ["to", to, "business_day <= ?"],
        ] as const) {
          if (day === undefined || day === null) continue;
          if (!isCalendarDate(day))
            context.invalid({ [field]: context.texts.fields.invalidDate });
          where.push(sql);
          params.push(day);
        }
        return context
          .all(
            `SELECT * FROM pos_payment WHERE ${where.join(" AND ")}
              ORDER BY occurred_at, cart_id, seq`,
            ...params
          )
          .map(toPayment);
      },
    },
  };
};

export { createPosService };
