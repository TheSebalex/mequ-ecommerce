import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { TabPanel, TabView } from 'primereact/tabview';
import { Button } from 'primereact/button';
import { Dialog } from 'primereact/dialog';
import { Dropdown } from 'primereact/dropdown';
import { InputSwitch } from 'primereact/inputswitch';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { FONTS, RADIUS } from '@ecom/storefront-blocks';
import { Card, ErrorNote, Field, PageHeader, Pill, cx, dateTime, useAsync, useForm } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../lib/toast.jsx';

const MODE = { ecommerce: 'Tienda con carrito y checkout', catalog: 'Catálogo con pedido por WhatsApp', portfolio: 'Portafolio (sin precios ni pedidos)' };

function Templates({ data, reload }) {
  const toast = useToast();
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState(false);
  const apply = async () => {
    setBusy(true);
    try {
      await api.post('/storefront/template', { templateKey: pick.key });
      toast.ok('Plantilla aplicada', `Tu tienda ahora usa «${pick.name}».`);
      setPick(null);
      reload();
    } catch (error) {
      toast.fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {data.templates.map((t) => {
          const current = data.theme.template === t.key;
          return (
            <Card key={t.key} pad={false} className={cx('overflow-hidden', current && 'ring-2 ring-principal')}>
              <div className="flex h-32 items-end gap-2 p-3" style={{ background: `linear-gradient(135deg, ${t.preview[2]}, #fff)` }}>
                <span className="h-14 w-20 rounded-lg shadow" style={{ background: t.preview[0] }} /><span className="h-9 w-14 rounded-lg shadow" style={{ background: t.preview[1] }} />
              </div>
              <div className="space-y-2 p-4">
                <p className="flex items-center gap-2 font-display text-base">{t.name}{current ? <Pill tone="ok">En uso</Pill> : null}</p>
                <p className="min-h-16 text-xs text-muted">{t.description}</p>
                <p className="text-xs font-medium text-teal-ink">{MODE[t.mode]}</p>
                {!current ? <Button size="small" outlined className="w-full" label="Usar esta plantilla" onClick={() => setPick(t)} /> : null}
              </div>
            </Card>
          );
        })}
      </div>
      <Dialog visible={Boolean(pick)} header={`Cambiar a «${pick?.name}»`} onHide={() => setPick(null)} style={{ width: 'min(480px, 96vw)' }} modal>
        <p className="text-sm text-muted">Se reemplazarán los colores y la página de inicio por los de la plantilla. Tus productos, pedidos y páginas propias no se tocan. Los cambios anteriores a la página de inicio se conservan en el historial de versiones.</p>
        <div className="mt-5 flex justify-end gap-2"><Button text label="Cancelar" onClick={() => setPick(null)} /><Button label="Aplicar plantilla" loading={busy} onClick={apply} /></div>
      </Dialog>
    </>
  );
}

function Appearance({ data, reload }) {
  const toast = useToast();
  const [f, set] = useForm(data.theme.styles);
  const [busy, setBusy] = useState(false);
  const colors = [['primary', 'Color principal'], ['accent', 'Color de acento'], ['bg', 'Fondo'], ['surface', 'Fondo suave'], ['text', 'Texto'], ['muted', 'Texto secundario'], ['dark', 'Fondo oscuro (pie)']];
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/storefront/theme', { theme: f });
      toast.ok('Apariencia guardada');
      reload();
    } catch (error) {
      toast.fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <Card title="Colores y tipografía">
        <div className="grid gap-4 sm:grid-cols-2">
          {colors.map(([k, label]) => (
            <Field key={k} label={label}>
              <div className="flex items-center gap-2"><input type="color" aria-label={label} value={f[k]} onChange={(e) => set(k)(e.target.value)} className="h-10 w-12 cursor-pointer rounded-lg border border-line bg-transparent" /><InputText className="w-full" value={f[k]} onChange={set(k)} /></div>
            </Field>
          ))}
          <Field label="Tipografía del texto"><Dropdown className="w-full" value={f.font} options={Object.keys(FONTS)} onChange={set('font')} /></Field>
          <Field label="Tipografía de títulos"><Dropdown className="w-full" value={f.headingFont} options={Object.keys(FONTS)} onChange={set('headingFont')} /></Field>
          <Field label="Bordes"><Dropdown className="w-full" value={f.radius} options={Object.keys(RADIUS).map((k) => ({ l: { none: 'Rectos', sm: 'Sutiles', md: 'Medios', lg: 'Redondeados', xl: 'Muy redondeados', full: 'Píldora' }[k], v: k }))} optionLabel="l" optionValue="v" onChange={set('radius')} /></Field>
        </div>
        <div className="mt-5"><Button label="Guardar apariencia" loading={busy} onClick={save} /></div>
      </Card>
      <Card title="Vista previa">
        <div className="space-y-3 rounded-xl p-4" style={{ background: f.bg, color: f.text, fontFamily: FONTS[f.font]?.css }}>
          <p className="text-lg font-bold" style={{ fontFamily: FONTS[f.headingFont]?.css }}>Tu tienda</p>
          <p className="text-sm" style={{ color: f.muted }}>Así se ven los textos y botones.</p>
          <div className="flex gap-2">
            <span className="px-4 py-2 text-sm font-semibold text-white" style={{ background: f.primary, borderRadius: RADIUS[f.radius] }}>Comprar</span>
            <span className="px-4 py-2 text-sm font-semibold text-white" style={{ background: f.accent, borderRadius: RADIUS[f.radius] }}>Oferta</span>
          </div>
          <div className="p-3 text-sm" style={{ background: f.surface, borderRadius: RADIUS[f.radius] }}>Tarjeta suave</div>
          <div className="p-3 text-sm text-white" style={{ background: f.dark, borderRadius: RADIUS[f.radius] }}>Pie de página</div>
        </div>
      </Card>
    </div>
  );
}

