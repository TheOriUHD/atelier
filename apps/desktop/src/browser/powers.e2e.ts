// What both browsers' end-to-end tests check of the things a person does with a mouse: files, dragging, hovering, menus,
// pages inside pages, questions a page asks. One page per thing, each writing down what it saw.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { BrowserElement } from '@atelier/protocol';
import type { BrowserBridge } from './bridge.ts';

const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><meta name="viewport" content="width=device-width"><style>body{font:16px sans-serif;margin:20px}</style></head><body><h1>${title}</h1>${body}</body></html>`;
const SAY = `<script>const say = (t) => { const p = document.createElement('p'); p.textContent = t; document.getElementById('said').append(p); };
const about = async (files) => { for (const f of files) say('got ' + f.name + ' ' + f.type + ' ' + f.size + ' ' + (await f.text()).slice(0, 20)); };</script>`;

const PAGES: Record<string, string> = {
  '/files': page('Files', `<div id="said"></div>${SAY}
<label for="plain">Your report</label> <input type="file" id="plain" accept=".pdf,.txt">
<button id="hidden-button" type="button">Attach a photo</button><input type="file" id="hidden" hidden multiple>
<button id="made" type="button">Import</button>
<div id="zone" style="position:fixed;left:600px;top:300px;width:320px;height:120px;border:2px dashed #999">Drag files here</div>
<script>
document.getElementById('plain').addEventListener('change', (e) => { say('field'); about(e.target.files); });
document.getElementById('hidden').addEventListener('change', (e) => { say('hidden field'); about(e.target.files); });
document.getElementById('hidden-button').onclick = () => document.getElementById('hidden').click();
document.getElementById('made').onclick = () => { const i = document.createElement('input'); i.type = 'file'; i.onchange = () => { say('made field'); about(i.files); }; i.click(); };
const zone = document.getElementById('zone');
zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.style.background = '#eee'; });
zone.addEventListener('drop', (e) => { e.preventDefault(); say('dropped'); about(e.dataTransfer.files); });
</script>`),
  '/drag': page('Drag', `<div id="said"></div>${SAY}
<ul id="list" style="list-style:none;padding:0;width:200px"><li draggable="true" style="padding:12px;border:1px solid #999">First</li><li draggable="true" style="padding:12px;border:1px solid #999">Second</li><li draggable="true" style="padding:12px;border:1px solid #999">Third</li></ul>
<div id="track" role="slider" tabindex="0" aria-label="Volume" style="position:relative;width:300px;height:20px;background:#ddd;touch-action:none"><div id="knob" role="button" aria-label="Knob" style="position:absolute;left:0;width:20px;height:20px;background:#333"></div></div>
<div id="swipe" role="button" aria-label="Gallery" style="width:300px;height:80px;background:#cde;margin-top:20px;touch-action:none">Swipe me</div>
<script>
let carried; const list = document.getElementById('list');
list.addEventListener('dragstart', (e) => { carried = e.target; e.dataTransfer.setData('text/plain', carried.textContent); });
list.addEventListener('dragover', (e) => e.preventDefault());
list.addEventListener('drop', (e) => { e.preventDefault(); const on = e.target.closest('li'); if (on && on !== carried) on.after(carried); say('order ' + [...list.children].map((l) => l.textContent).join(' ') + ' with ' + e.dataTransfer.getData('text/plain')); });
const knob = document.getElementById('knob'); let from = null, moves = 0;
knob.addEventListener('pointerdown', (e) => { from = e.clientX; moves = 0; });
window.addEventListener('pointermove', (e) => { if (from !== null) { moves++; knob.style.left = Math.max(0, Math.min(280, e.clientX - from)) + 'px'; } });
window.addEventListener('pointerup', () => { if (from !== null) say('knob ' + parseInt(knob.style.left) + ' in ' + (moves > 5 ? 'many' : moves) + ' moves'); from = null; });
let start = null; const swipe = document.getElementById('swipe');
swipe.addEventListener('touchstart', (e) => { start = e.touches[0].clientX; });
swipe.addEventListener('touchend', (e) => { say('swiped ' + (e.changedTouches[0].clientX < start ? 'left' : 'right')); });
</script>`),
  '/more': page('More', `<div id="said"></div>${SAY}
