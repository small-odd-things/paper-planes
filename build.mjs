// Bundles everything into one file: docs/index.html
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const js = (await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'esm', target: 'es2022', charset: 'utf8', write: false }))
  .outputFiles[0].text.trim().replaceAll('</script', '<\\/script');
const font = (family, weight, file) => `@font-face{font-family:${family};font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource/${file}`, 'base64')}) format('woff2')}`;
const css = [
  font('Kalam', 400, 'kalam/files/kalam-latin-400-normal.woff2'),
  font('Mukta', 400, 'mukta/files/mukta-latin-400-normal.woff2'),
  font('Mukta', 600, 'mukta/files/mukta-latin-600-normal.woff2'),
  readFileSync('src/style.css', 'utf8'),
].join('\n');
const html = readFileSync('src/index.html', 'utf8')
  .replace('%SCRIPT_HASH%', () => `sha256-${createHash('sha256').update(js).digest('base64')}`)
  .replace('%STYLE%', () => css)
  .replace('%SCRIPT%', () => js);
writeFileSync('docs/index.html', html);
console.log(`docs/index.html  ${(html.length / 1024).toFixed(0)} KB`);
