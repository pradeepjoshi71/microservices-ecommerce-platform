export async function accruePoints({ userId, totalAmount, tenantId, orderId }, dbClient) {
  const points = Math.floor(Number(totalAmount));
  if (points <= 0) return;

  const client = typeof dbClient.connect === "function" ? await dbClient.connect() : dbClient;
  const isDedicatedClient = typeof dbClient.connect === "function";

  try {
    if (isDedicatedClient) await client.query("BEGIN");

    // 1. Get or create loyalty account
    const accountRes = await client.query(
      `
        INSERT INTO loyalty_accounts (tenant_id, user_id, points)
        VALUES ($1, $2, 0)
        ON CONFLICT (tenant_id, user_id) DO UPDATE
          SET updated_at = NOW()
        RETURNING *
      `,
      [tenantId, userId]
    );

    const account = accountRes.rows[0];

    // Lock row
    const lockRes = await client.query(
      `SELECT * FROM loyalty_accounts WHERE id = $1 FOR UPDATE`,
      [account.id]
    );
    const currentAccount = lockRes.rows[0];

    // 2. Increment points
    const updatedRes = await client.query(
      `UPDATE loyalty_accounts SET points = points + $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [points, currentAccount.id]
    );

    // 3. Record transaction
    await client.query(
      `
        INSERT INTO loyalty_transactions (account_id, tenant_id, type, points, reference_id, description)
        VALUES ($1, $2, 'accrual', $3, $4, 'Points accrual from order payment')
      `,
      [updatedRes.rows[0].id, tenantId, points, orderId]
    );

    if (isDedicatedClient) await client.query("COMMIT");
  } catch (error) {
    if (isDedicatedClient) await client.query("ROLLBACK");
    throw error;
  } finally {
    if (isDedicatedClient) client.release();
  }
}
