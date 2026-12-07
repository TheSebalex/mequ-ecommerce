// Tema visual de la tienda → variables CSS. Los bloques solo usan clases de Tailwind ligadas a estas variables
// (ver tailwind-preset.cjs), así una misma plantilla cambia de colores/tipografía sin tocar los bloques.

export const FONTS = {
  Poppins: { css: '"Poppins", ui-sans-serif, system-ui, sans-serif', google: 'Poppins:wght@400;500;600;700' },
  Inter: { css: '"Inter", ui-sans-serif, system-ui, sans-serif', google: 'Inter:wght@400;500;600;700' },
  'DM Sans': { css: '"DM Sans", ui-sans-serif, system-ui, sans-serif', google: 'DM+Sans:wght@400;500;700' },
  'Playfair Display': { css: '"Playfair Display", Georgia, serif', google: 'Playfair+Display:wght@500;700' },
  Comfortaa: { css: '"Comfortaa", ui-rounded, system-ui, sans-serif', google: 'Comfortaa:wght@400;600;700' },
};

export const RADIUS = { none: '0px', sm: '6px', md: '10px', lg: '16px', xl: '24px', full: '9999px' };

export const DEFAULT_THEME = {
  primary: '#1ebaa2',
  accent: '#c51b7e',
  bg: '#ffffff',
  surface: '#f4f7f6',
  text: '#17211f',
  muted: '#55615e',
  dark: '#1c2321',
  radius: 'lg',
  font: 'Poppins',
  headingFont: 'Poppins',
};

const HEX = /^#?([0-9a-f]{6})$/i;
export const hexToTriplet = (hex, fallback = '0 0 0') => {
  const m = HEX.exec(String(hex ?? '').trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};

/** Mezcla un color con blanco (t=0 → color, t=1 → blanco): para fondos suaves derivados del principal. */
export const tint = (hex, t) => {
  const [r, g, b] = hexToTriplet(hex).split(' ').map(Number);
  const mix = (c) => Math.round(c + (255 - c) * t);
  return `${mix(r)} ${mix(g)} ${mix(b)}`;
};

/** Color de texto legible (blanco/negro) sobre un fondo dado. */
export const onColor = (hex) => {
  const [r, g, b] = hexToTriplet(hex).split(' ').map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '23 33 31' : '255 255 255';
};

/** Filtra un objeto de tema arbitrario (viene de la base de datos / del editor). */
export const normalizeTheme = (raw = {}) => {
  const t = { ...DEFAULT_THEME };
  for (const k of ['primary', 'accent', 'bg', 'surface', 'text', 'muted', 'dark']) if (HEX.test(String(raw[k] ?? ''))) t[k] = raw[k].startsWith('#') ? raw[k] : `#${raw[k]}`;
  if (RADIUS[raw.radius]) t.radius = raw.radius;
  if (FONTS[raw.font]) t.font = raw.font;
  if (FONTS[raw.headingFont]) t.headingFont = raw.headingFont;
  return t;
};

/** Estilo en línea con las variables --sf-*. Se aplica al contenedor raíz de la tienda. */
export const themeVars = (raw) => {
  const t = normalizeTheme(raw);
  return {
    '--sf-primary': hexToTriplet(t.primary),
    '--sf-on-primary': onColor(t.primary),
    '--sf-primary-soft': tint(t.primary, 0.88),
    '--sf-accent': hexToTriplet(t.accent),
    '--sf-on-accent': onColor(t.accent),
    '--sf-bg': hexToTriplet(t.bg),
    '--sf-surface': hexToTriplet(t.surface),
    '--sf-text': hexToTriplet(t.text),
    '--sf-muted': hexToTriplet(t.muted),
    '--sf-dark': hexToTriplet(t.dark),
    '--sf-on-dark': onColor(t.dark),
    '--sf-radius': RADIUS[t.radius],
    '--sf-font': FONTS[t.font].css,
    '--sf-heading-font': FONTS[t.headingFont].css,
  };
};

/** URL de Google Fonts con las familias usadas por un tema (para <link> en el <head>). */
export const googleFontsHref = (raw) => {
  const t = normalizeTheme(raw);
  const fams = [...new Set([FONTS[t.font].google, FONTS[t.headingFont].google])];
  return `https://fonts.googleapis.com/css2?${fams.map((f) => `family=${f}`).join('&')}&display=swap`;
};
