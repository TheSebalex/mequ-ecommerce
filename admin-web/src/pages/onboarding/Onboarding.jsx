// Recorrido obligatorio después del registro. Cada paso guarda su configuración real en la API; el último es el
// tour del panel. Mientras falte alguno, el resto del panel está bloqueado (ver RequireOnboarded en App.jsx).
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Button } from 'primereact/button';
import { Dropdown } from 'primereact/dropdown';
import { InputNumber } from 'primereact/inputnumber';
import { InputSwitch } from 'primereact/inputswitch';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { Card, ErrorNote, Field, cx, useAsync, useForm } from '../../components/ui.jsx';
import { api, errorMessage } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { BUSINESS_TYPES } from '../../lib/businessTypes.js';

const ICONS = { business: 'pi-building', currency: 'pi-dollar', location: 'pi-map-marker', template: 'pi-palette', product: 'pi-box', payments: 'pi-wallet', tour: 'pi-compass' };

// ---- pasos ---------------------------------------------------------------------------------------------
function BusinessStep({ current, onSave, busy }) {
  const c = current.business;
  const [f, set] = useForm({ tradeName: c.tradeName ?? '', legalName: c.legalName ?? '', rif: c.rif ?? '', fiscalAddress: c.fiscalAddress ?? '', phone: c.phone ?? '', isSpecialTaxpayer: Boolean(c.isSpecialTaxpayer) });
  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); onSave(f); }}>
      <Field label="Nombre comercial"><InputText className="w-full" value={f.tradeName} onChange={set('tradeName')} required /></Field>
      <Field label="Razón social" hint="Como aparece en tu RIF."><InputText className="w-full" value={f.legalName} onChange={set('legalName')} /></Field>
      <Field label="RIF" hint="Formato J-12345678-9. Es obligatorio para emitir facturas."><InputText className="w-full" value={f.rif} onChange={set('rif')} placeholder="J-12345678-9" /></Field>
      <Field label="Teléfono"><InputText className="w-full" value={f.phone} onChange={set('phone')} inputMode="tel" /></Field>
      <Field className="sm:col-span-2" label="Dirección fiscal"><InputTextarea className="w-full" rows={2} value={f.fiscalAddress} onChange={set('fiscalAddress')} /></Field>
      <label className="flex items-start gap-3 rounded-xl border border-line p-4 sm:col-span-2">
        <InputSwitch checked={f.isSpecialTaxpayer} onChange={(e) => set('isSpecialTaxpayer')(e.value)} />
        <span className="text-sm"><strong>Soy Contribuyente Especial</strong><br /><span className="text-muted">Se aplicará el IGTF (3%) a los pagos en divisas cuando el método de pago lo indique.</span></span>
      </label>
      <div className="sm:col-span-2"><Button type="submit" label="Guardar y continuar" loading={busy} /></div>
    </form>
  );
}

function CurrencyStep({ current, onSave, busy }) {
  const c = current.currency;
  const [f, set] = useForm({ pricingCurrency: c.pricingCurrency ?? 'USD', rateSource: c.rateSource ?? 'BCV', customRate: null, showVesPrices: c.showVesPrices ?? true, pricesIncludeTax: c.pricesIncludeTax ?? true });
  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); onSave({ ...f, customRate: f.rateSource === 'custom' ? f.customRate : undefined }); }}>
      <Field label="Moneda de tus precios" hint="Tus productos se cargan en esta moneda y se convierten a bolívares."><Dropdown className="w-full" value={f.pricingCurrency} options={[{ l: 'Dólares (USD)', v: 'USD' }, { l: 'Euros (EUR)', v: 'EUR' }]} optionLabel="l" optionValue="v" onChange={set('pricingCurrency')} /></Field>
      <Field label="Tasa de cambio"><Dropdown className="w-full" value={f.rateSource} options={[{ l: 'Oficial BCV (automática)', v: 'BCV' }, { l: 'Tasa propia', v: 'custom' }]} optionLabel="l" optionValue="v" onChange={set('rateSource')} /></Field>
      {f.rateSource === 'custom' ? <Field label="Tu tasa (Bs por 1 divisa)"><InputNumber className="w-full" inputClassName="w-full" value={f.customRate} onValueChange={(e) => set('customRate')(e.value)} mode="decimal" minFractionDigits={2} maxFractionDigits={4} min={0} required /></Field> : null}
      <label className="flex items-center gap-3 rounded-xl border border-line p-4 text-sm"><InputSwitch checked={f.showVesPrices} onChange={(e) => set('showVesPrices')(e.value)} /> Mostrar también el precio en bolívares</label>
      <label className="flex items-center gap-3 rounded-xl border border-line p-4 text-sm"><InputSwitch checked={f.pricesIncludeTax} onChange={(e) => set('pricesIncludeTax')(e.value)} /> Mis precios ya incluyen IVA</label>
      <div className="sm:col-span-2"><Button type="submit" label="Guardar y continuar" loading={busy} /></div>
    </form>
  );
}

