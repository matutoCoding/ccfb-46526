import { defineConfig } from 'vite';

// 相对 base：构建产物可放在任意静态目录/子路径下直接打开
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
});
