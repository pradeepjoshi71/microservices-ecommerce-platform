export async function reapExpiredReservations(pool) {
  const client = await pool.connect();
  try {
    const expiredList = await client.query(
      `SELECT id, product_id, quantity, tenant_id
       FROM inventory_reservations
       WHERE status = 'active' AND expires_at < NOW()`
    );

    if (expiredList.rowCount === 0) {
      return 0;
    }

    console.log(`[Reaper] Found ${expiredList.rowCount} expired inventory reservations. Releasing...`);

    let count = 0;
    for (const res of expiredList.rows) {
      try {
        await client.query("BEGIN");

        // Update reservation status to expired
        const updateRes = await client.query(
          `UPDATE inventory_reservations
           SET status = 'expired'
           WHERE id = $1 AND status = 'active'
           RETURNING quantity, product_id, tenant_id`,
          [res.id]
        );

        if (updateRes.rowCount > 0) {
          const { quantity, product_id, tenant_id } = updateRes.rows[0];
          // Restore inventory available/reserved counts
          await client.query(
            `UPDATE inventory
             SET available_quantity = available_quantity + $1,
                 reserved_quantity = reserved_quantity - $1,
                 updated_at = NOW()
             WHERE product_id = $2 AND tenant_id = $3`,
            [quantity, product_id, tenant_id]
          );
          count++;
        }

        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        console.error(`[Reaper] Failed to release expired reservation ${res.id}:`, err.message);
      }
    }

    return count;
  } finally {
    client.release();
  }
}
