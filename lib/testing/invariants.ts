import type { SqlConnection } from "@handijitcom/data/sqlite";

/** One broken rule: which rule, and the rows it found. */
type PosProblem = { rule: string; ids: string[] };

// Each rule is a query that finds the rows breaking it; a sound file has none.
const RULES: readonly { rule: string; sql: string }[] = [
  {
    rule: "the payments of a completed cart add up to its total",
    sql: `SELECT c.id FROM pos_cart c
           WHERE c.total IS NOT NULL AND c.total <> (
             SELECT COALESCE(SUM(amount_base), 0) FROM pos_payment
              WHERE cart_id = c.id AND reverses_id IS NULL)`,
  },
  {
    rule: "the lines of a completed cart add up to its total",
    sql: `SELECT c.id FROM pos_cart c
           WHERE c.total IS NOT NULL AND c.total IS NOT (
             SELECT SUM(total) FROM pos_cart_line
              WHERE cart_id = c.id AND deleted_at IS NULL)`,
  },
  {
    rule: "money goes the way of its cart's kind, and back in a reversal",
    sql: `SELECT p.id FROM pos_payment p JOIN pos_cart c ON c.id = p.cart_id
           WHERE p.direction <> (CASE c.kind WHEN 'sale' THEN 1 ELSE -1 END)
                              * (CASE WHEN p.reverses_id IS NULL THEN 1 ELSE -1 END)`,
  },
  {
    rule: "a voided cart's payments are reversed one for one, another's are not",
    sql: `SELECT p.id FROM pos_payment p JOIN pos_cart c ON c.id = p.cart_id
           WHERE p.reverses_id IS NULL AND (p.reversed_by IS NULL) = (c.status = 'voided')`,
  },
  {
    rule: "a reversal mirrors the row it reverses and is that row's bond",
    sql: `SELECT r.id FROM pos_payment r
            LEFT JOIN pos_payment o ON o.id = r.reverses_id
           WHERE r.reverses_id IS NOT NULL AND (o.reversed_by IS NOT r.id
             OR o.cart_id IS NOT r.cart_id OR o.direction IS NOT -r.direction
             OR o.method IS NOT r.method OR o.currency IS NOT r.currency
             OR o.amount IS NOT r.amount OR o.amount_base IS NOT r.amount_base
             OR o.change_amount IS NOT r.change_amount)`,
  },
  {
    rule: "the live returns of a line stay within its quantity and money",
    sql: `SELECT s.id FROM pos_cart_line s
            JOIN pos_cart_line l ON l.return_of_line_id = s.id
            JOIN pos_cart c ON c.id = l.cart_id
           WHERE c.status = 'completed'
           GROUP BY s.id
          HAVING SUM(l.quantity) > s.quantity OR SUM(l.total) > s.total
              OR (SUM(l.quantity) = s.quantity AND SUM(l.total) <> s.total)`,
  },
  {
    // Each return's VAT is rounded on its own amount: at most a kuruş apart for each.
    rule: "the returns of a whole line give its VAT back, to a kuruş for each of them",
    sql: `SELECT s.id FROM pos_cart_line s
            JOIN pos_cart_line l ON l.return_of_line_id = s.id
            JOIN pos_cart c ON c.id = l.cart_id
           WHERE c.status = 'completed'
           GROUP BY s.id
          HAVING SUM(l.quantity) = s.quantity AND ABS(SUM(l.vat) - s.vat) > COUNT(*)`,
  },
  {
    rule: "a live return is of a completed sale",
    sql: `SELECT r.id FROM pos_cart r JOIN pos_cart s ON s.id = r.return_of_id
           WHERE r.status = 'completed' AND (s.kind <> 'sale' OR s.status <> 'completed')`,
  },
  {
    rule: "both slips of an exchange carry the same exchange and are voided together",
    sql: `SELECT r.id FROM pos_cart r JOIN pos_cart s ON s.id = r.exchange_sale_id
           WHERE r.status <> s.status OR
             (SELECT COALESCE(SUM(amount), 0) FROM pos_payment
               WHERE cart_id = r.id AND method = 'exchange' AND reverses_id IS NULL) <>
             (SELECT COALESCE(SUM(amount), 0) FROM pos_payment
               WHERE cart_id = s.id AND method = 'exchange' AND reverses_id IS NULL)`,
  },
  {
    rule: "a piece is in one cart line at a time once sold and not returned",
    sql: `SELECT MIN(l.id) AS id FROM pos_cart_line l JOIN pos_cart c ON c.id = l.cart_id
           WHERE l.unit_ref_id IS NOT NULL AND c.kind = 'sale' AND c.status = 'completed'
             AND NOT EXISTS (SELECT 1 FROM pos_cart_line b JOIN pos_cart r ON r.id = b.cart_id
                              WHERE b.return_of_line_id = l.id AND r.status = 'completed')
           GROUP BY l.unit_ref_type, l.unit_ref_id HAVING COUNT(*) > 1`,
  },
];

/**
 * The module's rules checked over a file: the broken ones with the rows that break them, or an
 * empty list. For a program's tests (after random sales, a sync or a restore); it reads only.
 */
const checkPosLedger = (db: SqlConnection): PosProblem[] =>
  RULES.flatMap(({ rule, sql }) => {
    const ids = (db.prepare(sql).all() as { id: string }[]).map(({ id }) => id);
    return ids.length === 0 ? [] : [{ rule, ids }];
  });

export { checkPosLedger };
export type { PosProblem };
