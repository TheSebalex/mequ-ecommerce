// Estado y servicios del POS de escritorio: sesión, caché del catálogo (para vender sin conexión), cola de
// ventas pendientes y recibo imprimible. La lógica de importes viene de @ecom/pos-core (igual que el servidor).
import { ApiError, createApi, createQueue, newClientRef, sendSale } from '@ecom/pos-core';

const ls = {
  get: async (k) => localStorage.getItem(k),
  set: async (k, v) => localStorage.setItem(k, v),
  remove: async (k) => localStorage.removeItem(k),
};
const read = (k, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export const config = {
  get server() {
    return localStorage.getItem('pos.server') || 'http://localhost:3000';
  },
  set server(v) {
    localStorage.setItem('pos.server', String(v).replace(/\/$/, ''));
  },
};

export const session = {
  get token() {
    return localStorage.getItem('pos.token');
  },
  set token(v) {
    if (v) localStorage.setItem('pos.token', v);
    else localStorage.removeItem('pos.token');
  },
  get shift() {
    return read('pos.shift', null);
  },
  set shift(v) {
    write('pos.shift', v);
  },
  get catalog() {
    return read('pos.catalog', null);
  },
  set catalog(v) {
    write('pos.catalog', v);
  },
  get deviceId() {
    let id = localStorage.getItem('pos.device');
    if (!id) {
      id = newClientRef();
      localStorage.setItem('pos.device', id);
    }
    return id;
  },
  clear() {
    for (const k of ['pos.token', 'pos.shift', 'pos.catalog']) localStorage.removeItem(k);
  },
};

export const api = () => createApi({ baseUrl: config.server, getToken: () => session.token });
export const queue = createQueue(ls);
export { ApiError, newClientRef, sendSale };

/** Envía las ventas pendientes. Devuelve { sent, pending, failed }. */
export const syncQueue = () => queue.flush(sendSale(api()));

/** Descarga catálogo, tasas, métodos de pago y cajas; lo guarda para poder vender sin conexión. */
export const loadBootstrap = async (locationId) => {
  const data = await api().get(`/v2/pos/bootstrap${locationId ? `?locationId=${locationId}` : ''}`);
  session.catalog = { ...data, cachedAt: new Date().toISOString() };
  return session.catalog;
};

// ---- recibo --------------------------------------------------------------------------------------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, cur) => (cur === 'VES' ? `Bs. ${Number(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `${cur === 'EUR' ? '€' : '$'}${Number(n).toFixed(2)}`);

/** Ticket de 80 mm. Recibe lo que devuelve POST /v2/pos/sales (receipt). */
export const receiptHtml = (r, { offline = false } = {}) => `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: 80mm auto; margin: 0 } body { width: 72mm; margin: 0 auto; font: 12px/1.35 'Courier New', monospace; color: #000 }
  h1 { font-size: 15px; text-align: center; margin: 6px 0 0 } .c { text-align: center } hr { border: 0; border-top: 1px dashed #000; margin: 6px 0 }
  table { width: 100%; border-collapse: collapse } td { padding: 1px 0; vertical-align: top } .r { text-align: right } .b { font-weight: bold }
</style></head><body>
  <h1>${esc(r.business.name)}</h1>
  <p class="c">${esc(r.business.legalName ?? '')}<br>${r.business.rif ? `RIF ${esc(r.business.rif)}<br>` : ''}${esc(r.business.address ?? '')}</p>
  <hr>
  <p>${r.invoice ? `FACTURA Nº ${esc(r.invoice.series)}-${esc(r.invoice.number)}` : 'NOTA DE ENTREGA'}${offline ? ' (pendiente de sincronizar)' : ''}<br>Pedido #${esc(r.number ?? '—')} · ${new Date(r.placedAt ?? Date.now()).toLocaleString('es-VE')}<br>Cliente: ${esc(r.customer?.name || 'Consumidor final')} ${esc(r.customer?.document ?? '')}</p>
  <hr>
  <table>${r.items.map((i) => `<tr><td colspan="2">${esc(i.name)}</td></tr><tr><td>${i.quantity} x ${fmt(i.unitPrice, r.currency)}</td><td class="r">${fmt(i.total, r.currency)}</td></tr>`).join('')}</table>
  <hr>
  <table>
    <tr><td>Subtotal</td><td class="r">${fmt(r.subtotal, r.currency)}</td></tr>
    <tr><td>IVA</td><td class="r">${fmt(r.taxTotal, r.currency)}</td></tr>
    <tr class="b"><td>TOTAL</td><td class="r">${fmt(r.total, r.currency)}</td></tr>
    <tr><td>Total en Bs (tasa ${Number(r.exchangeRate).toLocaleString('es-VE')})</td><td class="r">${fmt(r.totalVes, 'VES')}</td></tr>
  </table>
  <hr>
  <table>${(r.payments ?? []).map((p) => `<tr><td>${esc(p.method)}${p.reference ? ` #${esc(p.reference)}` : ''}</td><td class="r">${fmt(p.amount, p.currency)}</td></tr>${p.igtf ? `<tr><td>&nbsp;&nbsp;IGTF</td><td class="r">${fmt(p.igtf, p.currency)}</td></tr>` : ''}${p.change ? `<tr><td>&nbsp;&nbsp;Vuelto</td><td class="r">${fmt(p.change, p.currency)}</td></tr>` : ''}`).join('')}</table>
  <hr><p class="c">¡Gracias por su compra!</p>
</body></html>`;

export const printReceipt = async (receipt, opts) => {
  const html = receiptHtml(receipt, opts);
  if (window.posNative) return window.posNative.printReceipt(html);
  const w = window.open('', '_blank', 'width=360,height=640');
  if (!w) return { ok: false, reason: 'popup bloqueado' };
  w.document.write(html);
  w.document.close();
  w.focus();
  w.print();
  return { ok: true };
};
