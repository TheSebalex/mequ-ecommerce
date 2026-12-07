import { useState } from 'react';
import { Button } from 'primereact/button';
import { Column } from 'primereact/column';
import { DataTable } from 'primereact/datatable';
import { Dialog } from 'primereact/dialog';
import { Dropdown } from 'primereact/dropdown';
import { InputNumber } from 'primereact/inputnumber';
import { InputText } from 'primereact/inputtext';
import { Card, ErrorNote, Field, PageHeader, Pill, cx, dateOnly, dateTime, money, useAsync, useForm } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../lib/toast.jsx';

const SUB = { trialing: ['Prueba gratis', 'info'], active: ['Activa', 'ok'], past_due: ['Pago pendiente', 'warn'], expired: ['Vencida', 'bad'], none: ['Sin plan', 'bad'] };
const PAY = { pending: ['En revisión', 'warn'], approved: ['Aprobado', 'ok'], rejected: ['Rechazado', 'bad'], refunded: ['Reembolsado', 'mute'] };
const METHODS = [{ l: 'Pago Móvil', v: 'pago_movil' }, { l: 'Transferencia', v: 'transferencia' }, { l: 'Zelle', v: 'zelle' }, { l: 'USDT', v: 'usdt' }, { l: 'Efectivo', v: 'efectivo' }];

