/**
 * What a widget's script runs in: the same source on the iPhone, the iPad and the Mac (JavaScriptCore), in the preview
 * (an iframe without an origin) and on the server, where every new version is tried first (QuickJS). It knows no host: the
 * host gives it `__emit(id, kind, json)` and answers with `__settle(id, ok, json)`; everything that crosses is JSON.
 *
 * It is text, not code of ours, because it runs inside those engines. Plain ES2020, no backticks. The iOS app carries a
 * copy (apps/ios/Shared/Widgets/widget-runtime.js), which widget-runtime.test.ts keeps the same.
 */

/** Icon names a widget may use, with Apple's symbol for each; the preview draws them with Lucide, whose names they are. */
export const WIDGET_ICONS: Record<string, string> = {
  'alarm-clock': 'alarm', 'arrow-down': 'arrow.down', 'arrow-left': 'arrow.left', 'arrow-right': 'arrow.right', 'arrow-up': 'arrow.up', 'arrow-up-right': 'arrow.up.right',
  baby: 'figure.and.child.holdinghands', banknote: 'banknote', 'battery-full': 'battery.100', bed: 'bed.double', bell: 'bell', bike: 'bicycle', book: 'book', 'book-open': 'book.pages', bookmark: 'bookmark', brain: 'brain', briefcase: 'briefcase', bus: 'bus',
  cake: 'birthday.cake', calendar: 'calendar', camera: 'camera', car: 'car', cat: 'cat', 'chart-line': 'chart.xyaxis.line', check: 'checkmark', 'chevron-down': 'chevron.down', 'chevron-left': 'chevron.left', 'chevron-right': 'chevron.right', 'chevron-up': 'chevron.up', circle: 'circle', 'circle-check': 'checkmark.circle', clock: 'clock', cloud: 'cloud', 'cloud-fog': 'cloud.fog', 'cloud-lightning': 'cloud.bolt', 'cloud-rain': 'cloud.rain', 'cloud-snow': 'cloud.snow', 'cloud-sun': 'cloud.sun', code: 'chevron.left.forwardslash.chevron.right', coffee: 'cup.and.saucer', coins: 'dollarsign.circle', 'credit-card': 'creditcard',
  dice: 'dice', dog: 'dog', droplet: 'drop', droplets: 'humidity', dumbbell: 'dumbbell', ellipsis: 'ellipsis', euro: 'eurosign', eye: 'eye', 'file-text': 'doc.text', film: 'film', fish: 'fish', flag: 'flag', flame: 'flame', flower: 'camera.macro', folder: 'folder', footprints: 'figure.walk', fuel: 'fuelpump',
  gamepad: 'gamecontroller', gift: 'gift', globe: 'globe', 'graduation-cap': 'graduationcap', hammer: 'hammer', headphones: 'headphones', heart: 'heart', 'heart-pulse': 'waveform.path.ecg', house: 'house', image: 'photo', info: 'info.circle', key: 'key', laptop: 'laptopcomputer', leaf: 'leaf', lightbulb: 'lightbulb', link: 'link', list: 'list.bullet', lock: 'lock',
  mail: 'envelope', map: 'map', 'map-pin': 'mappin.and.ellipse', 'message-circle': 'bubble.left', mic: 'microphone', minus: 'minus', moon: 'moon', mountain: 'mountain.2', music: 'music.note', newspaper: 'newspaper', package: 'shippingbox', palette: 'paintpalette', pause: 'pause', 'paw-print': 'pawprint', pencil: 'pencil', phone: 'phone', pill: 'pills', plane: 'airplane', play: 'play', plug: 'powerplug', plus: 'plus', power: 'power', quote: 'quote.opening',
  receipt: 'receipt', 'refresh-cw': 'arrow.clockwise', 'rotate-ccw': 'arrow.counterclockwise', search: 'magnifyingglass', send: 'paperplane', settings: 'gearshape', shield: 'shield', ship: 'ferry', shirt: 'tshirt', 'shopping-bag': 'bag', 'shopping-cart': 'cart', shuffle: 'shuffle', snowflake: 'snowflake', sparkles: 'sparkles', sprout: 'leaf.arrow.trianglehead.clockwise', square: 'square', 'square-check': 'checkmark.square', star: 'star', sun: 'sun.max', sunrise: 'sunrise', sunset: 'sunset',
  target: 'target', tent: 'tent', thermometer: 'thermometer.medium', 'thumbs-up': 'hand.thumbsup', ticket: 'ticket', timer: 'timer', 'train-front': 'tram', 'trash-2': 'trash', 'trending-down': 'chart.line.downtrend.xyaxis', 'trending-up': 'chart.line.uptrend.xyaxis', 'triangle-alert': 'exclamationmark.triangle', trophy: 'trophy', truck: 'truck.box', tv: 'tv', umbrella: 'umbrella', undo: 'arrow.uturn.backward', user: 'person', users: 'person.2', utensils: 'fork.knife', wallet: 'wallet.bifold', waves: 'water.waves', wifi: 'wifi', wind: 'wind', wrench: 'wrench.adjustable', x: 'xmark', zap: 'bolt',
};

