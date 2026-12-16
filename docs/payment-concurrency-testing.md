# Payment concurrency checks

`npm run test:payments` requires `MITHAQ_TEST_DATABASE_URL` for a **disposable local PostgreSQL database named `mithaq_test`**. The test refuses remote hosts and any other database name. It creates and drops its own randomly named schema, using synthetic users and payment references. Never use a production database.

The test runs the same SQL query builders used by the checkout and payment-request handlers in `READ COMMITTED` transactions with separate Postgres connections. It checks concurrent same-user, cross-method and same-reference submissions, independent requests, renewal and rollback. These tests do not exercise the Neon HTTP adapter, authentication, actual payment networks, Telegram, deployment, or admin decisions.

The locks serialize participating submission writers; admin decision paths do not yet use the same locks and need separate concurrency and idempotency review. Rate-limit checks remain outside the locked transaction. Automatic activation before manual audit is existing behaviour and is not a verification of a transfer. Review existing records separately; this change does not repair historical payments or modify signed contracts.

`npm run test:tron` mocks the TronGrid API. The verifier requests confirmed events and refuses auto-verification when the API response or block timestamp is missing or invalid. It still needs a real-network integration test; the existing unavailable-response flow may immediately activate a plan pending manual review and should not be mistaken for proof of payment.

Unfreeze/unsuspend now require a previously suspended record in the initial check. These checks are not atomic with the subsequent changes; simultaneous conflicting admin/Telegram actions remain an open race and should not be issued concurrently.
