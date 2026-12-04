import { defineConfig } from 'astro/config';

export default defineConfig({
  publicDir: './web',
  server: { open: '/app?demo=1' },
  build: { format: 'file' },
  devToolbar: { enabled: false },
});
