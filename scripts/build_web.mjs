import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createHash} from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'dist');
const source = path.join(root, 'playground/static');
await mkdir(path.join(output, 'vendor'), {recursive: true});
await mkdir(path.join(output, 'data'), {recursive: true});
for (const file of ['app.js', 'network.js', 'styles.css', 'favicon.svg', 'database.js', 'database-worker.js', 'hosted-api.js']) {
  await copyFile(path.join(source, file), path.join(output, file));
}
for (const file of ['sql-wasm.js', 'sql-wasm.wasm']) {
  await copyFile(path.join(root, 'node_modules/sql.js/dist', file), path.join(output, 'vendor', file));
}
await copyFile(path.join(root, 'node_modules/sql.js/LICENSE'), path.join(output, 'vendor/LICENSE-sql.js.txt'));
await copyFile(path.join(root, 'data/sustech_synthetic.sqlite'), path.join(output, 'data/research.sqlite'));
// Version the entire loading chain so a new release cannot reuse an old database.
const version = createHash('sha256')
  .update(await readFile(path.join(output, 'data/research.sqlite')))
  .update(await readFile(path.join(source, 'database-worker.js')))
  .update(await readFile(path.join(source, 'database.js')))
  .update(await readFile(path.join(source, 'hosted-api.js')))
  .digest('hex').slice(0, 12);
await writeFile(path.join(output, 'database-worker.js'), (await readFile(path.join(source, 'database-worker.js'), 'utf8'))
  .replace("'data/research.sqlite'", `'data/research.sqlite?v=${version}'`)
  .replace("'./database.js'", `'./database.js?v=${version}'`));
await writeFile(path.join(output, 'hosted-api.js'), (await readFile(path.join(source, 'hosted-api.js'), 'utf8'))
  .replace("'database-worker.js'", `'database-worker.js?v=${version}'`));
let html = await readFile(path.join(source, 'index.html'), 'utf8');
html = html.replace('<!-- hosted-api -->', `<script src="./hosted-api.js?v=${version}" defer></script>`)
  .replace('href="/" aria-label="Research Connections home"', 'href="./" aria-label="Research Connections home"')
  .replace('Built with SQLite and Python. The dataset stays read-only.', 'The directory uses a read-only copy of the fictional dataset. Searches stay in your browser.')
  .replace('<meta name="viewport"', '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\' \'wasm-unsafe-eval\'; style-src \'self\'; img-src \'self\' data:; connect-src \'self\'; worker-src \'self\'; object-src \'none\'; base-uri \'self\'">\n  <meta name="viewport"');
await writeFile(path.join(output, 'index.html'), html);
await writeFile(path.join(output, '.nojekyll'), '');
console.log('Built the public website in dist/');
