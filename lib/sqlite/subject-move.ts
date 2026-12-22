import type { DataContext } from "@handijitcom/data/sqlite";

import { POS_TABLES } from "./tables";

/** What a move did. */
type SubjectMove = {
  /** References moved to the record that stays. */
  readonly moved: number;
  /** Always 0: no row of this module meets another in a merge. */
  readonly merged: number;
};

/** The service's face for merged records. */
type SubjectMover = {
  /**
   * Moves everything this module keeps about one record to another, when the two became one. Call
   * it inside the merge: from domain-party's `onContactMerge` with `party.contact`, from
   * `onAccountMerge` with `party.account`. Each moved row is journaled and keeps its version, as
   * data's `mergeRecords` does.
   */
  readonly moveSubject: (
    type: string,
    fromId: string,
    toId: string,
    reason?: string | null
  ) => SubjectMove;
};

/** Every `<role>_type` + `<role>_id` pair, from the tables' declarations. */
const REFERENCES = Object.values(POS_TABLES).flatMap((table) =>
  Object.keys(table.columns).flatMap((column) => {
    const typeColumn = column.replace(/_id$/, "_type");
    return typeColumn !== column && typeColumn in table.columns
      ? [{ table: table.name, column, named: typeColumn }]
      : [];
  })
);

const createSubjectMover = (data: DataContext): SubjectMover => ({
  moveSubject: (type, fromId, toId, reason = null) =>
    data.transaction(() => {
      if (fromId === toId)
        throw new TypeError("moveSubject: a record cannot be moved to itself");
      const rewrite = (
        table: string,
        id: string,
        column: string,
        from: string,
        to: string
      ): void => {
        data.db
          .prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`)
          .run(to, id);
        data.journal.append({
          table,
          rowId: id,
          op: "update",
          version: null,
          changes: { [column]: [from, to] },
          reason,
        });
      };
      let moved = 0;
      for (const { table, column, named } of REFERENCES) {
        const rows = data.db
          .prepare(
            `SELECT id FROM ${table} WHERE ${column} = ? AND ${named} = ?`
          )
          .all(fromId, type) as { id: string }[];
        for (const { id } of rows) rewrite(table, id, column, fromId, toId);
        moved += rows.length;
      }
      return { moved, merged: 0 };
    }),
});

export { createSubjectMover };
export type { SubjectMove, SubjectMover };