export default function Billing() {
  const { refresh } = useAuth();
  const toast = useToast();
  const { data, error, reload } = useAsync(() => api.get('/billing'), []);
  const [price, setPrice] = useState(null);
  const [f, set] = useForm({ method: 'pago_movil', currencyPaid: 'VES', amountPaid: null, reference: '' });
  const [busy, setBusy] = useState(false);
  const sub = data?.subscription;

  const open = (plan, p) => { setPrice({ plan, price: p }); set('amountPaid')(null); };
  const suggested = price ? (f.currencyPaid === 'VES' && data.usdRate ? Math.round(price.price.totalUsd * data.usdRate * 100) / 100 : price.price.totalUsd) : null;

  const pay = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/billing/pay', { planPriceId: price.price.id, method: f.method, currencyPaid: f.currencyPaid, amountPaid: f.amountPaid ?? suggested, reference: f.reference || undefined });
      toast.ok('Pago reportado', 'Lo revisaremos y activaremos tu plan en breve.');
      setPrice(null);
      reload();
      refresh();
    } catch (error2) {
      toast.fail(error2);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-tour-page="billing">
      <PageHeader title="Suscripción" subtitle="Tu plan, tus días y cómo pagar." />
      <ErrorNote error={error} onRetry={reload} />
      {sub ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <Card><p className="text-xs text-muted">Plan</p><p className="font-display text-xl">{sub.planName ?? '—'}</p><Pill tone={SUB[sub.status][1]}>{SUB[sub.status][0]}</Pill></Card>
          <Card><p className="text-xs text-muted">{sub.status === 'trialing' ? 'La prueba termina' : 'Vigente hasta'}</p><p className="font-display text-xl">{dateOnly(sub.periodEnd)}</p><p className="text-xs text-muted">{sub.daysLeft} días restantes</p></Card>
          <Card><p className="text-xs text-muted">Tasa BCV</p><p className="font-display text-xl">{data.usdRate ? `Bs. ${new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2 }).format(data.usdRate)}` : '—'}</p><p className="text-xs text-muted">Para pagar en bolívares</p></Card>
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        {(data?.plans ?? []).filter((p) => p.prices.length).map((plan) => (
          <Card key={plan.id} className={cx(sub?.planCode === plan.code && 'ring-2 ring-principal')}>
            <div className="flex items-center justify-between"><h2 className="font-display text-lg">{plan.name}</h2>{sub?.planCode === plan.code ? <Pill tone="ok">Tu plan</Pill> : null}</div>
            <p className="mt-1 min-h-12 text-xs text-muted">{plan.description}</p>
            <ul className="my-3 space-y-1 text-xs text-muted">
              <li>{plan.features.pos ? '✓' : '✕'} Punto de venta</li><li>✓ {plan.features.max_locations ?? 'Ilimitadas'} sede(s) · {plan.features.staff ?? 'Ilimitados'} usuarios</li>
              <li>{plan.features.custom_domain ? '✓' : '✕'} Dominio propio</li><li>{plan.features.api ? '✓' : '✕'} API y webhooks</li>
            </ul>
            <div className="space-y-2">
              {plan.prices.map((p) => (
                <button key={p.id} type="button" onClick={() => open(plan, p)} className="flex w-full items-center justify-between rounded-xl border border-line px-4 py-3 text-left text-sm transition hover:border-principal hover:bg-principal/5">
                  <span>{p.intervalMonths === 1 ? 'Mensual' : p.intervalMonths === 12 ? 'Anual' : `${p.intervalMonths} meses`}</span>
                  <span className="text-right"><strong className="font-display">{money(p.totalUsd)}</strong><span className="block text-xs text-muted">{money(p.amountPerMonthUsd)} /mes</span></span>
                </button>
              ))}
            </div>
          </Card>
        ))}
      </div>

      <Card className="mt-6" title="Historial de pagos" pad={false}>
        <DataTable value={data?.payments ?? []} emptyMessage="Aún no has reportado pagos." responsiveLayout="scroll">
          <Column header="Fecha" body={(p) => dateTime(p.paidAt)} />
          <Column header="Plan" body={(p) => `${p.plan ?? '—'}${p.periodMonths ? ` · ${p.periodMonths} m` : ''}`} />
          <Column header="Monto" body={(p) => money(p.amountUsd)} />
          <Column header="Pagado" body={(p) => money(p.amountPaid, p.currencyPaid === 'VES' ? 'VES' : 'USD')} />
          <Column header="Método" field="method" /><Column header="Referencia" field="reference" />
          <Column header="Estado" body={(p) => <Pill tone={PAY[p.status][1]}>{PAY[p.status][0]}</Pill>} />
        </DataTable>
      </Card>

      <Dialog visible={Boolean(price)} header={price ? `Pagar ${price.plan.name} · ${price.price.intervalMonths === 12 ? 'anual' : price.price.intervalMonths === 1 ? 'mensual' : price.price.intervalMonths + ' meses'}` : ''} onHide={() => setPrice(null)} style={{ width: 'min(520px, 96vw)' }} modal>
        <form className="space-y-4" onSubmit={pay}>
          <div className="rounded-xl bg-principal/10 p-4 text-sm">Total: <strong>{money(price?.price.totalUsd)}</strong>{data?.usdRate ? <> · <strong>{money(price?.price.totalUsd * data.usdRate, 'VES')}</strong> a la tasa BCV del día</> : null}</div>
          {data?.paymentInstructions && Object.values(data.paymentInstructions).some(Boolean) ? (
            <dl className="rounded-xl border border-line p-3 text-xs">
              {data.paymentInstructions.pagoMovil ? <div className="flex justify-between"><dt className="text-muted">Pago Móvil</dt><dd className="font-mono">{data.paymentInstructions.pagoMovil}</dd></div> : null}
              {data.paymentInstructions.zelle ? <div className="flex justify-between"><dt className="text-muted">Zelle</dt><dd className="font-mono">{data.paymentInstructions.zelle}</dd></div> : null}
              {data.paymentInstructions.usdt ? <div className="flex justify-between"><dt className="text-muted">USDT</dt><dd className="break-all font-mono">{data.paymentInstructions.usdt}</dd></div> : null}
            </dl>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Método"><Dropdown className="w-full" value={f.method} options={METHODS} optionLabel="l" optionValue="v" onChange={set('method')} /></Field>
            <Field label="Moneda pagada"><Dropdown className="w-full" value={f.currencyPaid} options={['VES', 'USD', 'EUR', 'USDT']} onChange={set('currencyPaid')} /></Field>
            <Field label="Monto pagado"><InputNumber className="w-full" inputClassName="w-full" value={f.amountPaid ?? suggested} onValueChange={(e) => set('amountPaid')(e.value)} mode="decimal" minFractionDigits={2} min={0} /></Field>
            <Field label="Referencia"><InputText className="w-full" value={f.reference} onChange={set('reference')} required={f.method !== 'efectivo'} /></Field>
          </div>
          <div className="flex justify-end gap-2"><Button type="button" text label="Cancelar" onClick={() => setPrice(null)} /><Button type="submit" label="Reportar pago" loading={busy} /></div>
        </form>
      </Dialog>
    </div>
  );
}
