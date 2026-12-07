import { useEffect, useMemo, useRef, useState } from 'react';
import { orderTotals, priceVes } from '@ecom/pos-core';
import { api, newClientRef, printReceipt, queue, session } from '../lib.js';
import Payment from './Payment.jsx';

const usd = (n, cur = 'USD') => `${cur === 'EUR' ? '€' : '$'}${Number(n).toFixed(2)}`;
const bs = (n) => `Bs. ${Number(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function Sale({ catalog, shift, online, pending, notice, onSync, onQueued, onRefreshCatalog, onClosed, onLogout }) {
  const t = catalog.tenant;
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(null);
  const [lines, setLines] = useState([]); // { variantId, product, quantity, discount }
  const [customer, setCustomer] = useState(null);
  const [paying, setPaying] = useState(false);
  const [done, setDone] = useState(null);
  const [closing, setClosing] = useState(false);
  const search = useRef(null);
  const byBarcode = useMemo(() => new Map(catalog.products.filter((p) => p.barcode).map((p) => [p.barcode, p])), [catalog.products]);

  useEffect(() => { search.current?.focus(); }, [done, paying]);

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    return catalog.products.filter((p) => (!cat || p.categoryId === cat) && (!term || p.name.toLowerCase().includes(term) || (p.sku ?? '').toLowerCase().includes(term) || p.barcode === q.trim())).slice(0, 120);
  }, [catalog.products, q, cat]);

  const add = (p, qty = 1) => setLines((ls) => {
    const found = ls.find((l) => l.variantId === p.variantId);
    if (found) return ls.map((l) => (l.variantId === p.variantId ? { ...l, quantity: l.quantity + qty } : l));
    return [...ls, { variantId: p.variantId, product: p, quantity: qty, discount: 0 }];
  });
  const setQty = (id, qty) => setLines((ls) => ls.flatMap((l) => (l.variantId !== id ? [l] : qty > 0 ? [{ ...l, quantity: qty }] : [])));

  // El lector de códigos de barras "escribe" el código y pulsa Enter.
  const onSearchKey = (e) => {
    if (e.key !== 'Enter') return;
    const hit = byBarcode.get(q.trim()) ?? (visible.length === 1 ? visible[0] : null);
    if (hit) { add(hit); setQ(''); }
  };

  const totals = useMemo(() => orderTotals(lines.map((l) => ({ unitPrice: l.product.price, quantity: l.quantity, discount: l.discount, taxRate: l.product.taxRate, isExempt: l.product.isExempt })), { pricesIncludeTax: t.pricesIncludeTax }), [lines, t.pricesIncludeTax]);
  const rate = catalog.rates[t.pricingCurrency];
  const totalBs = rate ? priceVes(totals.total, t.pricingCurrency, catalog.rates, 0.01) : null;

  const finish = async ({ payments, allowCredit }) => {
    const sale = {
      clientRef: newClientRef(),
      sessionId: shift.sessionId,
      deviceId: session.deviceId,
      customer: customer ? (customer.id ? { id: customer.id } : customer) : undefined,
      items: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, discount: l.discount || undefined })),
      payments: payments.map((p) => ({ paymentMethodId: p.method.id, amount: p.amount, reference: p.reference || undefined })),
      allowCredit: allowCredit || undefined,
    };
    try {
      const res = await api().post('/v2/pos/sales', sale);
      setDone({ receipt: res.receipt, offline: false });
    } catch (e) {
      if (!e.isNetwork) throw e; // rechazo de negocio: el cajero lo corrige (sin stock, referencia faltante…)
      // Sin red: la venta queda en la cola con su hora real; se imprime un ticket provisional.
      await queue.enqueue(sale);
      onQueued();
      const provisional = {
        business: { name: t.name, legalName: t.legalName, rif: t.rif, address: t.address }, number: null, placedAt: new Date().toISOString(), currency: t.pricingCurrency, exchangeRate: rate,
        subtotal: totals.subtotal, taxTotal: totals.tax_total, total: totals.total, totalVes: totalBs,
        customer: { name: customer?.name, document: customer?.documentNumber },
        items: lines.map((l) => ({ name: l.product.name, quantity: l.quantity, unitPrice: l.product.price, total: l.product.price * l.quantity })),
        payments: payments.map((p) => ({ method: p.method.name, currency: p.method.currency, amount: p.amount, reference: p.reference, igtf: p.igtfAmount, change: p.changeAmount })),
      };
      setDone({ receipt: provisional, offline: true });
    }
    setPaying(false);
  };

  const newSale = () => { setLines([]); setCustomer(null); setDone(null); };

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-4 border-b border-line bg-white px-5 py-2.5">
        <div className="flex items-center gap-3"><span className="font-display text-lg">{t.name}</span><span className="rounded-full bg-principal/15 px-3 py-1 text-xs font-semibold text-teal-700">Turno abierto</span></div>
        <div className="flex items-center gap-3 text-xs">
          {rate ? <span className="rounded-full bg-black/5 px-3 py-1">BCV {rate.toLocaleString('es-VE', { minimumFractionDigits: 2 })}</span> : <span className="rounded-full bg-red-100 px-3 py-1 text-red-700">Sin tasa</span>}
          <button className={`rounded-full px-3 py-1 font-semibold ${online ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`} onClick={onSync} title="Sincronizar ventas pendientes">{online ? 'En línea' : 'Sin conexión'}{pending ? ` · ${pending} pendiente(s)` : ''}</button>
          <button className="btn btn-ghost !py-1.5" onClick={onRefreshCatalog}>Actualizar catálogo</button>
          <button className="btn btn-ghost !py-1.5" onClick={() => setClosing(true)}>Cerrar turno</button>
          <button className="btn btn-ghost !py-1.5" onClick={onLogout}>Salir</button>
        </div>
      </header>
      {notice ? <p className="bg-amber-50 px-5 py-1.5 text-xs text-amber-800">{notice}</p> : null}

      <div className="grid min-h-0 flex-1 grid-cols-[1fr_420px]">
        <section className="flex min-h-0 flex-col p-4">
          <div className="mb-3 flex gap-2">
            <input ref={search} className="field flex-1" placeholder="Buscar producto o escanear código de barras (Enter)" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onSearchKey} />
          </div>
          {catalog.categories.length ? (
            <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
              <button className={`btn !py-1.5 ${!cat ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setCat(null)}>Todos</button>
              {catalog.categories.map((c) => <button key={c.id} className={`btn !py-1.5 whitespace-nowrap ${cat === c.id ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setCat(c.id)}>{c.name}</button>)}
            </div>
          ) : null}
          <div className="grid flex-1 content-start gap-3 overflow-y-auto sm:grid-cols-3 xl:grid-cols-4">
            {visible.map((p) => {
              const out = p.trackInventory && p.available <= 0 && !t.allowSalesWithoutStock;
              return (
                <button key={p.variantId} disabled={out} onClick={() => add(p)} className="flex flex-col overflow-hidden rounded-2xl border border-line bg-white text-left transition hover:border-principal hover:shadow disabled:opacity-40">
                  <div className="flex h-24 items-center justify-center bg-canvas text-3xl">{p.imageUrl ? <img src={p.imageUrl} alt="" className="h-full w-full object-cover" /> : '📦'}</div>
                  <div className="space-y-0.5 p-3">
                    <p className="line-clamp-2 text-sm font-semibold leading-tight">{p.name}</p>
                    <p className="text-sm font-bold">{usd(p.price, t.pricingCurrency)}</p>
                    {rate ? <p className="text-xs text-black/55">{bs(priceVes(p.price, t.pricingCurrency, catalog.rates, t.vesRoundingStep))}</p> : null}
                    {p.trackInventory ? <p className={`text-xs ${p.available <= 0 ? 'text-red-600' : 'text-black/45'}`}>{p.available <= 0 ? 'Agotado' : `${p.available} disp.`}</p> : null}
                  </div>
                </button>
              );
            })}
            {!visible.length ? <p className="col-span-full py-12 text-center text-sm text-black/50">Sin resultados.</p> : null}
          </div>
        </section>

        <aside className="flex min-h-0 flex-col border-l border-line bg-white">
          <div className="flex items-center justify-between border-b border-line px-4 py-3"><h2 className="font-display text-lg">Venta</h2>{lines.length ? <button className="text-xs font-semibold text-red-600" onClick={() => setLines([])}>Vaciar</button> : null}</div>
          <ul className="flex-1 divide-y divide-line overflow-y-auto">
            {lines.map((l) => (
              <li key={l.variantId} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{l.product.name}</p><p className="text-xs text-black/55">{usd(l.product.price, t.pricingCurrency)} c/u</p></div>
                <div className="flex items-center rounded-full border border-line">
                  <button className="h-8 w-8" onClick={() => setQty(l.variantId, l.quantity - 1)} aria-label="Menos">−</button>
                  <span className="w-8 text-center text-sm font-semibold">{l.quantity}</span>
                  <button className="h-8 w-8" onClick={() => setQty(l.variantId, l.quantity + 1)} aria-label="Más">+</button>
                </div>
                <p className="w-20 text-right text-sm font-bold">{usd(l.product.price * l.quantity, t.pricingCurrency)}</p>
              </li>
            ))}
            {!lines.length ? <li className="py-16 text-center text-sm text-black/45">Agrega productos para empezar.</li> : null}
          </ul>
          <div className="space-y-2 border-t border-line p-4">
            <CustomerBox customer={customer} setCustomer={setCustomer} catalog={catalog} />
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between"><dt className="text-black/60">Subtotal</dt><dd>{usd(totals.subtotal, t.pricingCurrency)}</dd></div>
              <div className="flex justify-between"><dt className="text-black/60">IVA</dt><dd>{usd(totals.tax_total, t.pricingCurrency)}</dd></div>
              <div className="flex items-end justify-between border-t border-line pt-2"><dt className="font-display text-lg">Total</dt><dd className="text-right"><span className="block text-2xl font-bold">{usd(totals.total, t.pricingCurrency)}</span>{totalBs ? <span className="text-sm text-black/60">{bs(totalBs)}</span> : null}</dd></div>
            </dl>
            <button className="btn btn-primary w-full !py-3.5 text-base" disabled={!lines.length || !rate} onClick={() => setPaying(true)}>Cobrar</button>
          </div>
        </aside>
      </div>

      {paying ? <Payment catalog={catalog} total={totals.total} customer={customer} onCancel={() => setPaying(false)} onConfirm={finish} /> : null}
      {done ? <Done done={done} onNew={newSale} /> : null}
      {closing ? <Close catalog={catalog} shift={shift} pending={pending} onCancel={() => setClosing(false)} onClosed={onClosed} /> : null}
    </div>
  );
}

function CustomerBox({ customer, setCustomer, catalog }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ documentType: 'V', documentNumber: '', name: '', phone: '' });
  const [results, setResults] = useState([]);
  useEffect(() => {
    const term = f.documentNumber.trim();
    if (term.length < 3) { setResults([]); return; }
    setResults(catalog.customers.filter((c) => c.documentNumber?.startsWith(term) || c.name.toLowerCase().includes(term.toLowerCase())).slice(0, 4));
  }, [f.documentNumber, catalog.customers]);
  if (!open) {
    return (
      <button className="flex w-full items-center justify-between rounded-xl border border-dashed border-line px-3 py-2 text-left text-sm" onClick={() => setOpen(true)}>
        <span>{customer ? <><strong>{customer.name || 'Cliente'}</strong> <span className="text-black/50">{customer.documentNumber ? `${customer.documentType}-${customer.documentNumber}` : ''}</span></> : 'Consumidor final · agregar cliente'}</span><span className="text-xs text-principal">Editar</span>
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <div className="flex gap-2"><select className="field !w-16" value={f.documentType} onChange={(e) => setF({ ...f, documentType: e.target.value })}>{['V', 'E', 'J', 'G', 'P'].map((x) => <option key={x}>{x}</option>)}</select><input className="field" placeholder="Cédula / RIF" value={f.documentNumber} onChange={(e) => setF({ ...f, documentNumber: e.target.value })} /></div>
      {results.map((c) => <button key={c.id} className="block w-full rounded-lg bg-black/5 px-2 py-1 text-left text-xs" onClick={() => { setCustomer({ id: c.id, name: c.name, documentType: c.documentType, documentNumber: c.documentNumber, paymentTermsDays: c.paymentTermsDays }); setOpen(false); }}>{c.name} · {c.documentType}-{c.documentNumber}</button>)}
      <input className="field" placeholder="Nombre" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <div className="flex justify-between"><button className="text-xs text-black/50" onClick={() => { setCustomer(null); setOpen(false); }}>Consumidor final</button><button className="btn btn-primary !py-1.5" onClick={() => { setCustomer(f.documentNumber || f.name ? { ...f } : null); setOpen(false); }}>Listo</button></div>
    </div>
  );
}

function Done({ done, onNew }) {
  const [printing, setPrinting] = useState(false);
  const r = done.receipt;
  const print = async () => { setPrinting(true); try { await printReceipt(r, { offline: done.offline }); } finally { setPrinting(false); } };
  useEffect(() => { print(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (r.payments ?? []).filter((p) => p.change > 0);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6">
      <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-8 text-center shadow-2xl">
        <p className="text-5xl">{done.offline ? '📴' : '✅'}</p>
        <h2 className="font-display text-2xl">{done.offline ? 'Venta guardada sin conexión' : `Venta #${r.number} registrada`}</h2>
        <p className="text-sm text-black/60">{done.offline ? 'Se enviará automáticamente cuando vuelva la conexión.' : r.invoice ? `Factura ${r.invoice.series}-${r.invoice.number}` : 'Pagada y despachada'}</p>
        {change.map((p, i) => <p key={i} className="rounded-xl bg-amber-50 px-3 py-2 text-lg font-bold text-amber-800">Vuelto: {p.currency === 'VES' ? `Bs. ${p.change.toLocaleString('es-VE', { minimumFractionDigits: 2 })}` : `${p.currency === 'EUR' ? '€' : '$'}${p.change.toFixed(2)}`}</p>)}
        <div className="flex gap-2"><button className="btn btn-ghost flex-1" disabled={printing} onClick={print}>Reimprimir</button><button className="btn btn-primary flex-1" onClick={onNew}>Nueva venta</button></div>
      </div>
    </div>
  );
}

function Close({ catalog, shift, pending, onCancel, onClosed }) {
  const [summary, setSummary] = useState(null);
  const [counts, setCounts] = useState({});
  const [state, setState] = useState({ busy: false, error: null });
  useEffect(() => { api().get(`/v2/pos/sessions/${shift.sessionId}/summary`).then(setSummary).catch((e) => setState({ busy: false, error: e.message })); }, [shift.sessionId]);
  const close = async () => {
    setState({ busy: true, error: null });
    try {
      await api().post(`/v2/pos/sessions/${shift.sessionId}/close`, { counts: summary.methods.map((m) => ({ paymentMethodId: m.paymentMethodId, countedAmount: Number(counts[m.paymentMethodId] ?? m.expected) })) });
      onClosed();
    } catch (e) { setState({ busy: false, error: e.message }); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6">
      <div className="max-h-full w-full max-w-lg space-y-4 overflow-y-auto rounded-3xl bg-white p-8 shadow-2xl">
        <h2 className="font-display text-2xl">Cerrar turno</h2>
        {pending ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">Hay {pending} venta(s) sin sincronizar. Conéctate y sincroniza antes de cerrar para que el arqueo cuadre.</p> : null}
        {state.error ? <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p> : null}
        {summary ? (
          <>
            <p className="text-sm text-black/60">{summary.sales.count} venta(s) · total {usd(summary.sales.total, catalog.tenant.pricingCurrency)} · IVA {usd(summary.sales.tax, catalog.tenant.pricingCurrency)}</p>
            <table className="w-full text-sm"><thead><tr className="text-left text-xs text-black/50"><th>Método</th><th className="text-right">Esperado</th><th className="text-right">Contado</th></tr></thead><tbody>
              {summary.methods.map((m) => (
                <tr key={m.paymentMethodId} className="border-t border-line"><td className="py-2">{m.name}<span className="block text-xs text-black/45">{m.currency}</span></td><td className="text-right">{m.expected.toFixed(2)}</td><td className="text-right"><input className="field !w-28 text-right" inputMode="decimal" placeholder={m.expected.toFixed(2)} value={counts[m.paymentMethodId] ?? ''} onChange={(e) => setCounts((c) => ({ ...c, [m.paymentMethodId]: e.target.value }))} /></td></tr>
              ))}
            </tbody></table>
          </>
        ) : <p className="text-sm text-black/50">Calculando…</p>}
        <div className="flex gap-2"><button className="btn btn-ghost flex-1" onClick={onCancel}>Volver</button><button className="btn btn-primary flex-1" disabled={!summary || state.busy} onClick={close}>Cerrar turno</button></div>
      </div>
    </div>
  );
}
