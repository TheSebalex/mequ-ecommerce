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
import { InputTextarea } from 'primereact/inputtextarea';
import { Card, ErrorNote, Field, PageHeader, Pill, dateOnly, useAsync, useForm } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../lib/toast.jsx';

// ---- negocio, impuestos y facturación ---------------------------------------------------------------------
function Business({ data, reload }) {
  const { can, refresh } = useAuth();
  const toast = useToast();
  const [f, , setF] = useForm(data);
  const [busy, setBusy] = useState(false);
  const up = (section, key) => (e) => setF((c) => ({ ...c, [section]: { ...c[section], [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e?.value ?? e } }));
  const write = can('settings.write');
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/admin/settings', f);
      toast.ok('Configuración guardada');
      reload();
      refresh();
    } catch (error) {
      toast.fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-2" data-tour="settings-business">
      <Card title="Datos del negocio">
        <div className="space-y-4">
          <Field label="Nombre comercial"><InputText className="w-full" value={f.business.name ?? ''} onChange={up('business', 'name')} disabled={!write} /></Field>
          <Field label="Razón social"><InputText className="w-full" value={f.business.legalName ?? ''} onChange={up('business', 'legalName')} disabled={!write} /></Field>
          <Field label="RIF" hint="Obligatorio para emitir facturas."><InputText className="w-full" value={f.business.rif ?? ''} onChange={up('business', 'rif')} placeholder="J-12345678-9" disabled={!write} /></Field>
          <Field label="Dirección fiscal"><InputTextarea className="w-full" rows={2} value={f.business.fiscalAddress ?? ''} onChange={up('business', 'fiscalAddress')} disabled={!write} /></Field>
          <Field label="Teléfono"><InputText className="w-full" value={f.business.phone ?? ''} onChange={up('business', 'phone')} disabled={!write} /></Field>
        </div>
      </Card>
      <Card title="Precios, impuestos y ventas">
        <div className="space-y-4">
          <Field label="Moneda de los precios"><Dropdown className="w-full" value={f.pricing.pricingCurrency} options={['USD', 'EUR']} onChange={up('pricing', 'pricingCurrency')} disabled={!write} /></Field>
          <Field label="Fuente de la tasa"><Dropdown className="w-full" value={f.pricing.rateSource} options={[{ l: 'Oficial BCV', v: 'BCV' }, { l: 'Tasa propia', v: 'custom' }]} optionLabel="l" optionValue="v" onChange={up('pricing', 'rateSource')} disabled={!write} /></Field>
          <Field label="Redondeo de precios en Bs" hint="0,01 = al centavo · 1 = al bolívar."><InputNumber className="w-full" inputClassName="w-full" value={f.pricing.vesRoundingStep} onValueChange={up('pricing', 'vesRoundingStep')} mode="decimal" minFractionDigits={2} min={0.01} disabled={!write} /></Field>
          <label className="flex items-center gap-3 text-sm"><InputSwitch checked={f.pricing.pricesIncludeTax} onChange={up('pricing', 'pricesIncludeTax')} disabled={!write} /> Mis precios incluyen IVA</label>
          <label className="flex items-center gap-3 text-sm"><InputSwitch checked={f.pricing.showVesPrices} onChange={up('pricing', 'showVesPrices')} disabled={!write} /> Mostrar precios en bolívares en la tienda</label>
          <label className="flex items-center gap-3 text-sm"><InputSwitch checked={f.taxes.isSpecialTaxpayer} onChange={up('taxes', 'isSpecialTaxpayer')} disabled={!write} /> Contribuyente Especial (cobra IGTF)</label>
          <Field label="IGTF (%)"><InputNumber className="w-full" inputClassName="w-full" value={f.taxes.igtfRate} onValueChange={up('taxes', 'igtfRate')} mode="decimal" minFractionDigits={1} min={0} max={100} disabled={!write} /></Field>
          <label className="flex items-center gap-3 text-sm"><InputSwitch checked={f.sales.allowSalesWithoutStock} onChange={up('sales', 'allowSalesWithoutStock')} disabled={!write} /> Permitir vender sin existencia</label>
          <Field label="Minutos que se reserva el stock de un pedido online sin pagar"><InputNumber className="w-full" inputClassName="w-full" value={f.sales.reservationMinutes} onValueChange={up('sales', 'reservationMinutes')} min={5} max={1440} disabled={!write} /></Field>
        </div>
      </Card>
      <Card title="Facturación fiscal (SENIAT)" subtitle="Define cómo se emite la factura en el punto de venta." className="lg:col-span-2">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Facturación en el POS" hint="Con máquina fiscal o imprenta digital, la venta genera su documento."><Dropdown className="w-full" value={f.fiscal.posMode} options={[{ l: 'No emitir factura', v: 'none' }, { l: 'Máquina fiscal', v: 'fiscal_printer' }, { l: 'Imprenta digital autorizada', v: 'digital' }, { l: 'Forma libre / pre-impresa', v: 'preprinted' }]} optionLabel="l" optionValue="v" onChange={up('fiscal', 'posMode')} disabled={!write} /></Field>
          <Field label="Facturación de la tienda online"><Dropdown className="w-full" value={f.fiscal.onlineMode} options={[{ l: 'No emitir', v: 'none' }, { l: 'Factura digital', v: 'digital' }]} optionLabel="l" optionValue="v" onChange={up('fiscal', 'onlineMode')} disabled={!write} /></Field>
          <Field className="sm:col-span-2" label="Pie de factura"><InputTextarea className="w-full" rows={2} value={f.fiscal.invoiceFooter ?? ''} onChange={up('fiscal', 'invoiceFooter')} disabled={!write} /></Field>
          <label className="flex items-center gap-3 text-sm"><InputSwitch checked={f.fiscal.isWithholdingAgent} onChange={up('fiscal', 'isWithholdingAgent')} disabled={!write} /> Soy agente de retención</label>
        </div>
      </Card>
      {write ? <div className="lg:col-span-2"><Button label="Guardar configuración" loading={busy} onClick={save} /></div> : null}
    </div>
  );
}

