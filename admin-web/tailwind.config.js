import colors from 'tailwindcss/colors';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const blocks = require('@ecom/storefront-blocks/tailwind-preset');

// Mismos tokens que el panel del menú digital (menu/tailwind.config.js): los colores siguen variables CSS
// (--c-*) definidas en src/assets/dashboard.css para modo claro y oscuro. Además se carga el preset de la
// tienda para que la vista previa del editor pinte los bloques con su tema (--sf-*).
const token = (name, fallback) => `rgb(var(--c-${name}, ${fallback}) / <alpha-value>)`;
const hexToRgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16)).join(' ');
const slate = Object.fromEntries(Object.entries(colors.slate).map(([shade, hex]) => [shade, `rgb(var(--slate-${shade}, ${hexToRgb(hex)}) / <alpha-value>)`]));

/** @type {import('tailwindcss').Config} */
export default {
  presets: [blocks],
  content: ['./index.html', './src/**/*.{js,jsx}', ...blocks.content],
  theme: {
    extend: {
      colors: {
        principal: '#1ebaa2',
        secondary: '#343434',
        buttons: '#c51b7e',
        'principal-dark': '#119c8d',
        'buttons-dark': '#a3155f',
        'teal-deep': '#0c7d70',
        canvas: token('canvas', '247 251 250'),
        surface: token('surface', '234 246 243'),
        card: token('card', '255 255 255'),
        ink: token('ink', '23 33 31'),
        muted: token('muted', '85 97 94'),
        'teal-ink': token('teal-ink', '12 125 112'),
        'pink-ink': token('pink-ink', '197 27 126'),
        night: token('night', '28 35 33'),
        danger: token('danger', '180 35 24'),
        ok: token('ok', '12 125 112'),
        line: 'rgb(var(--c-ink, 23 33 31) / 0.1)',
        slate,
      },
      fontFamily: {
        display: ['"Comfortaa Variable"', 'Comfortaa', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        body: ['Poppins', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