<div id="menu" style="display:inline-block"><button type="button">Products</button><div id="items" style="display:none"><a href="#laptops">Laptops</a></div></div>
<button id="ask" type="button">Delete it</button> <button id="late" type="button">Load</button>
<div id="card" style="cursor:pointer;width:200px;padding:10px">Plain clickable card</div>
<div id="right" role="button" tabindex="0">Right-click me</div>
<label>Day <input type="date" id="day"></label> <label>Loudness <input type="range" id="loud" min="0" max="10" value="2"></label> <label><input type="checkbox" id="tick"> Agree</label>
<shop-card></shop-card>
<div style="position:relative"><button id="under" type="button">Under a banner</button><div id="cover" aria-label="Cookie banner" style="position:absolute;inset:0;background:#fffc"></div></div>
<script>
const items = document.getElementById('items'); const menu = document.getElementById('menu');
menu.addEventListener('mouseover', () => { items.style.display = 'block'; });
document.getElementById('ask').onclick = () => say(confirm('Really delete it?') ? 'deleted' : 'kept');
document.getElementById('late').onclick = () => setTimeout(() => say('loaded at last'), 900);
document.getElementById('card').onclick = () => say('card clicked');
document.getElementById('right').addEventListener('contextmenu', (e) => { say('menu ' + e.button + (e.shiftKey ? ' with shift' : '')); });
for (const id of ['day', 'loud']) document.getElementById(id).addEventListener('change', (e) => say(id + ' ' + e.target.value));
document.getElementById('tick').addEventListener('change', (e) => say('tick ' + e.target.checked));
customElements.define('shop-card', class extends HTMLElement { connectedCallback() { const r = this.attachShadow({ mode: 'open' }); r.innerHTML = '<p>In the shadow</p><input aria-label="Coupon"><button type="button">Add to bag</button>'; r.querySelector('button').onclick = () => say('bagged ' + r.querySelector('input').value); } });
</script>`),
  '/outer': page('Outer', `<div style="height:1200px"></div><iframe src="INNER/inner" title="Booking" style="width:500px;height:300px;border:5px solid #333;padding:7px"></iframe>`),
  '/inner': page('Inner', `<div id="said"></div>${SAY}<form id="f"><label for="who">Guest name</label> <input id="who"> <button id="book" type="button">Book</button></form><script>document.getElementById('f').onsubmit = (e) => { e.preventDefault(); say('entered ' + document.getElementById('who').value); };document.getElementById('book').onclick = () => say('booked for ' + document.getElementById('who').value);</script>`),
  '/get': page('Get', `<div id="said"></div>${SAY}<script>document.cookie = 'who=ada; path=/';</script>
<a href="/invoice">Invoice</a> <a href="/manual.pdf">Manual</a> <a href="/second-page">Terms</a>
<button id="export" type="button">Export as CSV</button> <button id="slow" type="button">Prepare report</button>
<button type="button" onclick="const a=document.createElement('a');a.href=window.URL.createObjectURL(new Blob(['Total 5'],{type:'text/plain'}));a.download='bill.txt';a.click()">Get bill</button>
<form method="post" action="/made"><button>Make an archive</button></form>
<script>
document.getElementById('export').onclick = () => { const a = document.createElement('a'); const u = URL.createObjectURL(new Blob(['name;price\\nK2;129'], { type: 'text/csv' })); a.href = u; a.download = 'prices.csv'; a.dispatchEvent(new MouseEvent('click')); URL.revokeObjectURL(u); };
document.getElementById('slow').onclick = () => setTimeout(() => { const a = document.createElement('a'); a.href = '/manual.pdf'; a.download = 'report 2026.pdf'; document.body.append(a); a.click(); a.remove(); }, 1200);
</script>`),
  '/second-page': page('Terms', '<p>Only words.</p>'),
  '/log': page('Log', `<p id="w"></p><button type="button" id="ask">Ask</button><script>console.error('something broke', 42); const w = () => { document.getElementById('w').textContent = 'width ' + innerWidth; }; w(); addEventListener('resize', w); document.getElementById('ask').onclick = () => fetch('/missing.json');</script>`),
};

export interface Pages {
  base: string;
  stop(): void;
}

export async function servePages(): Promise<Pages> {
  const server = createServer((req, res) => {
    const file = (name: string, mime: string, words: string, how = 'attachment') => {
      res.writeHead(200, { 'content-type': mime, 'content-disposition': `${how}; ${name}` });
      res.end(words);
    };
    // The invoice only for whoever is signed in, as a shop has it.
    if (req.url === '/invoice') return req.headers.cookie?.includes('who=ada') ? file("filename=\"x.pdf\"; filename*=UTF-8''Rechnung%20M%C3%A4rz.pdf", 'application/pdf', '%PDF for ada') : void res.writeHead(403).end('no');
    if (req.url === '/manual.pdf') return file('', 'application/pdf', '%PDF manual', 'inline');
    if (req.url === '/made' && req.method === 'POST') return file('filename=archive.zip', 'application/zip', 'PK made');
    const body = PAGES[req.url ?? ''];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    // The embedded page comes from another origin, as a booking widget or a payment form does.
    res.end(body?.replace('INNER', `http://localhost:${(server.address() as { port: number }).port}`) ?? 'not here');
  });
  await new Promise<void>((r) => server.listen(0, () => r()));
  return { base: `http://127.0.0.1:${(server.address() as { port: number }).port}`, stop: () => server.close() };
}

