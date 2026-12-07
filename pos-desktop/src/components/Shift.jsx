import { useState } from 'react';
import { api } from '../lib.js';

// Apertura de turno: elegir (o crear) caja y declarar el efectivo inicial por moneda.
export default function Shift({ catalog, onOpen, onLogout }) {
  const [registerId, setRegisterId] = useState(catalog.registers[0]?.id ?? '');
  const [newName, setNewName] = useState('Caja 1');
  const cash = catalog.paymentMethods.filter((m) => m.type === 'cash');
  const [amounts, setAmounts] = useState({});
  const [state, setState] = useState({ busy: false, error: null });

  const open = async () => {
    setState({ busy: true, error: null });
    try {
      let rid = registerId;
      let locationId = catalog.registers.find((r) => r.id === registerId)?.locationId ?? catalog.locationId;
      if (!rid) {
        const created = await api().post('/v2/pos/registers', { name: newName, locationId: catalog.locationId });
        rid = created.id;
      }
      const res = await api().post('/v2/pos/sessions/open', { registerId: rid, openingAmounts: cash.map((m) => ({ paymentMethodId: m.id, amount: Number(amounts[m.id] || 0) })) });
      onOpen({ sessionId: res.id, registerId: rid, locationId, openedAt: new Date().toISOString() });
    } catch (e) {
      setState({ busy: false, error: e.isNetwork ? 'Se necesita conexión para abrir el turno.' : e.message });
    }
  };

  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="w-full max-w-md space-y-5 rounded-3xl border border-line bg-white p-8 shadow-lg">
        <div><h1 className="font-display text-2xl">Abrir turno de caja</h1><p className="text-sm text-black/60">{catalog.tenant.name}</p></div>
        {state.error ? <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p> : null}
        {catalog.registers.length ? (
          <label className="block text-sm font-medium">Caja
            <select className="field mt-1" value={registerId} onChange={(e) => setRegisterId(e.target.value)}>
              {catalog.registers.map((r) => <option key={r.id} value={r.id} disabled={r.openSession && false}>{r.name}{r.openSession ? ' (con turno abierto)' : ''}</option>)}
              <option value="">+ Crear otra caja</option>
            </select>
          </label>
        ) : null}
        {!registerId ? <label className="block text-sm font-medium">Nombre de la caja<input className="field mt-1" value={newName} onChange={(e) => setNewName(e.target.value)} /></label> : null}
        <div className="space-y-2">
          <p className="text-sm font-medium">Efectivo inicial</p>
          {cash.map((m) => (
            <label key={m.id} className="flex items-center justify-between gap-3 text-sm">{m.name} ({m.currency})
              <input className="field w-32 text-right" inputMode="decimal" placeholder="0.00" value={amounts[m.id] ?? ''} onChange={(e) => setAmounts((a) => ({ ...a, [m.id]: e.target.value }))} />
            </label>
          ))}
        </div>
        <div className="flex gap-2"><button className="btn btn-ghost" onClick={onLogout}>Salir</button><button className="btn btn-primary flex-1" disabled={state.busy} onClick={open}>{state.busy ? 'Abriendo…' : 'Abrir turno'}</button></div>
      </div>
    </div>
  );
}
