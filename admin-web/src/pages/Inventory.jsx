import { useState } from 'react';
import { TabPanel, TabView } from 'primereact/tabview';
import { Button } from 'primereact/button';
import { Column } from 'primereact/column';
import { DataTable } from 'primereact/datatable';
import { Dialog } from 'primereact/dialog';
import { Dropdown } from 'primereact/dropdown';
import { InputNumber } from 'primereact/inputnumber';
import { InputSwitch } from 'primereact/inputswitch';
import { InputText } from 'primereact/inputtext';
import { Card, Empty, ErrorNote, Field, PageHeader, Pill, dateTime, useAsync, useDebounced, useForm } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../lib/toast.jsx';

// ---- existencias ---------------------------------------------------------------------------------------
function Levels({ locations }) {
  const { can } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [loc, setLoc] = useState(null);
  const [low, setLow] = useState(false);
  const [adj, setAdj] = useState(null);
  const dq = useDebounced(q);
  const list = useAsync(() => api.get(`/inventory/levels?q=${encodeURIComponent(dq)}${loc ? `&locationId=${loc}` : ''}${low ? '&lowStock=1' : ''}&limit=200`), [dq, loc, low]);
  const [f, set, setF] = useForm({ quantity: null, type: 'adjustment', reason: '' });

  const apply = async (e) => {
    e.preventDefault();
    try {
      await api.post('/inventory/adjust', { variantId: adj.variantId, locationId: adj.locationId, quantity: f.quantity, type: f.type, reason: f.reason });
      toast.ok('Inventario actualizado');
      setAdj(null);
      setF({ quantity: null, type: 'adjustment', reason: '' });
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="p-input-icon-left w-full sm:w-72"><i className="pi pi-search" /><InputText className="w-full" placeholder="Buscar producto o SKU" value={q} onChange={(e) => setQ(e.target.value)} /></span>
        <Dropdown value={loc} options={locations} optionLabel="name" optionValue="id" onChange={(e) => setLoc(e.value)} showClear placeholder="Todas las sedes" />
        <label className="flex items-center gap-2 text-sm"><InputSwitch checked={low} onChange={(e) => setLow(e.value)} /> Solo por reponer</label>
      </div>
      <ErrorNote error={list.error} onRetry={list.reload} />
      <DataTable value={list.data?.items ?? []} loading={list.loading} emptyMessage="Sin existencias registradas." responsiveLayout="scroll" paginator rows={25}>
        <Column header="Producto" body={(r) => <div><p className="font-medium">{r.product}</p><p className="text-xs text-muted">{r.sku || 'sin SKU'}</p></div>} />
        <Column field="location" header="Sede" />
        <Column header="En mano" body={(r) => r.onHand} />
        <Column header="Comprometido" body={(r) => r.committed} />
        <Column header="Disponible" body={(r) => <Pill tone={r.available <= 0 ? 'bad' : r.needsReorder ? 'warn' : 'ok'}>{r.available}</Pill>} />
        <Column header="En camino" body={(r) => r.incoming || '—'} />
        {can('inventory.write') ? <Column header="" body={(r) => <Button text size="small" label="Ajustar" icon="pi pi-sliders-h" onClick={() => setAdj(r)} />} /> : null}
      </DataTable>
      <Dialog visible={Boolean(adj)} header={`Ajustar: ${adj?.product ?? ''}`} onHide={() => setAdj(null)} style={{ width: 'min(460px, 96vw)' }} modal>
        <form className="space-y-4" onSubmit={apply}>
          <p className="text-sm text-muted">{adj?.location} · hoy hay <strong>{adj?.onHand}</strong>. Usa números negativos para sacar mercancía.</p>
          <Field label="Cantidad (+ entra / − sale)"><InputNumber className="w-full" inputClassName="w-full" value={f.quantity} onValueChange={(e) => set('quantity')(e.value)} showButtons required /></Field>
          <Field label="Tipo"><Dropdown className="w-full" value={f.type} options={[{ l: 'Ajuste', v: 'adjustment' }, { l: 'Compra / entrada', v: 'purchase' }, { l: 'Merma', v: 'waste' }]} optionLabel="l" optionValue="v" onChange={set('type')} /></Field>
          <Field label="Motivo"><InputText className="w-full" value={f.reason} onChange={set('reason')} /></Field>
          <div className="flex justify-end gap-2"><Button type="button" text label="Cancelar" onClick={() => setAdj(null)} /><Button type="submit" label="Aplicar" disabled={!f.quantity} /></div>
        </form>
      </Dialog>
    </>
  );
}

// ---- sedes ---------------------------------------------------------------------------------------------
const EMPTY_LOC = { name: '', code: '', kind: 'store', address: '', city: '', state: '', phone: '', sellsInPerson: true, fulfillsOnline: true, shipsOrders: true, localDelivery: false, isPickupPoint: true, routingPriority: 100, isActive: true };

function Locations({ data, reload }) {
  const { can } = useAuth();
  const toast = useToast();
  const [dialog, setDialog] = useState(null);
  const [f, set, setF] = useForm(EMPTY_LOC);
  const open = (loc) => { setF(loc ? { ...EMPTY_LOC, ...loc } : EMPTY_LOC); setDialog(loc ?? {}); };
  const save = async (e) => {
    e.preventDefault();
    try {
      if (dialog.id) await api.put(`/inventory/locations/${dialog.id}`, f);
      else await api.post('/inventory/locations', f);
      toast.ok('Sede guardada');
      setDialog(null);
      reload();
    } catch (error) {
      toast.fail(error, 'No se pudo guardar la sede');
    }
  };
  const flags = [['sellsInPerson', 'Vende en el local (POS)'], ['fulfillsOnline', 'Despacha pedidos online'], ['shipsOrders', 'Envíos nacionales'], ['localDelivery', 'Delivery propio'], ['isPickupPoint', 'Punto de retiro']];
  return (
    <>
      {can('inventory.write') ? <div className="mb-4 flex justify-end"><Button size="small" icon="pi pi-plus" label="Nueva sede" onClick={() => open(null)} /></div> : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data.map((l) => (
          <Card key={l.id}>
            <div className="flex items-start justify-between gap-2">
              <div><p className="font-display text-base">{l.name}</p><p className="text-xs text-muted">{l.kind === 'warehouse' ? 'Depósito' : l.kind === 'virtual' ? 'Virtual' : 'Tienda'}{l.city ? ` · ${l.city}` : ''}</p></div>
              {!l.isActive ? <Pill tone="mute">Inactiva</Pill> : null}
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {l.sellsInPerson ? <Pill tone="info">POS</Pill> : null}{l.shipsOrders ? <Pill tone="info">Envíos</Pill> : null}{l.localDelivery ? <Pill tone="info">Delivery</Pill> : null}{l.isPickupPoint ? <Pill tone="info">Retiro</Pill> : null}
            </div>
            {can('inventory.write') ? <Button className="mt-3" text size="small" icon="pi pi-pencil" label="Editar" onClick={() => open(l)} /> : null}
          </Card>
        ))}
      </div>
      <Dialog visible={Boolean(dialog)} header={dialog?.id ? 'Editar sede' : 'Nueva sede'} onHide={() => setDialog(null)} style={{ width: 'min(620px, 96vw)' }} modal>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={save}>
          <Field label="Nombre"><InputText className="w-full" value={f.name} onChange={set('name')} required /></Field>
          <Field label="Tipo"><Dropdown className="w-full" value={f.kind} options={[{ l: 'Tienda', v: 'store' }, { l: 'Depósito', v: 'warehouse' }, { l: 'Virtual', v: 'virtual' }]} optionLabel="l" optionValue="v" onChange={set('kind')} /></Field>
          <Field className="sm:col-span-2" label="Dirección"><InputText className="w-full" value={f.address ?? ''} onChange={set('address')} /></Field>
          <Field label="Ciudad"><InputText className="w-full" value={f.city ?? ''} onChange={set('city')} /></Field>
          <Field label="Teléfono"><InputText className="w-full" value={f.phone ?? ''} onChange={set('phone')} /></Field>
          <Field label="Prioridad de despacho" hint="Menor número = se prueba primero."><InputNumber className="w-full" inputClassName="w-full" value={f.routingPriority} onValueChange={(e) => set('routingPriority')(e.value)} min={1} max={1000} /></Field>
          <div />
          {flags.map(([k, l]) => <label key={k} className="flex items-center gap-3 rounded-xl border border-line p-3 text-sm"><InputSwitch checked={Boolean(f[k])} onChange={(e) => set(k)(e.value)} /> {l}</label>)}
          <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" text label="Cancelar" onClick={() => setDialog(null)} /><Button type="submit" label="Guardar" /></div>
        </form>
      </Dialog>
    </>
  );
}

// ---- traslados -----------------------------------------------------------------------------------------
function Transfers({ locations }) {
  const { can } = useAuth();
  const toast = useToast();
  const list = useAsync(() => api.get('/inventory/transfers'), []);
  const products = useAsync(() => api.get('/catalog/products?limit=200'), []);
  const [dlg, setDlg] = useState(false);
  const [f, set] = useForm({ originId: null, destinationId: null, variantId: null, quantity: 1 });
  const STATUS = { draft: ['Borrador', 'mute'], in_transit: ['En tránsito', 'warn'], received: ['Recibido', 'ok'], cancelled: ['Cancelado', 'bad'] };
  const act = async (id, what) => {
    try {
      await api.post(`/inventory/transfers/${id}/${what}`);
      toast.ok(what === 'ship' ? 'Traslado enviado' : 'Traslado recibido');
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };
  const create = async (e) => {
    e.preventDefault();
    try {
      await api.post('/inventory/transfers', { originId: f.originId, destinationId: f.destinationId, lines: [{ variantId: f.variantId, quantity: f.quantity }] });
      toast.ok('Traslado creado');
      setDlg(false);
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };
  return (
    <>
      {can('inventory.write') ? <div className="mb-4 flex justify-end"><Button size="small" icon="pi pi-plus" label="Nuevo traslado" disabled={locations.length < 2} onClick={() => setDlg(true)} /></div> : null}
      {locations.length < 2 ? <Empty icon="pi-sitemap" title="Necesitas al menos dos sedes">Agrega otra tienda o depósito para mover mercancía entre ellas (según tu plan).</Empty> : (
        <DataTable value={list.data?.items ?? []} loading={list.loading} emptyMessage="Sin traslados." responsiveLayout="scroll">
          <Column field="number" header="Nº" />
          <Column header="Ruta" body={(t) => `${t.origin} → ${t.destination}`} />
          <Column header="Líneas" field="lines" />
          <Column header="Estado" body={(t) => <Pill tone={STATUS[t.status][1]}>{STATUS[t.status][0]}</Pill>} />
          <Column header="Creado" body={(t) => dateTime(t.created_at)} />
          {can('inventory.write') ? <Column header="" body={(t) => (t.status === 'draft' ? <Button text size="small" label="Enviar" onClick={() => act(t.id, 'ship')} /> : t.status === 'in_transit' ? <Button text size="small" label="Recibir" onClick={() => act(t.id, 'receive')} /> : null)} /> : null}
        </DataTable>
      )}
      <Dialog visible={dlg} header="Nuevo traslado" onHide={() => setDlg(false)} style={{ width: 'min(520px, 96vw)' }} modal>
        <form className="space-y-4" onSubmit={create}>
          <Field label="Desde"><Dropdown className="w-full" value={f.originId} options={locations} optionLabel="name" optionValue="id" onChange={set('originId')} /></Field>
          <Field label="Hacia"><Dropdown className="w-full" value={f.destinationId} options={locations.filter((l) => l.id !== f.originId)} optionLabel="name" optionValue="id" onChange={set('destinationId')} /></Field>
          <Field label="Producto"><Dropdown className="w-full" filter value={f.variantId} options={products.data?.items ?? []} optionLabel="name" optionValue="variantId" onChange={set('variantId')} /></Field>
          <Field label="Cantidad"><InputNumber className="w-full" inputClassName="w-full" value={f.quantity} onValueChange={(e) => set('quantity')(e.value)} min={1} /></Field>
          <div className="flex justify-end gap-2"><Button type="button" text label="Cancelar" onClick={() => setDlg(false)} /><Button type="submit" label="Crear" disabled={!f.originId || !f.destinationId || !f.variantId} /></div>
        </form>
      </Dialog>
    </>
  );
}

export default function Inventory() {
  const locs = useAsync(() => api.get('/inventory/locations'), []);
  const list = locs.data?.items ?? [];
  return (
    <div data-tour-page="inventory">
      <PageHeader title="Inventario" subtitle="Existencias por sede, traslados y reposición. El stock baja cuando se despacha, no cuando se vende." />
      <ErrorNote error={locs.error} onRetry={locs.reload} />
      <TabView>
        <TabPanel header="Existencias"><Levels locations={list} /></TabPanel>
        <TabPanel header="Sedes"><Locations data={list} reload={locs.reload} /></TabPanel>
        <TabPanel header="Traslados"><Transfers locations={list.filter((l) => l.isActive)} /></TabPanel>
      </TabView>
    </div>
  );
}
