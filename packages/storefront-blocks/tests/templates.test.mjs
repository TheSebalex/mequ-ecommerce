import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOCKS } from '../src/meta.js';
import { TEMPLATES, TEMPLATE_KEYS, instantiateTemplate, suggestTemplate, templateCatalog } from '../src/templates.js';
import { buildTree, countBlocks, node, safeUrl, sanitizeTree, walk } from '../src/tree.js';
import { googleFontsHref, hexToTriplet, normalizeTheme, onColor, themeVars } from '../src/theme.js';

test('hay exactamente 4 plantillas básicas con claves únicas', () => {
  assert.equal(TEMPLATES.length, 4);
  assert.deepEqual([...TEMPLATE_KEYS].sort(), ['bodega', 'portafolio', 'sabor', 'vitrina']);
  assert.equal(new Set(TEMPLATE_KEYS).size, 4);
});

test('cada plantilla genera un árbol válido que sobrevive al sanitizado sin perder nada', () => {
  for (const t of TEMPLATES) {
    const inst = instantiateTemplate(t.key, 'Tienda Prueba');
    assert.ok(inst.pages.length >= 1, t.key);
    for (const page of inst.pages) {
      const { tree, errors } = sanitizeTree(page.tree);
      assert.deepEqual(errors, [], `${t.key}${page.route}`);
      assert.equal(Object.keys(tree).length, Object.keys(page.tree).length, `${t.key}: nodos conservados`);
      assert.deepEqual(tree.ROOT.nodes, page.tree.ROOT.nodes);
      assert.ok(countBlocks(tree, 'Navbar') === 1 && countBlocks(tree, 'Footer') === 1, `${t.key}: navbar y footer`);
    }
  }
});

test('el nombre del negocio se incrusta en la plantilla', () => {
  const inst = instantiateTemplate('sabor', 'Arepera Feliz');
  const titles = [];
  walk(inst.pages[0].tree, (n) => n.props.title && titles.push(n.props.title));
  assert.ok(titles.includes('Arepera Feliz'));
  assert.equal(instantiateTemplate('no-existe', 'x'), null);
});

test('modos: la de portafolio no vende, la de menú pide por WhatsApp, las otras venden', () => {
  const modes = Object.fromEntries(templateCatalog().map((t) => [t.key, t.mode]));
  assert.deepEqual(modes, { vitrina: 'ecommerce', bodega: 'ecommerce', sabor: 'catalog', portafolio: 'portfolio' });
});

test('suggestTemplate usa el tipo de negocio y cae en vitrina', () => {
  assert.equal(suggestTemplate('restaurant'), 'sabor');
  assert.equal(suggestTemplate('Farmacia'), 'bodega');
  assert.equal(suggestTemplate('algo-raro'), 'vitrina');
});

test('sanitizeTree descarta bloques desconocidos, esquemas peligrosos y exceso de tamaño', () => {
  const tree = buildTree([node('Hero', { ctaHref: 'javascript:alert(1)', imageUrl: 'data:text/html,x', title: 'ok' })]);
  tree.n1.props.onClick = 'evil()';
  tree.evil = { type: { resolvedName: 'Script' }, props: {}, nodes: [], parent: 'ROOT' };
  tree.ROOT.nodes.push('evil', 'fantasma');
  const { tree: clean, errors } = sanitizeTree(tree);
  assert.equal(clean.n1.props.ctaHref, '');
  assert.equal(clean.n1.props.imageUrl, '');
  assert.equal(clean.n1.props.title, 'ok');
  assert.equal('onClick' in clean.n1.props, false);
  assert.equal(clean.evil, undefined);
  assert.deepEqual(clean.ROOT.nodes, ['n1']);
  assert.ok(errors.length >= 2);

  assert.equal(sanitizeTree('no es json').errors[0], 'JSON inválido');
  assert.equal(sanitizeTree({ ROOT: { type: { resolvedName: 'Hero' } } }).errors.length, 1);
});

test('sanitizeTree: solo los contenedores aceptan hijos y las listas se limpian por campo', () => {
  const tree = buildTree([node('Hero'), node('Faq', { items: [{ q: 'a', a: 'b', extra: 'x' }] })]);
  tree.n1.nodes = ['n2'];
  tree.n2.props.items = Array.from({ length: 200 }, () => ({ q: 'q', a: 'a', url: 'x' }));
  const { tree: clean } = sanitizeTree(tree);
  assert.deepEqual(clean.n1.nodes, []);
  assert.equal(clean.n2.props.items.length, 60);
  assert.deepEqual(Object.keys(clean.n2.props.items[0]).sort(), ['a', 'q']);
});

test('safeUrl', () => {
  assert.equal(safeUrl('/productos'), '/productos');
  assert.equal(safeUrl('//evil.com'), '');
  assert.equal(safeUrl('https://wa.me/584141234567'), 'https://wa.me/584141234567');
  assert.equal(safeUrl('JaVaScRiPt:alert(1)'), '');
  assert.equal(safeUrl('#contacto'), '#contacto');
  assert.equal(safeUrl('tel:+584141234567'), 'tel:+584141234567');
});

test('tema: variables CSS, contraste y valores inválidos', () => {
  assert.equal(hexToTriplet('#1ebaa2'), '30 186 162');
  assert.equal(hexToTriplet('rojo', '1 2 3'), '1 2 3');
  assert.equal(onColor('#ffffff'), '23 33 31');
  assert.equal(onColor('#111111'), '255 255 255');
  const t = normalizeTheme({ primary: 'no-es-color', radius: 'enorme', font: 'Comic Sans', accent: 'ff0000' });
  assert.equal(t.primary, '#1ebaa2');
  assert.equal(t.radius, 'lg');
  assert.equal(t.font, 'Poppins');
  assert.equal(t.accent, '#ff0000');
  assert.match(themeVars({})['--sf-primary'] ?? '', /\d+ \d+ \d+/);
  assert.match(googleFontsHref({ font: 'Inter', headingFont: 'Playfair Display' }), /family=Inter.*family=Playfair\+Display/);
});

test('todos los bloques declaran etiqueta y valores por defecto coherentes con sus campos', () => {
  for (const [name, meta] of Object.entries(BLOCKS)) {
    assert.ok(meta.label, name);
    if (meta.custom) continue; // los campos de un bloque propio vienen de su definición
    for (const key of Object.keys(meta.defaults)) assert.ok(meta.fields.some((f) => f.key === key), `${name}.${key} sin campo`);
  }
});
