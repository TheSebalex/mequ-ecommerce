// Constructor de consultas de un bloque: modelo de datos + filtros anidados (Y / O / NO) + orden + límite.
// Produce la estructura que valida `sanitizeQuery` (@ecom/storefront-blocks/query); el servidor la compila a SQL
// parametrizado, así que aquí nunca se escribe SQL.
import { Button } from 'primereact/button';
import { Dropdown } from 'primereact/dropdown';
import { InputNumber } from 'primereact/inputnumber';
import { InputSwitch } from 'primereact/inputswitch';
import { InputText } from 'primereact/inputtext';
import { COMPARATORS, COMPARATOR_LABELS, MAX_CONDITIONS, MAX_QUERIES, MODELS } from '@ecom/storefront-blocks';
import { Field, cx } from '../../components/ui.jsx';

const MODEL_OPTIONS = Object.entries(MODELS).map(([value, m]) => ({ value, label: m.label }));
const emptyGroup = () => ({ type: 'group', op: 'and', not: false, items: [] });
const fieldOptions = (model, pred) => Object.entries(MODELS[model].fields).filter(([, f]) => pred(f)).map(([value, f]) => ({ value, label: f.label }));
const countConds = (g) => g.items.reduce((n, i) => n + (i.type === 'group' ? countConds(i) : 1), 0);

// Origen del valor: literal escrito por el comerciante o una referencia que se resuelve al mostrar la página.
const SOURCES = [
  { value: 'literal', label: 'Valor fijo' },
  { value: 'prop', label: 'Campo del bloque' },
  { value: 'url', label: 'Parámetro de la URL (?x=)' },
  { value: 'parent', label: 'Fila de la consulta padre' },
];
const sourceOf = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? ['prop', 'url', 'parent'].find((k) => k in v) ?? 'literal' : 'literal');

