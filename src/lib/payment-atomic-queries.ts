import { sql } from "drizzle-orm";

/* All participating writers lock the account first, then the normalized payment
 * reference. Each batch must run in one READ COMMITTED Postgres transaction:
 * the insert's checks run after any previous writer has committed. */
const locks = (userId: string, reference: string) => [
  sql`SET TRANSACTION ISOLATION LEVEL READ COMMITTED`,
  sql`SELECT pg_advisory_xact_lock(hashtextextended('mithaq:payment:user:' || ${userId}, 0))`,
  sql`SELECT pg_advisory_xact_lock(hashtextextended('mithaq:payment:ref:' || lower(${reference}), 0))`,
] as const;

type Common = { id: string; userId: string; reference: string; plan: string; now: Date; expires: Date | null };
export type CheckoutInput = Common & { phone: string };
export type PaymentRequestInput = Common & {
  contractId: string | null; storedReference: string; amount: string; method: string;
  status: "pending" | "manual_review" | "paid"; instant: boolean; once: boolean;
};

export function checkoutQueries({ id, userId, reference, phone, plan, now, expires }: CheckoutInput) {
  return [
    ...locks(userId, reference),
    sql`INSERT INTO transactions (id, user_id, transaction_number, contact_phone, plan_name, status, created_at, updated_at)
      SELECT ${id}::uuid, ${userId}::uuid, ${reference}, ${phone}, ${plan}, 'unverified', ${now.toISOString()}::timestamptz, ${now.toISOString()}::timestamptz
      WHERE NOT EXISTS (SELECT 1 FROM transactions WHERE user_id = ${userId}::uuid AND status IN ('unverified', 'suspended'))
        AND NOT EXISTS (SELECT 1 FROM payment_requests WHERE user_id = ${userId}::uuid AND status = 'manual_review')
        AND NOT EXISTS (SELECT 1 FROM transactions WHERE lower(transaction_number) = lower(${reference}))
        AND NOT EXISTS (SELECT 1 FROM payment_requests WHERE lower(split_part(coalesce(tx_ref, ''), ' | ', 1)) = lower(${reference}) AND status IN ('pending', 'manual_review', 'paid'))
      RETURNING id`,
    sql`UPDATE users SET plan = ${plan}, plan_expires_at = ${expires?.toISOString() ?? null}::timestamptz,
      is_single_used = CASE WHEN ${plan} = 'single' THEN false ELSE is_single_used END
      WHERE id = ${userId}::uuid AND EXISTS (SELECT 1 FROM transactions WHERE id = ${id}::uuid)`,
  ] as const;
}

export function paymentRequestQueries({ id, userId, contractId, reference, storedReference, plan, amount, method, status, instant, once, now, expires }: PaymentRequestInput) {
  return [
    ...locks(userId, reference),
    sql`INSERT INTO payment_requests (id, user_id, contract_id, plan, amount_usd, method, status, tx_ref, created_at, updated_at)
      SELECT ${id}::uuid, ${userId}::uuid, ${contractId}::uuid, ${plan}, ${amount}, ${method}, ${status}, ${storedReference}, ${now.toISOString()}::timestamptz, ${now.toISOString()}::timestamptz
      WHERE NOT EXISTS (SELECT 1 FROM transactions WHERE user_id = ${userId}::uuid AND status = 'suspended')
        AND NOT EXISTS (SELECT 1 FROM payment_requests WHERE lower(split_part(coalesce(tx_ref, ''), ' | ', 1)) = lower(${reference}) AND status IN ('pending', 'manual_review', 'paid'))
        AND NOT EXISTS (SELECT 1 FROM transactions WHERE lower(transaction_number) = lower(${reference}))
        AND NOT EXISTS (SELECT 1 FROM payment_requests WHERE user_id = ${userId}::uuid AND plan = ${plan} AND status IN ('pending', 'manual_review'))
        AND (NOT ${instant}::boolean OR (
          NOT EXISTS (SELECT 1 FROM transactions WHERE user_id = ${userId}::uuid AND status = 'unverified')
          AND NOT EXISTS (SELECT 1 FROM payment_requests WHERE user_id = ${userId}::uuid AND status = 'manual_review')
        ))
      RETURNING id`,
    sql`UPDATE users SET plan = ${plan}, plan_expires_at = ${expires?.toISOString() ?? null}::timestamptz,
      paid_once = CASE WHEN ${status} = 'paid' AND ${once}::boolean THEN true ELSE paid_once END,
      is_single_used = CASE WHEN ${plan} = 'single' THEN false ELSE is_single_used END
      WHERE ${instant}::boolean AND id = ${userId}::uuid AND EXISTS (SELECT 1 FROM payment_requests WHERE id = ${id}::uuid)`,
  ] as const;
}
