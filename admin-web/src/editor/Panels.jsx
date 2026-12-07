// Paneles del editor: caja de bloques (izquierda) y propiedades del bloque seleccionado (derecha). El formulario de
// propiedades se genera a partir de `fields` en @ecom/storefront-blocks/meta: un bloque nuevo no necesita UI propia.
import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { Element, useEditor } from '@craftjs/core';
import { BLOCKS, CATEGORIES, cleanValues, defaultPropsOf, fieldsOf, useStore } from '@ecom/storefront-blocks';
import { sanitizeCss, sanitizeHtml } from '@ecom/storefront-blocks/sanitize';
import { Button } from 'primereact/button';
import { Dropdown } from 'primereact/dropdown';
import { InputNumber } from 'primereact/inputnumber';
import { InputSwitch } from 'primereact/inputswitch';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import CodeEditor from '../components/CodeEditor.jsx';
import { Field } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useToast } from '../lib/toast.jsx';
import { resolver } from './resolver.jsx';

function Tile({ meta, create, connectors, label, icon }) {
  return (
    <button
      type="button"
      ref={(el) => el && connectors.create(el, create)}
      className="flex cursor-grab flex-col items-center gap-1 rounded-xl border border-line bg-canvas px-2 py-3 text-center text-[11px] font-medium text-ink transition hover:border-principal hover:bg-principal/10 active:cursor-grabbing"
    >
      <span className="text-base leading-none">{icon ?? meta?.icon ?? '▫'}</span>
      {label ?? meta?.label}
    </button>
  );
}

export function Toolbox() {
  const { connectors } = useEditor();
  const { customBlocks } = useStore();
  const mine = Object.entries(customBlocks ?? {}).filter(([, b]) => b.kind === 'custom');
  const Custom = resolver.Custom;
  return (
    <aside className="w-56 shrink-0 overflow-y-auto border-r border-line bg-card p-3" aria-label="Bloques">
      <p className="mb-3 px-1 text-xs text-muted">Arrastra un bloque a la página.</p>
      {CATEGORIES.map((cat) => {
        const names = Object.keys(BLOCKS).filter((n) => !BLOCKS[n].root && !BLOCKS[n].custom && BLOCKS[n].category === cat);
        if (!names.length) return null;
        return (
          <div key={cat} className="mb-4">
            <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{cat}</p>
            <div className="grid grid-cols-2 gap-2">
              {names.map((name) => {
                const meta = BLOCKS[name];
                const Comp = resolver[name];
                return <Tile key={name} meta={meta} connectors={connectors} create={meta.canvas ? <Element is={Comp} canvas {...defaultPropsOf(name)} /> : <Comp {...defaultPropsOf(name)} />} />;
              })}
            </div>
          </div>
        );
      })}
      <div className="mb-4">
        <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Mis bloques</p>
        {mine.length ? (
          <div className="grid grid-cols-2 gap-2">
            {mine.map(([key, b]) => (
              <Tile key={key} connectors={connectors} icon="◈" label={b.label ?? key} create={<Custom block={key} values={cleanValues({}, b.def.fields)} />} />
            ))}
          </div>
        ) : null}
        <Link to="/tienda/bloques" className="mt-2 block rounded-lg border border-dashed border-line px-2 py-2 text-center text-[11px] font-medium text-teal-ink hover:bg-principal/10">
          {mine.length ? 'Administrar bloques' : '+ Crear mis propios bloques'}
        </Link>
      </div>
    </aside>
  );
}

const ImageField = ({ value, onChange }) => {
  const input = useRef(null);
  const toast = useToast();
  const upload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.upload('/catalog/media', file);
      onChange(res.url);
    } catch (error) {
      toast.fail(error, 'No se pudo subir la imagen');
    }
  };
  return (
    <div className="space-y-2">
      {value ? <img src={value} alt="" className="h-24 w-full rounded-lg border border-line object-cover" /> : null}
      <div className="flex gap-2">
        <InputText className="min-w-0 flex-1" value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder="https://… o sube una" />
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={upload} />
        <Button type="button" icon="pi pi-upload" outlined aria-label="Subir imagen" onClick={() => input.current?.click()} />
      </div>
    </div>
  );
};

function CodeField({ field, value, onChange }) {
  const text = value ?? '';
  // Aviso en vivo: lo que el saneador quitaría. Se muestra pero no se bloquea; el servidor siempre sanea al guardar y al servir.
  const clean = field.lang === 'html' ? sanitizeHtml(text).html : sanitizeCss(text).css;
  const changed = text.trim() && clean.replace(/\s+/g, '') !== text.replace(/\s+/g, '');
  return (
    <div className="space-y-1.5">
      <CodeEditor mode={field.lang === 'css' ? 'css' : 'html'} height={field.lang === 'html' ? '240px' : '150px'} value={text} onChange={onChange} />
      {changed ? <p className="rounded-lg bg-amber-50 p-2 text-[11px] text-amber-800">Se eliminarán partes no permitidas (scripts, eventos, estilos inseguros). Así se publicará.</p> : null}
    </div>
  );
}

