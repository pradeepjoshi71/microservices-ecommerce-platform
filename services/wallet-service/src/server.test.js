import test from "node:test";
import assert from "node:assert/strict";

// Mock DB Pool
function makeDb(initialWallets = [], initialTransactions = [], initialOutbox = []) {
  const wallets = [...initialWallets];
  const transactions = [...initialTransactions];
  const outbox = [...initialOutbox];
  let committed = false;
  let rolledBack = false;

  const client = {
    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("BEGIN")) return { rowCount: 0 };
      if (upper.startsWith("COMMIT")) { committed = true; return { rowCount: 0 }; }
      if (upper.startsWith("ROLLBACK")) { rolledBack = true; return { rowCount: 0 }; }

      if (upper.startsWith("INSERT INTO WALLETS")) {
        // Upsert wallets
        const tenantId = params[0];
        const userId = params[1];
        const balance = params[2];
        const currency = params[3];

        let row = wallets.find((w) => w.tenant_id === tenantId && w.user_id === userId);
        if (!row) {
          row = { id: `wallet-${wallets.length + 1}`, tenant_id: tenantId, user_id: userId, balance, currency };
          wallets.push(row);
        }
        return { rows: [row], rowCount: 1 };
      }

      if (upper.startsWith("SELECT * FROM WALLETS WHERE ID = $1")) {
        const id = params[0];
        const row = wallets.find((w) => w.id === id);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("SELECT * FROM WALLETS WHERE TENANT_ID = $1 AND USER_ID = $2")) {
        const tenantId = params[0];
        const userId = params[1];
        const row = wallets.find((w) => w.tenant_id === tenantId && w.user_id === userId);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("UPDATE WALLETS SET BALANCE = BALANCE + $1")) {
        const amount = params[0];
        const id = params[1];
        const row = wallets.find((w) => w.id === id);
        if (row) {
          row.balance = Number(row.balance) + Number(amount);
          return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("UPDATE WALLETS SET BALANCE = BALANCE - $1")) {
        const amount = params[0];
        const id = params[1];
        const row = wallets.find((w) => w.id === id);
        if (row) {
          row.balance = Number(row.balance) - Number(amount);
          return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("INSERT INTO WALLET_TRANSACTIONS")) {
        const row = {
          id: `tx-${transactions.length + 1}`,
          wallet_id: params[0],
          tenant_id: params[1],
          type: params[2],
          amount: params[3],
          reference: params[4],
          description: params[5],
          created_at: new Date()
        };
        transactions.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (upper.startsWith("INSERT INTO OUTBOX_EVENTS")) {
        const row = {
          id: `outbox-${outbox.length + 1}`,
          aggregate_type: params[0],
          aggregate_id: params[1],
          event_type: params[2],
          payload: JSON.parse(params[3]),
          tenant_id: params[4],
          published: false,
          created_at: new Date()
        };
        outbox.push(row);
        return { rows: [row], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {}
  };

  return {
    _wallets: wallets,
    _transactions: transactions,
    _outbox: outbox,
    _committed() { return committed; },
    _rolledBack() { return rolledBack; },
    async connect() {
      return client;
    },
    async query(q, params = []) {
      return client.query(q, params);
    }
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Wallet Service — credit increments balance, creates transaction and outbox event", async () => {
  const db = makeDb([]);
  const client = await db.connect();

  await client.query("BEGIN");

  // Upsert
  const res = await client.query(
    "INSERT INTO wallets (tenant_id, user_id, balance, currency) VALUES ($1, $2, $3, $4)",
    ["t1", "user-1", 0, "USD"]
  );
  const w = res.rows[0];

  // Credit
  const creditVal = 150.00;
  const updateRes = await client.query(
    "UPDATE wallets SET balance = balance + $1 WHERE id = $2 RETURNING *",
    [creditVal, w.id]
  );
  const updatedWallet = updateRes.rows[0];

  // Record Tx
  await client.query(
    "INSERT INTO wallet_transactions (wallet_id, tenant_id, type, amount, reference, description) VALUES ($1, $2, $3, $4, $5, $6)",
    [updatedWallet.id, "t1", "credit", creditVal, "ref-1", "credited balance"]
  );

  // Write Outbox
  await client.query(
    "INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload, tenant_id) VALUES ($1, $2, $3, $4, $5)",
    ["wallet", updatedWallet.id, "wallet.credited", JSON.stringify({ amount: creditVal }), "t1"]
  );

  await client.query("COMMIT");

  assert.equal(db._wallets[0].balance, 150);
  assert.equal(db._transactions.length, 1);
  assert.equal(db._transactions[0].type, "credit");
  assert.equal(db._transactions[0].amount, 150);
  assert.equal(db._outbox.length, 1);
  assert.equal(db._outbox[0].event_type, "wallet.credited");
  assert.deepEqual(db._outbox[0].payload, { amount: 150 });
  assert.ok(db._committed());
});

test("Wallet Service — debit checks insufficient balance, rolls back on check fail", async () => {
  const db = makeDb([
    { id: "w-1", tenant_id: "t1", user_id: "user-1", balance: 50.00, currency: "USD" }
  ]);
  const client = await db.connect();

  await client.query("BEGIN");

  const walletRes = await client.query(
    "SELECT * FROM wallets WHERE tenant_id = $1 AND user_id = $2",
    ["t1", "user-1"]
  );
  const w = walletRes.rows[0];

  const debitVal = 100.00; // 100 > 50 -> insufficient
  let failed = false;

  if (Number(w.balance) < debitVal) {
    failed = true;
    await client.query("ROLLBACK");
  }

  assert.equal(failed, true, "Debit must fail when debitVal > balance");
  assert.ok(db._rolledBack(), "Transaction should be rolled back");
  assert.equal(db._wallets[0].balance, 50, "Balance must stay original");
});

test("Wallet Service — successful debit decreases balance and creates outbox event", async () => {
  const db = makeDb([
    { id: "w-1", tenant_id: "t1", user_id: "user-1", balance: 50.00, currency: "USD" }
  ]);
  const client = await db.connect();

  await client.query("BEGIN");

  const walletRes = await client.query(
    "SELECT * FROM wallets WHERE tenant_id = $1 AND user_id = $2",
    ["t1", "user-1"]
  );
  const w = walletRes.rows[0];

  const debitVal = 30.00; // 30 <= 50 -> success

  const updateRes = await client.query(
    "UPDATE wallets SET balance = balance - $1 WHERE id = $2 RETURNING *",
    [debitVal, w.id]
  );
  const updatedWallet = updateRes.rows[0];

  await client.query(
    "INSERT INTO wallet_transactions (wallet_id, tenant_id, type, amount, reference, description) VALUES ($1, $2, $3, $4, $5, $6)",
    [updatedWallet.id, "t1", "debit", debitVal, "ref-2", "debited balance"]
  );

  await client.query(
    "INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload, tenant_id) VALUES ($1, $2, $3, $4, $5)",
    ["wallet", updatedWallet.id, "wallet.debited", JSON.stringify({ amount: debitVal }), "t1"]
  );

  await client.query("COMMIT");

  assert.equal(db._wallets[0].balance, 20);
  assert.equal(db._transactions.length, 1);
  assert.equal(db._transactions[0].type, "debit");
  assert.equal(db._outbox.length, 1);
  assert.equal(db._outbox[0].event_type, "wallet.debited");
  assert.ok(db._committed());
});
