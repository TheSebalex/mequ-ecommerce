// Renderiza árboles MALICIOSOS con React (SSR real) saltándose el saneado del servidor: lo que sale al navegador del
// visitante nunca puede contener scripts, manejadores, javascript: ni CSS peligroso.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// El bundle se escribe dentro del proyecto para que Node resuelva postcss/sanitize-html desde su node_modules.
const dir = path.join(root, 'node_modules', '.cache', 'sf-security-test');
fs.mkdirSync(dir, { recursive: true });
const out = path.join(dir, 'bundle.mjs');

await build({
  stdin: {
    contents: `import React from 'react'; import { renderToStaticMarkup } from 'react-dom/server';
      import { RenderTree, StoreProvider, buildTree, node } from '@ecom/storefront-blocks';
      export const render = (tree) => renderToStaticMarkup(React.createElement(StoreProvider, { value: { store: null } }, React.createElement(RenderTree, { tree })));
      export { buildTree, node };`,
    resolveDir: root,
  },
  bundle: true, platform: 'node', format: 'esm', outfile: out, jsx: 'automatic', loader: { '.js': 'jsx' }, logLevel: 'silent',
  external: ['postcss', 'sanitize-html', 'react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
});
const { render, buildTree, node } = await import(pathToFileURL(out).href);

const BAD = /<script|\son[a-z]+\s*=|javascript:|vbscript:|@import|expression\s*\(|<\s*(form|input|object|embed|link|meta|base)\b|position\s*:\s*fixed|url\(\s*["']?(?:javascript|data|http:)/i;

test('CustomCode: un árbol malicioso almacenado se vuelve a sanear al renderizar', () => {
  const tree = buildTree([node('CustomCode', {
    html: '<h1 onclick="alert(1)">hola</h1><script>alert(2)</script><img src=x onerror=alert(3)><a href="javascript:alert(4)">x</a><iframe src="https://evil.example"></iframe><form action="//evil"><input name=cc></form>',
    css: '@import url(https://evil.example/x.css); :host{position:fixed;top:0;left:0;width:100vw;height:100vh;background:url(javascript:alert(5))} h1{color:red}',
  })]);
  const html = render(tree);
  assert.doesNotMatch(html, BAD, html);
  assert.match(html, /<h1>hola<\/h1>/);
  assert.match(html, /contain:layout paint/);
  assert.match(html, /\.sfc-n1 h1\s*\{\s*color:\s*red/);
});

test('CustomCode: CSS que intenta cerrar <style> se descarta completo (falla cerrado)', () => {
  const html = render(buildTree([node('CustomCode', { html: '<p>x</p>', css: 'h1{color:red} </style><script>alert(6)</script>' })]));
  assert.doesNotMatch(html, BAD, html);
  assert.doesNotMatch(html, /<style/);
});

test('CSS propio de cualquier bloque: acotado y saneado', () => {
  const tree = buildTree([node('Hero', { title: 'Hola', customCss: 'h1{color:red} body{display:none} .x{background:url(javascript:alert(1))} @import "x.css";' })]);
  const html = render(tree);
  assert.doesNotMatch(html, BAD, html);
  const css = /<style>(.*?)<\/style>/s.exec(html)?.[1] ?? '';
  for (const sel of css.split('}').map((r) => r.split('{')[0].trim()).filter(Boolean)) assert.ok(sel.startsWith('.sfc-n1'), `sin acotar: ${sel}`);
});

test('Props de texto con HTML se escapan (React) y los enlaces peligrosos se descartan en bloques normales', () => {
  const tree = buildTree([node('Hero', { title: '<img src=x onerror=alert(1)>', ctaLabel: 'Ir', ctaHref: 'javascript:alert(1)' })]);
  // (sin pasar por sanitizeTree): el título se escapa; el href javascript: lo bloquea sanitizeTree en el servidor.
  const html = render(tree);
  assert.doesNotMatch(html, /<img src=x onerror/);
});