export function FieldInput({ field, value, onChange }) {
  switch (field.type) {
    case 'code':
      return <CodeField field={field} value={value} onChange={onChange} />;
    case 'textarea':
      return <InputTextarea className="w-full" rows={3} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'number':
      return <InputNumber className="w-full" inputClassName="w-full" value={value ?? null} min={field.min} max={field.max} onValueChange={(e) => onChange(e.value ?? field.min ?? 0)} showButtons />;
    case 'toggle':
      return <InputSwitch checked={Boolean(value)} onChange={(e) => onChange(e.value)} />;
    case 'select':
      return <Dropdown className="w-full" value={value} options={field.options} optionLabel="label" optionValue="value" onChange={(e) => onChange(e.value)} />;
    case 'image':
      return <ImageField value={value} onChange={onChange} />;
    case 'list':
      return <ListInput field={field} value={value ?? []} onChange={onChange} />;
    default:
      return <InputText className="w-full" value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={field.type === 'url' ? '/productos o https://…' : undefined} />;
  }
}

function ListInput({ field, value, onChange }) {
  const set = (i, key, v) => onChange(value.map((it, idx) => (idx === i ? { ...it, [key]: v } : it)));
  return (
    <div className="space-y-2">
      {value.map((item, i) => (
        <div key={i} className="space-y-2 rounded-xl border border-line bg-canvas p-3">
          {field.of.map((sub) => (
            <Field key={sub.key} label={sub.label}><FieldInput field={sub} value={item[sub.key]} onChange={(v) => set(i, sub.key, v)} /></Field>
          ))}
          <div className="flex justify-between">
            <span>
              <Button type="button" text size="small" icon="pi pi-arrow-up" aria-label="Subir" disabled={i === 0} onClick={() => { const c = [...value]; [c[i - 1], c[i]] = [c[i], c[i - 1]]; onChange(c); }} />
              <Button type="button" text size="small" icon="pi pi-arrow-down" aria-label="Bajar" disabled={i === value.length - 1} onClick={() => { const c = [...value]; [c[i + 1], c[i]] = [c[i], c[i + 1]]; onChange(c); }} />
            </span>
            <Button type="button" text severity="danger" size="small" icon="pi pi-trash" aria-label="Quitar" onClick={() => onChange(value.filter((_, idx) => idx !== i))} />
          </div>
        </div>
      ))}
      <Button type="button" outlined size="small" icon="pi pi-plus" label="Agregar" onClick={() => onChange([...value, Object.fromEntries(field.of.map((s) => [s.key, s.type === 'toggle' ? false : '']))])} />
    </div>
  );
}

export function SettingsPanel() {
  const { actions, selected } = useEditor((state) => {
    const [id] = [...state.events.selected];
    const node = id ? state.nodes[id] : null;
    return { selected: node ? { id, name: node.data.name, props: node.data.props, deletable: id !== 'ROOT' } : null };
  });
  const { customBlocks } = useStore();
  const meta = selected ? BLOCKS[selected.name] : null;
  const custom = selected?.name === 'Custom' ? customBlocks?.[selected.props.block] : null;
  const override = selected && customBlocks?.[selected.name]?.kind === 'override';
  const fields = !selected ? [] : custom ? custom.def.fields : fieldsOf(selected.name);
  const read = (field) => (custom ? selected.props.values?.[field.key] : selected.props[field.key]);
  const write = (field, v) => actions.setProp(selected.id, (props) => {
    if (custom) props.values = { ...(props.values ?? {}), [field.key]: v };
    else props[field.key] = v;
  });
  return (
    <aside className="w-72 shrink-0 overflow-y-auto border-l border-line bg-card p-4" aria-label="Propiedades">
      {!meta ? (
        <p className="py-10 text-center text-sm text-muted">Selecciona un bloque en la página para editar sus textos, imágenes y estilo.</p>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base">{custom ? custom.label ?? selected.props.block : meta.label}</h3>
            {selected.deletable ? <Button type="button" text severity="danger" size="small" icon="pi pi-trash" label="Eliminar" onClick={() => actions.delete(selected.id)} /> : null}
          </div>
          {override ? <p className="rounded-lg bg-principal/10 p-2 text-[11px] text-teal-ink">Este bloque usa tu diseño personalizado. <Link className="font-semibold underline" to={`/tienda/bloques/predeterminado/${selected.name}`}>Editar diseño</Link></p> : null}
          {selected.name === 'Custom' && !custom ? <p className="text-sm text-muted">Este bloque ya no existe. Elimínalo de la página.</p> : null}
          {custom ? <p className="text-[11px]"><Link className="font-semibold text-teal-ink underline" to={`/tienda/bloques/${selected.props.block}`}>Editar el diseño y los datos de este bloque</Link></p> : null}
          {fields.length === 0 && selected.name !== 'Custom' ? <p className="text-sm text-muted">Este bloque no tiene opciones.</p> : null}
          {fields.map((field) => (
            <Field key={field.key} label={field.label}>
              <FieldInput field={field} value={read(field)} onChange={(v) => write(field, v)} />
            </Field>
          ))}
        </div>
      )}
    </aside>
  );
}
