import { db } from "@/db";
import { checkoutQueries, paymentRequestQueries, type CheckoutInput, type PaymentRequestInput } from "./payment-atomic-queries";

/** Neon HTTP batch executes these statements in one Postgres transaction. */
export async function atomicCheckout(input: CheckoutInput): Promise<boolean> {
  const [isolation, lockUser, lockReference, insert, update] = checkoutQueries(input);
  const [, , , inserted] = await db.batch([
    db.execute(isolation), db.execute(lockUser), db.execute(lockReference), db.execute(insert), db.execute(update),
  ]);
  return inserted.rows.length > 0;
}

export async function atomicPaymentRequest(input: PaymentRequestInput): Promise<boolean> {
  const [isolation, lockUser, lockReference, insert, update] = paymentRequestQueries(input);
  const [, , , inserted] = await db.batch([
    db.execute(isolation), db.execute(lockUser), db.execute(lockReference), db.execute(insert), db.execute(update),
  ]);
  return inserted.rows.length > 0;
}
