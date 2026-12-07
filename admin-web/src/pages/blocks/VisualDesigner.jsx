// Diseñador visual de bloques (Craft.js): se arma el bloque arrastrando elementos en vez de escribir HTML.
// El resultado es un árbol de datos (ver visual.js en @ecom/storefront-blocks) que el servidor compila a la misma
// plantilla que los bloques escritos a mano. El lienzo usa las MISMAS clases que esa compilación (visualClass) y
// resuelve las variables {{campo}} con datos reales de la tienda, así lo que se ve es lo que se publica.
import { createContext, createElement, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Editor, Element, Frame, useEditor, useNode } from '@craftjs/core';
import { Button } from 'primereact/button';
import { confirmDialog } from 'primereact/confirmdialog';
import { Dropdown } from 'primereact/dropdown';
import {
  MAX_VISUAL_NODES, VISUAL, VISUAL_GROUPS, cleanValues, defaultPropsOf, inlineText, sanitizeVisual, templateData, templateStore, themeVars, visualClass, visualDefaults, visualVariables,
} from '@ecom/storefront-blocks';
import { renderTemplate } from '@ecom/storefront-blocks/templating';
import { sanitizeHtml } from '@ecom/storefront-blocks/sanitize';
import { Field, cx } from '../../components/ui.jsx';
import { FieldInput } from '../../editor/Panels.jsx';
import { api } from '../../lib/api.js';
import { useToast } from '../../lib/toast.jsx';

// ---------------------------------------------------------------------------------------------------------
// Datos del lienzo
// ---------------------------------------------------------------------------------------------------------
/** Datos de la plantilla en el punto del árbol donde se está (dentro de «Repetir» incluye el primer elemento de la lista). */
const DataCtx = createContext({});
const VarsCtx = createContext({ scalars: [], store: [], lists: [] });

const getPath = (data, path) => String(path).split('.').reduce((cur, k) => (cur !== null && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, k) ? cur[k] : undefined), data);
const unescapeHtml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Texto del elemento con sus variables resueltas, como HTML ya escapado (lo mismo que hará la tienda). */
const useHtml = (text) => {
  const data = useContext(DataCtx);
  return useMemo(() => sanitizeHtml(renderTemplate(inlineText(text), data).html).html, [text, data]);
};
const useAttr = (text) => {
  const data = useContext(DataCtx);
  return useMemo(() => unescapeHtml(renderTemplate(inlineText(text), data).html), [text, data]);
};

// ---------------------------------------------------------------------------------------------------------
// Elementos del lienzo
// ---------------------------------------------------------------------------------------------------------
const Hint = ({ children }) => <div className="rounded-lg border border-dashed border-sf-text/25 px-3 py-4 text-center text-xs text-sf-muted">{children}</div>;
const Tag = ({ children }) => <p className="mb-1 inline-block rounded bg-sf-primary-soft px-2 py-0.5 text-[11px] font-semibold text-sf-primary">{children}</p>;

function HeadingBody({ p }) {
  const html = useHtml(p.text);
  return createElement(p.level, { className: visualClass.heading(p), dangerouslySetInnerHTML: { __html: html || '&nbsp;' } });
}

function TextBody({ p }) {
  const html = useHtml(p.text);
  return <p className={visualClass.text(p)} dangerouslySetInnerHTML={{ __html: html || '&nbsp;' }} />;
}

function ButtonBody({ p }) {
  const html = useHtml(p.label);
  return <div className={visualClass.buttonRow(p)}><span className={visualClass.button(p)} dangerouslySetInnerHTML={{ __html: html || 'Botón' }} /></div>;
}

function LinkBody({ p }) {
  const html = useHtml(p.label);
  return <span className={visualClass.link(p)} dangerouslySetInnerHTML={{ __html: html || 'Enlace' }} />;
}

function DetailsBody({ p }) {
  const summary = useHtml(p.summary);
  const body = useHtml(p.body);
  return (
    <div className={visualClass.details()}>
      <p className={visualClass.detailsSummary()} dangerouslySetInnerHTML={{ __html: `▸ ${summary}` }} />
      <p className={visualClass.detailsBody()} dangerouslySetInnerHTML={{ __html: body }} />
    </div>
  );
}

function ImageBody({ p }) {
  const src = useAttr(p.src);
  const alt = useAttr(p.alt);
  return src ? <img src={src} alt={alt} className={visualClass.image(p)} /> : <div className={visualClass.imageEmpty(p)}>Imagen</div>;
}

