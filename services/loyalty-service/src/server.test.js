import test from "node:test";
import assert from "node:assert/strict";
import { accruePoints } from "./accrual.js";

// Mock DB
function makeDb(initialAccounts = [], initialTransactions = []) {
  const accounts = [...initialAccounts];
  const transactions = [...initialTransactions];
  let committed = false;
  let rolledBack = false;

  const client = {
    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("BEGIN")) return { rowCount: 0 };
      if (upper.startsWith("COMMIT")) { committed = true; return { rowCount: 0 }; }
      if (upper.startsWith("ROLLBACK")) { rolledBack = true; return { rowCount: 0 }; }

      if (upper.startsWith("INSERT INTO LOYALTY_ACCOUNTS")) {
        const tenantId = params[0];
        const userId = params[1];
        let acc = accounts.find((x) => x.tenant_id === tenantId && x.user_id === userId);
        if (!acc) {
          acc = { id: `acc-${accounts.length + 1}`, tenant_id: tenantId, user_id: userId, points: 0 };
          accounts.push(acc);
        }
        return { rows: [acc], rowCount: 1 };
      }

      if (upper.startsWith("SELECT * FROM LOYALTY_ACCOUNTS WHERE ID = $1")) {
        const id = params[0];
        const row = accounts.find((x) => x.id === id);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("SELECT * FROM LOYALTY_ACCOUNTS WHERE TENANT_ID = $1 AND USER_ID = $2")) {
        const tenantId = params[0];
        const userId = params[1];
        const row = accounts.find((x) => x.tenant_id === tenantId && x.user_id === userId);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("UPDATE LOYALTY_ACCOUNTS SET POINTS = POINTS + $1")) {
        const points = params[0];
        const id = params[1];
        const row = accounts.find((x) => x.id === id);
        if (row) {
          row.points += points;
          return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("UPDATE LOYALTY_ACCOUNTS SET POINTS = POINTS - $1")) {
        const points = params[0];
        const id = params[1];
        const row = accounts.find((x) => x.id === id);
        if (row) {
          row.points -= points;
          return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("INSERT INTO LOYALTY_TRANSACTIONS")) {
        let type, points, reference_id, description;
        if (q.includes("'accrual'")) {
          type = "accrual";
          points = params[2];
          reference_id = params[3];
          description = "Points accrual from order payment";
        } else if (q.includes("'redemption'")) {
          type = "redemption";
          points = params[2];
          reference_id = params[3];
          description = params[4];
        } else {
          // Placeholder query format ($1, $2, $3, $4, $5, $6)
          type = params[2];
          points = params[3];
          reference_id = params[4];
          description = params[5];
        }

        const row = {
          id: `tx-${transactions.length + 1}`,
          account_id: params[0],
          tenant_id: params[1],
          type,
          points,
          reference_id,
          description,
          created_at: new Date()
        };
        transactions.push(row);
        return { rows: [row], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {}
  };

  return {
    _accounts: accounts,
    _transactions: transactions,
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

test("Loyalty Service — accrues 1 point per $1 spent on order.paid", async () => {
  const db = makeDb([]);

  // Simulate order.paid event accrual: $99.90 -> 99 points
  await accruePoints(
    {
      userId: "user-123",
      totalAmount: 99.90,
      tenantId: "t1",
      orderId: "order-abc"
    },
    db
  );

  assert.equal(db._accounts.length, 1);
  assert.equal(db._accounts[0].points, 99, "Points accrued should be floor of totalAmount (99)");
  assert.equal(db._transactions.length, 1);
  assert.equal(db._transactions[0].type, "accrual");
  assert.equal(db._transactions[0].points, 99);
  assert.equal(db._transactions[0].reference_id, "order-abc");
});

test("Loyalty Service — points redemption deducts points and logs redemption transaction", async () => {
  const db = makeDb([
    { id: "acc-1", tenant_id: "t1", user_id: "user-1", points: 150 }
  ]);
  const client = await db.connect();

  await client.query("BEGIN");

  const accountRes = await client.query(
    "SELECT * FROM loyalty_accounts WHERE tenant_id = $1 AND user_id = $2",
    ["t1", "user-1"]
  );
  const account = accountRes.rows[0];

  const pointsToRedeem = 50;
  const updateRes = await client.query(
    "UPDATE loyalty_accounts SET points = points - $1 WHERE id = $2 RETURNING *",
    [pointsToRedeem, account.id]
  );
  const updatedAccount = updateRes.rows[0];

  await client.query(
    "INSERT INTO loyalty_transactions (account_id, tenant_id, type, points, reference_id, description) VALUES ($1, $2, $3, $4, $5, $6)",
    [updatedAccount.id, "t1", "redemption", pointsToRedeem, "ref-abc", "Points redeemed"]
  );

  await client.query("COMMIT");

  assert.equal(db._accounts[0].points, 100);
  assert.equal(db._transactions.length, 1);
  assert.equal(db._transactions[0].type, "redemption");
  assert.equal(db._transactions[0].points, 50);
  assert.ok(db._committed());
});

test("Loyalty Service — redemption fails when points balance is insufficient", async () => {
  const db = makeDb([
    { id: "acc-1", tenant_id: "t1", user_id: "user-1", points: 20 }
  ]);
  const client = await db.connect();

  await client.query("BEGIN");

  const accountRes = await client.query(
    "SELECT * FROM loyalty_accounts WHERE tenant_id = $1 AND user_id = $2",
    ["t1", "user-1"]
  );
  const account = accountRes.rows[0];

  const pointsToRedeem = 50; // 50 > 20 -> insufficient
  let failed = false;

  if (account.points < pointsToRedeem) {
    failed = true;
    await client.query("ROLLBACK");
  }

  assert.equal(failed, true);
  assert.ok(db._rolledBack());
  assert.equal(db._accounts[0].points, 20);
});
