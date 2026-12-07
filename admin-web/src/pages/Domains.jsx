import { useState } from 'react';
import { Button } from 'primereact/button';
import { InputText } from 'primereact/inputtext';
import { Card, Empty, ErrorNote, PageHeader, Pill, dateTime, useAsync } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../lib/toast.jsx';

const STATUS = { active: ['Activo', 'ok'], pending: ['Verificando DNS', 'warn'], error: ['Con problemas', 'bad'], disabled: ['Desactivado', 'mute'] };

const Copy = ({ value }) => {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="ml-2 text-xs font-semibold text-teal-ink hover:underline" onClick={() => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>{done ? 'Copiado' : 'Copiar'}</button>
  );
};

export default function Domains() {
  const { me } = useAuth();
  const toast = useToast();
  const list = useAsync(() => api.get('/domains'), []);
  const [host, setHost] = useState('');
  const [busy, setBusy] = useState(false);
  const allowed = me.subscription.features?.custom_domain;
  const d = list.data;

  const run = async (fn, ok) => {
    try {
      await fn();
      if (ok) toast.ok(ok);
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };
  const add = async (e) => {
    e.preventDefault();
    setBusy(true);
    await run(async () => { await api.post('/domains', { hostname: host }); setHost(''); }, 'Dominio conectado');
    setBusy(false);
  };

  return (
    <div data-tour-page="domains">
      <PageHeader title="Dominios" subtitle="Tu tienda siempre tiene una dirección gratis; conecta tu propio dominio cuando quieras." />
      <ErrorNote error={list.error} onRetry={list.reload} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Direcciones de tu tienda" pad={false}>
          {d && d.items.length ? (
            <ul className="divide-y divide-line">
              {d.items.map((x) => (
                <li key={x.id} className="space-y-3 px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-medium">{x.hostname}{x.isPrimary ? <Pill tone="info">Principal</Pill> : null}<Pill tone={STATUS[x.status][1]}>{STATUS[x.status][0]}</Pill></p>
                      <p className="text-xs text-muted">{x.kind === 'subdomain' ? 'Subdominio gratuito' : 'Dominio propio'}{x.last_checked_at ? ` · revisado ${dateTime(x.last_checked_at)}` : ''}</p>
                    </div>
                    <div className="flex gap-1">
                      {x.kind === 'custom' && x.status !== 'active' ? <Button size="small" outlined label="Verificar ahora" onClick={() => run(() => api.post(`/domains/${x.id}/verify`), 'Verificación solicitada')} /> : null}
                      {x.status === 'active' && !x.isPrimary ? <Button size="small" text label="Hacer principal" onClick={() => run(() => api.post(`/domains/${x.id}/primary`), 'Dominio principal actualizado')} /> : null}
                      {x.kind === 'custom' ? <Button size="small" text severity="danger" icon="pi pi-trash" aria-label="Quitar" onClick={() => window.confirm(`¿Quitar ${x.hostname}?`) && run(() => api.del(`/domains/${x.id}`), 'Dominio quitado')} /> : null}
                    </div>
                  </div>
                  {x.last_error ? <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{x.last_error}</p> : null}
                  {x.kind === 'custom' && x.status !== 'active' ? (
                    <div className="rounded-xl bg-canvas p-3 text-sm">
                      <p className="font-medium">Crea este registro en el panel de tu proveedor de dominio (DNS):</p>
                      <dl className="mt-2 grid grid-cols-[80px_1fr] gap-y-1 text-xs">
                        <dt className="text-muted">Tipo</dt><dd className="font-mono">CNAME</dd>
                        <dt className="text-muted">Nombre</dt><dd className="font-mono">{x.hostname.split('.').length > 2 ? x.hostname.split('.')[0] : '@ (o www)'}</dd>
                        <dt className="text-muted">Destino</dt><dd className="font-mono">{d.cnameTarget}<Copy value={d.cnameTarget} /></dd>
                        {x.ownership ? <><dt className="text-muted">TXT</dt><dd className="break-all font-mono">{x.ownership.name} = {x.ownership.value}<Copy value={x.ownership.value} /></dd></> : null}
                      </dl>
                      <p className="mt-2 text-xs text-muted">La propagación del DNS puede tardar de minutos a unas horas. Revisamos automáticamente cada 5 minutos y te avisamos por correo.</p>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : <Empty title="Sin dominios" />}
        </Card>
        <Card title="Conectar dominio propio">
          {allowed ? (
            <form className="space-y-3" onSubmit={add}>
              <InputText className="w-full" placeholder="www.minegocio.com" value={host} onChange={(e) => setHost(e.target.value)} required />
              <Button type="submit" className="w-full" label="Conectar" icon="pi pi-link" loading={busy} disabled={!host} />
              <p className="text-xs text-muted">Incluido en tu plan. Te daremos el registro DNS que debes crear; el certificado HTTPS se emite solo.</p>
              {d && !d.enabled && !d.devAutoVerify ? <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700">Los dominios propios aún no están habilitados en este servidor.</p> : null}
            </form>
          ) : (
            <div className="space-y-3 text-sm"><p className="text-muted">Tu plan actual no incluye dominio propio.</p><a href="/suscripcion"><Button className="w-full" outlined label="Ver planes" /></a></div>
          )}
        </Card>
      </div>
    </div>
  );
}
