/** Run only against a disposable local database named mithaq_test.
 * MITHAQ_TEST_DATABASE_URL=postgres://.../mithaq_test npx tsx tests/payments/concurrency.ts
 * Exercises the actual SQL builders with independent Postgres connections. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PgDialect } from "drizzle-orm/pg-core";
import { checkoutQueries, paymentRequestQueries } from "../../src/lib/payment-atomic-queries";

const url = process.env.MITHAQ_TEST_DATABASE_URL;
if (!url) throw new Error("Set MITHAQ_TEST_DATABASE_URL to a disposable local mithaq_test database");
const parsed = new URL(url);
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname) || parsed.pathname !== "/mithaq_test") {
  throw new Error("Refusing to test: database must be local and named mithaq_test");
}
const pool = new pg.Pool({ connectionString: url, max: 8 });
const schema = `payment_test_${randomUUID().replaceAll("-", "")}`;
const dialect = new PgDialect();
const now = new Date();
const userA = randomUUID(), userB = randomUUID();
const common = (userId: string, reference: string, plan = "single") => ({ id: randomUUID(), userId, reference, plan, now, expires: null });
const checkout = (userId: string, reference: string, plan = "single") => checkoutQueries({ ...common(userId, reference, plan), phone: "123456789" });
const request = (userId: string, reference: string, options: {plan?: string; status?: "pending" | "manual_review" | "paid"; instant?: boolean; once?: boolean} = {}) => paymentRequestQueries({
  ...common(userId, reference, options.plan), contractId: null, storedReference: reference + " | الاسم: Test", amount: "5", method: "usdt",
  status: options.status ?? "manual_review", instant: options.instant ?? true, once: options.once ?? false,
});
type Queries = ReturnType<typeof checkoutQueries> | ReturnType<typeof paymentRequestQueries>;
async function run(queries: Queries, failAfterInsert = false) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query(`SET LOCAL search_path TO "${schema}"`);
    let inserted = 0;
    for (let i = 0; i < queries.length; i++) {
      const built = dialect.sqlToQuery(queries[i]);
      const result = await client.query(built.sql, built.params);
      if (i === 2) await client.query("SELECT pg_sleep(0.03)"); // force overlapping transactions
      if (i === 3) {
        inserted = result.rowCount ?? 0;
        if (failAfterInsert) throw new Error("forced rollback");
      }
    }
    await client.query("COMMIT");
    return inserted;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
async function setup() {
  await pool.query(`CREATE SCHEMA "${schema}"`);
  await pool.query(`CREATE TYPE "${schema}".transaction_status AS ENUM ('unverified','verified','suspended')`);
  await pool.query(`CREATE TABLE "${schema}".users (id uuid PRIMARY KEY, plan text NOT NULL DEFAULT 'free', plan_expires_at timestamptz, paid_once boolean NOT NULL DEFAULT false, is_single_used boolean NOT NULL DEFAULT false)`);
  await pool.query(`CREATE TABLE "${schema}".transactions (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES "${schema}".users(id), transaction_number text NOT NULL UNIQUE, contact_phone text NOT NULL, plan_name text NOT NULL, status "${schema}".transaction_status NOT NULL, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL)`);
  await pool.query(`CREATE TABLE "${schema}".payment_requests (id uuid PRIMARY KEY, user_id uuid REFERENCES "${schema}".users(id), contract_id uuid, plan text NOT NULL, amount_usd text NOT NULL, method text NOT NULL, status text NOT NULL, tx_ref text, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL)`);
  await pool.query(`INSERT INTO "${schema}".users (id) VALUES ($1), ($2)`, [userA, userB]);
}
async function reset() {
  await pool.query(`TRUNCATE "${schema}".transactions, "${schema}".payment_requests`);
  await pool.query(`UPDATE "${schema}".users SET plan='free', paid_once=false, is_single_used=false, plan_expires_at=NULL`);
}
async function main() {
  try {
    await setup();
    for (let i = 0; i < 8; i++) {
      await reset();
      assert.deepEqual((await Promise.all([run(checkout(userA, "123456")), run(request(userA, "ABCDEF"))])).sort(), [0, 1], "cross-method same user");
      const counts = await pool.query(`SELECT (SELECT count(*) FROM "${schema}".transactions) + (SELECT count(*) FROM "${schema}".payment_requests) AS n`);
      assert.equal(Number(counts.rows[0].n), 1);
      await reset();
      assert.deepEqual((await Promise.all([run(request(userA, "ABCDEF")), run(request(userB, "abcdef"))])).sort(), [0, 1], "same ref, different users/case");
      await reset();
      assert.deepEqual((await Promise.all([run(checkout(userA, "123456")), run(request(userB, "123456"))])).sort(), [0, 1], "same ref across methods");
      await reset();
      assert.deepEqual((await Promise.all([run(request(userA, "AAAAAA")), run(request(userB, "BBBBBB"))])).sort(), [1, 1], "independent requests");
    }
    await reset();
    assert.deepEqual((await Promise.all([run(request(userA, "111111", { status: "pending", instant: false })), run(request(userA, "222222", { status: "pending", instant: false }))])).sort(), [0, 1], "same plan pending");
    await reset();
    assert.equal(await run(request(userA, "333333", { status: "paid", once: true })), 1);
    assert.equal(await run(request(userA, "444444", { status: "paid", once: true })), 1, "paid history permits renewal with new reference");
    await reset();
    await assert.rejects(run(checkout(userA, "555555"), true), /forced rollback/);
    const state = await pool.query(`SELECT plan, (SELECT count(*) FROM "${schema}".transactions) AS n FROM "${schema}".users WHERE id=$1`, [userA]);
    assert.equal(state.rows[0].plan, "free");
    assert.equal(Number(state.rows[0].n), 0);
    console.log("Postgres concurrency: cross-method/account/reference, independent payments, renewal and rollback passed.");
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
