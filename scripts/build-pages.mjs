import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, process.argv[2] || 'dist');
if (output === root || output === resolve(root, 'web')) {
  throw new Error('Choose a separate build output directory.');
}
await mkdir(output, { recursive: true });
await cp(resolve(root, 'web'), output, { recursive: true });
const proxy = await readFile(resolve(root, 'functions/api/[[path]].js'), 'utf8');
await writeFile(resolve(output, '_worker.js'), `${proxy}
export default {
  fetch(request, env) {
    if (new URL(request.url).pathname.startsWith('/api/')) {
      return onRequest({ request, env });
    }
    return env.ASSETS.fetch(request);
  },
};
`);
console.log(output);
