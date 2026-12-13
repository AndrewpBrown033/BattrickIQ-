/**
 * Replace the /api/coach-chat handler in server.ts with the handler (scripts/coach-chat-handler.txt).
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
if (t.includes('/* coach-chat v4 */')) {
  console.log('[patch-coach-chat] already v4');
  process.exit(0);
}

const routeIdx = t.indexOf('app.post("/api/coach-chat"');
if (routeIdx < 0) {
  console.warn('[patch-coach-chat] no /api/coach-chat route found — skip');
  process.exit(0);
}
// Start of the route: include every comment line directly above it (the old handler's "/* coach-chat vN */" and
// "// Coach Jarvis ..." notes). The new handler brings its own comment, so none are left behind or piled up.
let start = t.lastIndexOf('\n', routeIdx) + 1;
for (;;) {
  if (start <= 0) break;
  const prevStart = t.lastIndexOf('\n', start - 2) + 1;
  const prevLine = t.slice(prevStart, start - 1);
  if (/^\s*(\/\/|\/\*|\*)/.test(prevLine) || /\*\/\s*$/.test(prevLine)) start = prevStart;
  else break;
}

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
console.log('[patch-coach-chat] coach-chat handler updated to v4');
