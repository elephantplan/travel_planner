// Two functions with the same name in trip.html's script: the later one
// silently replaces the earlier everywhere, and the feature that relied on
// the first breaks with no error (it happened twice: checklistHtml, secRun).
//
//   node tests/dupnames.js
const fs = require('fs');
const src = fs.readFileSync(require('path').join(__dirname, '..', 'trip.html'), 'utf8');
const names = [...src.matchAll(/^  (?:async )?function ([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);
const consts = [...src.matchAll(/^  (?:const|let) ([A-Za-z_$][\w$]*)\s*=/gm)].map(m => m[1]);
const all = [...names, ...consts];
const dup = [...new Set(all.filter((n, i) => all.indexOf(n) !== i))];
console.log(dup.length ? '  FAIL 同名嘅 function／const：' + dup.join(', ') : '  ok   冇同名嘅 function／const');
console.log(`\n${dup.length ? 0 : 1} passed, ${dup.length ? 1 : 0} failed`);
process.exit(dup.length ? 1 : 0);