function LocationStep({ current, onSave, busy }) {
  const c = current.location ?? {};
  const [f, set] = useForm({ name: c.name ?? 'Sede principal', address: c.address ?? '', city: c.city ?? '', state: c.state ?? '', phone: c.phone ?? '', sellsInPerson: c.sells_in_person ?? true, shipsOrders: c.ships_orders ?? true, localDelivery: c.local_delivery ?? false, isPickupPoint: c.is_pickup_point ?? true });
  const flags = [['sellsInPerson', 'Vendo en el local (punto de venta)'], ['isPickupPoint', 'Los clientes pueden retirar aquí'], ['localDelivery', 'Hago delivery propio'], ['shipsOrders', 'Despacho envíos nacionales (MRW, Zoom…)']];
  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); onSave(f); }}>
      <Field label="Nombre de la sede"><InputText className="w-full" value={f.name} onChange={set('name')} required /></Field>
      <Field label="Teléfono"><InputText className="w-full" value={f.phone} onChange={set('phone')} /></Field>
      <Field className="sm:col-span-2" label="Dirección"><InputText className="w-full" value={f.address} onChange={set('address')} /></Field>
      <Field label="Ciudad"><InputText className="w-full" value={f.city} onChange={set('city')} /></Field>
      <Field label="Estado"><InputText className="w-full" value={f.state} onChange={set('state')} /></Field>
      <div className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
        {flags.map(([k, l]) => <label key={k} className="flex items-center gap-3 rounded-xl border border-line p-3 text-sm"><InputSwitch checked={f[k]} onChange={(e) => set(k)(e.value)} /> {l}</label>)}
      </div>
      <p className="text-xs text-muted sm:col-span-2">Después podrás agregar más sedes y depósitos desde Inventario (según tu plan).</p>
      <div className="sm:col-span-2"><Button type="submit" label="Guardar y continuar" loading={busy} /></div>
    </form>
  );
}

