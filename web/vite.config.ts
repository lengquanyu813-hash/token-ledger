import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

export default defineConfig(() => {
  const isStatic = process.env.VITE_STATIC_MODE === 'true';
  return {
    root: __dirname,
    base: './',
    plugins: [react()],
    define: {
      __STATIC_BUILD__: JSON.stringify(isStatic),
    },
    build: {
      outDir: path.resolve(rootDir, isStatic ? 'dist-static' : 'dist'),
      emptyOutDir: true,
    },
    server: {
      port: 5173,
      proxy: {
        '/api': 'http://127.0.0.1:4789',
        '/stats.json': 'http://127.0.0.1:4789',
      },
    },
  };
});
