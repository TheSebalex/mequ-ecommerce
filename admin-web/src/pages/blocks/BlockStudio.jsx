// Estudio de bloques: crea un bloque nuevo o personaliza la presentación de uno predeterminado.
// Un bloque es DATOS (campos + consultas + plantilla + CSS); la vista previa usa el mismo componente y el mismo
// saneado que la tienda pública, con datos reales traídos por la API (POST /storefront/blocks/run).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button } from 'primereact/button';
import { ConfirmDialog, confirmDialog } from 'primereact/confirmdialog';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { TabPanel, TabView } from 'primereact/tabview';
import { BLOCKS, DEFAULT_TEMPLATES, FIELD_TYPES, HELPER_NAMES, StoreProvider, TemplateBlock, VISUAL_STARTERS, blankVisual, cleanValues, compileVisual, defaultPropsOf, themeVars } from '@ecom/storefront-blocks';
import { Card, ErrorNote, Field, PageHeader, useAsync, useDebounced } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { useToast } from '../../lib/toast.jsx';
import CodeEditor from '../../components/CodeEditor.jsx';
import QueryBuilder from './QueryBuilder.jsx';
import VisualDesigner from './VisualDesigner.jsx';

const FIELD_LABELS = { text: 'Texto corto', textarea: 'Texto largo', number: 'Número', toggle: 'Sí / No', select: 'Lista de opciones', image: 'Imagen', url: 'Enlace' };
const slugify = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

// Un bloque nuevo nace con el diseñador visual; el modo código sigue disponible desde la pestaña «Diseño».
const BLANK = blankVisual();
const EMPTY = { fields: [], queries: [], visual: BLANK, html: compileVisual(BLANK), css: '' };

function FieldsEditor({ fields, onChange }) {
  const set = (i, patch) => onChange(fields.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Los campos son lo que tú (o tu equipo) rellena en el editor de páginas cada vez que usas el bloque. En el diseño se escriben como <code>{'{{nombre}}'}</code>.</p>
      {fields.map((f, i) => (
        <div key={i} className="grid gap-2 rounded-xl border border-line bg-canvas p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <Field label="Nombre en el diseño"><InputText value={f.key} onChange={(e) => set(i, { key: e.target.value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 24) })} /></Field>
          <Field label="Etiqueta"><InputText value={f.label} onChange={(e) => set(i, { label: e.target.value })} /></Field>
          <Field label="Tipo"><Dropdown value={f.type} options={FIELD_TYPES.map((t) => ({ value: t, label: FIELD_LABELS[t] }))} optionLabel="label" optionValue="value" onChange={(e) => set(i, { type: e.value, default: e.value === 'toggle' ? false : e.value === 'number' ? 0 : '' })} /></Field>
          <Button type="button" text severity="danger" icon="pi pi-trash" aria-label="Quitar campo" className="self-end" onClick={() => onChange(fields.filter((_, idx) => idx !== i))} />
          {f.type === 'select' ? (
            <Field label="Opciones (una por línea: valor|etiqueta)" className="sm:col-span-4">
              <InputTextarea rows={3} value={(f.options ?? []).map((o) => `${o.value}|${o.label}`).join('\n')} onChange={(e) => set(i, { options: e.target.value.split('\n').map((l) => { const [value, label] = l.split('|'); return { value: (value ?? '').trim(), label: (label ?? value ?? '').trim() }; }).filter((o) => o.value) })} />
            </Field>
          ) : null}
          {f.type !== 'image' && f.type !== 'toggle' ? <Field label="Valor inicial" className="sm:col-span-2"><InputText value={String(f.default ?? '')} onChange={(e) => set(i, { default: f.type === 'number' ? Number(e.target.value) || 0 : e.target.value })} /></Field> : null}
        </div>
      ))}
      <Button type="button" outlined icon="pi pi-plus" label="Agregar campo" disabled={fields.length >= 20} onClick={() => onChange([...fields, { key: `campo${fields.length + 1}`, label: 'Campo', type: 'text', default: '' }])} />
    </div>
  );
}

