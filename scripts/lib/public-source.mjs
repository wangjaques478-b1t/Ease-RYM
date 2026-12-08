import fs from 'node:fs';
import path from 'node:path';

export const SOURCE_DIRECTORIES = ['extension', 'server', 'native-host', 'scripts', 'tests', 'docs', 'site'];
export const SOURCE_FILES = ['.gitignore', 'package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'PRIVACY.md'];
const privateFiles = new Set(['docs/model-first-tracks-40.tsv', 'docs/spotify-real-test-2026-12-07.md']);
const skipped = new Set(['node_modules', '__pycache__', 'Thumbs.db']);

export function isPublicSource(name) {
  name = name.replaceAll('\\', '/');
  if (SOURCE_FILES.includes(name)) return true;
  if (name.startsWith('site/') && !['site/index.html', 'site/downloads', 'site/downloads/README.md'].includes(name)) return false;
  if (!SOURCE_DIRECTORIES.includes(name.split('/')[0]) || privateFiles.has(name)) return false;
  return !name.split('/').some(part => part.startsWith('.') || skipped.has(part))
    && !/\.(?:log|pyc|pyo|tmp|zip|sha256)$/i.test(name);
}

export function publicSourceEntries(root) {
  const entries = SOURCE_FILES.map(name => ({name, abs: path.join(root, name)}));
  function collect(relative) {
    for (const item of fs.readdirSync(path.join(root, relative), {withFileTypes: true})) {
      const name = `${relative}/${item.name}`;
      if (!isPublicSource(name)) continue;
      if (item.isSymbolicLink()) throw new Error(`源码不应包含符号链接：${name}`);
      if (item.isDirectory()) collect(name);
      else if (item.isFile()) entries.push({name, abs: path.join(root, name)});
    }
  }
  SOURCE_DIRECTORIES.forEach(collect);
  return entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
}
