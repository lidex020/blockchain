// Extract the LIDEX_DOCS array as clean JSON for the PDF generator.
// Run: node scripts/export-docs-json.js
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(
  path.join(__dirname, '..', 'web', 'assets', 'js', 'docs-data.js'),
  'utf8'
);
const start = src.indexOf('window.LIDEX_DOCS = [') + 'window.LIDEX_DOCS = '.length;
const end = src.lastIndexOf(']');
const arrText = src.slice(start, end + 1);

// Evaluate the array in a sandbox-ish way: it only assigns to a global.
const window = {};
const fn = new Function('window', 'return ' + arrText);
const docs = fn(window);

const out = path.join(__dirname, '..', 'web', 'assets', 'pdf', 'docs.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(docs, null, 2));
console.log('wrote', out, '-', docs.length, 'documents');