function DesignEditor({ def, setDef, kind, blockName, store }) {
  const snippets = [
    ['Repetir datos', def.queries[0] ? `{{#each ${def.queries[0].id}}}\n  <div>{{name}}</div>\n{{else}}\n  <p>Sin resultados</p>\n{{/each}}` : null],
    ['Si…', '{{#if campo}}\n  …\n{{/if}}'],
    ['Precio USD', '{{money price}}'],
    ['Precio Bs', '{{bs price}}'],
    ['Nombre del comercio', '{{store.name}}'],
  ].filter(([, v]) => v);
  const htmlRef = useRef(null);
  const toast = useToast();
  const [designing, setDesigning] = useState(false);
  const own = kind === 'override' ? Object.keys(BLOCKS[blockName]?.defaults ?? {}) : def.fields.map((f) => f.key);
  const isVisual = Boolean(def.visual);

  const initial = def.visual ?? (kind === 'override' ? VISUAL_STARTERS[blockName]?.() : null) ?? blankVisual();
  // El HTML escrito a mano no se puede convertir en elementos: si el diseño actual es código propio, se avisa antes de reemplazarlo.
  const hasOwnCode = !isVisual && def.html.trim() && def.html.trim() !== (DEFAULT_TEMPLATES[blockName]?.html ?? '').trim();
  const openDesigner = () => (hasOwnCode
    ? confirmDialog({
      message: 'El diseñador visual reemplaza el HTML que escribiste. Puedes volver a editar como código en cualquier momento, pero el HTML actual no se importa al diseñador.',
      header: 'Diseñar visualmente', icon: 'pi pi-exclamation-triangle', acceptLabel: 'Abrir el diseñador', rejectLabel: 'Cancelar', accept: () => setDesigning(true),
    })
    : setDesigning(true));
  const toCode = () => confirmDialog({
    message: 'Dejarás de editar con el diseñador. El HTML generado se conserva para que lo sigas editando como código, pero no se puede volver a abrir en el diseñador.',
    header: 'Editar como código', icon: 'pi pi-exclamation-triangle', acceptLabel: 'Pasar a código', rejectLabel: 'Cancelar',
    accept: () => { const { visual, ...rest } = def; setDef(rest); },
  });

  return (
    <div className="space-y-4">
      {designing ? (
        <VisualDesigner
          initial={initial}
          kind={kind}
          blockName={blockName}
          fields={def.fields}
          queries={def.queries}
          store={store}
          onClose={() => setDesigning(false)}
          onApply={(visual) => { setDef({ ...def, visual, html: compileVisual(visual) }); setDesigning(false); toast.info('Diseño aplicado', 'Pulsa «Guardar» para publicarlo en tu tienda.'); }}
        />
      ) : null}
      {isVisual ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas p-4">
            <p className="max-w-md text-sm text-muted">Este diseño se arma con el <b className="text-ink">diseñador visual</b>: arrastra secciones, columnas, textos, imágenes y datos de tu tienda.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" icon="pi pi-objects-column" label="Abrir diseñador visual" onClick={openDesigner} />
              <Button type="button" outlined icon="pi pi-code" label="Editar como código" onClick={toCode} />
            </div>
          </div>
          <Field label="HTML generado (solo lectura)" hint="Se genera desde el diseñador cada vez que aplicas cambios.">
            <CodeEditor mode="handlebars" height="220px" readOnly value={def.html} />
          </Field>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Insertar:</span>
              {snippets.map(([label, text]) => (
                <Button key={label} type="button" size="small" outlined label={label} onClick={() => (htmlRef.current ? htmlRef.current.insertAtCursor(text) : setDef({ ...def, html: `${def.html}\n${text}` }))} />
              ))}
            </div>
            <Button type="button" size="small" icon="pi pi-objects-column" label="Diseñar visualmente" onClick={openDesigner} />
          </div>
          <Field label="Diseño (HTML con variables)" hint={`Variables propias: ${own.join(', ') || '—'}. Ayudantes: ${HELPER_NAMES.join(', ')}. Todo valor se escapa; los scripts, eventos (onclick…) y formularios se eliminan.`}>
            <CodeEditor mode="handlebars" height="420px" reference={htmlRef} value={def.html} onChange={(html) => setDef({ ...def, html })} />
          </Field>
        </>
      )}
      <Field label="CSS (solo afecta a este bloque)" hint="Sin @import, sin position:fixed, sin url() inseguras: se filtra al guardar.">
        <CodeEditor mode="css" height="180px" value={def.css} onChange={(css) => setDef({ ...def, css })} />
      </Field>
    </div>
  );
}

