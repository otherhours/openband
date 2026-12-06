import { readFileSync } from 'node:fs';

// git ls-files -z preserves every character of each tracked path.
const paths = readFileSync(0, 'utf8').split('\0');
for (const path of paths) {
  if (/[\r\n\u2028\u2029]/u.test(path)) {
    throw new Error(`Build paths must be single-line: ${JSON.stringify(path)}`);
  }
}
