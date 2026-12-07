import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VISUAL, VISUAL_STARTERS, blankVisual, compileVisual, inlineText, sanitizeVisual, visualVariables } from '../src/visual.js';
import { sanitizeBlockDef, renderBlockHtml } from '../src/blockdef.js';
import { DEFAULT_TEMPLATES } from '../src/defaultTemplates.js';
import { BLOCKS } from '../src/meta.js';
import { parseTemplate } from '../src/templating.js';
import { sanitizeHtml } from '../src/sanitize.js';

const leaf = (type, props = {}) => ({ type, props });
const wrap = (type, props, children) => ({ type, props, children });

test('visual: el texto se escapa y solo se conservan las variables {{campo}}', () => {
  assert.equal(inlineText('Hola <b>"x"</b> & {{nombre}}'), 'Hola &lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; {{nombre}}');
  // Las etiquetas de control no pasan: serían una forma de romper el árbol de la plantilla.
  const bad = inlineText('{{#each a}}x{{/each}} {{else}}');
  assert.ok(!/\{\{/.test(bad), bad);
  assert.ok(parseTemplate(bad).ok);
});

test('visual: tipos desconocidos, props inválidas y exceso de elementos se limpian', () => {
  const { visual, errors } = sanitizeVisual({ nodes: [
    leaf('script', { text: 'x' }),
    leaf('heading', { text: '<img onerror=x>', level: 'h9', size: 'gigante', extra: 1 }),
    leaf('constructor'),
    wrap('columns', { cols: 99, gap: 'md' }, [leaf('text', { text: 'a' })]),
    leaf('spacer', { size: 'md' }),
  ] });
  assert.deepEqual(visual.nodes.map((n) => n.type), ['heading', 'columns', 'spacer']);
  assert.equal(visual.nodes[0].props.level, 'h2');
  assert.equal(visual.nodes[0].props.size, 'lg');
  assert.ok(!('extra' in visual.nodes[0].props));
  assert.equal(visual.nodes[1].props.cols, 4);
  assert.equal(errors.length, 2);

  const many = { nodes: Array.from({ length: 200 }, () => leaf('spacer')) };
  const out = sanitizeVisual(many);
  assert.equal(out.visual.nodes.length, 80);
  assert.ok(out.errors.length >= 1);
});

test('visual: solo los contenedores tienen hijos y la profundidad tiene tope', () => {
  const { visual } = sanitizeVisual({ nodes: [{ type: 'heading', props: {}, children: [leaf('text')] }] });
  assert.equal(visual.nodes[0].children, undefined);
  let deep = leaf('text');
  for (let i = 0; i < 10; i += 1) deep = wrap('card', {}, [deep]);
  const s = sanitizeVisual({ nodes: [deep] });
  assert.ok(s.errors.some((e) => /niveles/.test(e)));
});

test('visual: rutas y condiciones inválidas vuelven al valor de partida', () => {
  const { visual } = sanitizeVisual({ nodes: [
    wrap('repeat', { source: 'a;b', columns: 3 }, []),
    wrap('when', { cond: '<x>', negate: 1 }, []),
    wrap('repeat', { source: 'store.social' }, []),
  ] });
  assert.equal(visual.nodes[0].props.source, '');
  assert.equal(visual.nodes[1].props.cond, '');
  assert.equal(visual.nodes[1].props.negate, true);
  assert.equal(visual.nodes[2].props.source, 'store.social');
});

test('visual: compila a una plantilla válida que se renderiza con datos y pasa el saneador', () => {
  const { visual } = sanitizeVisual({ nodes: [wrap('section', {}, [
    leaf('heading', { text: '{{titulo}} <script>alert(1)</script>' }),
    wrap('when', { cond: 'subtitulo' }, [leaf('text', { text: '{{subtitulo}}' })]),
    wrap('repeat', { source: 'productos', columns: 2 }, [wrap('card', { href: '{{url}}' }, [leaf('text', { text: '{{name}} {{money price}}' })])]),
    leaf('button', { label: 'Ir', href: 'javascript:alert(1)' }),
    leaf('image', { src: '{{foto}}' }),
  ])] });
  const html = compileVisual(visual);
  assert.ok(parseTemplate(html).ok, html);
  const { def, valid } = sanitizeBlockDef({ visual, fields: [] });
  assert.ok(valid);
  const out = renderBlockHtml(def, {
    props: { titulo: 'Hola', subtitulo: 'Sub', foto: '' },
    results: { productos: [{ name: 'A', price: 2, url: '/producto/a' }, { name: 'B', price: 3, url: '/producto/b' }] },
    store: { currency: 'USD', rates: { USD: 40 } },
  });
  assert.equal(out.error, null);
  assert.ok(out.html.includes('Hola &lt;script&gt;'), out.html);
  assert.ok(!/<script|javascript:/i.test(out.html), out.html);
  assert.ok(out.html.includes('Sub'));
  assert.ok(out.html.includes('href="/producto/a"') && out.html.includes('href="/producto/b"'));
  assert.ok(out.html.includes('>Imagen<'), 'sin foto muestra el marcador');
  assert.equal(sanitizeHtml(out.html).html.length > 50, true);
});

test('visual: sanitizeBlockDef ignora el html enviado y lo recompila desde el árbol', () => {
  const { def } = sanitizeBlockDef({ html: '<script>alert(1)</script><div onclick="x">{{#each a}}</div>', visual: blankVisual(), fields: [] });
  assert.ok(!/script|onclick|#each/.test(def.html), def.html);
  assert.equal(def.html, compileVisual(def.visual));
  // Sin árbol visual todo sigue como antes (código a mano).
  const plain = sanitizeBlockDef({ html: '<p>{{t}}</p>', fields: [] });
  assert.equal(plain.def.visual, undefined);
  assert.equal(plain.def.html, '<p>{{t}}</p>');
});

test('visual: una plantilla excesiva se rechaza en vez de truncarse', () => {
  const { visual } = sanitizeVisual({ nodes: Array.from({ length: 80 }, () => leaf('text', { text: 'x'.repeat(400) })) });
  const { valid, errors } = sanitizeBlockDef({ visual });
  assert.equal(valid, false);
  assert.ok(errors.some((e) => /supera/.test(e)));
});

test('visual: variables para el diseñador (campos propios y consultas)', () => {
  const custom = visualVariables({ kind: 'custom', fields: [{ key: 'titulo', label: 'Título' }], queries: [{ id: 'ofertas', model: 'products' }, { id: 'x', model: 'nope' }] });
  assert.deepEqual(custom.scalars.map((v) => v.path), ['titulo']);
  const ofertas = custom.lists.find((l) => l.path === 'ofertas');
  assert.ok(ofertas.itemVars.some((v) => v.path === 'price'));
  assert.ok(!custom.lists.some((l) => l.path === 'x'));
  const override = visualVariables({ kind: 'override', blockName: 'Features' });
  assert.ok(override.lists.find((l) => l.path === 'items').itemVars.some((v) => v.path === 'icon'));
});

test('visual: toda propiedad de cada elemento tiene valor de partida válido', () => {
  for (const [type, spec] of Object.entries(VISUAL)) {
    const { visual } = sanitizeVisual({ nodes: [{ type, props: {}, children: [] }] });
    assert.deepEqual(visual.nodes[0].props, spec.defaults, type);
    for (const f of spec.fields) assert.ok(f.key in spec.defaults, `${type}.${f.key}`);
  }
});

test('visual: los puntos de partida compilan, renderizan y respetan las variables del bloque predeterminado', () => {
  for (const [name, make] of Object.entries(VISUAL_STARTERS)) {
    const t = DEFAULT_TEMPLATES[name];
    assert.ok(t, name);
    const { visual, errors } = sanitizeVisual(make());
    assert.deepEqual(errors, [], name);
    const { def, valid, errors: e2 } = sanitizeBlockDef({ ...t, visual }, { kind: 'override' });
    assert.ok(valid, `${name}: ${e2}`);
    assert.deepEqual(def.queries.map((q) => q.id), t.queries.map((q) => q.id), `${name}: consultas intactas`);
    const results = Object.fromEntries(t.queries.map((q) => [q.id, [{ name: 'X', slug: 'x', price: 2, url: '/producto/x', imageUrl: '', icon: '★' }]]));
    const { html, error } = renderBlockHtml(def, { props: { ...BLOCKS[name].defaults }, results, store: { currency: 'USD', rates: { USD: 40 }, whatsapp: '58414' } });
    assert.equal(error, null, name);
    assert.ok(html.length > 50, `${name} vacío`);
    // No debe quedar ninguna variable sin resolver en el HTML publicado.
    assert.ok(!/\{\{/.test(html), `${name}: ${html.match(/.{0,30}\{\{.{0,30}/)}`);
  }
});

test('visual: las clases de Tailwind generadas pasan el filtro de clases del saneador', () => {
  for (const make of Object.values(VISUAL_STARTERS)) {
    const html = compileVisual(sanitizeVisual(make()).visual);
    const classes = [...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean);
    const clean = sanitizeHtml(html).html;
    for (const c of new Set(classes)) assert.ok(clean.includes(c), `clase descartada: ${c}`);
  }
});

test('visual: todo bloque predeterminado personalizable tiene punto de partida visual', async () => {
  const { OVERRIDABLE } = await import('../src/defaultTemplates.js');
  for (const name of OVERRIDABLE) assert.ok(VISUAL_STARTERS[name], `sin punto de partida visual: ${name}`);
});

test('visual: el pie de página visual conserva enlaces, contacto, redes y texto legal', () => {
  const { def } = sanitizeBlockDef({ ...DEFAULT_TEMPLATES.Footer, visual: VISUAL_STARTERS.Footer() }, { kind: 'override' });
  const { html, error } = renderBlockHtml(def, {
    props: { brand: 'Mi marca', tagline: 'Lema', links: [{ label: 'Inicio', href: '/' }, { label: 'Tienda', href: '/productos' }], showSocial: true, legal: '© 2026' },
    store: { whatsapp: '58414', phone: '0212', social: [{ name: 'instagram', url: 'https://instagram.com/x' }] },
  });
  assert.equal(error, null);
  for (const t of ['Mi marca', 'Lema', 'Inicio', 'Tienda', 'href="/productos"', 'WhatsApp: +58414', 'Tel: 0212', 'instagram', 'https://instagram.com/x', '© 2026']) assert.ok(html.includes(t), t);
  const off = renderBlockHtml(def, { props: { brand: 'M', links: [], showSocial: false, legal: '' }, store: { social: [{ name: 'instagram', url: 'https://i.com' }] } }).html;
  assert.ok(!/instagram|WhatsApp|Tel:/.test(off));
});