function Preview({ def, kind, blockName, store }) {
  const debounced = useDebounced(JSON.stringify({ def, kind }), 700);
  const [state, setState] = useState({ loading: true, error: null, definition: null, results: {}, warnings: [] });
  useEffect(() => {
    let alive = true;
    const { def: d, kind: k } = JSON.parse(debounced);
    setState((s) => ({ ...s, loading: true }));
    api.post('/storefront/blocks/run', { definition: d, kind: k }).then(
      (res) => alive && setState({ loading: false, error: null, definition: res.definition, results: res.results, warnings: res.warnings }),
      (error) => alive && setState((s) => ({ ...s, loading: false, error: error.message })),
    );
    return () => { alive = false; };
  }, [debounced]);
  const values = useMemo(() => (kind === 'override' ? defaultPropsOf(blockName) : cleanValues({}, state.definition?.fields ?? [])), [kind, blockName, state.definition]);
  const ctx = useMemo(() => ({ store: store.store, blockData: { preview: state.results }, editor: true }), [store, state.results]);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs text-muted">
        <span>Vista previa con datos reales de tu tienda</span>
        {state.loading ? <span>actualizando…</span> : null}
      </div>
      {state.error ? <p className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{state.error}</p> : null}
      {state.warnings.length ? <ul className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{state.warnings.slice(0, 5).map((w) => <li key={w}>• {w}</li>)}</ul> : null}
      <div className="sf-preview overflow-hidden rounded-xl border border-line" style={themeVars(store.store.theme)}>
        <StoreProvider value={ctx}>
          {state.definition ? <TemplateBlock nodeId="preview" def={state.definition} props={values} /> : <p className="p-8 text-center text-sm text-muted">Cargando…</p>}
        </StoreProvider>
      </div>
    </div>
  );
}

