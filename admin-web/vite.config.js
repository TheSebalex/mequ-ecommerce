import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// El panel habla con la API Express por /api (en producción lo reenvía nginx; en desarrollo, este proxy).
// /api/v2/... → http://localhost:3000/v2/...
export default defineConfig({
  plugins: [react()],
  resolve: {
    // Los paquetes locales (symlinks a ../packages) deben usar el MISMO React que el panel.
    dedupe: ['react', 'react-dom'],
    alias: {
      react: path.resolve(__dirname, 'node_modules/react'),
      'react-dom': path.resolve(__dirname, 'node_modules/react-dom'),
    },
  },
  server: {
    fs: { allow: ['..'] },
    proxy: {
      '/api': { target: process.env.VITE_PROXY_TARGET || 'http://localhost:3000', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
  build: { chunkSizeWarningLimit: 1200 },
});
