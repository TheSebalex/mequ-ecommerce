// Resolver de Craft.js: cada bloque de la tienda envuelto para ser arrastrable/seleccionable en el editor.
// Los bloques son los MISMOS componentes que pinta la tienda pública (paquete @ecom/storefront-blocks), así lo
// que se ve en el editor es lo que se publica.
import { useEffect, useMemo, useState } from 'react';
import { useNode } from '@craftjs/core';
import { BLOCKS, BlockView, CssScope, StoreProvider, defaultPropsOf, useStore } from '@ecom/storefront-blocks';
import { cx } from '../components/ui.jsx';
import { api } from '../lib/api.js';

/** Consultas del bloque (propio o personalizado) con datos reales: el editor las pide a la API con la definición vigente. */
function useBlockResults(name, props) {
  const { customBlocks } = useStore();
  const entry = name === 'Custom' ? customBlocks?.[props.block] : customBlocks?.[name]?.kind === 'override' ? customBlocks[name] : null;
  const queries = entry?.def?.queries ?? [];
  const key = JSON.stringify([queries, name === 'Custom' ? props.values : props]);
  const [results, setResults] = useState({});
  useEffect(() => {
    if (!queries.length) { setResults({}); return undefined; }
    let alive = true;
    const t = setTimeout(() => {
      api.post('/storefront/blocks/run', { definition: { queries, html: '', fields: [] }, kind: name === 'Custom' ? 'custom' : 'override', values: name === 'Custom' ? props.values : props })
        .then((r) => alive && setResults(r.results), () => alive && setResults({}));
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return results;
}

const makeEditable = (name) => {
  const meta = BLOCKS[name];

  function Editable({ children, ...props }) {
    const {
      id,
      connectors: { connect, drag },
      selected,
      hovered,
    } = useNode((node) => ({ selected: node.events.selected, hovered: node.events.hovered }));
    const parent = useStore();
    const results = useBlockResults(name, props);
    const ctx = useMemo(() => ({ ...parent, blockData: { ...parent.blockData, [id]: results } }), [parent, id, results]);
    return (
      <div
        ref={(el) => el && connect(drag(el))}
        data-block={name}
        className={cx('relative', selected && 'outline outline-2 -outline-offset-2 outline-principal', hovered && !selected && 'outline outline-1 -outline-offset-1 outline-principal/60')}
      >
        {selected && !meta.root ? <span className="pointer-events-none absolute left-0 top-0 z-20 rounded-br-lg bg-principal px-2 py-0.5 text-[11px] font-semibold text-white">{meta.label}</span> : null}
        <StoreProvider value={ctx}>
          <CssScope nodeId={id} css={props.customCss}>
            <BlockView name={name} nodeId={id} props={props}>{children}</BlockView>
          </CssScope>
        </StoreProvider>
      </div>
    );
  }
  Editable.craft = { displayName: meta.label, props: defaultPropsOf(name), isCanvas: Boolean(meta.canvas) };
  Editable.displayName = name;
  return Editable;
};

export const resolver = Object.fromEntries(Object.keys(BLOCKS).map((name) => [name, makeEditable(name)]));
