// Saneado del código que escribe el comerciante (HTML y CSS). Es la ÚNICA barrera de seguridad del código
// personalizado y la usan los tres lados: la API al guardar, el editor para la vista previa y la tienda al renderizar
// (el contenido guardado nunca se confía: se vuelve a sanear al servir).
//
// Principios (lista PERMITIDA, nunca lista negra):
//   HTML  solo etiquetas y atributos conocidos; sin scripts, sin manejadores on*, sin <style>/<link>/<form>/<object>,
//         enlaces y recursos solo http(s)/mailto/tel o rutas relativas, iframes solo de mapas/video de confianza.
//   CSS   se analiza con postcss y se RECONSTRUYE desde cero: solo reglas simples y @media, selectores sin atributos,
//         propiedades de una lista, valores sin url() peligrosos, sin @import, sin expression(), sin escapes (\), sin
//         position:fixed. Los selectores se acotan al bloque (scopeCss) para que no afecten a nada más.
// Además, quien renderiza envuelve el resultado en un contenedor con `contain: layout paint` (ver CustomCode en
// blocks.jsx) que impide que el contenido se salga de su caja o cubra otras partes de la página.
import postcss from 'postcss';
import sanitizeHtmlLib from 'sanitize-html';

export const MAX_CODE_LENGTH = 20_000;

// ---------------------------------------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------------------------------------
const PROPS = [
  /^color$/, /^background(-color|-image|-size|-position(-x|-y)?|-repeat|-attachment|-clip|-origin)?$/, /^border(-(top|right|bottom|left))?(-(width|style|color|radius))?$/,
  /^border-(top|bottom)-(left|right)-radius$/, /^border-(spacing|collapse)$/, /^box-shadow$/, /^text-shadow$/, /^outline(-width|-style|-color|-offset)?$/,
  /^(margin|padding)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$/, /^(min-|max-)?(width|height)$/, /^aspect-ratio$/, /^box-sizing$/,
  /^display$/, /^(flex|flex-(direction|wrap|flow|grow|shrink|basis))$/, /^grid(-(template(-(columns|rows|areas))?|auto-(columns|rows|flow)|column(-(start|end))?|row(-(start|end))?|area|gap))?$/,
  /^(row-|column-)?gap$/, /^(align|justify|place)-(items|content|self)$/, /^order$/,
  /^text-(align|transform|decoration(-(line|style|color))?|indent|overflow|wrap)$/, /^letter-spacing$/, /^word-(spacing|break|wrap)$/, /^overflow-wrap$/,
  /^line-height$/, /^font(-(size|weight|style|family|variant|stretch))?$/, /^white-space$/, /^vertical-align$/, /^list-style(-(type|position))?$/,
  /^overflow(-x|-y)?$/, /^opacity$/, /^visibility$/, /^transform(-origin)?$/, /^transition(-(property|duration|timing-function|delay))?$/,
  /^cursor$/, /^object-(fit|position)$/, /^position$/, /^(top|right|bottom|left|inset)$/, /^z-index$/, /^(filter|backdrop-filter)$/, /^content$/,
  /^float$/, /^clear$/, /^table-layout$/, /^columns$/, /^column-(count|width|gap|rule)$/, /^pointer-events$/, /^mix-blend-mode$/, /^scroll-behavior$/,
  /^--[a-z0-9-]+$/,
];

// Funciones permitidas dentro de un valor. Cualquier otra (attr(), image-set(), src(), element(), paint()…) se rechaza.
const FUNCTIONS = new Set([
  'calc', 'var', 'min', 'max', 'clamp', 'rgb', 'rgba', 'hsl', 'hsla', 'linear-gradient', 'radial-gradient', 'conic-gradient', 'repeating-linear-gradient',
  'repeating-radial-gradient', 'translate', 'translatex', 'translatey', 'translatez', 'translate3d', 'rotate', 'rotatex', 'rotatey', 'rotatez', 'scale', 'scalex',
  'scaley', 'scale3d', 'skew', 'skewx', 'skewy', 'matrix', 'perspective', 'blur', 'brightness', 'contrast', 'grayscale', 'saturate', 'sepia', 'hue-rotate', 'invert',
  'opacity', 'drop-shadow', 'cubic-bezier', 'steps', 'url', 'minmax', 'repeat', 'fit-content',
]);