function RepeatBody({ p, children, empty }) {
  const data = useContext(DataCtx);
  const list = p.source ? getPath(data, p.source) : undefined;
  const first = Array.isArray(list) ? list[0] : null;
  const scope = useMemo(() => (first && typeof first === 'object' ? { ...data, ...first } : data), [data, first]);
  return (
    <div>
      <Tag>↻ Se repite por cada elemento de «{p.source || 'elige una lista'}»{Array.isArray(list) ? ` · ${list.length} ahora` : ''}</Tag>
      <div className={visualClass.repeat(p)}>
        <DataCtx.Provider value={scope}>
          <div className={visualClass.repeatItem()}>{empty ? <Hint>Arrastra elementos aquí: se repetirán por cada elemento</Hint> : children}</div>
        </DataCtx.Provider>
      </div>
    </div>
  );
}

const BODIES = {
  section: ({ p, children, empty }) => <section className={visualClass.section(p)}><div className={visualClass.sectionInner(p)}>{empty ? <Hint>Sección vacía: arrastra elementos aquí</Hint> : children}</div></section>,
  columns: ({ p, children, empty }) => <div className={visualClass.columns(p)}>{empty ? <Hint>Arrastra aquí un contenedor por columna</Hint> : children}</div>,
  card: ({ p, children, empty }) => <div className={visualClass.card(p)}>{empty ? <Hint>Contenedor vacío</Hint> : children}</div>,
  repeat: RepeatBody,
  when: ({ p, children, empty }) => (
    <div className="rounded-lg border border-dashed border-sf-primary/50 p-1">
      <Tag>? Solo si «{p.cond || 'elige una condición'}»{p.negate ? ' NO se cumple' : ''}</Tag>
      {empty ? <Hint>Arrastra aquí lo que se mostrará</Hint> : children}
    </div>
  ),
  heading: HeadingBody,
  text: TextBody,
  button: ButtonBody,
  link: LinkBody,
  details: DetailsBody,
  image: ImageBody,
  spacer: ({ p }) => <div className={cx(visualClass.spacer(p), 'rounded bg-sf-text/5')} />,
};

const makeElement = (type) => {
  const spec = VISUAL[type];
  const Body = BODIES[type];
  function VisualElement({ children, ...props }) {
    const { connectors: { connect, drag }, selected, hovered, count } = useNode((node) => ({ selected: node.events.selected, hovered: node.events.hovered, count: node.data.nodes.length }));
    return (
      <div
        ref={(el) => el && connect(drag(el))}
        data-el={type}
        className={cx('relative', selected && 'outline outline-2 -outline-offset-2 outline-principal', hovered && !selected && 'outline outline-1 -outline-offset-1 outline-principal/60')}
      >
        {selected ? <span className="pointer-events-none absolute left-0 top-0 z-20 rounded-br-lg bg-principal px-2 py-0.5 text-[11px] font-semibold text-white">{spec.label}</span> : null}
        <Body p={props} empty={count === 0}>{children}</Body>
      </div>
    );
  }
  VisualElement.craft = { displayName: spec.label, props: visualDefaults(type), isCanvas: Boolean(spec.canvas) };
  VisualElement.displayName = type;
  return VisualElement;
};

function Root({ children }) {
  const { connectors: { connect }, count } = useNode((node) => ({ count: node.data.nodes.length }));
  return <div ref={(el) => el && connect(el)} className="min-h-[360px]">{count === 0 ? <div className="p-10"><Hint>Arrastra elementos desde la izquierda para empezar a diseñar el bloque.</Hint></div> : children}</div>;
}
Root.craft = { displayName: 'Bloque', isCanvas: true };

const resolver = { Root, ...Object.fromEntries(Object.keys(VISUAL).map((type) => [type, makeElement(type)])) };

/** Árbol de datos → elementos de Craft (el contenido inicial del lienzo). */
const toJsx = (nodes) => nodes.map((n, i) => {
  const C = resolver[n.type];
  return VISUAL[n.type].canvas
    ? <Element key={i} is={C} canvas {...n.props}>{toJsx(n.children ?? [])}</Element>
    : <C key={i} {...n.props} />;
});

/** Nodos serializados de Craft → árbol de datos. */
const fromCraft = (serialized) => {
  const build = (id) => {
    const nd = serialized[id];
    return { type: nd.type.resolvedName, props: nd.props, children: nd.nodes.map(build) };
  };
  return serialized.ROOT.nodes.map(build);
};

// ---------------------------------------------------------------------------------------------------------
// Paneles
// ---------------------------------------------------------------------------------------------------------
function Tile({ type, connectors }) {
  const spec = VISUAL[type];
  const C = resolver[type];
  const create = spec.canvas ? <Element is={C} canvas {...visualDefaults(type)} /> : <C {...visualDefaults(type)} />;
  return (
    <button type="button" ref={(el) => el && connectors.create(el, create)} className="flex cursor-grab flex-col items-center gap-1 rounded-xl border border-line bg-canvas px-2 py-3 text-center text-[11px] font-medium text-ink transition hover:border-principal hover:bg-principal/10 active:cursor-grabbing">
      <span className="text-base leading-none">{spec.icon}</span>
      {spec.label}
    </button>
  );
}

