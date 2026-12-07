// Editor visual de páginas (Craft.js). Guarda el árbol serializado como borrador y lo publica en una versión;
// la tienda pública (Next.js SSR) renderiza ese mismo árbol con los mismos componentes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Editor as CraftEditor, Frame, useEditor } from '@craftjs/core';
import { StoreProvider, themeVars } from '@ecom/storefront-blocks';
import { Button } from 'primereact/button';
import { ErrorNote, cx, useAsync } from '../components/ui.jsx';
import { Toolbox, SettingsPanel } from '../editor/Panels.jsx';
import { resolver } from '../editor/resolver.jsx';
import { api } from '../lib/api.js';
import { useToast } from '../lib/toast.jsx';

const DEVICES = { desktop: ['pi-desktop', '100%'], tablet: ['pi-tablet', '768px'], phone: ['pi-mobile', '390px'] };

function Toolbar({ page, dirty, onSaved, device, setDevice }) {
  const toast = useToast();
  const { actions, query, canUndo, canRedo, enabled } = useEditor((state, q) => ({ canUndo: q.history.canUndo(), canRedo: q.history.canRedo(), enabled: state.options.enabled }));
  const [busy, setBusy] = useState(null);

  const save = useCallback(async (publish) => {
    setBusy(publish ? 'publish' : 'save');
    try {
      const serialized = query.serialize();
      const tree = JSON.parse(serialized);
      const res = await api.put(`/storefront/pages/${page.id}`, { tree, title: page.title, seoTitle: page.seoTitle, seoDescription: page.seoDescription, canonicalUrl: page.canonicalUrl, noindex: page.noindex });
      if (publish) {
        const pub = await api.post(`/storefront/pages/${page.id}/publish`);
        toast.ok('Página publicada', `Versión ${pub.version} en línea`);
      } else {
        toast.ok('Borrador guardado');
      }
      if (res.warnings?.length) toast.info('Se ajustaron algunos bloques', res.warnings.slice(0, 2).join(' · '));
      onSaved(serialized);
    } catch (error) {
      toast.fail(error, 'No se pudo guardar');
    } finally {
      setBusy(null);
    }
  }, [page, query, toast, onSaved]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  return (
    <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-card px-4">
      <div className="flex min-w-0 items-center gap-3">
        <Link to="/tienda" className="flex items-center gap-1 text-sm text-muted hover:text-ink"><span className="pi pi-arrow-left text-xs" /> Tienda</Link>
        <span className="truncate font-display text-base">{page.title}</span>
        <span className="rounded-full bg-ink/5 px-2 py-0.5 text-xs text-muted">{page.routePath}</span>
        {dirty ? <span className="text-xs font-semibold text-pink-ink">● sin guardar</span> : null}
      </div>
      <div className="flex items-center gap-1">
        <Button text rounded icon="pi pi-undo" aria-label="Deshacer" disabled={!canUndo} onClick={() => actions.history.undo()} />
        <Button text rounded icon="pi pi-refresh" aria-label="Rehacer" style={{ transform: 'scaleX(-1)' }} disabled={!canRedo} onClick={() => actions.history.redo()} />
        <span className="mx-2 h-6 w-px bg-line" />
        {Object.entries(DEVICES).map(([k, [icon]]) => (
          <Button key={k} text rounded icon={`pi ${icon}`} aria-label={k} className={cx(device === k && '!bg-principal/15 !text-teal-ink')} onClick={() => setDevice(k)} />
        ))}
        <span className="mx-2 h-6 w-px bg-line" />
        <Button text size="small" icon={enabled ? 'pi pi-eye' : 'pi pi-pencil'} label={enabled ? 'Vista previa' : 'Editar'} onClick={() => actions.setOptions((o) => { o.enabled = !enabled; })} />
        <Button outlined size="small" label="Guardar" loading={busy === 'save'} onClick={() => save(false)} />
        <Button size="small" icon="pi pi-send" label="Publicar" loading={busy === 'publish'} onClick={() => save(true)} />
      </div>
    </div>
  );
}

function Workspace({ data, preview, blocks, onSaved, dirty }) {
  const [device, setDevice] = useState('desktop');
  const treeJson = useMemo(() => JSON.stringify(data.tree), [data.tree]);
  const ctx = useMemo(() => ({ store: preview.store, blockData: { __default: { products: preview.products } }, customBlocks: blocks, editor: true, cart: { items: [], count: 0, add() {} } }), [preview, blocks]);
  return (
    <StoreProvider value={ctx}>
    <div className="flex h-screen flex-col bg-canvas">
      <Toolbar page={data.page} dirty={dirty} onSaved={onSaved} device={device} setDevice={setDevice} />
      <div className="flex min-h-0 flex-1">
        <Toolbox />
        <div className="min-w-0 flex-1 overflow-auto bg-ink/5 p-4">
          <div className="sf-preview mx-auto min-h-full overflow-hidden rounded-xl bg-white shadow-lg transition-all" style={{ ...themeVars(preview.store.theme), width: DEVICES[device][1], maxWidth: '100%' }}>
            <Frame data={treeJson} />
          </div>
        </div>
        <SettingsPanel />
      </div>
    </div>
    </StoreProvider>
  );
}

export default function PageEditor() {
  const { id } = useParams();
  const page = useAsync(() => api.get(`/storefront/pages/${id}`), [id]);
  const preview = useAsync(() => api.get('/storefront/preview'), []);
  const blocks = useAsync(async () => Object.fromEntries((await api.get('/storefront/blocks')).items.filter((b) => b.isActive).map((b) => [b.key, { kind: b.kind, label: b.label, def: b.def }])), []);
  const [dirty, setDirty] = useState(false);
  // Craft emite eventos también al seleccionar: "sin guardar" solo si el árbol serializado difiere del guardado.
  const baseline = useRef(null);

  useEffect(() => {
    const warn = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (page.error || preview.error || blocks.error) return <div className="p-8"><ErrorNote error={page.error || preview.error || blocks.error} onRetry={() => { page.reload(); preview.reload(); blocks.reload(); }} /></div>;
  if (!page.data || !preview.data || !blocks.data) return <div className="flex h-screen items-center justify-center text-sm text-muted">Cargando editor…</div>;

  return (
    <CraftEditor resolver={resolver} onNodesChange={(query) => { const now = query.serialize(); if (baseline.current === null) baseline.current = now; setDirty(now !== baseline.current); }}>
      <Workspace data={page.data} preview={preview.data} blocks={blocks.data} dirty={dirty} onSaved={(serialized) => { baseline.current = serialized; setDirty(false); }} />
    </CraftEditor>
  );
}