export function powers(get: () => { call: BrowserBridge['call']; pages: Pages; chrome: boolean }): void {
  const call: BrowserBridge['call'] = (method, params) => get().call(method, params);
  const open = async (path: string) => (await call('tabs.open', { url: get().pages.base + path, session: { id: path, title: path } })).tab;
  const all = async (tab: number) => (await call('page.read', { tab })).elements!;
  const ref = async (tab: number, name: RegExp, role?: string) => {
    const list: BrowserElement[] = await all(tab);
    const found = list.find((e) => name.test(e.name) && (!role || e.role === role));
    if (!found) throw new Error(`No ${name}: ${JSON.stringify(list.map((e) => `${e.role} ${e.name}`))}`);
    return found.ref;
  };
  const text = async (tab: number) => (await call('page.read', { tab, elements: false })).text ?? '';
  const file = async (tab: number, id: string, name: string, words: string) => {
    const data = Buffer.from(words).toString('base64');
    await call('page.file', { tab, file: id, name, mime: 'text/plain', data: data.slice(0, 8) });
    await call('page.file', { tab, file: id, name, mime: 'text/plain', data: data.slice(8), last: true });
  };

  it('gives files to a field, through the button that opens the picker, and dropped on an area', async () => {
    const tab = await open('/files');
    expect((await all(tab)).filter((e) => e.role === 'file field').map((e) => `${e.name} = ${e.value}`)).toEqual(['Your report = no file yet (takes .pdf,.txt)', expect.stringContaining('no file yet (several)')]);
    await file(tab, 'a', 'report.txt', 'hello from the chat');
    expect(await call('page.upload', { tab, ref: await ref(tab, /Your report/), files: ['a'] })).toMatchObject({ how: 'chosen' });
    await expect.poll(() => text(tab)).toContain('field\n\ngot report.txt text/plain 19 hello from the chat');
    await file(tab, 'b', 'one.txt', 'one more file');
    await file(tab, 'c', 'two.txt', 'and another one');
    await call('page.upload', { tab, ref: await ref(tab, /Attach a photo/, 'button'), files: ['b', 'c'] });
    await expect.poll(() => text(tab)).toContain('hidden field\n\ngot one.txt text/plain 13 one more file\n\ngot two.txt');
    await file(tab, 'd', 'import.txt', 'a field never shown');
    await call('page.upload', { tab, ref: await ref(tab, /Import/), files: ['d'] });
    await expect.poll(() => text(tab)).toContain('made field\n\ngot import.txt');
    await file(tab, 'e', 'dropped.txt', 'let go over the area');
    const shot = await call('page.screenshot', { tab, maxWidth: 700 });
    expect(shot.width).toBe(700);
    // The area's middle as a point of the scaled picture.
    const scale = shot.width / (await call('page.screenshot', { tab, maxWidth: 4_000 })).width;
    await call('page.screenshot', { tab, maxWidth: 700 });
    const zone = { x: 760 * scale, y: 360 * scale };
    expect(await call('page.upload', { tab, ...zone, files: ['e'] })).toMatchObject({ how: 'dropped' });
    await expect.poll(() => text(tab)).toContain('dropped\n\ngot dropped.txt text/plain 20 let go over the area');
    // One file for a field that takes one, and a page without any place for files, say so.
    await file(tab, 'f', 'x.txt', 'xxxxxxxxxx');
    await file(tab, 'g', 'y.txt', 'yyyyyyyyyy');
    await expect(call('page.upload', { tab, ref: await ref(tab, /Your report/), files: ['f', 'g'] })).rejects.toThrow('it takes one file, not 2');
  }, 60_000);

  it('drags with the page’s own drag and drop, with the mouse, and swipes with a finger', async () => {
    const tab = await open('/drag');
    await call('page.drag', { tab, ref: await ref(tab, /First/), to: { ref: await ref(tab, /Third/) } });
    await expect.poll(() => text(tab)).toContain('order Second Third First with First');
    const knob = await ref(tab, /Knob/);
    await call('page.drag', { tab, ref: knob, to: { ref: await ref(tab, /Volume/) } });
    await expect.poll(() => text(tab)).toMatch(/knob 1[34]\d in many moves/);
    const gallery = await ref(tab, /Gallery/);
    await call('page.drag', { tab, ref: gallery, to: { x: 30, y: 300 }, touch: true });
    if (get().chrome) await expect.poll(() => text(tab)).toContain('swiped left');
  }, 40_000);

  it('hovers, clicks plain boxes, right-clicks, sets dates and sliders, waits, and works inside a component', async () => {
    const tab = await open('/more');
    const hovered = await call('page.hover', { tab, ref: await ref(tab, /Products/) });
    expect(hovered.note).toBeUndefined();
    expect((await all(tab)).some((e) => e.name === 'Laptops')).toBe(true);
    await call('page.click', { tab, ref: await ref(tab, /Plain clickable card/, 'clickable') });
    await call('page.click', { tab, ref: await ref(tab, /Right-click me/), button: 'right', modifiers: ['shift'] });
    await call('page.set', { tab, ref: await ref(tab, /Day/), value: '2027-03-31' });
    await call('page.set', { tab, ref: await ref(tab, /Loudness/), value: '7' });
    await call('page.set', { tab, ref: await ref(tab, /Agree/), value: 'on' });
    await expect(call('page.set', { tab, ref: await ref(tab, /Day/), value: 'tomorrow' })).rejects.toThrow(/isn't a date it takes \(2027-03-31\)/);
    await call('page.type', { tab, ref: await ref(tab, /Coupon/), text: 'TENOFF' });
    await call('page.click', { tab, ref: await ref(tab, /Add to bag/) });
    const said = await text(tab);
    for (const words of ['card clicked', 'menu 2 with shift', 'day 2027-03-31', 'loud 7', 'tick true', 'bagged TENOFF', 'In the shadow']) expect(said).toContain(words);
    await call('page.click', { tab, ref: await ref(tab, /^Load$/) });
    expect(await call('page.wait', { tab, text: 'loaded at last' })).toMatchObject({ met: true });
    expect(await call('page.wait', { tab, text: 'never comes', ms: 600 })).toMatchObject({ met: false });
    // What covers a button is said.
    expect((await call('page.click', { tab, ref: await ref(tab, /Under a banner/) })).note).toContain('Cookie banner');
  }, 40_000);

  it('goes on in a tab nobody has seen for a while, without waiting for the cursor’s show, also in a later turn', async () => {
    const tab = await open('/more');
    const session = { id: '/more', title: 'More' };
    const quickly = async (work: () => Promise<unknown>) => {
      const from = Date.now();
      await work();
      expect(Date.now() - from).toBeLessThan(2_500);
    };
    await call('overlay.step', { session, tab, step: 'Opening…' });
    const card = await ref(tab, /Plain clickable card/);
    // The model thinks. Chrome puts tabs in a collapsed group to sleep in that time.
    await new Promise((r) => setTimeout(r, 4_000));
    await call('overlay.step', { session, tab, step: 'Clicking…' });
    await quickly(() => call('page.click', { tab, ref: card }));
    expect(await text(tab)).toContain('card clicked');
    // The turn ends: its group is folded away, and asleep when the next one comes.
    await call('overlay.end', { session: session.id, state: 'done' });
    await new Promise((r) => setTimeout(r, 4_000));
    await quickly(() => call('page.hover', { tab, ref: card }));
    await quickly(() => call('page.read', { tab }));
  }, 25_000);

  it('downloads what is behind a link, a button and a form, with the person’s sign-in, and says when there is no file', async () => {
    const tab = await open('/get');
    const content = async (got: { file?: { id: string; name: string; mime: string; size: number } }) => {
      const { data, last } = await call('page.downloaded', { tab, file: got.file!.id, at: 0 });
      expect(last).toBe(true);
      const words = Buffer.from(data, 'base64').toString();
      expect(words.length).toBe(got.file!.size);
      return `${got.file!.name} | ${got.file!.mime} | ${words}`;
    };
    const { base } = get().pages;
    // A plain click on such a button: held back, and said.
    expect((await call('page.click', { tab, ref: await ref(tab, /Export as CSV/) })).note).toContain('This saves a file, "prices.csv". It was held back: use download');
    if (get().chrome) expect((await call('page.click', { tab, ref: await ref(tab, /Invoice/) })).note).toContain('That loaded a file');
    expect(await content(await call('page.download', { tab, ref: await ref(tab, /Invoice/) }))).toBe('Rechnung März.pdf | application/pdf | %PDF for ada');
    // A PDF that would open in the tab: the page stays where it is.
    expect(await content(await call('page.download', { tab, ref: await ref(tab, /Manual/) }))).toBe('manual.pdf | application/pdf | %PDF manual');
    expect((await call('page.read', { tab })).url).toBe(`${base}/get`);
    expect(await content(await call('page.download', { tab, ref: await ref(tab, /Export as CSV/) }))).toBe('prices.csv | text/csv | name;price\nK2;129');
    expect(await content(await call('page.download', { tab, ref: await ref(tab, /Prepare report/) }))).toBe('report 2026.pdf | application/pdf | %PDF manual');
    expect((await call('page.click', { tab, ref: await ref(tab, /Get bill/) })).note).toContain('"bill.txt"');
    expect(await content(await call('page.download', { tab, ref: await ref(tab, /Get bill/) }))).toBe('bill.txt | text/plain | Total 5');
    if (get().chrome) expect(await content(await call('page.download', { tab, ref: await ref(tab, /Make an archive/) }))).toBe('archive.zip | application/zip | PK made');
    expect(await content(await call('page.download', { tab, url: `${base}/invoice` }))).toContain('for ada');
    await expect(call('page.download', { tab, url: `${base}/nothing` })).rejects.toThrow('404');
    if (get().chrome) {
      const pdf = await call('page.download', { tab, pdf: true });
      expect(pdf.file!.name).toBe('Get.pdf');
      expect(pdf.file!.size).toBeGreaterThan(1_000);
    }
    await expect(call('page.download', { tab, ref: await ref(tab, /Terms/) })).rejects.toThrow(/No file came of it: it opened .*second-page/);
  }, 45_000);

  it('answers what a page asks instead of hanging on it, and says so', async () => {
    const tab = await open('/more');
    const ask = await ref(tab, /Delete it/);
    expect((await call('page.click', { tab, ref: ask })).note).toContain('The page asked: "Really delete it?" It was answered with Cancel');
    expect(await text(tab)).toContain('kept');
    expect((await call('page.click', { tab, ref: ask, accept: true })).note).toContain('answered with OK');
    expect(await text(tab)).toContain('deleted');
  }, 30_000);

  it('reads and uses a page embedded from another site, scrolled to first', async () => {
    const tab = await open('/outer');
    await expect.poll(async () => (await all(tab)).map((e) => `${e.name} in ${e.frame}`)).toContain('Guest name in localhost');
    await call('page.type', { tab, ref: await ref(tab, /Guest name/), text: 'Ada' });
    await call('page.click', { tab, ref: await ref(tab, /^Book$/) });
    await expect.poll(() => text(tab)).toContain('booked for Ada');
    await call('page.type', { tab, ref: await ref(tab, /Guest name/), text: 'Grace', replace: true, submit: true });
    await expect.poll(() => text(tab)).toContain('entered Grace');
    expect(await text(tab)).toContain('[Embedded from localhost]');
  }, 30_000);

  it('takes pictures of one element, larger, and of the whole page, and a click in either lands', async () => {
    const tab = await open('/more');
    const card = await ref(tab, /Plain clickable card/);
    const one = await call('page.screenshot', { tab, ref: card });
    expect([one.width, one.height].map((n) => Math.round(n / 10))).toEqual([Math.round((244 * 2) / 10), expect.any(Number)]);
    await call('page.click', { tab, x: one.width / 2, y: one.height / 2 });
    expect(await text(tab)).toContain('card clicked');
    const outer = await open('/outer');
    const whole = await call('page.screenshot', { tab: outer, full: true, maxWidth: 4_000 });
    expect(whole.height).toBeGreaterThan(1_500);
    const shots = process.env.BROWSER_E2E_SHOTS;
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    writeFileSync(join(shots, 'one.jpg'), Buffer.from(one.data, 'base64'));
    writeFileSync(join(shots, 'whole.jpg'), Buffer.from(whole.data, 'base64'));
  }, 30_000);
}
