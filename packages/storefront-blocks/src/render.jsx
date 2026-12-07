// Renderizador SSR del árbol serializado de Craft.js. No usa Craft: recorre el JSON y pinta los mismos
// componentes que el editor, así la tienda pública no carga el editor ni depende de su runtime.
import React from 'react';
import * as Blocks from './blocks.jsx';
import { useStore } from './context.js';
import { defaultPropsOf } from './meta.js';

export const REGISTRY = {
  Page: Blocks.Page,
  Section: Blocks.Section,
  Columns: Blocks.Columns,
  Navbar: Blocks.Navbar,
  Hero: Blocks.Hero,
  Features: Blocks.Features,
  CategoryList: Blocks.CategoryList,
  ProductGrid: Blocks.ProductGrid,
  Banner: Blocks.Banner,
  RateBadge: Blocks.RateBadge,
  RichText: Blocks.RichText,
  Image: Blocks.Image,
  Faq: Blocks.Faq,
  WhatsAppCta: Blocks.WhatsAppCta,
  PaymentInfo: Blocks.PaymentInfo,
  Map: Blocks.Map,
  Footer: Blocks.Footer,
  CustomCode: Blocks.CustomCode,
  Custom: Blocks.Custom,
};

/** Pinta un bloque; si el comercio personalizó su presentación (override activo) usa su plantilla. */
export const BlockView = ({ name, nodeId, props, children }) => {
  const { customBlocks } = useStore();
  const Comp = REGISTRY[name];
  const o = Object.prototype.hasOwnProperty.call(customBlocks ?? {}, name) ? customBlocks[name] : null;
  if (o?.kind === 'override') return <Blocks.TemplateBlock nodeId={nodeId} def={o.def} props={{ ...defaultPropsOf(name), ...props }} />;
  return Comp ? <Comp nodeId={nodeId} {...props}>{children}</Comp> : null;
};

const renderNode = (tree, id, registry) => {
  const n = tree[id];
  if (!n) return null;
  const name = n.type?.resolvedName;
  if (!registry[name]) return null;
  const children = (n.nodes ?? []).map((cid) => renderNode(tree, cid, registry));
  return (
    <Blocks.CssScope key={id} nodeId={id} css={n.props.customCss}>
      <BlockView name={name} nodeId={id} props={n.props}>
        {children.length ? children : undefined}
      </BlockView>
    </Blocks.CssScope>
  );
};

/** Pinta una página (árbol ya saneado por la API). Debe estar dentro de <StoreProvider>. */
export const RenderTree = ({ tree, registry = REGISTRY }) => (tree?.ROOT ? renderNode(tree, 'ROOT', registry) : null);

/** Ids y propiedades de los bloques que necesitan datos del servidor (para prefetch en getServerSideProps). */
export const dataNeeds = (tree) => {
  const needs = [];
  for (const [id, n] of Object.entries(tree ?? {})) {
    const t = n?.type?.resolvedName;
    if (t === 'ProductGrid') needs.push({ id, type: t, props: n.props });
    if (t === 'Custom') needs.push({ id, type: t, props: n.props });
  }
  return needs;
};
