import type { APIRoute, GetStaticPaths } from 'astro';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const contentTypes: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain',
};

export const getStaticPaths: GetStaticPaths = async () => {
  const root = fileURLToPath(new URL('../../../reader/web/', import.meta.url));
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const assets = entries.filter(entry => entry.isFile() && Object.hasOwn(contentTypes, extname(entry.name)))
    .map(entry => {
      const file = join(entry.parentPath, entry.name);
      return { params: { asset: relative(root, file).split(sep).join('/') }, props: { file } };
    });
  return [...assets, { params: { asset: 'LICENSE.txt' }, props: { file: join(root, '..', 'LICENSE') } }];
};

export const GET: APIRoute = async ({ params, props }) => new Response(await readFile(props.file), {
  headers: { 'Content-Type': contentTypes[extname(params.asset!)] },
});
