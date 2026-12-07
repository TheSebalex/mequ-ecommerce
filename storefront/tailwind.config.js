const blocks = require('@ecom/storefront-blocks/tailwind-preset');

/** @type {import('tailwindcss').Config} */
module.exports = {
  presets: [blocks],
  content: ['./pages/**/*.{js,jsx}', './components/**/*.{js,jsx}', ...blocks.content],
};
