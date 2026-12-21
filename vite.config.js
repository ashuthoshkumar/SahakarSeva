import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function injectSwBuildHash() {
  return {
    name: 'inject-sw-build-hash',
    closeBundle() {
      const swPath = path.resolve(process.cwd(), 'dist', 'sw.js');
      if (!fs.existsSync(swPath)) return;
      const hash = crypto.createHash('sha256').update(String(Date.now())).digest('hex').slice(0, 10);
      const content = fs.readFileSync(swPath, 'utf8').replace('__SAHAKAR_BUILD_HASH__', hash);
      fs.writeFileSync(swPath, content, 'utf8');
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), injectSwBuildHash()],
  server: {
    port: 3000,
    host: true,
    open: false,
    proxy: {
      '/api': {
        target: 'http://localhost:5050',
        changeOrigin: true,
        secure: false
      }
    }
  },
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('html2pdf.js') || id.includes('jspdf') || id.includes('html2canvas')) {
              return 'vendor-pdf';
            }
            if (id.includes('recharts')) {
              return 'vendor-charts';
            }
            if (id.includes('leaflet')) {
              return 'vendor-maps';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
          }
        }
      }
    }
  }
});
