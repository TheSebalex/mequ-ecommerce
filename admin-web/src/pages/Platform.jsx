// Solo para el equipo de la plataforma: revisar los pagos de suscripción reportados por los comercios.
import { useState } from 'react';
import { Button } from 'primereact/button';
import { Column } from 'primereact/column';
import { DataTable } from 'primereact/datatable';
import { Dropdown } from 'primereact/dropdown';
import { Card, ErrorNote, PageHeader, Pill, dateTime, money, useAsync } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useToast } from '../lib/toast.jsx';

export default function Platform() {
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const list = useAsync(() => api.get(`/billing/admin/payments?status=${status}`), [status]);
  const review = async (p, decision) => {
    try {
      await api.post(`/billing/admin/payments/${p.id}/review`, { decision });
      toast.ok(decision === 'approve' ? 'Pago aprobado: plan activado' : 'Pago rechazado');
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };
  return (
    <div>
      <PageHeader title="Plataforma · pagos de suscripción" subtitle="Aprueba los pagos reportados para activar o renovar el plan de cada comercio." actions={<Dropdown value={status} options={[{ l: 'Pendientes', v: 'pending' }, { l: 'Aprobados', v: 'approved' }, { l: 'Rechazados', v: 'rejected' }]} optionLabel="l" optionValue="v" onChange={(e) => setStatus(e.value)} />} />
      <ErrorNote error={list.error} onRetry={list.reload} />
      <Card pad={false}>
        <DataTable value={list.data?.items ?? []} loading={list.loading} emptyMessage="Nada por revisar." responsiveLayout="scroll">
          <Column header="Comercio" body={(p) => <div><p className="font-medium">{p.tenant}</p><p className="text-xs text-muted">{p.slug}</p></div>} />
          <Column header="Plan" body={(p) => `${p.plan ?? '—'} · ${p.period_months ?? 1} m`} />
          <Column header="A cobrar" body={(p) => money(p.amount_usd)} />
          <Column header="Pagó" body={(p) => money(p.amount_paid, p.currency_paid === 'VES' ? 'VES' : 'USD')} />
          <Column header="Método / ref." body={(p) => `${p.method} · ${p.reference ?? '—'}`} />
          <Column header="Fecha" body={(p) => dateTime(p.paid_at)} />
          <Column header="" body={(p) => (p.status === 'pending' ? <div className="flex gap-1"><Button size="small" label="Aprobar" onClick={() => review(p, 'approve')} /><Button size="small" outlined severity="danger" label="Rechazar" onClick={() => review(p, 'reject')} /></div> : <Pill tone={p.status === 'approved' ? 'ok' : 'bad'}>{p.status}</Pill>)} />
        </DataTable>
      </Card>
    </div>
  );
}