export default function BlockStudio() {
  const params = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const isOverride = Boolean(params.name);
  const blockName = params.name;
  const list = useAsync(() => api.get('/storefront/blocks'), []);
  const store = useAsync(() => api.get('/storefront/preview'), []);
  const [meta, setMeta] = useState(null);
  const [def, setDef] = useState(null);
  const [busy, setBusy] = useState(false);
  const [isNew, setIsNew] = useState(false);

  useEffect(() => {
    if (!list.data) return;
    if (isOverride) {
      const saved = list.data.items.find((b) => b.key === blockName && b.kind === 'override');
      const start = saved?.def ?? { ...DEFAULT_TEMPLATES[blockName], fields: [] };
      setMeta({ key: blockName, label: BLOCKS[blockName]?.label ?? blockName, description: '', isActive: saved ? saved.isActive : true });
      setDef(start);
      setIsNew(!saved);
    } else if (params.key) {
      const saved = list.data.items.find((b) => b.key === params.key && b.kind === 'custom');
      if (!saved) return;
      setMeta({ key: saved.key, label: saved.label, description: saved.description ?? '', isActive: saved.isActive });
      setDef(saved.def);
    } else {
      setMeta({ key: '', label: '', description: '', isActive: true });
      setDef(EMPTY);
      setIsNew(true);
    }
  }, [list.data, isOverride, blockName, params.key]);

  if (list.error || store.error) return <ErrorNote error={list.error || store.error} onRetry={() => { list.reload(); store.reload(); }} />;
  if (!def || !meta || !store.data) return <p className="p-8 text-sm text-muted">Cargando…</p>;
  const kind = isOverride ? 'override' : 'custom';
  const key = isOverride ? blockName : meta.key || slugify(meta.label);

  const save = async () => {
    setBusy(true);
    try {
      const res = await api.put(`/storefront/blocks/${encodeURIComponent(key)}`, { kind, label: meta.label || key, description: meta.description, isActive: meta.isActive, definition: def });
      toast.ok('Bloque guardado', res.warnings?.length ? `Se ajustó: ${res.warnings[0]}` : 'Ya está disponible en el editor de páginas.');
      navigate(isOverride ? `/tienda/bloques/predeterminado/${key}` : `/tienda/bloques/${key}`, { replace: true });
      list.reload();
      setIsNew(false);
    } catch (error) {
      toast.fail(error, 'No se pudo guardar el bloque');
    } finally {
      setBusy(false);
    }
  };

  const remove = () => confirmDialog({
    message: isOverride ? 'Se restaura el diseño original de este bloque en todas tus páginas.' : 'Las páginas que usen este bloque dejarán de mostrarlo.',
    header: isOverride ? 'Restaurar original' : 'Eliminar bloque', icon: 'pi pi-exclamation-triangle', acceptLabel: 'Sí, continuar', rejectLabel: 'Cancelar',
    accept: async () => {
      try { await api.del(`/storefront/blocks/${encodeURIComponent(key)}`); toast.ok(isOverride ? 'Diseño original restaurado' : 'Bloque eliminado'); navigate('/tienda/bloques'); } catch (error) { toast.fail(error); }
    },
  });

  const canSave = (isOverride || (meta.label.trim() && /^[a-z][a-z0-9-]{1,39}$/.test(key))) && def.html.trim();
  return (
    <div>
      <ConfirmDialog />
      <PageHeader
        title={isOverride ? `Personalizar: ${meta.label}` : isNew ? 'Nuevo bloque' : meta.label}
        subtitle={isOverride ? 'Cambia el diseño y los datos de este bloque predeterminado. Sus campos siguen editándose desde el editor de páginas.' : 'Define sus campos, los datos que consulta y su diseño. Aparecerá en «Mis bloques» del editor de páginas.'}
        actions={(
          <>
            <Link to="/tienda/bloques"><Button text icon="pi pi-arrow-left" label="Bloques" /></Link>
            {!isNew ? <Button outlined severity="danger" icon="pi pi-trash" label={isOverride ? 'Restaurar original' : 'Eliminar'} onClick={remove} /> : null}
            <Button icon="pi pi-save" label="Guardar" loading={busy} disabled={!canSave} onClick={save} />
          </>
        )}
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          {!isOverride ? (
            <Card>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nombre del bloque"><InputText value={meta.label} onChange={(e) => setMeta({ ...meta, label: e.target.value })} placeholder="Ofertas de la semana" /></Field>
                <Field label="Clave" hint={isNew ? 'Se genera del nombre; no se puede cambiar después.' : 'Fija.'}>
                  <InputText value={isNew ? meta.key || slugify(meta.label) : meta.key} disabled={!isNew} onChange={(e) => setMeta({ ...meta, key: slugify(e.target.value) })} />
                </Field>
                <Field label="Descripción (opcional)" className="sm:col-span-2"><InputText value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} /></Field>
              </div>
            </Card>
          ) : null}
          <Card pad={false}>
            <TabView>
              <TabPanel header="Datos"><div className="p-4"><QueryBuilder queries={def.queries} fieldKeys={isOverride ? Object.keys(BLOCKS[blockName]?.defaults ?? {}) : def.fields.map((f) => f.key)} onChange={(queries) => setDef({ ...def, queries })} /></div></TabPanel>
              {!isOverride ? <TabPanel header="Campos"><div className="p-4"><FieldsEditor fields={def.fields} onChange={(fields) => setDef({ ...def, fields })} /></div></TabPanel> : null}
              <TabPanel header="Diseño"><div className="p-4"><DesignEditor def={def} setDef={setDef} kind={kind} blockName={blockName} store={store.data} /></div></TabPanel>
            </TabView>
          </Card>
        </div>
        <div className="xl:sticky xl:top-4 xl:self-start">
          <Card><Preview def={def} kind={kind} blockName={blockName} store={store.data} /></Card>
        </div>
      </div>
    </div>
  );
}