function Settings({ data, reload }) {
  const toast = useToast();
  const s = data.settings;
  const [f, set] = useForm({ mode: s.mode, slogan: s.slogan ?? '', whatsappNumber: s.whatsappNumber ?? '', whatsappButton: s.whatsappButton, defaultSeoTitle: s.defaultSeoTitle ?? '', defaultSeoDescription: s.defaultSeoDescription ?? '', isPublished: s.isPublished, facebook: s.socialLinks.facebook ?? '', instagram: s.socialLinks.instagram ?? '', tiktok: s.socialLinks.tiktok ?? '' });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/storefront/settings', { mode: f.mode, slogan: f.slogan, whatsappNumber: f.whatsappNumber || null, whatsappButton: f.whatsappButton, defaultSeoTitle: f.defaultSeoTitle, defaultSeoDescription: f.defaultSeoDescription, isPublished: f.isPublished, socialLinks: { facebook: f.facebook, instagram: f.instagram, tiktok: f.tiktok } });
      toast.ok('Ajustes guardados');
      reload();
    } catch (error) {
      toast.fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Funcionamiento">
        <div className="space-y-4">
          <Field label="Modo de la tienda" hint="Decide si los visitantes compran en línea, piden por WhatsApp o solo ven tu trabajo."><Dropdown className="w-full" value={f.mode} options={Object.entries(MODE).map(([v, l]) => ({ v, l }))} optionLabel="l" optionValue="v" onChange={set('mode')} /></Field>
          <Field label="WhatsApp" hint="Con código de país, solo dígitos. Ej: 584141234567"><InputText className="w-full" value={f.whatsappNumber} onChange={set('whatsappNumber')} inputMode="tel" /></Field>
          <label className="flex items-center gap-3 text-sm"><InputSwitch checked={f.whatsappButton} onChange={(e) => set('whatsappButton')(e.value)} /> Mostrar botón flotante de WhatsApp</label>
          <label className="flex items-center gap-3 text-sm"><InputSwitch checked={f.isPublished} onChange={(e) => set('isPublished')(e.value)} /> Tienda publicada (visible al público)</label>
        </div>
      </Card>
      <Card title="Marca, redes y SEO">
        <div className="space-y-4">
          <Field label="Eslogan"><InputText className="w-full" value={f.slogan} onChange={set('slogan')} /></Field>
          <Field label="Título SEO por defecto" hint="Hasta 70 caracteres."><InputText className="w-full" maxLength={70} value={f.defaultSeoTitle} onChange={set('defaultSeoTitle')} /></Field>
          <Field label="Descripción SEO por defecto" hint="Hasta 170 caracteres."><InputTextarea className="w-full" rows={2} maxLength={170} value={f.defaultSeoDescription} onChange={set('defaultSeoDescription')} /></Field>
          {['instagram', 'facebook', 'tiktok'].map((k) => <Field key={k} label={k[0].toUpperCase() + k.slice(1)}><InputText className="w-full" value={f[k]} onChange={set(k)} placeholder="https://…" /></Field>)}
        </div>
      </Card>
      <div className="lg:col-span-2"><Button label="Guardar ajustes" loading={busy} onClick={save} /></div>
    </div>
  );
}