const SAFE_URL = /^(?:https:\/\/[^\s"'()<>\\]+|\/(?!\/)[^\s"'()<>\\]*)$/i;
const PSEUDOS = new Set(['hover', 'focus', 'focus-visible', 'focus-within', 'active', 'first-child', 'last-child', 'only-child', 'first-of-type', 'last-of-type', 'nth-child', 'nth-of-type', 'before', 'after', 'empty', 'host']);
const MEDIA = /^[a-z0-9\s:()\-,.>=<\/%]+$/i;

const reject = (warnings, msg) => {
  if (warnings.length < 20) warnings.push(msg);
};

/** Devuelve el valor saneado o null si no es seguro. */
const safeValue = (prop, raw, warnings) => {
  let value = String(raw).trim();
  if (!value || value.length > 500) return null;
  const lower = value.toLowerCase();
  if (/[\\<>{};]|\/\*|\*\//.test(value)) return reject(warnings, `Valor no permitido en ${prop}`), null;
  if (/expression|javascript|vbscript|livescript|data:|@import|behavior|binding|!\s*important\s*!/i.test(lower)) return reject(warnings, `Valor no permitido en ${prop}`), null;
  for (const m of lower.matchAll(/([a-z][a-z0-9-]*)\s*\(/g)) {
    if (!FUNCTIONS.has(m[1])) return reject(warnings, `Función no permitida: ${m[1]}()`), null;
  }
  for (const m of value.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)) {
    const target = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!SAFE_URL.test(target)) return reject(warnings, 'url() solo admite https:// o rutas /relativas'), null;
  }
  if (/url\(/i.test(value) && !/^[\w\s,.%#()'"\/:\-+*=?&~@]*$/.test(value)) return reject(warnings, `Valor no permitido en ${prop}`), null;
  for (const m of lower.matchAll(/var\(\s*(--[a-z0-9-]*)/g)) if (!m[1] || m[1] === '--') return null;
  if (prop === 'position' && !/^(static|relative|absolute|sticky)$/i.test(value)) return reject(warnings, 'position:fixed no está permitido'), null;
  if (prop === 'z-index') {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return String(Math.max(-10, Math.min(10, Math.trunc(n))));
  }
  if (prop === 'font-family' && !/^[\w\s,"'\-]+$/.test(value)) return null;
  if (prop === 'content' && !/^(none|normal|"[^"\\]*"|'[^'\\]*')$/.test(value)) return reject(warnings, 'content solo admite texto entre comillas'), null;
  if (prop === 'cursor' && /url/i.test(value)) return null;
  return value;
};

const safeDecl = (decl, warnings) => {
  const prop = decl.prop.trim().toLowerCase();
  if (!PROPS.some((re) => re.test(prop))) return reject(warnings, `Propiedad no permitida: ${prop}`), null;
  const value = safeValue(prop, decl.value, warnings);
  return value === null ? null : postcss.decl({ prop, value });
};

const splitSelectors = (sel) => {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of sel) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
};

// Selector simple: etiquetas, .clases, #ids, combinadores y pseudo-clases de la lista. Sin atributos ([…]), sin comillas.
const SELECTOR_SHAPE = /^(?:[a-z][a-z0-9-]*|\.[\w-]+|#[\w-]+|\*|[>+~]|\s+|:{1,2}[a-z-]+(?:\((?:[0-9n+\-\s]|odd|even)+\))?)+$/i;
const safeSelector = (sel, warnings) => {
  if (!SELECTOR_SHAPE.test(sel)) return reject(warnings, `Selector no permitido: ${sel.slice(0, 40)}`), null;
  for (const m of sel.matchAll(/:{1,2}([a-z-]+)/gi)) if (!PSEUDOS.has(m[1].toLowerCase())) return reject(warnings, `Pseudo-clase no permitida: :${m[1]}`), null;
  return sel.replace(/\s+/g, ' ');
};

const cleanRule = (rule, warnings) => {
  const selectors = splitSelectors(rule.selector).map((s) => safeSelector(s, warnings)).filter(Boolean);
  if (!selectors.length) return null;
  const out = postcss.rule({ selector: selectors.join(', ') });
  rule.each((n) => {
    if (n.type !== 'decl') return reject(warnings, 'Se ignoró una regla anidada');
    const d = safeDecl(n, warnings);
    if (d) out.append(d);
  });
  return out.nodes?.length ? out : null;
};

/**
 * Reconstruye el CSS del comerciante con la lista permitida. `:host` es el propio bloque.
 * @returns {{css:string, warnings:string[]}}
 */
export const sanitizeCss = (input) => {
  const warnings = [];
  let text = String(input ?? '');
  if (text.length > MAX_CODE_LENGTH) {
    text = text.slice(0, MAX_CODE_LENGTH);
    reject(warnings, `El CSS se recortó a ${MAX_CODE_LENGTH} caracteres`);
  }
  if (!text.trim()) return { css: '', warnings };
  let root;
  try {
    root = postcss.parse(text);
  } catch {
    return { css: '', warnings: ['CSS inválido: revisa llaves y punto y coma'] };
  }
  const out = postcss.root();
  let rules = 0;
  root.each((node) => {
    if (rules > 300) return;
    if (node.type === 'rule') {
      const r = cleanRule(node, warnings);
      if (r) { out.append(r); rules += 1; }
    } else if (node.type === 'atrule' && node.name.toLowerCase() === 'media' && MEDIA.test(node.params) && !/url|expression|javascript/i.test(node.params)) {
      const media = postcss.atRule({ name: 'media', params: node.params.replace(/\s+/g, ' ').trim() });
      node.each((child) => {
        if (child.type !== 'rule') return reject(warnings, 'Dentro de @media solo se admiten reglas');
        const r = cleanRule(child, warnings);
        if (r) media.append(r);
      });
      if (media.nodes?.length) { out.append(media); rules += 1; }
    } else if (node.type !== 'comment') {
      reject(warnings, node.type === 'atrule' ? `@${node.name} no está permitido` : 'Se ignoró código suelto');
    }
  });
  return { css: out.toString().trim(), warnings };
};

/** Saneado de las declaraciones de un atributo style="…" (sin selectores). */
export const sanitizeStyleAttr = (style) => {
  const warnings = [];
  let root;
  try {
    root = postcss.parse(`x{${String(style ?? '').slice(0, 2000)}}`);
  } catch {
    return '';
  }
  const parts = [];
  root.first?.each?.((n) => {
    if (n.type !== 'decl') return;
    const d = safeDecl(n, warnings);
    if (d) parts.push(`${d.prop}:${d.value}`);
  });
  return parts.join(';');
};

/**
 * Acota el CSS (ya saneado) a un bloque: cada selector queda bajo `.scope`; `:host` es el propio bloque.
 * Nunca se llama con CSS sin sanear: vuelve a sanear primero.
 */
export const scopeCss = (css, scope) => {
  if (!/^[A-Za-z0-9_-]{1,60}$/.test(scope)) return '';
  const clean = sanitizeCss(css).css;
  if (!clean) return '';
  const root = postcss.parse(clean);
  const prefix = (sel) => splitSelectors(sel).map((s) => (/:host/.test(s) ? s.replace(/:host/g, `.${scope}`) : `.${scope} ${s}`)).join(', ');
  root.walkRules((r) => { r.selector = prefix(r.selector); });
  return root.toString().replace(/<\/(style)/gi, '<\\/$1'); // defensa extra: nunca puede cerrar la etiqueta <style>
};

// ---------------------------------------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------------------------------------
const TAGS = [
  'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'a', 'img', 'strong', 'em', 'b', 'i', 'u', 's', 'small', 'sub', 'sup', 'mark', 'br', 'hr',
  'section', 'article', 'header', 'footer', 'nav', 'main', 'aside', 'figure', 'figcaption', 'blockquote', 'pre', 'code', 'q', 'cite', 'abbr', 'time',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'dl', 'dt', 'dd', 'details', 'summary', 'iframe',
  // SVG mínimo (íconos): sin <use>, <script>, <style>, <foreignObject> ni enlaces.
  'svg', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'g', 'ellipse',
];
const SVG_ATTRS = ['viewBox', 'd', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'points', 'width', 'height', 'fill-rule', 'clip-rule', 'opacity'];
const IFRAME_HOSTS = ['www.google.com', 'maps.google.com', 'www.openstreetmap.org', 'www.youtube-nocookie.com', 'player.vimeo.com'];
const CLASS_TOKEN = /^[A-Za-z0-9_:/.\[\]%#!\-]{1,80}$/;

const filterClasses = (value) => String(value).split(/\s+/).filter((c) => CLASS_TOKEN.test(c) && !/^(fixed|sf-root)$/.test(c)).join(' ');

const HTML_OPTIONS = {
  allowedTags: TAGS,
  allowedAttributes: {
    '*': ['class', 'id', 'style', 'title', 'lang', 'dir', 'role', 'aria-label', 'aria-hidden', 'aria-describedby'],
    a: ['href', 'target', 'rel', 'class', 'id', 'style', 'title', 'aria-label'],
    img: ['src', 'alt', 'width', 'height', 'loading', 'referrerpolicy', 'class', 'id', 'style', 'title'],
    iframe: ['src', 'width', 'height', 'title', 'loading', 'allowfullscreen', 'referrerpolicy', 'sandbox', 'class', 'id', 'style'],
    td: ['colspan', 'rowspan', 'class', 'id', 'style'], th: ['colspan', 'rowspan', 'scope', 'class', 'id', 'style'], details: ['open', 'class', 'id', 'style'],
    ol: ['start', 'class', 'id', 'style'], time: ['datetime', 'class', 'id', 'style'],
    svg: [...SVG_ATTRS, 'class', 'id', 'style', 'xmlns', 'aria-hidden', 'role'],
    ...Object.fromEntries(['path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'g', 'ellipse'].map((t) => [t, [...SVG_ATTRS, 'class']])),
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https'], iframe: ['https'] },
  allowProtocolRelative: false,
  allowedIframeHostnames: IFRAME_HOSTS,
  disallowedTagsMode: 'discard',
  parseStyleAttributes: false,
  parser: { lowerCaseAttributeNames: false },
  enforceHtmlBoundary: false,
  transformTags: {
    '*': (tagName, attribs) => {
      const a = { ...attribs };
      if (a.class !== undefined) {
        a.class = filterClasses(a.class);
        if (!a.class) delete a.class;
      }
      if (a.id !== undefined) {
        // Los ids se prefijan: así no pueden pisar ids de la tienda (p. ej. __NEXT_DATA__) ni clonar nombres del DOM.
        const id = String(a.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
        if (id) a.id = id.startsWith('u-') ? id : `u-${id}`; // idempotente
        else delete a.id;
      }
      if (a.style !== undefined) {
        const s = sanitizeStyleAttr(a.style);
        if (s) a.style = s;
        else delete a.style;
      }
      return { tagName, attribs: a };
    },
    a: (tagName, attribs) => {
      const a = { ...attribs };
      if (a.href && a.href.startsWith('#')) {
        const anchor = a.href.slice(1).replace(/[^A-Za-z0-9_-]/g, '');
        a.href = `#${anchor.startsWith('u-') ? anchor : `u-${anchor}`}`;
      }
      if (a.target && a.target !== '_blank') delete a.target;
      if (a.target === '_blank') a.rel = 'noopener noreferrer nofollow ugc';
      return { tagName, attribs: a };
    },
    img: (tagName, attribs) => ({ tagName, attribs: { ...attribs, loading: 'lazy', referrerpolicy: 'no-referrer' } }),
    iframe: (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, sandbox: 'allow-scripts allow-same-origin allow-popups allow-presentation', loading: 'lazy', referrerpolicy: 'no-referrer' },
    }),
  },
  // Un iframe sin src (porque su host no es de confianza) se descarta entero.
  exclusiveFilter: (frame) => frame.tag === 'iframe' && !frame.attribs.src,
  // sanitize-html conserva el texto de etiquetas desconocidas pero descarta el CONTENIDO de estas:
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'template'],
};

/** @returns {{html:string, warnings:string[]}} */
export const sanitizeHtml = (input) => {
  const warnings = [];
  let text = String(input ?? '');
  if (text.length > MAX_CODE_LENGTH) {
    text = text.slice(0, MAX_CODE_LENGTH);
    warnings.push(`El HTML se recortó a ${MAX_CODE_LENGTH} caracteres`);
  }
  if (!text.trim()) return { html: '', warnings };
  const html = sanitizeHtmlLib(text, HTML_OPTIONS).trim();
  // Aviso útil cuando se quitó algo importante (no cambia el resultado).
  if (/<\s*script|\son[a-z]+\s*=|javascript:/i.test(text) && !/<\s*script|\son[a-z]+\s*=|javascript:/i.test(html)) warnings.push('Se eliminaron scripts, eventos o enlaces javascript:');
  if (/<\s*(form|input|button|object|embed|link|meta|base|style)\b/i.test(text)) warnings.push('Se eliminaron etiquetas no permitidas (form, input, button, object, embed, link, meta, base, style)');
  return { html, warnings };
};
