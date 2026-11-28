import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('monaco-editor') || id.includes('@monaco-editor')) return 'monaco-vendor';
          if (id.includes('@xterm')) return 'xterm-vendor';
          if (id.includes('/yjs/') || id.includes('y-monaco') || id.includes('y-protocols') || id.includes('/lib0/')) return 'yjs-vendor';
          if (id.includes('socket.io-client') || id.includes('engine.io') || id.includes('/axios/')) return 'network-vendor';
          if (id.includes('lucide-react')) return 'icons-vendor';
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('react-router') || id.includes('/scheduler/') || id.includes('/zustand/')) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