function Toolbox() {
  const { connectors } = useEditor();
  return (
    <aside className="w-52 shrink-0 overflow-y-auto border-r border-line bg-card p-3" aria-label="Elementos">
      <p className="mb-3 px-1 text-xs text-muted">Arrastra un elemento al lienzo. Los contenedores (sección, columnas, contenedor, repetir, mostrar si) aceptan otros elementos dentro.</p>
      {VISUAL_GROUPS.map(([group, title]) => (
        <div key={group} className="mb-4">
          <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</p>
          <div className="grid grid-cols-2 gap-2">
            {Object.keys(VISUAL).filter((t) => VISUAL[t].group === group).map((t) => <Tile key={t} type={t} connectors={connectors} />)}
          </div>
        </div>
      ))}
    </aside>
  );
}

/** Opciones de variable para insertar: primero las del elemento repetido (si se está dentro de uno), luego campos y datos del comercio. */
const variableGroups = (vars, itemVars) => [
  itemVars?.length ? { label: 'Del elemento repetido', items: itemVars.map((v) => ({ label: `${v.label} · ${v.path}`, value: v.path })) } : null,
  vars.scalars.length ? { label: 'Campos del bloque', items: vars.scalars.map((v) => ({ label: `${v.label} · ${v.path}`, value: v.path })) } : null,
  { label: 'Datos del comercio', items: vars.store.map((v) => ({ label: `${v.label} · ${v.path}`, value: v.path })) },
].filter(Boolean);

const TEXTUAL = new Set(['text', 'textarea', 'url', 'image']);

function PropInput({ field, value, onChange, itemVars }) {
  const vars = useContext(VarsCtx);
  if (field.type === 'path') {
    return <Dropdown editable className="w-full" value={value ?? ''} options={vars.lists.map((l) => ({ label: `${l.label} · ${l.path}`, value: l.path }))} onChange={(e) => onChange(e.value ?? '')} placeholder="Elige o escribe una lista" />;
  }
  if (field.type === 'cond') {
    const all = [...variableGroups(vars, itemVars), { label: 'Listas', items: vars.lists.map((l) => ({ label: `${l.label} · ${l.path}`, value: l.path })) }];
    return <Dropdown editable filter className="w-full" value={value ?? ''} options={all} optionGroupLabel="label" optionGroupChildren="items" onChange={(e) => onChange(e.value ?? '')} placeholder="Campo que debe tener valor" />;
  }
  return (
    <div className="space-y-1.5">
      <FieldInput field={field} value={value} onChange={onChange} />
      {TEXTUAL.has(field.type) ? (
        <Dropdown
          filter
          className="w-full"
          value={null}
          options={variableGroups(vars, itemVars)}
          optionGroupLabel="label"
          optionGroupChildren="items"
          placeholder="＋ Insertar dato de la tienda"
          onChange={(e) => e.value && onChange(`${value ?? ''}{{${e.value}}}`)}
        />
      ) : null}
    </div>
  );
}

function Settings() {
  const vars = useContext(VarsCtx);
  const { actions, selected } = useEditor((state) => {
    const [id] = [...state.events.selected];
    const node = id ? state.nodes[id] : null;
    if (!node) return { selected: null };
    // Variables del elemento repetido más cercano que lo contiene (sin contar a sí mismo).
    let source = null;
    for (let p = node.data.parent; p && !source; p = state.nodes[p]?.data.parent) if (state.nodes[p]?.data.name === 'repeat') source = state.nodes[p].data.props.source;
    return { selected: { id, name: node.data.name, props: node.data.props, deletable: id !== 'ROOT', source } };
  });
  const spec = selected ? VISUAL[selected.name] : null;
  const itemVars = selected?.source ? vars.lists.find((l) => l.path === selected.source)?.itemVars ?? [] : [];
  return (
    <aside className="w-80 shrink-0 overflow-y-auto border-l border-line bg-card p-4" aria-label="Propiedades">
      {!spec ? (
        <p className="py-10 text-center text-sm text-muted">Selecciona un elemento del lienzo para cambiar su texto, estilo y datos.</p>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base">{spec.label}</h3>
            {selected.deletable ? <Button type="button" text severity="danger" size="small" icon="pi pi-trash" label="Eliminar" onClick={() => actions.delete(selected.id)} /> : null}
          </div>
          {selected.source ? <p className="rounded-lg bg-principal/10 p-2 text-[11px] text-teal-ink">Está dentro de «Repetir»: aquí puedes usar los datos de cada elemento de <b>{selected.source}</b>.</p> : null}
          {spec.fields.map((field) => (
            <Field key={field.key} label={field.label}>
              <PropInput field={field} value={selected.props[field.key]} itemVars={itemVars} onChange={(v) => actions.setProp(selected.id, (props) => { props[field.key] = v; })} />
            </Field>
          ))}
          {selected.name === 'heading' || selected.name === 'text' || selected.name === 'button' ? <p className="text-[11px] text-muted">Escribe <code>{'{{campo}}'}</code> en cualquier texto para mostrar un dato. El resto se muestra tal cual.</p> : null}
        </div>
      )}
    </aside>
  );
}

