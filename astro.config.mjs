import { defineConfig } from 'astro/config';
import { classicReaderRoute } from './scripts/reader-route.mjs';

export default defineConfig({
  publicDir: './web',
  server: { open: '/app' },
  vite: {
    plugins: [{
      name: 'openband-reader-routes',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          const url = new URL(req.url, 'http://localhost');
          if (classicReaderRoute(url)) req.url = '/classic' + url.search;
          next();
        });
      },
    }],
    server: {
      proxy: process.env.OPENBAND_LOCAL_READER ? { '/api/': process.env.OPENBAND_LOCAL_READER } : {},
    },
  },
  build: { format: 'file' },
  devToolbar: { enabled: false },
});
