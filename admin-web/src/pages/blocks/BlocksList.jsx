// Sección «Bloques» de la tienda: personalizar los bloques predeterminados y crear bloques propios.
import { Link } from 'react-router-dom';
import { Button } from 'primereact/button';
import { BLOCKS, CATEGORIES, OVERRIDABLE } from '@ecom/storefront-blocks';
import { Card, Empty, ErrorNote, PageHeader, Pill, useAsync } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';

export default function BlocksList() {
  const { data, error, reload } = useAsync(() => api.get('/storefront/blocks'), []);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const items = data?.items ?? [];
  const overrides = new Map(items.filter((b) => b.kind === 'override').map((b) => [b.key, b]));
  const mine = items.filter((b) => b.kind === 'custom');
  const defaults = Object.keys(BLOCKS).filter((n) => !BLOCKS[n].root && !BLOCKS[n].custom && n !== 'CustomCode');

  return (
    <div>
      <PageHeader
        title="Bloques"
        subtitle="Personaliza los bloques del editor de páginas o crea los tuyos con datos de tu tienda."
        actions={(
          <>
            <Link to="/tienda"><Button text icon="pi pi-arrow-left" label="Tienda" /></Link>
            <Link to="/tienda/bloques/nuevo"><Button icon="pi pi-plus" label="Crear bloque" /></Link>
          </>
        )}
      />

      <Card title="Mis bloques" subtitle="Aparecen en «Mis bloques» dentro del editor de páginas." className="mb-6">
        {mine.length === 0 ? (
          <Empty icon="pi-box" title="Aún no creaste bloques">
            Un bloque propio puede mostrar productos en oferta, categorías, sedes o métodos de pago, con filtros anidados. <Link className="font-semibold text-teal-ink underline" to="/tienda/bloques/nuevo">Crear el primero</Link>
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {mine.map((b) => (
              <li key={b.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{b.label} {b.isActive ? null : <Pill tone="mute">Desactivado</Pill>}</p>
                  <p className="truncate text-xs text-muted">{b.description || `${b.def.queries.length} consulta(s) · ${b.def.fields.length} campo(s)`}</p>
                </div>
                <Link to={`/tienda/bloques/${b.key}`}><Button size="small" outlined icon="pi pi-pencil" label="Editar" /></Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Bloques predeterminados" subtitle="Sus campos se editan en el editor de páginas. Aquí puedes cambiar su diseño y los datos que muestran.">
        {CATEGORIES.map((cat) => {
          const names = defaults.filter((n) => BLOCKS[n].category === cat);
          if (!names.length) return null;
          return (
            <div key={cat} className="mb-5 last:mb-0">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">{cat}</p>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {names.map((name) => {
                  const o = overrides.get(name);
                  const can = OVERRIDABLE.includes(name);
                  return (
                    <div key={name} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas p-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="text-lg">{BLOCKS[name].icon ?? '▫'}</span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink">{BLOCKS[name].label}</p>
                          {o ? <Pill tone={o.isActive ? 'ok' : 'mute'}>{o.isActive ? 'Personalizado' : 'Desactivado'}</Pill> : <span className="text-xs text-muted">{can ? 'Original' : 'Estructural'}</span>}
                        </div>
                      </div>
                      {can ? <Link to={`/tienda/bloques/predeterminado/${name}`}><Button size="small" outlined label={o ? 'Editar' : 'Personalizar'} /></Link> : null}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </Card>
    </div>
  );
}