function TopBar({ onApply, onClose }) {
  const toast = useToast();
  const { actions, query, canUndo, canRedo } = useEditor((_, q) => ({ canUndo: q.history.canUndo(), canRedo: q.history.canRedo() }));
  const apply = () => {
    const { visual, errors } = sanitizeVisual({ nodes: fromCraft(query.getSerializedNodes()) });
    if (!visual.nodes.length) { toast.info('El diseño está vacío', 'Agrega al menos un elemento.'); return; }
    if (errors.length) toast.info('Se ajustó el diseño', errors[0]);
    onApply(visual);
  };
  const close = () => (canUndo
    ? confirmDialog({ message: 'Hay cambios sin aplicar al bloque. ¿Salir sin aplicarlos?', header: 'Salir del diseñador', icon: 'pi pi-exclamation-triangle', acceptLabel: 'Salir', rejectLabel: 'Seguir diseñando', accept: onClose })
    : onClose());
  return (
    <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-card px-4">
      <div className="flex items-center gap-3">
        <span className="pi pi-objects-column text-principal" />
        <span className="font-display text-base">Diseñador visual del bloque</span>
        <span className="hidden text-xs text-muted md:inline">Hasta {MAX_VISUAL_NODES} elementos</span>
      </div>
      <div className="flex items-center gap-1">
        <Button text rounded icon="pi pi-undo" aria-label="Deshacer" disabled={!canUndo} onClick={() => actions.history.undo()} />
        <Button text rounded icon="pi pi-refresh" aria-label="Rehacer" style={{ transform: 'scaleX(-1)' }} disabled={!canRedo} onClick={() => actions.history.redo()} />
        <span className="mx-2 h-6 w-px bg-line" />
        <Button text size="small" label="Cancelar" onClick={close} />
        <Button size="small" icon="pi pi-check" label="Aplicar al bloque" onClick={apply} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Pantalla completa
// ---------------------------------------------------------------------------------------------------------
/**
 * Props: `initial` (árbol de partida), `kind` y `blockName` (cómo se calculan las variables), `fields` y `queries`
 * (de la definición en edición), `store` (respuesta de /storefront/preview), `onApply(visual)`, `onClose()`.
 */
export default function VisualDesigner({ initial, kind, blockName, fields, queries, store, onApply, onClose }) {
  const [results, setResults] = useState(null);
  const values = useMemo(() => (kind === 'override' ? defaultPropsOf(blockName) : cleanValues({}, fields)), [kind, blockName, fields]);
  const vars = useMemo(() => visualVariables({ kind, blockName, fields, queries }), [kind, blockName, fields, queries]);

  // Datos reales para el lienzo: se ejecutan las consultas de la definición una sola vez al abrir.
  useEffect(() => {
    let alive = true;
    if (!queries.length) { setResults({}); return undefined; }
    api.post('/storefront/blocks/run', { definition: { queries, html: '', fields: [] }, kind, values }).then((r) => alive && setResults(r.results ?? {}), () => alive && setResults({}));
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const data = useMemo(() => templateData({ props: values, results: results ?? {}, store: templateStore(store.store) }), [values, results, store]);
  const frame = useMemo(() => <Frame><Element is={Root} canvas>{toJsx(initial.nodes)}</Element></Frame>, []); // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <div className="fixed inset-0 z-[900] flex flex-col bg-canvas" role="dialog" aria-label="Diseñador visual" data-scroll-lock>
      <Editor resolver={resolver}>
        <TopBar onApply={onApply} onClose={onClose} />
        <div className="flex min-h-0 flex-1">
          <Toolbox />
          <div className="min-w-0 flex-1 overflow-auto bg-ink/5 p-4">
            <VarsCtx.Provider value={vars}>
              <div className="sf-preview mx-auto min-h-full max-w-5xl overflow-hidden rounded-xl shadow-lg" style={themeVars(store.store.theme)}>
                {results === null ? <p className="p-10 text-center text-sm text-muted">Cargando datos de tu tienda…</p> : <DataCtx.Provider value={data}>{frame}</DataCtx.Provider>}
              </div>
            </VarsCtx.Provider>
          </div>
          <VarsCtx.Provider value={vars}><Settings /></VarsCtx.Provider>
        </div>
      </Editor>
    </div>,
    document.body,
  );
}
