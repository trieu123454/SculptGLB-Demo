import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: {
    format: 'es',
  },
  server: {
    port: Number(process.env.WEB_PORT) || 3000,
    hmr: process.env.DISABLE_HMR !== 'true',
    proxy: {
      '/api': {
        target: `http://localhost:${Number(process.env.GATEWAY_PORT) || 4000}`,
        changeOrigin: true,
      },
    },
  },
});
