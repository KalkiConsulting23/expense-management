const fs = require('fs'), p = require('path');
let bad = 0;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const f = p.join(d, e.name);
  if (e.isDirectory()) { if (e.name !== 'node_modules') walk(f); return; }
  if (!f.endsWith('.js')) return;
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) {
    let t = p.resolve(d, m[1]);
    if (!t.endsWith('.js') && !fs.existsSync(t)) t += '.js';
    const dir = p.dirname(t), name = p.basename(t);
    if (!fs.existsSync(dir) || !fs.readdirSync(dir).includes(name)) {
      console.log('CASE/PATH PROBLEM:', f, '->', m[1]); bad++;
    }
  }
});
walk('.');
console.log(bad ? bad + ' problem(s) found' : 'All require paths match exactly');