import { useMemo, useState } from 'react';
import { round2, settle } from '@ecom/pos-core';

const sym = (c) => (c === 'VES' ? 'Bs.' : c === 'EUR' ? '€' : '$');
const num = (v) => Number(String(v).replace(',', '.')) || 0;

// Cobro mixto: varias filas (método + monto en la moneda del método). El resultado sale de settle() de @ecom/pos-core,
// el mismo cálculo que hace el servidor: abono al pedido, vuelto por moneda e IGTF sobre lo cobrado en divisas.
export default function Payment({ catalog, total, customer, onCancel, onConfirm }) {
  const t = catalog.tenant;
  const [rows, setRows] = useState([]);
  const [state, setState] = useState({ busy: false, error: null });
  const rates = catalog.rates;
  const canCredit = customer?.paymentTermsDays > 0;

  const payments = rows.filter((r) => num(r.amount) > 0).map((r) => ({ method: r.method, currency: r.method.currency, amount: num(r.amount), igtfApplies: r.method.igtfApplies, reference: r.reference }));
  const s = useMemo(() => {
    try {
      return settle({ total, payments, orderCurrency: t.pricingCurrency, rates, isSpecialTaxpayer: t.isSpecialTaxpayer, igtfRate: t.igtfRate });
    } catch (e) {
      return { error: e.message, status: 'unpaid', paid: 0, remaining: total, change: 0, payments: [] };
    }
  }, [rows, total]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lo que falta, expresado en la moneda del método elegido (para precargar el monto).
  const missingIn = (m) => {
    const remaining = s.remaining > 0 ? s.remaining : total;
    const ves = remaining * (rates[t.pricingCurrency] ?? 1);
    const amount = m.currency === t.pricingCurrency ? remaining : ves / (rates[m.currency] ?? 1);
    return round2(amount);
  };
  const addMethod = (m) => setRows((r) => [...r, { id: crypto.randomUUID(), method: m, amount: String(missingIn(m)), reference: '' }]);
  const upd = (id, patch) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const needRef = rows.some((r) => num(r.amount) > 0 && r.method.requiresReference && !r.reference.trim());
  const igtfLine = s.payments.reduce((a, p) => a + (p.igtfAmountVes ?? 0), 0);
  const ready = (s.status === 'paid' || (canCredit && s.paid >= 0)) && !needRef;

  const confirm = async () => {
    setState({ busy: true, error: null });
    try {
      await onConfirm({ payments: s.payments.map((p, i) => ({ ...p, reference: payments[i].reference, method: payments[i].method })), allowCredit: canCredit && s.status !== 'paid' });
    } catch (e) {
      setState({ busy: false, error: e.message });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6">
      <div className="grid max-h-full w-full max-w-4xl grid-cols-[1fr_320px] overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="space-y-4 overflow-y-auto p-7">
          <h2 className="font-display text-2xl">Cobrar</h2>
          {state.error ? <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p> : null}
          {s.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">{s.error}</p> : null}
          <div className="flex flex-wrap gap-2">
            {catalog.paymentMethods.map((m) => <button key={m.id} className="btn btn-ghost !py-2" onClick={() => addMethod(m)}>+ {m.name}<span className="ml-1 text-xs text-black/45">{m.currency}</span></button>)}
          </div>
          <ul className="space-y-3">
            {rows.map((r) => (
              <li key={r.id} className="rounded-2xl border border-line p-3">
                <div className="flex items-center gap-3">
                  <span className="flex-1 text-sm font-semibold">{r.method.name} <span className="font-normal text-black/50">({r.method.currency})</span></span>
                  <span className="text-sm text-black/50">{sym(r.method.currency)}</span>
                  <input className="field !w-36 text-right text-lg font-bold" inputMode="decimal" autoFocus value={r.amount} onChange={(e) => upd(r.id, { amount: e.target.value })} />
                  <button className="text-red-600" aria-label="Quitar" onClick={() => setRows((x) => x.filter((y) => y.id !== r.id))}>✕</button>
                </div>
                {r.method.requiresReference ? <input className="field mt-2" placeholder="Referencia bancaria (obligatoria)" value={r.reference} onChange={(e) => upd(r.id, { reference: e.target.value })} /> : null}
              </li>
            ))}
            {!rows.length ? <li className="py-10 text-center text-sm text-black/45">Elige uno o varios métodos de pago.</li> : null}
          </ul>
        </div>

        <aside className="flex flex-col justify-between gap-4 border-l border-line bg-canvas p-7">
          <dl className="space-y-3 text-sm">
            <div className="flex justify-between"><dt className="text-black/60">Total</dt><dd className="text-lg font-bold">{sym(t.pricingCurrency)}{total.toFixed(2)}</dd></div>
            <div className="flex justify-between"><dt className="text-black/60">Abonado</dt><dd className="font-semibold">{sym(t.pricingCurrency)}{s.paid.toFixed(2)}</dd></div>
            {s.remaining > 0 ? <div className="flex justify-between text-red-600"><dt>Falta</dt><dd className="text-lg font-bold">{sym(t.pricingCurrency)}{s.remaining.toFixed(2)}</dd></div> : null}
            {s.change > 0 ? <div className="rounded-xl bg-amber-100 p-3 text-amber-900"><div className="flex justify-between"><dt>Vuelto</dt><dd className="font-bold">{sym(t.pricingCurrency)}{s.change.toFixed(2)}</dd></div>{s.payments.filter((p) => p.changeAmount > 0).map((p, i) => <p key={i} className="text-xs">entregar {sym(p.currency)}{p.changeAmount.toFixed(2)} en {p.currency}</p>)}</div> : null}
            {igtfLine > 0 ? <div className="flex justify-between text-xs text-black/60"><dt>IGTF {t.igtfRate}% (incluido en el cobro en divisas)</dt><dd>Bs. {igtfLine.toLocaleString('es-VE', { minimumFractionDigits: 2 })}</dd></div> : null}
            {canCredit && s.status !== 'paid' ? <p className="rounded-xl bg-sky-50 p-2 text-xs text-sky-800">Cliente con crédito a {customer.paymentTermsDays} días: puedes dejar el saldo por cobrar.</p> : null}
          </dl>
          <div className="space-y-2">
            <button className="btn btn-primary w-full !py-3.5 text-base" disabled={!ready || state.busy || !rows.length} onClick={confirm}>{state.busy ? 'Procesando…' : s.status === 'paid' ? 'Confirmar cobro' : 'Registrar a crédito'}</button>
            <button className="btn btn-ghost w-full" onClick={onCancel}>Volver</button>
          </div>
        </aside>
      </div>
    </div>
  );
}
