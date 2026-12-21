// Splice: keep file lines 1..1040, drop the PDF model + print/export blocks (1041..1357), keep the rest.
const fs = require('fs');
const src = fs.readFileSync('app.js', 'utf8');
const lines = src.split('\n');
const keepHead = lines.slice(0, 1040); // file lines 1..1040 (indices 0..1039)
const tail = fs.readFileSync('_tail.txt', 'utf8').replace(/\n$/, '');
const tailLines = tail.split('\n');
const keepTail = lines.slice(1357); // file lines 1358.. (indices 1357..)
const out = keepHead.concat(tailLines, keepTail);
fs.writeFileSync('app.js', out.join('\n'));
console.log('new line count', out.length);
