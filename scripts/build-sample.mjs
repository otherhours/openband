import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = new URL('../web/', import.meta.url);
const destination = fileURLToPath(new URL('../dist/Openband-Sample.html', import.meta.url));
const read = name => readFile(new URL(name.replace(/^\//, ''), web), 'utf8');
const binary = name => readFile(new URL(name.replace(/^\//, ''), web));
const inlineScript = source => '<script>\n' + source.replace(/<\/script/gi, '<\\/script') + '\n</script>';

const [template, paperModule, classicModule, rankingModule, pdf, mark, fontLicense] = await Promise.all([
  readFile(new URL('../dist/classic.html', import.meta.url), 'utf8'), read('pilot-editions.js'), read('pilot-frankenstein.js'),
  readFile(new URL('../dist/recommendations.js', import.meta.url), 'utf8'),
  binary('pilot-dart-field-guide.pdf'), binary('mark.svg'), read('fonts/GEIST-LICENSE.txt'),
]);

async function inlineStyle(path) {
  let css = await read(path);
  const files = [...new Set([...css.matchAll(/url\(['"]?(\/[^)'"]+)['"]?\)/g)].map(match => match[1]))];
  const mime = { '.webp': 'image/webp', '.woff2': 'font/woff2' };
  const assets = await Promise.all(files.map(async file => ({ file, bytes: await binary(file) })));
  for (const { file, bytes } of assets) {
    const type = mime[extname(file)];
    if (!type) throw new Error('Unsupported stylesheet asset: ' + file);
    css = css.replaceAll(file, () => 'data:' + type + ';base64,' + bytes.toString('base64'));
  }
  return '<style>\n' + css + '\n</style>';
}

// Classic scripts run from an opened file even when a browser blocks local module imports.
function embedModule(source, name) {
  const declaration = 'export const ' + name + ' =';
  if (!source.includes(declaration)) throw new Error('Missing sample module export: ' + name);
  return '(() => {\n' + source.replace(declaration, 'const ' + name + ' =') + '\nreturn { ' + name + ' };\n})()';
}

const bootstrap = [
  '(() => {',
  '  const bytes = Uint8Array.from(atob(' + JSON.stringify(pdf.toString('base64')) + '), char => char.charCodeAt(0));',
  '  globalThis.OpenbandOffline = { guide: URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })) };',
  '  globalThis.OpenbandOffline.rankPicks = (() => {\n' + rankingModule.replace('export function rankPicks', 'function rankPicks') + '\nreturn rankPicks; })();',
  '  globalThis.OpenbandOffline.classic = ' + embedModule(classicModule, 'chapters') + ';',
  '  globalThis.OpenbandOffline.content = ' + embedModule(paperModule, 'paper') + ';',
  '})();',
].join('\n');

const styles = [...template.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)];
const scripts = [...template.matchAll(/<script (?:defer|type="module") src="([^"]+)"><\/script>/g)];
const [css, code] = await Promise.all([
  Promise.all(styles.map(match => inlineStyle(match[1]))),
  Promise.all(scripts.map(match => readFile(new URL('../dist' + match[1], import.meta.url), 'utf8'))),
]);
let html = template.replaceAll('/mark.svg', 'data:image/svg+xml;base64,' + mark.toString('base64'));
for (const [i, match] of styles.entries()) html = html.replace(match[0], () => css[i]);
for (const match of scripts) html = html.replace(match[0], '');
const license = fontLicense.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
html = html.replace('</body>', () => '<template id="font-license"><pre>' + license + '</pre></template>\n' +
  [bootstrap, ...code].map(inlineScript).join('\n') + '\n</body>');
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, html);
console.log(destination);
