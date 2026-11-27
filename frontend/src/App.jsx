import React, { useEffect, useState } from 'react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000';
export default function App() {
  const [picker, setPicker] = useState('picker-1');
  const [orderId, setOrderId] = useState('1');
  const [code, setCode] = useState('');
  const [order, setOrder] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function request(path, options = {}) {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', 'X-User-Id': picker, ...(options.headers || {}) }
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  }
  async function load() {
    try { setOrder(await request(`/orders/${orderId}`, { headers: {} })); setMessage(''); }
    catch (e) { setOrder(null); setMessage(e.message); }
  }
  useEffect(() => { load(); }, [orderId]);
  async function act(path, body) {
    setBusy(true);
    try {
      const data = await request(path, { method: 'POST', body: JSON.stringify(body || {}) });
      setMessage(JSON.stringify(data));
      await load();
    } catch (e) { setMessage(e.message); }
    finally { setBusy(false); }
  }
  const report = order?.report;
  return <main>
    <header><div><span className="eyebrow">WAREHOUSE OPERATIONS</span><h1>Picking console</h1><p>Claim an order, scan its products, and track marketplace reporting.</p></div><span className="pill">LIVE API</span></header>
    <section className="panel controls">
      <label>Picker ID<input value={picker} onChange={e => setPicker(e.target.value)} /></label>
      <label>Order ID<input value={orderId} onChange={e => setOrderId(e.target.value)} /></label>
      <button className="secondary" onClick={load}>Refresh</button>
    </section>
    {message && <div className="message">{message}</div>}
    {order && <>
      <section className="summary">
        <div className="panel"><span className="eyebrow">ORDER</span><h2>#{order.id} · {order.externalId}</h2><span className={`status ${order.status.toLowerCase()}`}>{order.status}</span></div>
        <div className="panel"><span className="eyebrow">MARKETPLACE REPORT</span><h2>{report?.status || 'NONE'}</h2><p>{report?.error || 'No report error'}</p></div>
        <div className="panel"><span className="eyebrow">PICK LOCK</span><h2>{order.lock?.heldBy || 'Not claimed'}</h2><p>{order.lock?.lockedUntil || '—'}</p></div>
      </section>
      <section className="panel actions">
        <button disabled={busy} onClick={() => act(`/orders/${orderId}/claim`)}>Claim order</button>
        <button className="secondary" disabled={busy} onClick={() => act(`/orders/${orderId}/release`)}>Release lock</button>
        {report?.status === 'FAILED' && <button className="secondary" disabled={busy} onClick={() => act(`/orders/${orderId}/report/retry`)}>Retry marketplace report</button>}
      </section>
      <section className="panel scan">
        <h2>Scan product</h2>
        <form onSubmit={e => { e.preventDefault(); act(`/orders/${orderId}/scan`, { code }); setCode(''); }}>
          <input autoFocus placeholder="Enter SKU or barcode" value={code} onChange={e => setCode(e.target.value)} />
          <button disabled={busy || !code.trim()}>Scan</button>
        </form>
      </section>
      <section className="panel">
        <h2>Order lines <small>{order.lines.filter(x => x.picked_at).length}/{order.lines.length} picked</small></h2>
        <div className="table-wrap"><table><thead><tr><th>Product</th><th>SKU / Barcode</th><th>Shelf</th><th>Picked</th></tr></thead>
          <tbody>{order.lines.map(line => <tr key={line.id}><td>{line.title}</td><td>{line.sku}<br/><small>{line.barcode}</small></td><td>{line.shelf}</td><td>{line.picked_at ? `✓ ${line.picked_by}` : 'Pending'}</td></tr>)}</tbody>
        </table></div>
      </section>
    </>}
    <footer>Warehouse Picking Service · React + Node.js - @Swastik</footer>
  </main>;
}
