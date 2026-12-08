const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

test('public source selection excludes private samples and runtime data while retaining runnable source', async () => {
  const {isPublicSource, publicSourceEntries, SOURCE_FILES, SOURCE_DIRECTORIES} = await import(pathToFileURL(path.join(__dirname, '../scripts/lib/public-source.mjs')));
  for (const name of ['docs/model-first-tracks-40.tsv', 'docs/spotify-real-test-2026-12-07.md', 'server/.cookies.json', 'server/.env', 'server/node_modules/x.js', 'tests/browser/__pycache__/x.pyc', 'docs/report.log', 'dist/release.zip', 'backups/code.js', '任务进度.md', 'AGENTS.md', 'site/releases.json', 'site/downloads/old.zip']) assert.equal(isPublicSource(name), false, name);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ease-public-source-'));
  try {
    for (const dir of SOURCE_DIRECTORIES) fs.mkdirSync(path.join(root, dir), {recursive:true});
    for (const name of [...SOURCE_FILES, 'docs/model-first-tracks-40.tsv', 'docs/spotify-real-test-2026-12-07.md', 'server/.cookies.json', 'extension/manifest.json', 'tests/example.test.cjs']) fs.writeFileSync(path.join(root, name), 'fixture');
    const names = publicSourceEntries(root).map(x => x.name);
    assert.deepEqual(names.sort(), [...SOURCE_FILES, 'extension/manifest.json', 'tests/example.test.cjs'].sort());
  } finally { fs.rmSync(root, {recursive:true, force:true}); }
});