// ---- métodos de pago --------------------------------------------------------------------------------------
const FIELDS = { pago_movil: [['bank', 'Banco'], ['phone', 'Teléfono'], ['rif', 'Cédula/RIF']], bank_transfer: [['bank', 'Banco'], ['account', 'Cuenta'], ['holder', 'Titular'], ['rif', 'RIF']], zelle: [['email', 'Correo'], ['holder', 'Titular']] };

function Payments() {
  const { can } = useAuth();
  const toast = useToast();
  const list = useAsync(() => api.get('/admin/payment-methods'), []);
  const [edit, setEdit] = useState(null);
  const save = async (m, patch) => {
    try {
      await api.put(`/admin/payment-methods/${m.id}`, patch);
      toast.ok('Método actualizado');
      setEdit(null);
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };
  return (
    <>
      <ErrorNote error={list.error} onRetry={list.reload} />
      <Card pad={false}>
        <DataTable value={list.data?.items ?? []} loading={list.loading} responsiveLayout="scroll">
          <Column header="Método" body={(m) => <div><p className="font-medium">{m.name}</p><p className="text-xs text-muted">{m.currency}{m.igtfApplies ? ' · aplica IGTF' : ''}{m.verificationMode === 'bank_api' ? ' · verificado por API del banco' : ''}</p></div>} />
          <Column header="Caja" body={(m) => (m.availablePos ? <Pill tone="info">POS</Pill> : '—')} />
          <Column header="Tienda" body={(m) => (m.availableOnline ? <Pill tone="info">Online</Pill> : '—')} />
          <Column header="Activo" body={(m) => <InputSwitch checked={m.isActive} disabled={!can('settings.write')} onChange={(e) => save(m, { isActive: e.value })} />} />
          {can('settings.write') ? <Column header="" body={(m) => <Button text size="small" icon="pi pi-pencil" label="Editar" onClick={() => setEdit({ ...m, details: { ...m.details } })} />} /> : null}
        </DataTable>
      </Card>
      <Dialog visible={Boolean(edit)} header={edit?.name} onHide={() => setEdit(null)} style={{ width: 'min(520px, 96vw)' }} modal>
        {edit ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(edit, { name: edit.name, availablePos: edit.availablePos, availableOnline: edit.availableOnline, igtfApplies: edit.igtfApplies, details: edit.details }); }}>
            <Field label="Nombre"><InputText className="w-full" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            {(FIELDS[edit.type] ?? []).map(([k, l]) => <Field key={k} label={l}><InputText className="w-full" value={edit.details[k] ?? ''} onChange={(e) => setEdit({ ...edit, details: { ...edit.details, [k]: e.target.value } })} /></Field>)}
            <label className="flex items-center gap-3 text-sm"><InputSwitch checked={edit.availablePos} onChange={(e) => setEdit({ ...edit, availablePos: e.value })} /> Disponible en el punto de venta</label>
            <label className="flex items-center gap-3 text-sm"><InputSwitch checked={edit.availableOnline} onChange={(e) => setEdit({ ...edit, availableOnline: e.value })} /> Disponible en la tienda online</label>
            <label className="flex items-center gap-3 text-sm"><InputSwitch checked={edit.igtfApplies} onChange={(e) => setEdit({ ...edit, igtfApplies: e.value })} /> Pago en divisas (aplica IGTF si eres Contribuyente Especial)</label>
            <div className="flex justify-end gap-2"><Button type="button" text label="Cancelar" onClick={() => setEdit(null)} /><Button type="submit" label="Guardar" /></div>
          </form>
        ) : null}
      </Dialog>
    </>
  );
}

