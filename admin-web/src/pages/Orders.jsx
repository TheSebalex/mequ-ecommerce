import { useState } from 'react';
import { Button } from 'primereact/button';
import { Column } from 'primereact/column';
import { DataTable } from 'primereact/datatable';
import { Dialog } from 'primereact/dialog';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { CHANNEL, ErrorNote, ORDER_STATUS, PAY_STATUS, PageHeader, Pill, StatusPill, Card, dateTime, money, useAsync, useDebounced } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../lib/toast.jsx';

const opts = (map) => Object.entries(map).map(([value, v]) => ({ value, label: Array.isArray(v) ? v[0] : v }));

function OrderDialog({ id, onClose, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const o = useAsync(() => api.get(`/orders/${id}`), [id]);
  const d = o.data;
  const run = async (fn, ok) => {
    try {
      await fn();
      toast.ok(ok);
      o.reload();
      onChanged();
    } catch (error) {
      toast.fail(error);
    }
  };
  return (
    <Dialog visible header={d ? `Pedido #${d.number}` : 'Pedido'} onHide={onClose} style={{ width: 'min(820px, 96vw)' }} modal>
      <ErrorNote error={o.error} onRetry={o.reload} />
      {d ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill map={ORDER_STATUS} value={d.status} /><StatusPill map={PAY_STATUS} value={d.paymentStatus} />
            <Pill tone="mute">{CHANNEL[d.channel] ?? d.channel}</Pill>
            <span className="text-xs text-muted">{dateTime(d.placedAt)}{d.location ? ` · ${d.location}` : ''}</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Card title="Cliente"><p className="text-sm">{d.customerName || 'Consumidor final'}</p><p className="text-xs text-muted">{[d.customerDocument, d.customerPhone].filter(Boolean).join(' · ')}</p>{d.notes ? <p className="mt-2 text-xs italic text-muted">{d.notes}</p> : null}</Card>
            <Card title="Totales"><dl className="space-y-1 text-sm"><div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd>{money(d.subtotal, d.currency)}</dd></div><div className="flex justify-between"><dt className="text-muted">IVA</dt><dd>{money(d.taxTotal, d.currency)}</dd></div><div className="flex justify-between border-t border-line pt-1 font-semibold"><dt>Total</dt><dd>{money(d.total, d.currency)}</dd></div><div className="flex justify-between text-xs text-muted"><dt>En bolívares (tasa {d.exchangeRate})</dt><dd>{money(d.totalVes, 'VES')}</dd></div></dl></Card>
          </div>
          <Card title="Productos" pad={false}>
            <DataTable value={d.items} responsiveLayout="scroll" size="small">
              <Column header="Producto" body={(i) => i.product_name} /><Column header="Cant." body={(i) => Number(i.quantity)} /><Column header="Precio" body={(i) => money(i.unit_price, d.currency)} /><Column header="Total" body={(i) => money(i.line_total, d.currency)} />
            </DataTable>
          </Card>
          <Card title="Pagos" pad={false}>
            <DataTable value={d.payments} emptyMessage="Sin pagos registrados." responsiveLayout="scroll" size="small">
              <Column header="Método" body={(p) => `${p.method}${p.kind === 'refund' ? ' (reembolso)' : ''}`} />
              <Column header="Monto" body={(p) => money(p.amount, p.currency)} />
              <Column header="Referencia" field="reference" />
              <Column header="IGTF" body={(p) => (Number(p.igtf_amount) > 0 ? money(p.igtf_amount, p.currency) : '—')} />
              <Column header="Estado" body={(p) => <Pill tone={p.status === 'confirmed' ? 'ok' : p.status === 'rejected' ? 'bad' : 'warn'}>{{ confirmed: 'Confirmado', pending_verification: 'Por verificar', rejected: 'Rechazado', refunded: 'Reembolsado' }[p.status] ?? p.status}</Pill>} />
              {can('orders.write') ? <Column header="" body={(p) => (p.status === 'pending_verification' ? <div className="flex gap-1"><Button size="small" label="Confirmar" onClick={() => run(() => api.post(`/orders/${id}/payments/${p.id}/review`, { decision: 'confirm' }), 'Pago confirmado')} /><Button size="small" severity="danger" outlined label="Rechazar" onClick={() => run(() => api.post(`/orders/${id}/payments/${p.id}/review`, { decision: 'reject' }), 'Pago rechazado')} /></div> : null)} /> : null}
            </DataTable>
          </Card>
          {d.fulfillment.length ? (
            <Card title="Despacho">
              <ul className="space-y-1 text-sm">{d.fulfillment.map((f) => <li key={f.id} className="flex items-center justify-between"><span>{f.location} · {f.delivery_method}</span><Pill tone={f.status === 'fulfilled' ? 'ok' : f.status === 'on_hold' ? 'warn' : 'info'}>{f.status}{f.hold_reason ? ` (${f.hold_reason})` : ''}</Pill></li>)}</ul>
            </Card>
          ) : null}
          {can('orders.write') && !['completed', 'cancelled'].includes(d.status) ? (
            <div className="flex flex-wrap justify-end gap-2">
              {d.fulfillment.some((f) => ['open', 'in_progress', 'ready_for_pickup'].includes(f.status)) ? <Button label="Despachar / entregar" icon="pi pi-check" onClick={() => run(() => api.post(`/orders/${id}/fulfill`, {}), 'Pedido despachado')} /> : null}
              <Button outlined label="Marcar preparando" onClick={() => run(() => api.post(`/orders/${id}/status`, { status: 'preparing' }), 'Actualizado')} />
              <Button outlined severity="danger" label="Cancelar pedido" onClick={() => window.confirm('¿Cancelar este pedido? Se libera el stock apartado.') && run(() => api.post(`/orders/${id}/status`, { status: 'cancelled', reason: 'Cancelado desde el panel' }), 'Pedido cancelado')} />
            </div>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}

export default function Orders() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(null);
  const [channel, setChannel] = useState(null);
  const [pay, setPay] = useState(null);
  const [page, setPage] = useState({ first: 0, rows: 25 });
  const [open, setOpen] = useState(null);
  const dq = useDebounced(q);
  const qs = `q=${encodeURIComponent(dq)}${status ? `&status=${status}` : ''}${channel ? `&channel=${channel}` : ''}${pay ? `&paymentStatus=${pay}` : ''}&limit=${page.rows}&offset=${page.first}`;
  const list = useAsync(() => api.get(`/orders?${qs}`), [qs]);
  return (
    <div data-tour-page="orders">
      <PageHeader title="Pedidos" subtitle="Tienda online, punto de venta y WhatsApp en un solo lugar." />
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <span className="p-input-icon-left w-full sm:w-64"><i className="pi pi-search" /><InputText className="w-full" placeholder="Nº, cliente o cédula" value={q} onChange={(e) => { setQ(e.target.value); setPage((p) => ({ ...p, first: 0 })); }} /></span>
          <Dropdown value={status} options={opts(ORDER_STATUS)} onChange={(e) => setStatus(e.value)} showClear placeholder="Estado" />
          <Dropdown value={pay} options={opts(PAY_STATUS)} onChange={(e) => setPay(e.value)} showClear placeholder="Pago" />
          <Dropdown value={channel} options={opts(CHANNEL)} onChange={(e) => setChannel(e.value)} showClear placeholder="Canal" />
          <Button text icon="pi pi-refresh" aria-label="Actualizar" onClick={list.reload} />
        </div>
        <ErrorNote error={list.error} onRetry={list.reload} />
        <DataTable value={list.data?.items ?? []} loading={list.loading} lazy paginator first={page.first} rows={page.rows} totalRecords={list.data?.total ?? 0} onPage={(e) => setPage({ first: e.first, rows: e.rows })} emptyMessage="Todavía no hay pedidos." dataKey="id" selectionMode="single" onRowClick={(e) => setOpen(e.data.id)} responsiveLayout="scroll" rowClassName={() => 'cursor-pointer'}>
          <Column header="Nº" body={(o) => <strong>#{o.number}</strong>} />
          <Column header="Fecha" body={(o) => dateTime(o.placedAt)} />
          <Column header="Cliente" body={(o) => o.customerName || 'Consumidor final'} />
          <Column header="Canal" body={(o) => CHANNEL[o.channel] ?? o.channel} />
          <Column header="Total" body={(o) => <div><p>{money(o.total, o.currency)}</p><p className="text-xs text-muted">{money(o.totalVes, 'VES')}</p></div>} />
          <Column header="Pago" body={(o) => <StatusPill map={PAY_STATUS} value={o.paymentStatus} />} />
          <Column header="Estado" body={(o) => <StatusPill map={ORDER_STATUS} value={o.status} />} />
        </DataTable>
      </Card>
      {open ? <OrderDialog id={open} onClose={() => setOpen(null)} onChanged={list.reload} /> : null}
    </div>
  );
}