function TemplateStep({ current, suggested, onSave, busy }) {
  const tpl = useAsync(() => api.get('/templates'), []);
  const [pick, setPick] = useState(current.template ?? suggested ?? 'vitrina');
  const MODE = { ecommerce: 'Tienda con carrito', catalog: 'Catálogo + WhatsApp', portfolio: 'Portafolio (sin precios)' };
  return (
    <div>
      <ErrorNote error={tpl.error} onRetry={tpl.reload} />
      <div className="grid gap-4 sm:grid-cols-2">
        {(tpl.data?.templates ?? []).map((t) => (
          <button key={t.key} type="button" onClick={() => setPick(t.key)} className={cx('overflow-hidden rounded-2xl border text-left transition', pick === t.key ? 'border-principal ring-2 ring-principal/40' : 'border-line hover:border-principal/50')}>
            <div className="flex h-28 items-end gap-2 p-3" style={{ background: `linear-gradient(135deg, ${t.preview[2]}, #ffffff)` }}>
              <span className="h-12 w-20 rounded-lg shadow-sm" style={{ background: t.preview[0] }} />
              <span className="h-8 w-14 rounded-lg shadow-sm" style={{ background: t.preview[1] }} />
              <span className="ml-auto text-xs font-semibold" style={{ color: t.preview[0] }}>{MODE[t.mode]}</span>
            </div>
            <div className="p-4">
              <p className="flex items-center gap-2 font-display text-base">{t.name}{t.key === suggested ? <span className="rounded-full bg-principal/15 px-2 py-0.5 text-[10px] font-semibold text-teal-ink">Recomendada</span> : null}</p>
              <p className="mt-1 text-xs text-muted">{t.description}</p>
            </div>
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted">Puedes cambiarla cuando quieras y editarla bloque por bloque desde «Tienda online».</p>
      <div className="mt-5"><Button label="Usar esta plantilla" loading={busy} disabled={!pick} onClick={() => onSave({ templateKey: pick })} /></div>
    </div>
  );
}

function ProductStep({ current, onSave, busy }) {
  const [f, set] = useForm({ name: '', price: null, sku: '', stock: 10, taxCode: 'G' });
  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); onSave({ ...f, trackInventory: true }); }}>
      {current.products > 0 ? <p className="rounded-xl bg-ok/10 p-3 text-sm text-teal-ink sm:col-span-2">Ya tienes {current.products} producto(s). Si quieres, agrega otro; si no, continúa desde la lista.</p> : null}
      <Field className="sm:col-span-2" label="Nombre del producto"><InputText className="w-full" value={f.name} onChange={set('name')} required placeholder="Ej: Reina Pepiada" /></Field>
      <Field label={`Precio (${current.currency.pricingCurrency})`}><InputNumber className="w-full" inputClassName="w-full" value={f.price} onValueChange={(e) => set('price')(e.value)} mode="decimal" minFractionDigits={2} maxFractionDigits={2} min={0} required /></Field>
      <Field label="IVA"><Dropdown className="w-full" value={f.taxCode} options={[{ l: 'General 16%', v: 'G' }, { l: 'Reducida 8%', v: 'R' }, { l: 'Exento', v: 'E' }]} optionLabel="l" optionValue="v" onChange={set('taxCode')} /></Field>
      <Field label="Existencia inicial"><InputNumber className="w-full" inputClassName="w-full" value={f.stock} onValueChange={(e) => set('stock')(e.value)} min={0} /></Field>
      <Field label="SKU (opcional)"><InputText className="w-full" value={f.sku} onChange={set('sku')} /></Field>
      <div className="sm:col-span-2 flex gap-2">
        <Button type="submit" label={current.products > 0 ? 'Agregar y continuar' : 'Crear producto y continuar'} loading={busy} />
        {current.products > 0 ? <Button type="button" outlined label="Ya tengo suficiente, continuar" onClick={() => onSave({ useExisting: true })} /> : null}
      </div>
    </form>
  );
}

const DETAIL_FIELDS = { pago_movil: [['bank', 'Banco (código)'], ['phone', 'Teléfono afiliado'], ['rif', 'Cédula / RIF']], bank_transfer: [['bank', 'Banco'], ['account', 'Cuenta'], ['holder', 'Titular'], ['rif', 'RIF']], zelle: [['email', 'Correo de Zelle'], ['holder', 'Titular']] };

function PaymentsStep({ current, onSave, busy }) {
  const [rows, setRows] = useState(() => current.payments.map((m) => ({ id: m.id, name: m.name, type: m.method_type, currency: m.currency, enabled: Boolean(m.is_active), details: (() => { try { return JSON.parse(m.account_details || '{}'); } catch { return {}; } })() })));
  const upd = (id, patch) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.id} className={cx('rounded-xl border p-4', r.enabled ? 'border-principal/40 bg-principal/5' : 'border-line')}>
          <label className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold">{r.name} <span className="font-normal text-muted">· {r.currency}</span></span>
            <InputSwitch checked={r.enabled} onChange={(e) => upd(r.id, { enabled: e.value })} />
          </label>
          {r.enabled && DETAIL_FIELDS[r.type] ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {DETAIL_FIELDS[r.type].map(([k, label]) => <Field key={k} label={label}><InputText className="w-full" value={r.details[k] ?? ''} onChange={(e) => upd(r.id, { details: { ...r.details, [k]: e.target.value } })} /></Field>)}
            </div>
          ) : null}
        </div>
      ))}
      <p className="text-xs text-muted">Los datos de Pago Móvil, transferencia y Zelle se muestran al cliente en el checkout de tu tienda. Más adelante podrás conectar la API de tu banco para verificar cobros automáticamente.</p>
      <Button label="Guardar y continuar" loading={busy} disabled={!rows.some((r) => r.enabled)} onClick={() => onSave({ methods: rows.map((r) => ({ id: r.id, enabled: r.enabled, details: r.details })) })} />
    </div>
  );
}

