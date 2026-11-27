const { Worker } = require('bullmq');
const pool = require('./db');
const redis = require('./redis');
const { marketplaceUrl } = require('./config');

const worker = new Worker('marketplace-reports', async job => {
  const { orderId } = job.data;
  const result = await pool.query(
    `SELECT o.external_id, o.picked_at, p.sku
     FROM orders o JOIN order_line ol ON ol.order_id=o.id
     JOIN product p ON p.id=ol.product_id
     WHERE o.id=$1 AND o.status='PICKED' ORDER BY ol.id`, [orderId]
  );
  if (!result.rowCount) throw new Error(`No picked order data for order ${orderId}`);
  const externalId = result.rows[0].external_id;
  const pickedAt = result.rows[0].picked_at;
  const lines = result.rows.map(r => r.sku);
  const response = await fetch(`${marketplaceUrl}/orders/${encodeURIComponent(externalId)}/picked`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pickedAt: new Date(pickedAt).toISOString(), lines }),
    signal: AbortSignal.timeout(12000)
  });
  if (response.status === 200 || response.status === 409) {
    await pool.query("UPDATE orders SET report_status='REPORTED', report_error=NULL WHERE id=$1", [orderId]);
    return { reported: true, marketplaceStatus: response.status };
  }
  const body = await response.text();
  if (response.status === 400) {
    await pool.query("UPDATE orders SET report_status='FAILED', report_error=$2 WHERE id=$1", [orderId, `Permanent marketplace rejection (400): ${body}`]);
    throw new Error(`Permanent marketplace rejection: ${body}`);
  }
  throw new Error(`Marketplace returned ${response.status}: ${body}`);
}, { connection: redis, concurrency: 5 });

worker.on('failed', async (job, err) => {
  if (!job) return;
  const maxAttempts = job.opts.attempts || 1;
  if (job.attemptsMade >= maxAttempts) {
    await pool.query(
      "UPDATE orders SET report_status='FAILED', report_error=$2 WHERE id=$1 AND report_status <> 'REPORTED'",
      [job.data.orderId, err.message]
    );
  }
});
worker.on('completed', job => console.log(`Marketplace report complete for order ${job.data.orderId}`));
console.log('Marketplace report worker started');
