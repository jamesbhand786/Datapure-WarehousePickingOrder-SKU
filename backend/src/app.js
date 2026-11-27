const express = require('express');
const cors = require('cors');
const pool = require('./db');
const redis = require('./redis');
const reportQueue = require('./queue');
const { lockTtl } = require('./config');

const app = express();
app.use(cors());
app.use(express.json());

function userId(req, res, next) {
  const id = req.header('X-User-Id');
  if (!id || !id.trim()) return res.status(400).json({ error: 'X-User-Id header is required' });
  req.userId = id.trim();
  next();
}
const lockKey = id => `pick-lock:${id}`;
const lockLua = `
local current = redis.call('GET', KEYS[1])
if not current or current == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
  return 1
end
return 0`;
const renewLua = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('EXPIRE', KEYS[1], ARGV[2])
end
return 0`;
const releaseLua = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0`;

app.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  await redis.ping();
  res.json({ status: 'ok' });
});

app.post('/orders/:id/claim', userId, async (req, res, next) => {
  try {
    const order = await pool.query('SELECT id, payment_status, status FROM orders WHERE id=$1', [req.params.id]);
    if (!order.rowCount) return res.status(404).json({ error: 'Order not found' });
    if (order.rows[0].payment_status !== 'PAID') return res.status(400).json({ error: 'Unpaid order cannot be claimed' });
    if (order.rows[0].status === 'PICKED') return res.status(400).json({ error: 'Order is already picked' });
    const key = lockKey(req.params.id);
    const claimed = await redis.eval(lockLua, 1, key, req.userId, String(lockTtl));
    if (!claimed) {
      const [heldBy, ttl] = await Promise.all([redis.get(key), redis.ttl(key)]);
      const lockedUntil = new Date(Date.now() + Math.max(ttl, 0) * 1000).toISOString();
      return res.status(409).json({ error: 'Order is already claimed', heldBy, lockedUntil });
    }
    const ttl = await redis.ttl(key);
    return res.json({ orderId: Number(req.params.id), claimedBy: req.userId, lockedUntil: new Date(Date.now() + ttl * 1000).toISOString() });
  } catch (e) { next(e); }
});

app.post('/orders/:id/release', userId, async (req, res, next) => {
  try {
    const released = await redis.eval(releaseLua, 1, lockKey(req.params.id), req.userId);
    if (!released) return res.status(409).json({ error: 'You do not hold this order lock' });
    res.json({ released: true });
  } catch (e) { next(e); }
});

app.post('/orders/:id/scan', userId, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const code = String(req.body?.code || '').trim();
    if (!code) return res.status(400).json({ error: 'code is required' });
    const key = lockKey(req.params.id);
    const lockOwner = await redis.get(key);
    if (lockOwner !== req.userId) return res.status(409).json({ error: 'You do not hold an unexpired lock on this order' });

    await client.query('BEGIN');
    const orderResult = await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!orderResult.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Order not found' });
    }
    const order = orderResult.rows[0];
    if (order.status !== 'OPEN') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Order is not open' });
    }
    const productResult = await client.query(
      'SELECT * FROM product WHERE lower(trim(sku))=lower(trim($1)) OR lower(trim(barcode))=lower(trim($1))',
      [code]
    );
    if (!productResult.rowCount) {
      await client.query('COMMIT');
      await redis.eval(renewLua, 1, key, req.userId, String(lockTtl));
      return res.json({ result: 'NOT_FOUND' });
    }
    const product = productResult.rows[0];
    const ownLine = await client.query('SELECT id, picked_at FROM order_line WHERE order_id=$1 AND product_id=$2 FOR UPDATE', [req.params.id, product.id]);
    if (!ownLine.rowCount) {
      const other = await client.query(
        `SELECT ol.order_id FROM order_line ol JOIN orders o ON o.id=ol.order_id
         WHERE ol.product_id=$1 AND o.status='OPEN' AND ol.picked_at IS NULL LIMIT 1`, [product.id]
      );
      await client.query('COMMIT');
      await redis.eval(renewLua, 1, key, req.userId, String(lockTtl));
      return res.json(other.rowCount ? { result: 'WRONG_ITEM', otherOrderId: other.rows[0].order_id } : { result: 'WRONG_ITEM' });
    }
    if (ownLine.rows[0].picked_at) {
      await client.query('COMMIT');
      await redis.eval(renewLua, 1, key, req.userId, String(lockTtl));
      return res.json({ result: 'ALREADY_PICKED' });
    }
    await client.query('UPDATE order_line SET picked_at=now(), picked_by=$1 WHERE id=$2', [req.userId, ownLine.rows[0].id]);
    const remaining = await client.query('SELECT count(*)::int AS count FROM order_line WHERE order_id=$1 AND picked_at IS NULL', [req.params.id]);
    if (remaining.rows[0].count === 0) {
      const picked = await client.query(
        `UPDATE orders SET status='PICKED', picked_at=now(), report_status='PENDING', report_error=NULL
         WHERE id=$1 RETURNING external_id, picked_at`, [req.params.id]
      );
      await client.query('COMMIT');
      await redis.eval(releaseLua, 1, key, req.userId);
      await reportQueue.add('report-picked-order', { orderId: Number(req.params.id) }, {
        jobId: `order-${req.params.id}-report`, attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true, removeOnFail: false
      });
      return res.json({ result: 'PICKED', orderCompleted: true });
    }
    await client.query('COMMIT');
    await redis.eval(renewLua, 1, key, req.userId, String(lockTtl));
    res.json({ result: 'PICKED', orderCompleted: false });
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    next(e);
  } finally { client.release(); }
});

app.get('/orders/:id', async (req, res, next) => {
  try {
    const order = await pool.query('SELECT * FROM orders WHERE id=$1', [req.params.id]);
    if (!order.rowCount) return res.status(404).json({ error: 'Order not found' });
    const lines = await pool.query(
      `SELECT ol.id, ol.product_id, p.sku, p.barcode, p.title, p.shelf, ol.picked_at, ol.picked_by
       FROM order_line ol JOIN product p ON p.id=ol.product_id WHERE ol.order_id=$1 ORDER BY ol.id`, [req.params.id]
    );
    const lock = await redis.get(lockKey(req.params.id));
    const ttl = lock ? await redis.ttl(lockKey(req.params.id)) : -2;
    const o = order.rows[0];
    res.json({
      id: o.id, externalId: o.external_id, paymentStatus: o.payment_status, status: o.status,
      lines: lines.rows, lock: lock ? { heldBy: lock, lockedUntil: new Date(Date.now()+Math.max(ttl,0)*1000).toISOString() } : null,
      report: { status: o.report_status || (o.status === 'PICKED' ? 'PENDING' : 'NONE'), error: o.report_error }
    });
  } catch (e) { next(e); }
});

app.post('/orders/:id/report/retry', async (req, res, next) => {
  try {
    const result = await pool.query("UPDATE orders SET report_status='PENDING', report_error=NULL WHERE id=$1 AND status='PICKED' AND report_status='FAILED' RETURNING id", [req.params.id]);
    if (!result.rowCount) return res.status(409).json({ error: 'Only failed reports for picked orders can be retried' });
    await reportQueue.add('report-picked-order', { orderId: Number(req.params.id), manualRetry: Date.now() }, {
      jobId: `order-${req.params.id}-retry-${Date.now()}`, attempts: 5,
      backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: true, removeOnFail: false
    });
    res.json({ status: 'PENDING' });
  } catch (e) { next(e); }
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});
module.exports = app;
