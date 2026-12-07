import { useRef, useState } from 'react';
import { Button } from 'primereact/button';
import { Column } from 'primereact/column';
import { DataTable } from 'primereact/datatable';
import { Dialog } from 'primereact/dialog';
import { Dropdown } from 'primereact/dropdown';
import { InputNumber } from 'primereact/inputnumber';
import { InputSwitch } from 'primereact/inputswitch';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { Card, ErrorNote, Field, PageHeader, Pill, money, useAsync, useDebounced, useForm } from '../components/ui.jsx';
import { api, errorMessage } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../lib/toast.jsx';

const EMPTY = { name: '', price: null, sku: '', barcode: '', description: '', taxCode: 'G', categoryId: null, trackInventory: true, stock: 0, status: 'active', mediaId: null, imageUrl: null };

function ProductDialog({ product, categories, onClose, onSaved }) {
  const toast = useToast();
  const [f, set, setF] = useForm(product ? { ...EMPTY, ...product, price: product.price, stock: 0 } : EMPTY);
  const [busy, setBusy] = useState(false);
  const file = useRef(null);
  const editing = Boolean(product?.id);

  const upload = async (e) => {
    const picked = e.target.files?.[0];
    if (!picked) return;
    try {
      const res = await api.upload('/catalog/media', picked, { alt: f.name });
      setF((c) => ({ ...c, mediaId: res.id, imageUrl: res.url }));
    } catch (error) {
      toast.fail(error, 'No se pudo subir la imagen');
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { name: f.name, price: f.price, sku: f.sku || null, barcode: f.barcode || null, description: f.description || null, taxCode: f.taxCode, categoryId: f.categoryId, trackInventory: f.trackInventory, status: f.status, mediaId: f.mediaId };
      if (editing) await api.put(`/catalog/products/${product.id}`, body);
      else await api.post('/catalog/products', { ...body, stock: f.stock });
      toast.ok(editing ? 'Producto actualizado' : 'Producto creado');
      onSaved();
    } catch (error) {
      toast.fail(error, 'No se pudo guardar el producto');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog visible header={editing ? 'Editar producto' : 'Nuevo producto'} style={{ width: 'min(680px, 96vw)' }} onHide={onClose} modal>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={save}>
        <Field className="sm:col-span-2" label="Nombre"><InputText className="w-full" value={f.name} onChange={set('name')} required autoFocus /></Field>
        <Field label="Precio (USD)"><InputNumber className="w-full" inputClassName="w-full" value={f.price} onValueChange={(e) => set('price')(e.value)} mode="decimal" minFractionDigits={2} maxFractionDigits={2} min={0} required /></Field>
        <Field label="IVA"><Dropdown className="w-full" value={f.taxCode} options={[{ l: 'General 16%', v: 'G' }, { l: 'Reducida 8%', v: 'R' }, { l: 'Adicional 31%', v: 'A' }, { l: 'Exento', v: 'E' }]} optionLabel="l" optionValue="v" onChange={set('taxCode')} /></Field>
        <Field label="SKU"><InputText className="w-full" value={f.sku ?? ''} onChange={set('sku')} /></Field>
        <Field label="Código de barras"><InputText className="w-full" value={f.barcode ?? ''} onChange={set('barcode')} /></Field>
        <Field label="Categoría"><Dropdown className="w-full" value={f.categoryId} options={categories} optionLabel="name" optionValue="id" onChange={set('categoryId')} showClear placeholder="Sin categoría" /></Field>
        <Field label="Estado"><Dropdown className="w-full" value={f.status} options={[{ l: 'Activo', v: 'active' }, { l: 'Borrador', v: 'draft' }, { l: 'Archivado', v: 'archived' }]} optionLabel="l" optionValue="v" onChange={set('status')} /></Field>
        <label className="flex items-center gap-3 rounded-xl border border-line p-3 text-sm"><InputSwitch checked={f.trackInventory} onChange={(e) => set('trackInventory')(e.value)} /> Controlar inventario</label>
        {!editing && f.trackInventory ? <Field label="Existencia inicial"><InputNumber className="w-full" inputClassName="w-full" value={f.stock} onValueChange={(e) => set('stock')(e.value)} min={0} /></Field> : <div />}
        <Field className="sm:col-span-2" label="Descripción"><InputTextarea className="w-full" rows={3} value={f.description ?? ''} onChange={set('description')} /></Field>
        <div className="flex items-center gap-4 sm:col-span-2">
          <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border border-line bg-canvas">{f.imageUrl ? <img src={f.imageUrl} alt="" className="h-full w-full object-cover" /> : <span className="pi pi-image text-2xl text-muted" />}</div>
          <div>
            <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={upload} />
            <Button type="button" outlined size="small" icon="pi pi-upload" label={f.imageUrl ? 'Cambiar foto' : 'Subir foto'} onClick={() => file.current?.click()} />
            <p className="mt-1 text-xs text-muted">JPG, PNG o WebP · máx. 8 MB.</p>
          </div>
        </div>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" text severity="secondary" label="Cancelar" onClick={onClose} />
          <Button type="submit" label="Guardar" loading={busy} />
        </div>
      </form>
    </Dialog>
  );
}

export default function Products() {
  const { can } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [page, setPage] = useState({ first: 0, rows: 20 });
  const [dialog, setDialog] = useState(null);
  const dq = useDebounced(q);
  const list = useAsync(() => api.get(`/catalog/products?q=${encodeURIComponent(dq)}&limit=${page.rows}&offset=${page.first}`), [dq, page.first, page.rows]);
  const cats = useAsync(() => api.get('/catalog/categories'), []);

  const archive = async (p) => {
    try {
      await api.del(`/catalog/products/${p.id}`);
      toast.ok('Producto archivado');
      list.reload();
    } catch (error) {
      toast.fail(error);
    }
  };

  const addCategory = async () => {
    const name = window.prompt('Nombre de la categoría');
    if (!name) return;
    try {
      await api.post('/catalog/categories', { name });
      cats.reload();
    } catch (error) {
      toast.fail(error, errorMessage(error));
    }
  };

  return (
    <div data-tour-page="products">
      <PageHeader
        title="Productos"
        subtitle="Precios en dólares; la tienda y el punto de venta los convierten a bolívares con la tasa del día."
        actions={can('catalog.write') ? <><Button outlined size="small" icon="pi pi-tag" label="Nueva categoría" onClick={addCategory} /><Button size="small" icon="pi pi-plus" label="Nuevo producto" onClick={() => setDialog({})} /></> : null}
      />
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <span className="p-input-icon-left w-full sm:w-80"><i className="pi pi-search" /><InputText className="w-full" placeholder="Buscar por nombre, SKU o código de barras" value={q} onChange={(e) => { setQ(e.target.value); setPage((p) => ({ ...p, first: 0 })); }} /></span>
          <span className="text-sm text-muted">{list.data?.total ?? 0} productos</span>
        </div>
        <ErrorNote error={list.error} onRetry={list.reload} />
        <DataTable value={list.data?.items ?? []} loading={list.loading} lazy paginator first={page.first} rows={page.rows} totalRecords={list.data?.total ?? 0} onPage={(e) => setPage({ first: e.first, rows: e.rows })} rowsPerPageOptions={[20, 50, 100]} emptyMessage="Aún no hay productos. Crea el primero." dataKey="id" responsiveLayout="scroll">
          <Column header="" style={{ width: 64 }} body={(p) => <div className="h-10 w-10 overflow-hidden rounded-lg bg-canvas">{p.imageUrl ? <img src={p.imageUrl} alt="" className="h-full w-full object-cover" /> : null}</div>} />
          <Column header="Producto" body={(p) => <div><p className="font-medium text-ink">{p.name}</p><p className="text-xs text-muted">{p.sku || 'sin SKU'}{p.categoryName ? ` · ${p.categoryName}` : ''}</p></div>} />
          <Column header="Precio" body={(p) => <div><p>{money(p.price)}</p></div>} />
          <Column header="IVA" body={(p) => (p.taxCode === 'E' ? 'Exento' : `${p.taxRate}%`)} />
          <Column header="Existencia" body={(p) => (p.trackInventory ? <Pill tone={p.available <= 0 ? 'bad' : p.available < 5 ? 'warn' : 'ok'}>{p.available}</Pill> : <span className="text-muted">—</span>)} />
          <Column header="Estado" body={(p) => <Pill tone={p.status === 'active' ? 'ok' : 'mute'}>{{ active: 'Activo', draft: 'Borrador', archived: 'Archivado' }[p.status]}</Pill>} />
          {can('catalog.write') ? <Column header="" style={{ width: 110 }} body={(p) => <div className="flex gap-1"><Button text rounded icon="pi pi-pencil" aria-label="Editar" onClick={() => setDialog(p)} /><Button text rounded severity="danger" icon="pi pi-trash" aria-label="Archivar" onClick={() => archive(p)} /></div>} /> : null}
        </DataTable>
      </Card>
      {dialog ? <ProductDialog product={dialog.id ? dialog : null} categories={cats.data?.items ?? []} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); list.reload(); }} /> : null}
    </div>
  );
}
