import { build } from 'esbuild';
import { readFileSync, writeFileSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
rmSync('dist', { recursive: true, force: true }); rmSync('../assets', { recursive: true, force: true }); mkdirSync('../assets');
await build({
  entryPoints: { app: 'app.js' }, bundle: true, minify: true, outdir: 'dist', target: 'chrome115', legalComments: 'none', charset: 'utf8',
  loader: { '.woff2': 'file' }, assetNames: '[name]', logLevel: 'warning',
  plugins: [{ name: 'woff2', setup(b) { b.onLoad({ filter: /katex\.css$/ }, a => ({ contents: readFileSync(a.path, 'utf8').replace(/,\s*url\([^)]*\.(woff|ttf)\)\s*format\([^)]*\)/g, ''), loader: 'css' })); } }],
});
writeFileSync('dist/index.html', readFileSync('src.html'));
writeFileSync('dist/mermaid.js', readFileSync('node_modules/mermaid/dist/mermaid.min.js'));
let n = 0;
for (const f of readdirSync('dist')) { const z = gzipSync(readFileSync('dist/' + f), { level: 9 }); n += z.length; writeFileSync('../assets/' + f + '.gz', z); }
console.log('assets', (n / 1024 | 0) + ' KB');