/** Colours by name; each device draws its own, right in light and dark. */
export const WIDGET_COLORS = ['ink', 'muted', 'faint', 'accent', 'paper', 'red', 'orange', 'yellow', 'green', 'mint', 'teal', 'blue', 'indigo', 'purple', 'pink', 'brown', 'gray', 'white', 'black', 'clear'] as const;

export const WIDGET_RUNTIME = String.raw`(function (G) {
'use strict';
var emit = G.__emit, waiting = {}, next = 1, def = null, notes = [], icons = null;
var COLORS = '${WIDGET_COLORS.join(' ')}'.split(' ');
var BOX = 'padding background radius width height grow align opacity border color size weight font label private'.split(' ');
var OWN = { VStack: 'gap', HStack: 'gap', ZStack: '', Grid: 'columns gap', Text: 'text lines fit textAlign caps strike', Time: 'at style lines fit textAlign', Icon: 'name fill', Image: 'url fit', Ring: 'value line track', Bar: 'value track', Chart: 'type values labels goal line highlight', Button: 'do with', Link: 'url', Spacer: 'min', Divider: '', Box: '' };
function note(text) { if (notes.length < 40 && notes.indexOf(text) < 0) notes.push(text); }
function isNode(v) { return !!v && typeof v === 'object' && typeof v.t === 'string' && Array.isArray(v.c); }
function color(v, where) {
  if (typeof v === 'string') {
    if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return v.length === 4 ? '#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3] : v;
    if (COLORS.indexOf(v) >= 0) return v;
  } else if (v && typeof v === 'object' && !Array.isArray(v) && v.light && v.dark) return { light: color(v.light, where), dark: color(v.dark, where) };
  note(where + ': ' + JSON.stringify(v) + ' is no colour. Use #RRGGBB, a name (' + COLORS.join(', ') + ') or { light, dark }.');
  return 'ink';
}
function paint(v, where) { return Array.isArray(v) ? v.slice(0, 4).map(function (c) { return color(c, where); }) : color(v, where); }
function number(v, where, fallback) {
  if (typeof v === 'number' && isFinite(v)) return v;
  note(where + ' must be a number, not ' + (typeof v === 'number' ? String(v) : JSON.stringify(v)) + '.');
  return fallback;
}
var PLAIN = ['size', 'width', 'height', 'opacity', 'gap', 'lines', 'line', 'min', 'columns', 'value', 'at', 'goal', 'highlight'];
function make(type, lead) {
  var known = BOX.concat(OWN[type].split(' '));
  return function () {
    var p = {}, c = [], words = [], args = Array.prototype.slice.call(arguments);
    if (lead) { var first = args.shift(); if (first !== undefined && first !== null) { if (typeof first === 'object' && !(first instanceof Date) && !Array.isArray(first)) args.unshift(first); else p[lead] = first instanceof Date ? first.getTime() : first; } }
    (function add(list) {
      list.forEach(function (v) {
        if (v === null || v === undefined || v === false || v === true) return;
        if (Array.isArray(v)) return add(v);
        if (typeof v === 'string' || typeof v === 'number') { if (type === 'Text') words.push(String(v)); else c.push(G.Text(String(v))); return; }
        if (isNode(v)) { c.push(v); return; }
        if (typeof v === 'object') Object.keys(v).forEach(function (k) {
          if (v[k] === undefined || v[k] === null) return;
          if (known.indexOf(k) < 0) return note(type + ' has no "' + k + '"; it takes ' + known.filter(Boolean).join(', ') + '.');
          p[k] = v[k];
        });
      });
    })(args);
    if (type === 'Text') p.text = (p.text === undefined ? '' : String(p.text)) + words.join('');
    PLAIN.forEach(function (k) { if (p[k] !== undefined) p[k] = number(p[k], type + ' ' + k, 0); });
    ['color', 'track'].forEach(function (k) { if (p[k] !== undefined) p[k] = color(p[k], type + ' ' + k); });
    if (p.background !== undefined) p.background = paint(p.background, type + ' background');
    if (p.border !== undefined) p.border = { color: color(p.border.color || p.border, type + ' border'), width: p.border.width || 1 };
    if (p.radius !== undefined && p.radius !== 'round') p.radius = number(p.radius, type + ' radius', 0);
    if (p.padding !== undefined) {
      var q = p.padding, all = typeof q === 'number' ? q : 0;
      if (typeof q !== 'object') q = {};
      var side = function (a, b) { var v = q[a] !== undefined ? q[a] : q[b] !== undefined ? q[b] : all; return typeof v === 'number' && isFinite(v) ? v : 0; };
      p.padding = { top: side('top', 'y'), bottom: side('bottom', 'y'), left: side('left', 'x'), right: side('right', 'x') };
    }
    if (type === 'Icon') { p.name = String(p.name); if (icons && icons.indexOf(p.name) < 0) note('There is no icon "' + p.name + '". ' + near(p.name)); }
    if ((type === 'Ring' || type === 'Bar') && p.value === undefined) note(type + ' needs a share from 0 to 1 first.');
    if (type === 'Chart') {
      p.values = (Array.isArray(p.values) ? p.values : []).slice(0, 200).map(function (v) { return v === null ? null : number(v, 'Chart values', 0); });
      if (p.labels) p.labels = p.labels.slice(0, 200).map(String);
      if (['bar', 'line', 'area'].indexOf(p.type || 'bar') < 0) { note('Chart type is bar, line or area.'); p.type = 'bar'; }
    }
    if (type === 'Button') {
      if (!def || !def.actions || typeof def.actions[p.do] !== 'function') note('Button: there is no action "' + p.do + '".');
      p.with = p.with === undefined ? null : p.with;
      if (!c.length) note('A Button needs something in it to tap.');
    }
    if ((type === 'Image' || type === 'Link') && typeof p.url === 'string' && !/^https:\/\//.test(p.url)) note(type + ' takes an https address, not ' + p.url.slice(0, 80) + '.');
    return { t: type, p: p, c: c };
  };
}
function near(name) {
  var part = name.split('-').filter(function (w) { return w.length > 2; });
  var close = icons.filter(function (i) { return part.some(function (w) { return i.indexOf(w) >= 0; }); }).slice(0, 6);
  return close.length ? 'Close: ' + close.join(', ') + '.' : 'All: ' + icons.join(', ') + '.';
}
Object.keys(OWN).forEach(function (t) { G[t] = make(t, { Text: 'text', Time: 'at', Icon: 'name', Image: 'url', Link: 'url', Ring: 'value', Bar: 'value' }[t]); });

function effect(kind, payload) {
  return new Promise(function (resolve, reject) { var id = next++; waiting[id] = [resolve, reject]; emit(id, kind, JSON.stringify(payload)); });
}
G.__settle = function (id, ok, json) {
  var w = waiting[id]; delete waiting[id];
  if (w) { if (ok) w[0](JSON.parse(json)); else w[1](new Error(JSON.parse(json))); }
};
G.fetch = function (url, init) {
  init = init || {};
  var headers = {}; Object.keys(init.headers || {}).forEach(function (k) { headers[k] = String(init.headers[k]); });
  return effect('fetch', { url: String(url), method: String(init.method || 'GET').toUpperCase(), headers: headers, body: init.body === undefined ? undefined : String(init.body) }).then(function (r) {
    return { status: r.status, ok: r.status >= 200 && r.status < 300, text: function () { return Promise.resolve(r.body); }, json: function () { return Promise.resolve().then(function () { return JSON.parse(r.body); }); } };
  });
};
G.ask = function (prompt, system) { return effect('ask', { prompt: String(prompt), system: system ? String(system) : undefined }).then(function (r) { return r.text; }); };
G.console = { log: function () {}, warn: function () {}, error: function () {}, info: function () {} };

G.widget = function (d) {
  if (!d || typeof d !== 'object') throw new Error('widget() takes one object.');
  if (typeof d.view !== 'function') throw new Error('The widget needs a view(ctx) that returns what it shows.');
  def = d;
};
function pad(n) { return (n < 10 ? '0' : '') + n; }
function context(json) {
  var ctx = JSON.parse(json), initial = JSON.parse(JSON.stringify(def.state || {}));
  ctx.state = Object.assign(initial, ctx.state || {});
  if (ctx.today === undefined) { var d = new Date(ctx.now); ctx.today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  return ctx;
}
function need() { if (!def) throw new Error('The script must call widget({ … }) once.'); }
G.__about = function (names) {
  need(); icons = names ? JSON.parse(names) : null;
  var hosts = (Array.isArray(def.hosts) ? def.hosts : []).map(String);
  return JSON.stringify({ hosts: hosts, refresh: Math.max(15, Number(def.refresh) || 60), loads: typeof def.load === 'function', actions: Object.keys(def.actions || {}), state: def.state || {} });
};
/** kind: "load" (its result becomes ctx.data) or "action" (it changes ctx.state). Ends in one __emit(0, "done" | "failed"). */
G.__start = function (kind, json, name, arg) {
  var ctx, again = false;
  Promise.resolve().then(function () {
    need(); ctx = context(json);
    ctx.reload = function () { again = true; };
    if (kind === 'load') return def.load ? def.load(ctx) : null;
    if (!def.actions || typeof def.actions[name] !== 'function') throw new Error('There is no action "' + name + '".');
    return def.actions[name](ctx, JSON.parse(arg));
  }).then(function (value) {
    emit(0, 'done', JSON.stringify(kind === 'load' ? { data: value === undefined ? null : value } : { state: ctx.state, reload: again }));
  }).catch(function (e) { emit(0, 'failed', JSON.stringify(String(e && e.message || e))); });
};
G.__view = function (json) {
  need(); notes = [];
  var ctx = context(json), tree = def.view(ctx), times = [];
  if (!isNode(tree)) throw new Error('view(ctx) must return one element, such as VStack(…).');
  if (typeof def.times === 'function') times = (def.times(ctx) || []).map(Number).filter(function (t) { return t > ctx.now; }).sort(function (a, b) { return a - b; }).slice(0, 24);
  return JSON.stringify({ tree: tree, times: times, notes: notes });
};

/** About how high a tree gets in a width: for telling the assistant what doesn't fit, never for drawing. */
G.__measure = function (json, width, height) {
  var tree = JSON.parse(json), wrong = [];
  function say(t) { if (wrong.length < 12 && wrong.indexOf(t) < 0) wrong.push(t); }
  function wide(text, size, weight) { var w = 0; for (var i = 0; i < text.length; i++) { var ch = text[i]; w += /[iljtf.,:;'| !]/.test(ch) ? 0.3 : /[mwMW@%]/.test(ch) ? 0.85 : /[A-Z0-9]/.test(ch) ? 0.63 : 0.52; } return w * size * (weight === 'bold' || weight === 'heavy' ? 1.06 : 1); }
  function natural(n, size) {
    var p = n.p, s = p.size || size, e = p.padding ? p.padding.left + p.padding.right : 0;
    if (p.width) return p.width;
    if (n.t === 'Text') return wide(p.text, s, p.weight) + e;
    if (n.t === 'Time') return s * (p.style === 'date' ? 5 : 3) + e;
    if (n.t === 'Icon') return s * 1.25 + e;
    if (n.t === 'Ring') return (p.size || 44) + e;
    if (n.t === 'Bar' || n.t === 'Chart' || n.t === 'Spacer' || n.t === 'Divider' || n.t === 'Image') return e;
    var w = n.c.map(function (k) { return natural(k, s); });
    if (n.t === 'HStack') return w.reduce(function (a, b) { return a + b; }, 0) + gap(n) * Math.max(0, w.length - 1) + e;
    if (n.t === 'Grid') return Math.max.apply(null, [0].concat(w)) * (p.columns || 2) + gap(n) * ((p.columns || 2) - 1) + e;
    return Math.max.apply(null, [0].concat(w)) + e;
  }
  function gap(n) { return n.p.gap === undefined ? 6 : n.p.gap; }
  function high(n, room, size) {
    var p = n.p, s = (n.t === 'Ring' ? undefined : p.size) || size, pad = p.padding || { top: 0, bottom: 0, left: 0, right: 0 };
    var inner = (p.width ? Math.min(p.width, room) : room) - pad.left - pad.right, h = 0;
    if (p.width && p.width > room + 1) say(n.t + ' is ' + p.width + ' wide where ' + Math.round(room) + ' are left.');
    if (n.t === 'Text') {
      var w = wide(p.text, s, p.weight), lines = Math.max(1, Math.ceil(w / Math.max(1, inner) - 0.04)), most = p.fit ? 1 : p.lines || 99;
      if (p.fit ? w * 0.5 > inner : lines > most) say('"' + p.text.slice(0, 40) + '" is cut off: it needs about ' + Math.round(w) + ' points of width and has ' + Math.max(0, Math.round(inner)) + (most > 1 ? ' on each of ' + most + ' lines' : '') + '.');
      h = Math.min(lines, most) * s * 1.2;
    } else if (n.t === 'Time') h = s * 1.2;
    else if (n.t === 'Icon') h = s * 1.2;
    else if (n.t === 'Ring') h = p.size || 44;
    else if (n.t === 'Bar') h = p.height || 6;
    else if (n.t === 'Divider') h = 1;
    else if (n.t === 'Spacer') h = p.min || 0;
    else if (n.t === 'Chart') h = p.height || 40;
    else if (n.t === 'Image') h = p.height || 40;
    else if (n.t === 'HStack') {
      var want = n.c.map(function (k) { return natural(k, s); }), left = inner - gap(n) * Math.max(0, n.c.length - 1), sum = want.reduce(function (a, b) { return a + b; }, 0);
      var tight = sum > left, sorted = want.slice().sort(function (a, b) { return a - b; }), share = 0, rest = left, count = want.length;
      if (tight) sorted.forEach(function (v) { share = rest / count; if (v <= share) { rest -= v; count--; } });
      n.c.forEach(function (k, i) { var w = tight ? Math.min(want[i], rest / Math.max(1, count)) : want[i] + (k.p.grow || !natural(k, s) ? left - sum : 0); h = Math.max(h, high(k, w, s)); });
    } else if (n.t === 'Grid') {
      var cols = p.columns || 2, cell = (inner - gap(n) * (cols - 1)) / cols, row = 0;
      n.c.forEach(function (k, i) { row = Math.max(row, high(k, cell, s)); if (i % cols === cols - 1 || i === n.c.length - 1) { h += row + (h ? gap(n) : 0); row = 0; } });
    } else if (n.t === 'ZStack') n.c.forEach(function (k) { h = Math.max(h, high(k, inner, s)); });
    else n.c.forEach(function (k, i) { h += high(k, inner, s) + (i && k.t !== 'Spacer' ? gap(n) : 0); });
    if (n.t === 'Ring') n.c.forEach(function (k) { high(k, (p.size || 44) - 2 * (p.line || 5), s); });
    h += pad.top + pad.bottom;
    if (n.t === 'Button' && h < 26 && !(p.height >= 26)) say('The button "' + p.do + '" is only ' + Math.round(h) + ' high: give it a height of 32 or more.');
    if (p.height && n.t !== 'Bar') { if (h > p.height + 3 && n.t !== 'Chart' && n.t !== 'Image') say(n.t + ' has a height of ' + p.height + ' and holds ' + Math.round(h) + '.'); h = p.height; }
    return h;
  }
  var pad0 = tree.p.padding ? 0 : height < 100 ? 0 : 32, total = high(tree, width - pad0, 15) + pad0;
  if (total > height + 4) say('It needs about ' + Math.round(total) + ' points of height and has ' + height + ': show less here.');
  return JSON.stringify({ height: Math.round(total), wrong: wrong });
};
})(globalThis);
`;