const TourStep = () => {
  const navigate = useNavigate();
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Último paso: te mostramos el panel sección por sección (Inicio, Productos, Inventario, Pedidos, Tienda, Dominios, Suscripción y Configuración). Es obligatorio y dura un par de minutos.</p>
      <Button label="Iniciar el recorrido" icon="pi pi-compass" onClick={() => navigate('/bienvenida/recorrido')} />
    </div>
  );
};

// ---- página --------------------------------------------------------------------------------------------
export default function Onboarding() {
  const { me, setOnboarding, refresh } = useAuth();
  const navigate = useNavigate();
  const data = useAsync(() => api.get('/onboarding'), []);
  const [active, setActive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const steps = data.data?.steps ?? me.onboarding.steps;
  useEffect(() => {
    if (active === null && data.data) setActive(data.data.next ?? 'tour');
  }, [data.data, active]);

  const doneCount = steps.filter((s) => s.done).length;
  const info = useMemo(() => steps.find((s) => s.key === active), [steps, active]);

  if (me.onboarding.completed) return <Navigate to="/" replace />;

  const save = async (payload) => {
    setBusy(true);
    setError(null);
    try {
      const summary = await api.post(`/onboarding/${active}`, payload);
      setOnboarding(summary);
      setActive(summary.next ?? 'tour');
      data.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const body = () => {
    const common = { current: data.data?.current, onSave: save, busy };
    if (!data.data) return <p className="text-sm text-muted">Cargando…</p>;
    switch (active) {
      case 'business': return <BusinessStep {...common} />;
      case 'currency': return <CurrencyStep {...common} />;
      case 'location': return <LocationStep {...common} />;
      case 'template': return <TemplateStep {...common} suggested={data.data.suggestedTemplate} />;
      case 'product': return <ProductStep {...common} />;
      case 'payments': return <PaymentsStep {...common} />;
      case 'tour': return <TourStep />;
      default: return null;
    }
  };

  return (
    <div className="min-h-screen bg-canvas px-4 py-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 text-center">
          <h1 className="font-display text-3xl text-ink">Configuremos tu negocio</h1>
          <p className="mt-1 text-sm text-muted">{doneCount} de {steps.length} pasos · Completa todos para abrir tu panel.</p>
          <div className="mx-auto mt-4 h-2 max-w-md overflow-hidden rounded-full bg-ink/10"><div className="h-full rounded-full bg-principal transition-all" style={{ width: `${(doneCount / steps.length) * 100}%` }} /></div>
        </header>
        <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
          <nav className="space-y-1" aria-label="Pasos">
            {steps.map((s, i) => {
              const locked = !s.done && s.key !== steps.find((x) => !x.done)?.key;
              return (
                <button key={s.key} type="button" disabled={locked} onClick={() => setActive(s.key)} className={cx('flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm transition', active === s.key ? 'bg-principal/15 text-teal-ink' : 'text-muted hover:bg-ink/5', locked && 'cursor-not-allowed opacity-50')}>
                  <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs', s.done ? 'bg-principal text-white' : 'bg-ink/10')}>{s.done ? <span className="pi pi-check" /> : <span className={cx('pi', ICONS[s.key])} />}</span>
                  <span><span className="block font-semibold text-ink">{i + 1}. {s.title}</span><span className="block text-xs">{s.hint}</span></span>
                </button>
              );
            })}
          </nav>
          <Card title={info ? `${info.title}` : ''} subtitle={info?.hint}>
            <ErrorNote error={error ?? data.error} onRetry={data.reload} />
            {body()}
          </Card>
        </div>
      </div>
    </div>
  );
}
