import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderTemplate, parseTemplate } from '../src/templating.js';
import { sanitizeQuery, sanitizeQueries } from '../src/query.js';
import { sanitizeBlockDef, renderBlockHtml } from '../src/blockdef.js';
import { sanitizeTree, buildTree, node } from '../src/tree.js';

const R = (t, d) => renderTemplate(t, d).html;

test('plantillas: variables siempre escapadas', () => {
  assert.equal(R('<p>{{name}}</p>', { name: '<img src=x onerror=alert(1)>' }), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(R('<a title="{{t}}">', { t: '" onmouseover="x' }), '<a title="&quot; onmouseover=&quot;x">');
});

test('plantillas: sin acceso a prototipos ni funciones', () => {
  const d = { a: { b: 1 } };
  assert.equal(R('{{constructor}}|{{__proto__}}|{{a.constructor}}|{{a.__proto__.x}}|{{toString}}|{{a.hasOwnProperty}}', d), '|||||');
  assert.equal(R('{{this.constructor.name}}', d), '');
});

test('plantillas: each / if / else / ayudantes', () => {
  const d = { products: [{ name: 'A', price: 2 }, { name: 'B', price: 0 }], store: { currency: 'USD', rates: { USD: 40 } } };
  assert.equal(R('{{#each products}}[{{@index}}:{{name}}{{#if price}} {{money price}}{{else}} gratis{{/if}}]{{/each}}', d), '[0:A $2,00][1:B gratis]'.replace('$2,00', R('{{money 2}}', d)));
  assert.equal(R('{{#each none}}x{{else}}vacío{{/each}}', d), 'vacío');
  assert.equal(R('{{#if gt 3 2}}sí{{/if}}{{#unless gt 1 2}}no{{/unless}}', d), 'síno');
});

test('plantillas: errores de sintaxis y límites', () => {
  assert.equal(parseTemplate('{{#each a}}x').ok, false);
  assert.equal(parseTemplate('{{/if}}').ok, false);
  assert.equal(parseTemplate('x'.repeat(30000)).ok, false);
  const big = R('{{#each a}}{{#each a}}{{#each a}}x{{/each}}{{/each}}{{/each}}', { a: Array(60).fill(1) });
  assert.ok(big.length <= 200000);
});

test('consultas: filtros anidados válidos y campos/comparadores inválidos descartados', () => {
  const { query, errors } = sanitizeQuery({
    id: 'ofertas', model: 'products', limit: 999,
    filter: { type: 'group', op: 'and', items: [
      { type: 'cond', field: 'onSale', cmp: 'eq', value: true },
      { type: 'group', op: 'or', items: [
        { type: 'cond', field: 'price', cmp: 'between', value: [1, 10] },
        { type: 'cond', field: 'categorySlug', cmp: 'eq', value: { url: 'cat' } },
        { type: 'cond', field: 'cost', cmp: 'eq', value: 1 },
        { type: 'cond', field: 'name', cmp: 'gt', value: 'x' },
        { type: 'cond', field: 'name; DROP TABLE x', cmp: 'eq', value: 'x' },
      ] },
    ] },
  });
  assert.equal(query.limit, 60);
  assert.equal(query.filter.items.length, 2);
  assert.equal(query.filter.items[1].items.length, 2);
  assert.equal(errors.length, 3);
});

test('consultas: profundidad, cantidad y modelos desconocidos', () => {
  assert.equal(sanitizeQuery({ id: 'x', model: 'customers' }).query, null);
  assert.equal(sanitizeQuery({ id: 'store', model: 'products' }).query, null);
  let f = { type: 'group', items: [] };
  for (let i = 0; i < 8; i += 1) f = { type: 'group', items: [f] };
  assert.ok(sanitizeQuery({ id: 'q', model: 'products', filter: f }).errors.length > 0);
  const many = { type: 'group', items: Array.from({ length: 40 }, () => ({ type: 'cond', field: 'name', cmp: 'eq', value: 'a' })) };
  assert.equal(sanitizeQuery({ id: 'q', model: 'products', filter: many }).query.filter.items.length, 25);
  const { queries } = sanitizeQueries([{ id: 'a', model: 'categories', parent: { query: 'b' } }, { id: 'b', model: 'products' }]);
  assert.equal(queries[0].parent, undefined);
});

test('bloque propio: la salida se sanea aunque la plantilla traiga script', () => {
  const { def, valid } = sanitizeBlockDef({
    html: '<div onclick="x()"><script>alert(1)</script><a href="{{u}}">{{t}}</a></div>',
    css: '@import url(http://evil); p{color:red;position:fixed}',
    fields: [{ key: 'u', type: 'url' }, { key: 't', type: 'text' }],
  });
  assert.ok(valid);
  const { html } = renderBlockHtml(def, { props: { u: 'javascript:alert(1)', t: '<b>hi</b>' } });
  assert.ok(!/script|onclick|javascript:/i.test(html), html);
  assert.ok(html.includes('&lt;b&gt;hi&lt;/b&gt;'));
  assert.ok(!/@import|fixed/.test(def.css));
});

test('árbol: bloque propio desconocido se descarta y valores se limpian con la definición', () => {
  const { def } = sanitizeBlockDef({ html: '<p>{{t}}</p>', fields: [{ key: 't', type: 'text', default: 'x' }, { key: 'n', type: 'number' }] });
  const tree = buildTree([node('Custom', { block: 'mio', values: { t: 'hola', n: 'abc', extra: 1 } }), node('Custom', { block: 'otro', values: {} })]);
  const { tree: clean, errors } = sanitizeTree(tree, { blocks: { mio: def } });
  const customs = Object.values(clean).filter((n) => n.type.resolvedName === 'Custom');
  assert.equal(customs.length, 1);
  assert.deepEqual(customs[0].props.values, { t: 'hola', n: 0 });
  assert.ok(errors.length >= 1);
});

test('plantillas de partida: todas compilan, renderizan y pasan el sanitizador', async () => {
  const { DEFAULT_TEMPLATES } = await import('../src/defaultTemplates.js');
  const { BLOCKS } = await import('../src/meta.js');
  for (const [name, t] of Object.entries(DEFAULT_TEMPLATES)) {
    assert.ok(BLOCKS[name], name);
    const { def, errors, valid } = sanitizeBlockDef(t, { kind: 'override' });
    assert.ok(valid, `${name}: ${errors}`);
    assert.deepEqual(def.queries.map((x) => x.id), t.queries.map((x) => x.id), `${name}: consultas intactas`);
    const results = Object.fromEntries(t.queries.map((qq) => [qq.id, [{ name: 'X', slug: 'x', price: 2, url: '/producto/x', imageUrl: '' }]]));
    const { html, error } = renderBlockHtml(def, { props: { ...BLOCKS[name].defaults }, results, store: { currency: 'USD', rates: { USD: 40 }, whatsapp: '58414' } });
    assert.equal(error, null, name);
    assert.ok(html.length > 20, `${name} vacío`);
  }
});
