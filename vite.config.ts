import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const dracoSource = resolve(process.cwd(), 'node_modules/three/examples/jsm/libs/draco');
const dracoDestination = resolve(process.cwd(), 'public/draco');
if (existsSync(dracoSource) && !existsSync(resolve(dracoDestination, 'draco_decoder.wasm'))) {
  mkdirSync(dracoDestination, { recursive: true });
  cpSync(dracoSource, dracoDestination, { recursive: true });
}

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
    },
  },
});