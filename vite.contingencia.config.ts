import { defineConfig } from 'vite';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';

// Aplicativo de contingencia sin internet. Se compila dentro del conector de
// impresora y se sirve en http://127.0.0.1:3010/contingencia
//   npm run build:contingencia
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: '/contingencia/',
  // No copiar public/ (instaladores, plantillas) dentro del conector.
  publicDir: false,
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'printer-connector/public/contingencia',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: path.resolve(__dirname, 'contingencia.html'),
    },
  },
  server: {
    // En desarrollo, las llamadas a la API local van al conector.
    proxy: {
      '/contingencia/api': 'http://127.0.0.1:3010',
      '/contingencia/config': 'http://127.0.0.1:3010',
    },
  },
});
