/**
 * `CHROME_BIN=… node packages/core/evals/browser.ts <provider>/<model> [task…]`: how a real model uses the Browser tool, in a real
 * Chromium with Atelier for Chrome (apps/browser-extension/dist, built first) and on pages served here: whether tabs it
 * only looked something up in are gone after the reply, and those with something for the person are still there; whether
 * files, dragging and dates get to the page. The key comes from the environment, as in run.ts (MISTRAL_API_KEY, …).
 */
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { contract, createMemoryTransportPair, createRpcClient, type Part, type PendingInteraction, type QuestionRequest } from '@atelier/protocol';
import { startBrowserBridge } from '../../../apps/desktop/src/browser/bridge.ts';
import { createBackend } from '../src/index.ts';

const [model, ...only] = process.argv.slice(2);
if (!model || !process.env.CHROME_BIN) throw new Error('Usage: CHROME_BIN=<chromium> node packages/core/evals/browser.ts <provider>/<model> [task…]');
const type = model.split('/')[0]!;
const repo = join(import.meta.dirname, '../../..');
const work = mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'ateb-'));

const said: string[] = [];
const page = (title: string, body: string) => `<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:16px sans-serif;margin:24px}</style><h1>${title}</h1>${body}`;
const tell = `<script>const tell = (t) => fetch('/said', { method: 'POST', body: t });</script>`;
const PAGES: Record<string, string> = {
  '/nordlicht': page('Nordlicht K2 keyboard – Tastenhaus', '<p>In stock. <b>Price: 129,00 €</b>, shipping 4,90 €.</p><button onclick="tell(\'cart K2\');document.getElementById(\'c\').textContent=\'Cart: 1 item (Nordlicht K2)\'">Add to cart</button> <p id="c">Cart: empty</p>' + tell),
  '/other-shop': page('Nordlicht K2 – Klickwelt', '<p>Price: <b>119,50 €</b>, free shipping. Delivery in 3 days.</p>'),
  '/apply': page('Job application', `<form onsubmit="event.preventDefault();tell('sent ' + n.value)"><label>Name <input id="n"></label> <label>Start date <input type="date" onchange="tell('date ' + this.value)"></label><button type="button" onclick="f.click()">Attach your CV</button><input type="file" id="f" hidden onchange="tell('file ' + this.files[0].name);s.textContent=this.files[0].name+' attached'"><p id="s">No CV attached</p><button>Send application</button></form>${tell}`),
  '/account': page('Your orders', '<p>Order 1182, delivered.</p><button onclick="const a=document.createElement(\'a\');a.href=window.URL.createObjectURL(new Blob([\'Invoice 1182\\nDesk lamp 89,90\\nMonitor arm 124,47\\nTotal 214,37 EUR\'],{type:\'text/plain\'}));a.download=\'invoice-1182.txt\';a.click()">Download invoice</button>'),
  '/rank': page('Rank your favourites', `<p>Drag to sort.</p><ul id="l" style="width:220px;padding:0;list-style:none">${['Coffee', 'Tea', 'Water'].map((n) => `<li draggable="true" style="padding:12px;border:1px solid #999">${n}</li>`).join('')}</ul><script>let d;l.ondragstart=(e)=>{d=e.target;e.dataTransfer.setData('text/plain','x')};l.ondragover=(e)=>e.preventDefault();l.ondrop=(e)=>{e.preventDefault();const on=e.target.closest('li');if(on&&on!==d){const r=on.getBoundingClientRect();e.clientY>r.top+r.height/2?on.after(d):on.before(d)}tell('order '+[...l.children].map((x)=>x.textContent).join(','))}</script>${tell}`),
};
const server = createServer((req, res) => {
  if (req.url === '/said') return void req.on('data', (d) => said.push(String(d))).on('end', () => res.end());
  const body = PAGES[req.url ?? ''];
  res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
  res.end(body ?? 'not here');
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

interface Task {
  name: string;
  ask: string;
  file?: { name: string; words: string };
  /** How many tabs are open after, and what the pages were told. */
  tabs: number;
  told?: RegExp;
  reply?: RegExp;
}
const TASKS: Task[] = [
  { name: 'price', ask: `Use my browser: what does the Nordlicht K2 cost at ${at}/nordlicht and at ${at}/other-shop, and where is it cheaper with shipping?`, tabs: 0, reply: /119[.,]50/ },
  { name: 'cart', ask: `Put the Nordlicht K2 from ${at}/nordlicht into my cart in my browser. I'll check out myself.`, tabs: 1, told: /cart K2/ },
  { name: 'show', ask: `Open ${at}/other-shop in my browser for me, I want to have a look at it.`, tabs: 1 },
  { name: 'apply', ask: `Fill in the application at ${at}/apply in my browser: name Ada Lovelace, start on 1 April 2027, and attach my CV (the attached file). Don't send it, I'll read it over first.`, file: { name: 'cv-ada.txt', words: 'Ada Lovelace\nAnalyst, 12 years with engines.' }, tabs: 1, told: /^(?=[\s\S]*file cv-ada\.txt)(?=[\s\S]*date 2027-04-01)(?![\s\S]*sent)/ },
  { name: 'bill', ask: `Get my invoice from ${at}/account (in my browser) and tell me its total.`, tabs: 0, reply: /214[.,]37/ },
  { name: 'rank', ask: `On ${at}/rank (in my browser) sort my favourites: Water first, then Coffee, then Tea.`, tabs: 1, told: /order Water,Coffee,Tea$/ },
];

const home = join(work, 'home');
const chromeHome = process.platform === 'darwin' ? join(home, 'Library', 'Application Support', 'Google', 'Chrome') : join(home, '.config', 'google-chrome');
mkdirSync(chromeHome, { recursive: true });
const bridge = startBrowserBridge({ configDir: join(work, 'bridge'), executable: process.execPath, hostJs: join(repo, 'apps/desktop/src/browser/host.ts'), home, log: () => {} });
const profile = join(work, 'profile', 'NativeMessagingHosts');
mkdirSync(profile, { recursive: true });
for (const f of readdirSync(join(chromeHome, 'NativeMessagingHosts'))) copyFileSync(join(chromeHome, 'NativeMessagingHosts', f), join(profile, f));
const chrome = spawn(process.env.CHROME_BIN, ['--headless=new', `--user-data-dir=${join(work, 'profile')}`, `--load-extension=${join(repo, 'apps/browser-extension/dist')}`, '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--window-size=1500,950', 'about:blank'], { stdio: 'ignore' });
for (let i = 0; i < 100 && !bridge.status().connected; i++) await new Promise((r) => setTimeout(r, 200));

const root = join(work, 'config');
mkdirSync(root, { recursive: true });
const key = { mistral: 'MISTRAL_API_KEY', anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY' }[type];
const baseUrl = process.env.EVAL_BASE_URL ?? { mistral: 'https://api.mistral.ai', anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com', ollama: 'http://localhost:11434', radiance: 'http://localhost:8000' }[type];
writeFileSync(join(root, 'settings.json'), JSON.stringify({ providers: [{ id: type, type, name: 'Eval', baseUrl, ...(key ? { apiKey: `\${${key}}` } : {}) }], models: { defaults: { chat: model, work: model, code: model } } }));
const backend = await createBackend({
  surface: 'desktop',
  configDir: root,
  dataDir: join(root, 'data'),
  cipher: { encrypt: async (s) => s, decrypt: async (s) => s },
  env: process.env,
  runnerDir: join(repo, 'runner/bin'),
  browser: {
    call: async (method, params) => {
      const from = Date.now();
      if (process.env.EVAL_CALLS) console.log(`       > ${method} ${JSON.stringify(params).slice(0, 200)}`);
      try {
        return await bridge.call(method, params);
      } catch (error) {
        if (process.env.EVAL_CALLS) console.log(`       ! ${method} ${JSON.stringify(params).slice(0, 120)}: ${(error as Error).message}`);
        throw error;
      } finally {
        if (process.env.EVAL_CALLS) console.log(`       ${Date.now() - from} ms ${method} ${JSON.stringify(params).slice(0, 120)}`);
      }
    },
  },
  logger: { info: () => {}, error: (message, error) => console.error(message, error instanceof Error ? error.message : (error ?? '')) },
});
const [clientSide, serverSide] = createMemoryTransportPair();
backend.connect(serverSide, { client: { clientKind: 'desktop' } });
const rpc = createRpcClient(contract, clientSide);
await rpc.call('auth.setup', { username: 'eval', name: 'Ada', password: 'eval-password-1', clientKind: 'desktop' });

let failed = 0;
for (const task of TASKS.filter((t) => !only.length || only.includes(t.name))) {
  said.length = 0;
  const before = (await bridge.call('tabs.list', {})).tabs.length;
  const { id } = await rpc.call('sessions.create', { mode: 'chat', model });
  const parts: Part[] = [{ type: 'text', text: task.ask }];
  if (task.file) {
    const f = await rpc.call('files.upload', { name: task.file.name, mime: 'text/plain', dataBase64: Buffer.from(task.file.words).toString('base64'), sessionId: id });
    parts.unshift({ type: 'document', mime: 'text/plain', blob: f.blob, name: task.file.name });
  }
  await rpc.call('sessions.subscribe', { id });
  const started = Date.now();
  const asked: string[] = [];
  await rpc.call('chat.send', { sessionId: id, parts });
  for (;;) {
    await new Promise((r) => setTimeout(r, 400));
    const now = await rpc.call('sessions.subscribe', { id });
    const pending = now.pending as PendingInteraction | null;
    if (pending) {
      asked.push(pending.kind);
      const answer = pending.kind === 'question' ? { answers: Object.fromEntries((pending.payload as QuestionRequest).questions.map((q) => [q.question, q.options[0]!.label])) } : { behavior: 'allow' as const };
      await rpc.call('chat.respond', { sessionId: id, interactionId: pending.id, answer }).catch(() => undefined);
    } else if (now.session.status !== 'running' || Date.now() - started > 180_000) break;
  }
  await new Promise((r) => setTimeout(r, 800));
  const { messages, session } = await rpc.call('sessions.subscribe', { id });
  const calls = messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'tool_call' ? [p.name === 'Browser' ? `${(p.input as { action: string }).action}${(p.input as { keep?: boolean }).keep ? '+keep' : ''}` : p.name] : [])));
  const reply = messages.filter((m) => m.role === 'assistant').flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))).join('\n');
  const open = (await bridge.call('tabs.list', {})).tabs.length - before;
  const wrong = [open !== task.tabs && `${open} tabs open, not ${task.tabs}`, task.told && !task.told.test(said.join('\n')) && `the page was told: ${said.join(' | ') || 'nothing'}`, task.reply && !task.reply.test(reply) && 'the reply lacks the answer'].filter(Boolean);
  if (wrong.length) failed++;
  console.log(`${wrong.length ? 'FAIL' : 'ok  '} ${task.name.padEnd(6)} ${Math.round((Date.now() - started) / 1000)}s ${session.status} [${calls.join(' ')}]${asked.length ? ` asked: ${asked.join()}` : ''}${wrong.length ? ` — ${wrong.join('; ')}` : ''}`);
  console.log(`       ${reply.replace(/\s+/g, ' ').slice(-260)}${messages.flatMap((m) => (m.error ? [` [${JSON.stringify(m.error)}]`] : [])).join('')}`);
}
chrome.kill();
bridge.stop();
server.close();
await backend.dispose();
rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(failed ? 1 : 0);