// ---- equipo -----------------------------------------------------------------------------------------------
function Team() {
  const { can } = useAuth();
  const toast = useToast();
  const list = useAsync(() => api.get('/admin/team'), []);
  const [dlg, setDlg] = useState(false);
  const [f, set] = useForm({ fullName: '', username: '', password: '', roleId: null, pin: '' });
  const create = async (e) => {
    e.preventDefault();
    try {
      await api.post('/admin/team', { ...f, pin: f.pin || undefined });
      toast.ok('Usuario creado');
      setDlg(false);
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };
  const toggle = async (m) => {
    try {
      await api.patch(`/admin/team/${m.id}`, { isActive: !m.isActive });
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };
  return (
    <>
      {can('team.write') ? <div className="mb-4 flex justify-end"><Button size="small" icon="pi pi-user-plus" label="Nuevo usuario" onClick={() => setDlg(true)} /></div> : null}
      <ErrorNote error={list.error} onRetry={list.reload} />
      <Card pad={false}>
        <DataTable value={list.data?.items ?? []} loading={list.loading} responsiveLayout="scroll">
          <Column header="Persona" body={(m) => <div><p className="font-medium">{m.fullName}{m.isOwner ? ' · dueño' : ''}</p><p className="text-xs text-muted">{m.username || m.email}</p></div>} />
          <Column header="Rol" body={(m) => m.roleName ?? m.role} />
          <Column header="Último acceso" body={(m) => dateOnly(m.lastLoginAt)} />
          <Column header="Activo" body={(m) => <InputSwitch checked={m.isActive} disabled={m.isOwner || !can('team.write')} onChange={() => toggle(m)} />} />
        </DataTable>
      </Card>
      <Dialog visible={dlg} header="Nuevo usuario" onHide={() => setDlg(false)} style={{ width: 'min(480px, 96vw)' }} modal>
        <form className="space-y-4" onSubmit={create}>
          <Field label="Nombre"><InputText className="w-full" value={f.fullName} onChange={set('fullName')} required /></Field>
          <Field label="Usuario" hint="Con este usuario entra a la app del POS."><InputText className="w-full" value={f.username} onChange={set('username')} required /></Field>
          <Field label="Contraseña"><InputText className="w-full" type="password" value={f.password} onChange={set('password')} required minLength={8} /></Field>
          <Field label="Rol"><Dropdown className="w-full" value={f.roleId} options={list.data?.roles ?? []} optionLabel="name" optionValue="id" onChange={set('roleId')} /></Field>
          <Field label="PIN de caja (opcional)"><InputText className="w-full" value={f.pin} onChange={set('pin')} inputMode="numeric" maxLength={6} /></Field>
          <div className="flex justify-end gap-2"><Button type="button" text label="Cancelar" onClick={() => setDlg(false)} /><Button type="submit" label="Crear" disabled={!f.roleId} /></div>
        </form>
      </Dialog>
    </>
  );
}

// ---- tasas ------------------------------------------------------------------------------------------------
function Rates() {
  const { can } = useAuth();
  const toast = useToast();
  const list = useAsync(() => api.get('/admin/rates'), []);
  const [f, set] = useForm({ currency: 'USD', rate: null });
  const save = async () => {
    try {
      await api.post('/admin/rates/custom', f);
      toast.ok('Tasa registrada', 'Se usa si tu fuente de tasa es «Tasa propia».');
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };
  const d = list.data;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card title="Tasa vigente" subtitle={d ? (d.source === 'custom' ? 'Tasa propia' : 'Oficial BCV') : ''}>
        {d ? <dl className="space-y-2 text-sm">{Object.entries(d.current).filter(([k]) => k !== 'VES').map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted">1 {k}</dt><dd className="font-display text-lg">Bs. {new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2 }).format(v)}</dd></div>)}</dl> : null}
        {can('settings.write') ? (
          <div className="mt-5 space-y-3 border-t border-line pt-4">
            <p className="text-sm font-medium">Registrar tasa propia</p>
            <Dropdown className="w-full" value={f.currency} options={['USD', 'EUR']} onChange={set('currency')} />
            <InputNumber className="w-full" inputClassName="w-full" value={f.rate} onValueChange={(e) => set('rate')(e.value)} mode="decimal" minFractionDigits={2} maxFractionDigits={4} placeholder="Bs por 1 divisa" />
            <Button className="w-full" outlined label="Registrar" disabled={!f.rate} onClick={save} />
          </div>
        ) : null}
      </Card>
      <Card className="lg:col-span-2" title="Historial" pad={false}>
        <DataTable value={d?.history ?? []} paginator rows={10} responsiveLayout="scroll" size="small">
          <Column header="Desde" body={(r) => new Date(r.effectiveFrom).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })} />
          <Column field="currency" header="Moneda" />
          <Column header="Tasa" body={(r) => new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(r.rate)} />
          <Column header="Fuente" body={(r) => <Pill tone={r.custom ? 'warn' : 'info'}>{r.custom ? 'Propia' : 'BCV'}</Pill>} />
        </DataTable>
      </Card>
    </div>
  );
}

export default function Settings() {
  const { can } = useAuth();
  const s = useAsync(() => api.get('/admin/settings'), []);
  return (
    <div data-tour-page="settings">
      <PageHeader title="Configuración" subtitle="Negocio, impuestos, facturación, formas de pago, equipo y tasas." />
      <ErrorNote error={s.error} onRetry={s.reload} />
      <TabView>
        <TabPanel header="Negocio y facturación">{s.data ? <Business key={JSON.stringify(s.data.business)} data={s.data} reload={s.reload} /> : null}</TabPanel>
        <TabPanel header="Formas de pago"><Payments /></TabPanel>
        {can('team.read') ? <TabPanel header="Equipo"><Team /></TabPanel> : null}
        <TabPanel header="Tasas de cambio"><Rates /></TabPanel>
      </TabView>
    </div>
  );
}
