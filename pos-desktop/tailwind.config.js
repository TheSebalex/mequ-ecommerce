/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: { extend: { colors: { principal: '#1ebaa2', buttons: '#c51b7e', ink: '#17211f', canvas: '#f7fbfa', line: 'rgba(23,33,31,.12)' }, fontFamily: { display: ['Comfortaa', 'system-ui', 'sans-serif'], body: ['Poppins', 'system-ui', 'sans-serif'] } } },
};
