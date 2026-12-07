// Preset de Tailwind para la tienda: colores, radios y tipografías ligados a las variables --sf-* del tema
// (ver src/theme.js). Úselo en tailwind.config de cualquier app que pinte los bloques:
//   presets: [require('@ecom/storefront-blocks/tailwind-preset')],
//   content: [..., require('@ecom/storefront-blocks/tailwind-preset').content]
const path = require('node:path');

const token = (name) => `rgb(var(--sf-${name}) / <alpha-value>)`;

module.exports = {
  content: [path.join(__dirname, 'src/**/*.{js,jsx}')],
  theme: {
    extend: {
      colors: {
        'sf-primary': token('primary'),
        'sf-on-primary': token('on-primary'),
        'sf-primary-soft': token('primary-soft'),
        'sf-accent': token('accent'),
        'sf-on-accent': token('on-accent'),
        'sf-bg': token('bg'),
        'sf-surface': token('surface'),
        'sf-text': token('text'),
        'sf-muted': token('muted'),
        'sf-dark': token('dark'),
        'sf-on-dark': token('on-dark'),
      },
      borderRadius: { sf: 'var(--sf-radius)' },
      fontFamily: { sf: ['var(--sf-font)'], 'sf-heading': ['var(--sf-heading-font)'] },
    },
  },
};
