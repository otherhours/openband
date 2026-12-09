import { build } from 'astro';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, process.argv[2] || 'dist');
if (output === root || output === resolve(root, 'web')) {
  throw new Error('Choose a separate build output directory.');
}
await build({ root, outDir: output });
const proxy = await readFile(resolve(root, 'functions/api/[[path]].js'), 'utf8');
const readerRoute = await readFile(resolve(root, 'scripts/reader-route.mjs'), 'utf8');
await writeFile(resolve(output, '_worker.js'), `${proxy}
${readerRoute}
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return onRequest({ request, env });
    }
    if (classicReaderRoute(url)) {
      url.pathname = '/classic';
      return env.ASSETS.fetch(new Request(url, request));
    }
    return env.ASSETS.fetch(request);
  },
};
`);
console.log(output);