function ValueInput({ type, cmp, value, onChange, hasParent, fieldKeys }) {
  const source = sourceOf(Array.isArray(value) ? value[0] : value);
  if (cmp === 'isNull' || cmp === 'notNull') return null;
  const setSource = (s) => onChange(s === 'literal' ? (cmp === 'between' ? ['', ''] : cmp === 'in' ? '' : type === 'boolean' ? true : '') : { [s]: '' });
  const options = SOURCES.filter((s) => s.value !== 'parent' || hasParent).filter((s) => !(cmp === 'between' || cmp === 'in') || s.value === 'literal');
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <Dropdown className="w-44" value={source} options={options} optionLabel="label" optionValue="value" onChange={(e) => setSource(e.value)} />
      {source === 'prop' ? (
        <Dropdown className="min-w-32 flex-1" value={value?.prop ?? null} options={fieldKeys.map((k) => ({ value: k, label: k }))} optionLabel="label" optionValue="value" placeholder="Campo" editable onChange={(e) => onChange({ prop: e.value })} />
      ) : source === 'url' ? (
        <InputText className="min-w-32 flex-1" value={value?.url ?? ''} placeholder="categoria" onChange={(e) => onChange({ url: e.target.value })} />
      ) : source === 'parent' ? (
        <InputText className="min-w-32 flex-1" value={value?.parent ?? ''} placeholder="campo del padre (p. ej. id)" onChange={(e) => onChange({ parent: e.target.value })} />
      ) : cmp === 'between' ? (
        <>
          <InputText className="w-28" value={value?.[0] ?? ''} onChange={(e) => onChange([e.target.value, value?.[1] ?? ''])} />
          <span className="text-xs text-muted">y</span>
          <InputText className="w-28" value={value?.[1] ?? ''} onChange={(e) => onChange([value?.[0] ?? '', e.target.value])} />
        </>
      ) : type === 'boolean' ? (
        <InputSwitch checked={value === true} onChange={(e) => onChange(e.value)} />
      ) : (
        <InputText className="min-w-32 flex-1" type={type === 'date' ? 'date' : 'text'} value={Array.isArray(value) ? value.join(', ') : value ?? ''} placeholder={cmp === 'in' ? 'a, b, c' : ''} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

function Condition({ model, cond, onChange, onRemove, hasParent, fieldKeys }) {
  const type = MODELS[model].fields[cond.field]?.type ?? 'string';
  const cmps = (COMPARATORS[type] ?? []).map((c) => ({ value: c, label: COMPARATOR_LABELS[c] }));
  const setField = (field) => {
    const t = MODELS[model].fields[field].type;
    onChange({ ...cond, field, cmp: COMPARATORS[t][0], value: t === 'boolean' ? true : '' });
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-card p-2">
      <Dropdown className="w-44" value={cond.field} options={fieldOptions(model, (f) => f.filter)} optionLabel="label" optionValue="value" onChange={(e) => setField(e.value)} />
      <Dropdown className="w-44" value={cond.cmp} options={cmps} optionLabel="label" optionValue="value" onChange={(e) => onChange({ ...cond, cmp: e.value, value: e.value === 'between' ? ['', ''] : '' })} />
      <ValueInput type={type} cmp={cond.cmp} value={cond.value} onChange={(value) => onChange({ ...cond, value })} hasParent={hasParent} fieldKeys={fieldKeys} />
      <Button type="button" text severity="danger" size="small" icon="pi pi-times" aria-label="Quitar condición" onClick={onRemove} />
    </div>
  );
}

function Group({ model, group, onChange, onRemove, depth, hasParent, fieldKeys, total }) {
  const set = (i, item) => onChange({ ...group, items: group.items.map((x, idx) => (idx === i ? item : x)) });
  const remove = (i) => onChange({ ...group, items: group.items.filter((_, idx) => idx !== i) });
  const firstField = fieldOptions(model, (f) => f.filter)[0]?.value;
  const addCond = () => onChange({ ...group, items: [...group.items, { type: 'cond', field: firstField, cmp: COMPARATORS[MODELS[model].fields[firstField].type][0], value: '' }] });
  return (
    <div className={cx('space-y-2 rounded-xl border p-3', depth === 0 ? 'border-line bg-canvas' : 'border-principal/40 bg-principal/5')}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">{depth === 0 ? 'Mostrar filas que cumplan' : 'Grupo:'}</span>
        <Dropdown className="w-36" value={group.op} options={[{ value: 'and', label: 'TODAS (Y)' }, { value: 'or', label: 'ALGUNA (O)' }]} optionLabel="label" optionValue="value" onChange={(e) => onChange({ ...group, op: e.value })} />
        <label className="flex items-center gap-1.5 text-xs text-muted"><InputSwitch checked={group.not} onChange={(e) => onChange({ ...group, not: e.value })} /> NO (invertir)</label>
        {onRemove ? <Button type="button" text severity="danger" size="small" icon="pi pi-trash" label="Quitar grupo" className="ml-auto" onClick={onRemove} /> : null}
      </div>
      {group.items.length === 0 ? <p className="text-xs text-muted">Sin condiciones: se muestran todas las filas.</p> : null}
      {group.items.map((item, i) => (item.type === 'group'
        ? <Group key={i} model={model} group={item} depth={depth + 1} hasParent={hasParent} fieldKeys={fieldKeys} total={total} onChange={(g) => set(i, g)} onRemove={() => remove(i)} />
        : <Condition key={i} model={model} cond={item} hasParent={hasParent} fieldKeys={fieldKeys} onChange={(c) => set(i, c)} onRemove={() => remove(i)} />))}
      <div className="flex gap-2">
        <Button type="button" outlined size="small" icon="pi pi-plus" label="Condición" disabled={total >= MAX_CONDITIONS} onClick={addCond} />
        <Button type="button" outlined size="small" icon="pi pi-sitemap" label="Grupo anidado" disabled={depth >= 3 || total >= MAX_CONDITIONS} onClick={() => onChange({ ...group, items: [...group.items, emptyGroup()] })} />
      </div>
    </div>
  );
}

function SortEditor({ model, sort, onChange }) {
  const opts = fieldOptions(model, (f) => f.sort);
  return (
    <div className="space-y-2">
      {sort.map((s, i) => (
        <div key={i} className="flex items-center gap-2">
          <Dropdown className="w-52" value={s.field} options={opts} optionLabel="label" optionValue="value" onChange={(e) => onChange(sort.map((x, idx) => (idx === i ? { ...x, field: e.value } : x)))} />
          <Dropdown className="w-36" value={s.dir} options={[{ value: 'asc', label: 'Ascendente' }, { value: 'desc', label: 'Descendente' }]} optionLabel="label" optionValue="value" onChange={(e) => onChange(sort.map((x, idx) => (idx === i ? { ...x, dir: e.value } : x)))} />
          <Button type="button" text severity="danger" size="small" icon="pi pi-times" aria-label="Quitar orden" onClick={() => onChange(sort.filter((_, idx) => idx !== i))} />
        </div>
      ))}
      {sort.length < 3 ? <Button type="button" outlined size="small" icon="pi pi-plus" label="Ordenar por…" onClick={() => onChange([...sort, { field: opts[0].value, dir: 'asc' }])} /> : null}
    </div>
  );
}

function QueryCard({ query, index, all, fieldKeys, onChange, onRemove }) {
  const parents = all.slice(0, index).filter((q) => !q.parent).map((q) => ({ value: q.id, label: `${q.id} (${MODELS[q.model]?.label})` }));
  const total = countConds(query.filter);
  return (
    <div className="space-y-4 rounded-2xl border border-line bg-card p-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Nombre en la plantilla" className="w-44"><InputText value={query.id} onChange={(e) => onChange({ ...query, id: e.target.value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 24) })} /></Field>
        <Field label="Datos" className="w-48">
          <Dropdown value={query.model} options={MODEL_OPTIONS} optionLabel="label" optionValue="value" onChange={(e) => onChange({ ...query, model: e.value, filter: emptyGroup(), sort: MODELS[e.value].defaultSort })} />
        </Field>
        <Field label="Máximo de filas" className="w-32"><InputNumber inputClassName="w-full" value={query.limit} min={1} max={60} onValueChange={(e) => onChange({ ...query, limit: e.value ?? 12 })} /></Field>
        {parents.length ? (
          <Field label="Repetir por cada fila de…" className="w-56">
            <Dropdown value={query.parent?.query ?? null} options={parents} optionLabel="label" optionValue="value" showClear placeholder="(ninguna)" onChange={(e) => onChange({ ...query, parent: e.value ? { query: e.value } : undefined })} />
          </Field>
        ) : null}
        <Button type="button" text severity="danger" icon="pi pi-trash" label="Quitar consulta" className="ml-auto" onClick={onRemove} />
      </div>
      <p className="text-xs text-muted">{MODELS[query.model]?.description}</p>
      <div>
        <p className="mb-1.5 text-sm font-semibold text-ink">Filtros</p>
        <Group model={query.model} group={query.filter} depth={0} total={total} hasParent={Boolean(query.parent)} fieldKeys={fieldKeys} onChange={(filter) => onChange({ ...query, filter })} />
      </div>
      <div>
        <p className="mb-1.5 text-sm font-semibold text-ink">Orden</p>
        <SortEditor model={query.model} sort={query.sort ?? []} onChange={(sort) => onChange({ ...query, sort })} />
      </div>
      <div className="rounded-xl bg-ink/5 p-3 text-xs text-muted">
        <p className="mb-1 font-semibold text-ink">Úsalo en el diseño así:</p>
        <code className="block whitespace-pre-wrap">{`{{#each ${query.id || 'consulta'}}} … {{this.${Object.keys(MODELS[query.model].fields)[0]}}} … {{/each}}`}</code>
        <p className="mt-2">Campos: {Object.entries(MODELS[query.model].fields).map(([k]) => k).join(', ')}</p>
        {query.parent ? <p className="mt-1">Esta consulta cuelga de cada fila de «{query.parent.query}»: úsala dentro de su {'{{#each}}'}.</p> : null}
      </div>
    </div>
  );
}

export default function QueryBuilder({ queries, onChange, fieldKeys = [] }) {
  const set = (i, q) => onChange(queries.map((x, idx) => (idx === i ? q : x)));
  const add = () => {
    let n = queries.length + 1;
    while (queries.some((q) => q.id === `datos${n}`)) n += 1;
    onChange([...queries, { id: `datos${n}`, model: 'products', limit: 8, sort: MODELS.products.defaultSort, filter: emptyGroup() }]);
  };
  return (
    <div className="space-y-4">
      {queries.length === 0 ? <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">Este bloque aún no consulta datos. Agrega una consulta para mostrar productos, categorías, sedes, métodos de pago…</p> : null}
      {queries.map((q, i) => (
        <QueryCard key={i} query={q} index={i} all={queries} fieldKeys={fieldKeys} onChange={(nq) => set(i, nq)} onRemove={() => onChange(queries.filter((_, idx) => idx !== i).map((x) => (x.parent?.query === q.id ? { ...x, parent: undefined } : x)))} />
      ))}
      <Button type="button" outlined icon="pi pi-plus" label="Agregar consulta" disabled={queries.length >= MAX_QUERIES} onClick={add} />
    </div>
  );
}
