/**
 * Replace the /api/coach-chat handler in server.ts with the v2 handler (scripts/coach-chat-handler.txt).
 * Idempotent. Safe after restore-server. If the handler cannot be found it does nothing (never breaks the build).
 */
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'server.ts');
let t;
try {
  t = fs.readFileSync(file, 'utf8');
} catch {
  console.warn('[patch-coach-chat] server.ts not readable — skip');
  process.exit(0);
}
if (t.length < 2000 || !t.includes('/api/sync-battrick-step')) {
  console.warn('[patch-coach-chat] server.ts looks broken — skip');
  process.exit(0);
}
if (t.includes('/* coach-chat v2 */')) {
  console.log('[patch-coach-chat] already v2');
  process.exit(0);
}

const routeIdx = t.indexOf('app.post("/api/coach-chat"');
if (routeIdx < 0) {
  console.warn('[patch-coach-chat] no /api/coach-chat route found — skip');
  process.exit(0);
}
// start of the route's leading comment lines (if any), else the start of the line
let start = t.lastIndexOf('\n', routeIdx) + 1;
const before = t.slice(0, start);
// the old route has a leading "// Coach Jarvis ..." comment line; the new handler re-supplies its own
const prevLineStart = before.lastIndexOf('\n', before.length - 2) + 1;
const prevLine = before.slice(prevLineStart);
if (/^\s*\/\/.*Coach Jarvis/.test(prevLine)) start = prevLineStart;

const endMarker = '\n  });\n';
const errIdx = t.indexOf('coach-chat error', routeIdx);
const endIdx = errIdx < 0 ? -1 : t.indexOf(endMarker, errIdx);
if (endIdx < 0) {
  console.warn('[patch-coach-chat] could not find the end of the handler — skip');
  process.exit(0);
}
const end = endIdx + endMarker.length;

const handler = fs.readFileSync(path.join(__dirname, 'coach-chat-handler.txt'), 'utf8').replace(/\s+$/, '') + '\n';
t = t.slice(0, start) + handler + t.slice(end);
fs.writeFileSync(file, t);
console.log('[patch-coach-chat] coach-chat handler updated to v2');
