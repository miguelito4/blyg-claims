// The composer's Connect flow in a real (headless) Chrome against a LOCAL
// Studio node, printing every page the browser lands on. Used to chase the
// "Connect needs a manual reload" report (Dec 2026); see docs in the header of
// scripts/oauth-probe.py for the protocol-level version.
//
// Studio only registers web clients with https, non-loopback redirect URIs, so
// serve _site over https as blyggi.test and map that name inside Chrome only:
//   chrome --headless=new --remote-debugging-port=9333 --user-data-dir=<tmp> \
//     --ignore-certificate-errors --host-resolver-rules="MAP blyggi.test 127.0.0.1"
//   node scripts/connect-e2e.mjs 9333 https://blyggi.test:8443/app/ http://localhost:8787/blyg/ <local password> [prelogin]
// `prelogin` first signs in to Studio and out again (an owner with Studio's
// service worker installed); TYPO=1 submits a wrong password first.
const [port, composer, studio, password, mode] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
const log = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Page.frameNavigated' && !m.params.frame.parentId) log.push(`nav ${m.params.frame.url}`);
  if (m.method === 'Network.responseReceived' && m.params.type === 'Document') log.push(`doc ${m.params.response.status} ${m.params.response.url.slice(0, 120)}`);
  if (m.method === 'Runtime.consoleAPICalled') log.push(`console ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
  if (m.method === 'Runtime.exceptionThrown') log.push(`exception ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
const url = () => evaluate('location.href');
const waitFor = async (pred, what, ms = 15000) => {
  const t = Date.now();
  while (Date.now() - t < ms) { try { if (await pred()) return true; } catch {} await sleep(250); }
  log.push(`TIMEOUT waiting for ${what} (at ${await url()})`);
  return false;
};
await send('Page.enable'); await send('Network.enable'); await send('Runtime.enable');

if (mode === 'prelogin') {
  // An owner who has used Studio before: the app (and its service worker) loaded once, then signed out.
  await send('Page.navigate', { url: `${studio}studio/login` });
  await waitFor(async () => (await evaluate('!!document.querySelector("input[name=password]")')), 'studio login');
  await evaluate(`document.querySelector('input[name=password]').value=${JSON.stringify(password)}; document.querySelector('form').submit(); true`);
  await waitFor(async () => !(await url()).includes('/login'), 'studio app');
  await sleep(4000);
  log.push(`sw: ${await evaluate('navigator.serviceWorker.getRegistrations().then(r=>r.map(x=>x.scope).join(","))')}`);
  await evaluate(`fetch('${studio}studio/logout',{method:'POST'}).then(r=>r.status)`);
  log.push('--- signed out; starting the composer flow');
}

await send('Page.navigate', { url: composer });
await waitFor(async () => (await evaluate('!!document.querySelector("form[data-connect] input")')), 'composer');
await evaluate(`(() => { const f=document.querySelector('form[data-connect]'); f.querySelector('input').value=${JSON.stringify(studio)}; f.requestSubmit(); return true; })()`);
await waitFor(async () => (await evaluate('!!document.querySelector("input[name=password]") || !!document.querySelector("button[value=allow]")')), 'login or consent');
log.push(`at: ${await url()}`);
if (process.env.TYPO && await evaluate('!!document.querySelector("input[name=password]")')) {
  await evaluate(`document.querySelector('input[name=password]').value='wrong'; document.querySelector('form').requestSubmit(); true`);
  await sleep(2500);
  log.push(`after typo: ${await url()} ${await evaluate('document.querySelector("[role=alert]")?.textContent ?? ""')} return_to=${(await evaluate('document.querySelector("input[name=return_to]")?.value ?? ""')).slice(0, 60)}`);
}
if (await evaluate('!!document.querySelector("input[name=password]")')) {
  await evaluate(`document.querySelector('input[name=password]').value=${JSON.stringify(password)}; document.querySelector('form').requestSubmit(); true`);
  await waitFor(async () => (await evaluate('!!document.querySelector("button[value=allow]")')), 'consent after login');
  log.push(`at: ${await url()}`);
}
await evaluate(`document.querySelector('button[value=allow]').click(); true`);
await waitFor(async () => (await url()).startsWith(composer.split('?')[0]) && (await evaluate('!!document.querySelector(".notice, .dot")')), 'composer connected', 15000);
await sleep(1500);
log.push(`final: ${await url()}`);
log.push(`notice: ${await evaluate('document.querySelector(".notice")?.textContent ?? "(none)"')}`);
log.push(`connected: ${await evaluate('document.querySelector(".conn")?.textContent.trim()')}`);
log.push(`session: ${await evaluate('Object.keys(sessionStorage).join(",")')}`);
console.log(log.join('\n'));
process.exit(0);