function Pages({ data, reload }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { me } = useAuth();
  const [dlg, setDlg] = useState(false);
  const [f, set] = useForm({ title: '', routePath: '' });
  const create = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post('/storefront/pages', f);
      navigate(`/tienda/editor/${res.id}`);
    } catch (error) {
      toast.fail(error);
    }
  };
  const remove = async (p) => {
    if (!window.confirm(`¿Eliminar la página «${p.title}»?`)) return;
    try {
      await api.del(`/storefront/pages/${p.id}`);
      reload();
    } catch (error) {
      toast.fail(error);
    }
  };
  return (
    <>
      <div className="mb-4 flex justify-end"><Button size="small" icon="pi pi-plus" label="Nueva página" onClick={() => setDlg(true)} /></div>
      <Card pad={false}>
        <ul className="divide-y divide-line">
          {data.pages.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div><p className="font-medium">{p.title}</p><p className="text-xs text-muted">{p.routePath} · {p.status === 'published' ? 'publicada' : 'borrador'} · editada {dateTime(p.updatedAt)}</p></div>
              <div className="flex items-center gap-2">
                {me.tenant.storeUrl ? <a className="text-xs font-semibold text-teal-ink hover:underline" href={`${me.tenant.storeUrl}${p.routePath === '/' ? '' : p.routePath}`} target="_blank" rel="noopener noreferrer">Ver</a> : null}
                <Link to={`/tienda/editor/${p.id}`}><Button size="small" icon="pi pi-pencil" label="Editar" /></Link>
                {p.routePath !== '/' ? <Button text rounded severity="danger" icon="pi pi-trash" aria-label="Eliminar" onClick={() => remove(p)} /> : null}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Dialog visible={dlg} header="Nueva página" onHide={() => setDlg(false)} style={{ width: 'min(460px, 96vw)' }} modal>
        <form className="space-y-4" onSubmit={create}>
          <Field label="Título"><InputText className="w-full" value={f.title} onChange={set('title')} required autoFocus /></Field>
          <Field label="Dirección" hint="Ej: nosotros → tutienda.com/nosotros"><InputText className="w-full" value={f.routePath} onChange={set('routePath')} required /></Field>
          <div className="flex justify-end gap-2"><Button type="button" text label="Cancelar" onClick={() => setDlg(false)} /><Button type="submit" label="Crear y editar" /></div>
        </form>
      </Dialog>
    </>
  );
}

export default function Store() {
  const { data, error, reload } = useAsync(() => api.get('/storefront'), []);
  return (
    <div data-tour-page="store">
      <PageHeader title="Tienda online" subtitle="Elige una plantilla, ajusta la marca y edita tus páginas arrastrando bloques." actions={<Link to="/tienda/bloques"><Button outlined icon="pi pi-th-large" label="Bloques" /></Link>} />
      <ErrorNote error={error} onRetry={reload} />
      {data ? (
        <TabView>
          <TabPanel header="Plantillas"><Templates data={data} reload={reload} /></TabPanel>
          <TabPanel header="Páginas"><Pages data={data} reload={reload} /></TabPanel>
          <TabPanel header="Apariencia"><Appearance key={JSON.stringify(data.theme.styles)} data={data} reload={reload} /></TabPanel>
          <TabPanel header="Ajustes"><Settings key={data.settings.mode + data.settings.isPublished} data={data} reload={reload} /></TabPanel>
        </TabView>
      ) : null}
    </div>
  );
}
