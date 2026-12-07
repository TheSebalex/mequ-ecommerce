import { useState } from 'react';
import { Button } from 'primereact/button';
import { Column } from 'primereact/column';
import { DataTable } from 'primereact/datatable';
import { Dialog } from 'primereact/dialog';
import { Dropdown } from 'primereact/dropdown';
import { InputNumber } from 'primereact/inputnumber';
import { InputText } from 'primereact/inputtext';
import { Card, ErrorNote, Field, PageHeader, Pill, money, useAsync, useDebounced, useForm } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../lib/toast.jsx';

const EMPTY = { documentType: 'V', documentNumber: '', name: '', email: '', phone: '', fiscalAddress: '', kind: 'person', paymentTermsDays: null, creditLimit: null, notes: '' };

export default function Customers() {
  const { can } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [page, setPage] = useState({ first: 0, rows: 25 });
  const [dlg, setDlg] = useState(null);
  const [f, set, setF] = useForm(EMPTY);
  const dq = useDebounced(q);
  const list = useAsync(() => api.get(`/admin/customers?q=${encodeURIComponent(dq)}&limit=${page.rows}&offset=${page.first}`), [dq, page.first, page.rows]);
  const open = (c) => { setF(c ? { ...EMPTY, ...c, documentType: c.documentType ?? 'V' } : EMPTY); setDlg(c ?? {}); };
  const save = async (e) => {
    e.preventDefault();
    try {
      if (dlg.id) await api.put(`/admin/customers/${dlg.id}`, f);
      else await api.post('/admin/customers', f);
      toast.ok('Cliente guardado');
      setDlg(null);
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };
  return (
    <div data-tour-page="customers">
      <PageHeader title="Clientes" subtitle="Con cédula o RIF para la factura, crédito a plazo (B2B) y saldo a favor." actions={can('customers.write') ? <Button size="small" icon="pi pi-plus" label="Nuevo cliente" onClick={() => open(null)} /> : null} />
      <Card pad={false}>
        <div className="border-b border-line p-4"><span className="p-input-icon-left w-full sm:w-80"><i className="pi pi-search" /><InputText className="w-full" placeholder="Nombre, cédula, teléfono o correo" value={q} onChange={(e) => { setQ(e.target.value); setPage((p) => ({ ...p, first: 0 })); }} /></span></div>
        <ErrorNote error={list.error} onRetry={list.reload} />
        <DataTable value={list.data?.items ?? []} loading={list.loading} lazy paginator first={page.first} rows={page.rows} totalRecords={list.data?.total ?? 0} onPage={(e) => setPage({ first: e.first, rows: e.rows })} emptyMessage="Aún no hay clientes." responsiveLayout="scroll" dataKey="id">
          <Column header="Cliente" body={(c) => <div><p className="font-medium">{c.name}</p><p className="text-xs text-muted">{c.documentNumber ? `${c.documentType}-${c.documentNumber}` : 'sin documento'}</p></div>} />
          <Column header="Contacto" body={(c) => <div className="text-sm"><p>{c.phone || '—'}</p><p className="text-xs text-muted">{c.email}</p></div>} />
          <Column header="Crédito" body={(c) => (c.paymentTermsDays ? <Pill tone="info">{c.paymentTermsDays} días{c.creditLimit ? ` · ${money(c.creditLimit)}` : ''}</Pill> : <span className="text-muted">—</span>)} />
          <Column header="Saldo a favor" body={(c) => (c.walletBalance ? money(c.walletBalance) : '—')} />
          {can('customers.write') ? <Column header="" body={(c) => <Button text rounded icon="pi pi-pencil" aria-label="Editar" onClick={() => open(c)} />} /> : null}
        </DataTable>
      </Card>
      <Dialog visible={Boolean(dlg)} header={dlg?.id ? 'Editar cliente' : 'Nuevo cliente'} onHide={() => setDlg(null)} style={{ width: 'min(620px, 96vw)' }} modal>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={save}>
          <Field className="sm:col-span-2" label="Nombre o razón social"><InputText className="w-full" value={f.name} onChange={set('name')} required autoFocus /></Field>
          <Field label="Tipo de documento"><Dropdown className="w-full" value={f.documentType} options={['V', 'E', 'J', 'G', 'P', 'C']} onChange={set('documentType')} /></Field>
          <Field label="Cédula / RIF"><InputText className="w-full" value={f.documentNumber ?? ''} onChange={set('documentNumber')} /></Field>
          <Field label="Teléfono"><InputText className="w-full" value={f.phone ?? ''} onChange={set('phone')} /></Field>
          <Field label="Correo"><InputText className="w-full" type="email" value={f.email ?? ''} onChange={set('email')} /></Field>
          <Field className="sm:col-span-2" label="Dirección fiscal"><InputText className="w-full" value={f.fiscalAddress ?? ''} onChange={set('fiscalAddress')} /></Field>
          <Field label="Plazo de pago (días)" hint="Para ventas a crédito a empresas."><InputNumber className="w-full" inputClassName="w-full" value={f.paymentTermsDays} onValueChange={(e) => set('paymentTermsDays')(e.value)} min={0} max={365} /></Field>
          <Field label="Límite de crédito (USD)"><InputNumber className="w-full" inputClassName="w-full" value={f.creditLimit} onValueChange={(e) => set('creditLimit')(e.value)} mode="decimal" minFractionDigits={2} min={0} /></Field>
          <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" text label="Cancelar" onClick={() => setDlg(null)} /><Button type="submit" label="Guardar" /></div>
        </form>
      </Dialog>
    </div>
  );
}
