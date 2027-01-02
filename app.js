import * as S from './store.js';
import { reminders, toIcs, holiday } from './calendar.js';
import { bouquet, flower } from './flowers.js';
import { readAd, readReceipt, readProduct, AiError, MODEL_NAME } from './ai.js';

/** sw.js の CACHE の番号とそろえる */
const VERSION = 'v54';

const $ = s => document.querySelector(s);
/** 要素を作る。文字は必ずテキストとして入れる（広告の文字がHTMLとして動かないように） */
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(k => k || k === 0));
  return e;
}
const TAX = { in: '税込', ex: '税抜' };
const yen = (p, tax) => p === null ? '' : p.toLocaleString('ja-JP') + '円' + (TAX[tax] ? `（${TAX[tax]}）` : '');
/** 買った記録の値段。2個以上なら個数もつける。例: 198円（税込）×2個 */
const paid = r => yen(r.price, r.tax) + (r.qty > 1 ? [r.price !== null && '×', r.qty, '個'].filter(Boolean).join('\u2060') : ''); // \u2060: 「×2」と「個」を行で分けない
const priceTag = (p, tax, qty = 1) => h('span', { className: 'price' }, p.toLocaleString('ja-JP'), h('small', {}, '円'), TAX[tax] && h('small', { className: 'tax' }, TAX[tax]), qty > 1 && h('span', { className: 'qty' }, `×${qty}個`));
const jpDate = d => { const [y, m, n] = d.split('-').map(Number); return (y === new Date().getFullYear() ? '' : y + '年') + `${m}月${n}日`; };

/** 日付に曜日をつける。売り出し日のまちがいに気づきやすくするため */
const jpDay = d => jpDate(d) + `(${'日月火水木金土'[new Date(d + 'T00:00').getDay()]})`;
const period = (a, b) => a && a === b ? jpDay(a) + 'だけ' : [a && jpDay(a) + 'から', b && jpDay(b) + 'まで'].filter(Boolean).join(' ');
const started = i => !i.from || S.daysUntil(i.from) <= 0;
/** 売り出し日の入力欄 */
function periodField(from, until) {
  const a = h('input', { type: 'date', value: from }), b = h('input', { type: 'date', value: until });
  const ok = () => !(a.value && b.value && a.value > b.value) || (alert('「いつから」が「いつまで」より後になっています。'), false);
  return { a, b, ok, el: h('div', { className: 'two' }, h('label', {}, 'いつから', a), h('label', {}, 'いつまで', b)) };
}

let tab = 'list', storeFilter = '', query = '', lastStore = '', scan = null, /* false=リスト、true=カレンダー、'money'=家計簿 */ calendar = false, calMonth = '', calDay = '';
const titles = { list: '買うもの', scan: '写真で入れる', history: 'どこで買った？' };

function persist() {
  try { S.save(); return true; }
  catch { alert('保存できませんでした。iPhoneの空き容量を確かめてください。'); return false; }
}
function addItem(fields) {
  S.data.items.push(S.clean(fields));
  if (persist()) return true;
  S.data.items.pop();
  return false;
}
function render() {
  $('#toast').classList.toggle('scanNotice', tab === 'scan' && !!scan);
  $('#title').textContent = calendar === 'money' ? '家計簿' : titles[tab];
  $('#today').textContent = '今日は ' + jpDay(S.today());
  const n = S.data.items.length;
  $('#count').hidden = tab !== 'list' || !n;
  $('#count').textContent = n + 'つ';
  decorate();
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('#main').replaceChildren(...({ list: viewList, scan: viewScan, history: viewHistory })[tab]().filter(Boolean));
}
/** 上の帯に今月の花を飾る。最初の画面だけ広く見せる */
let bloomed = 0;
function decorate() {
  const [, m, d] = S.today().split('-').map(Number);
  document.body.dataset.tab = tab;
  if (bloomed !== m) { $('#bloom').innerHTML = bouquet(m); bloomed = m; }
  $('#season').textContent = m === 1 && d <= 3 ? '新年おめでとうございます' : '';
}
function go(t) { tab = t; calendar = false; render(); scrollTo(0, 0); }

let toastTimer;
function toast(msg, undo) {
  clearTimeout(toastTimer);
  const t = $('#toast');
  t.replaceChildren(h('span', {}, msg), undo ? h('button', { onclick: () => { t.hidden = true; undo(); persist(); render(); } }, 'もとに戻す') : '');
  t.hidden = false;
  toastTimer = setTimeout(() => t.hidden = true, undo ? 8000 : 3500);
}
function sheet(...kids) {
  const d = $('#sheet');
  d.replaceChildren(...kids.flat().filter(Boolean));
  // 開いた瞬間に入力欄が選ばれてキーボードが出るのを防ぐ
  Object.assign(d.firstElementChild, { tabIndex: d.firstElementChild.tagName === 'H2' ? -1 : 0, autofocus: true });
  if (!d.open) d.showModal();
  d.firstElementChild.focus();
  d.scrollTop = 0;
}
const closeSheet = () => $('#sheet').close();
const closeButton = (label = 'やめる') => h('button', { className: 'big', onclick: closeSheet }, label);

/** お店の入力欄と、よく行くお店のボタン */
function storeField(value, label = 'お店') {
  const input = h('input', { value, placeholder: 'お店の名前', autocomplete: 'off', maxLength: 100 });
  const names = S.stores().slice(0, 6);
  const btns = names.map(n => h('button', { type: 'button', onclick: () => { input.value = n; input.dispatchEvent(new Event('input')); } }, n));
  const mark = () => btns.forEach((b, i) => b.setAttribute('aria-pressed', names[i] === input.value.trim()));
  input.addEventListener('input', mark);
  mark();
  return { input, el: h('div', {}, h('label', {}, label, input), names.length ? h('div', { className: 'chips' }, btns) : '') };
}
const priceInput = v => h('input', { value: v ?? '', inputMode: 'numeric', placeholder: '分からなければ空のまま', maxLength: 12 });
/** 税込み・税抜きを選ぶボタン。選んだほうをもう一度押すと「分からない」に戻る */
function taxButtons(value, onpick) {
  const btns = Object.entries({ in: '税込み', ex: '税抜き' }).map(([v, label]) => h('button', { type: 'button', onclick: () => { value = value === v ? '' : v; mark(); onpick?.(value); } }, label));
  const mark = () => btns.forEach((b, i) => b.setAttribute('aria-pressed', String(value === ['in', 'ex'][i])));
  mark();
  return { get value() { return value; }, el: h('div', { className: 'chips taxes', role: 'group', ariaLabel: '税込みか税抜きか' }, btns) };
}
/** 値段の入力欄と、税込み・税抜きのボタン */
function priceField(label, price, tax = '') {
  const input = priceInput(price), t = taxButtons(tax);
  return { get values() { return { price: input.value, tax: t.value }; }, el: h('div', {}, h('label', {}, label, input), t.el) };
}
/** 家計簿の種類を選ぶボタン。選んだものをもう一度押すと「分けていない」に戻る */
function kindField(value = '') {
  const btns = Object.entries(S.KINDS).map(([v, label]) => h('button', { type: 'button', onclick: () => { value = value === v ? '' : v; mark(); } }, label));
  const mark = () => btns.forEach((b, i) => b.setAttribute('aria-pressed', String(value === Object.keys(S.KINDS)[i])));
  mark();
  return { get value() { return value; }, el: h('div', { role: 'group', ariaLabel: '家計簿の種類' }, h('b', {}, '家計簿の種類'), h('div', { className: 'chips kinds' }, btns)) };
}
/** 個数。まちがえにくいように、文字を打たずに押して増やす */
function qtyField(value = 1) {
  const out = h('output', {}), b = (label, name, d) => h('button', { type: 'button', ariaLabel: name, onclick: () => { value += d; show(); } }, label);
  const less = b('−', '1個へらす', -1), more = b('＋', '1個ふやす', 1);
  const show = () => { out.textContent = value + '個'; less.disabled = value <= 1; more.disabled = value >= 99; };
  show();
  return { get value() { return value; }, el: h('div', { className: 'count', role: 'group', ariaLabel: '個数' }, h('span', {}, '個数'), less, out, more) };
}

/** 押すと大きくなる写真 */
function zoomPhoto(blob, alt) {
  const url = URL.createObjectURL(blob);
  const img = h('img', { src: url, alt, onload: () => URL.revokeObjectURL(url) }), say = h('span', { className: 'sub' }, '写真を押すと大きくなります');
  const box = h('div', { className: 'zoom' }, h('button', { type: 'button', ariaLabel: alt + 'を大きくする', onclick: () => { say.textContent = box.classList.toggle('in') ? '指で動かせます。もう一度押すともどります' : '写真を押すと大きくなります'; } }, img));
  return h('div', { className: 'photo' }, box, say);
}
/** 一覧に出す小さな写真。見つからない写真は出さない */
const thumbs = new Map();
function thumb(id) {
  const img = h('img', { className: 'thumb', alt: '写真', decoding: 'async', onerror: () => img.remove() });
  if (thumbs.has(id)) img.src = thumbs.get(id);
  else S.getPhoto(id).then(b => {
    if (!b) return img.remove();
    if (!thumbs.has(id)) thumbs.set(id, URL.createObjectURL(b));
    img.src = thumbs.get(id);
  }).catch(() => img.remove());
  return img;
}
/** 商品に付ける自分の写真。store() を呼ぶまで端末には保存しない。onphoto: 写真が決まった・はずれたときに呼ぶ */
function picField(id = '', done = 'これでよい', onphoto, onbatch, initial) {
  let blob = null, now = id, turn = 0, work = Promise.resolve();
  const view = h('div'), say = h('p', { role: 'status' }), tools = h('div');
  const tell = (msg = '', bad) => { say.textContent = msg; say.className = bad ? 'danger' : 'sub'; say.hidden = !msg; };
  const take = async (file, my) => {
    tell('写真を準備しています…');
    try {
      const b = await shrink(file, true);
      if (my !== turn || !view.isConnected || !$('#sheet').open) return;
      blob = b; now = ''; draw(); tell(`「${done}」を押すと、この写真が付きます。`); onphoto?.(b);
    } catch { if (my === turn) tell('この写真は開けませんでした。別の写真をためしてください。', true); }
  };
  const input = capture => {
    const el = h('input', { type: 'file', accept: 'image/*', capture, multiple: !!onbatch && !capture, hidden: true, onchange: () => {
      const files = Array.from(el.files);
      el.value = '';
      if (files.length > 1 && onbatch) return onbatch(files);
      if (files.length) work = take(files[0], ++turn);
    } });
    return el;
  };
  const cam = input('environment'), lib = input();
  const b = (label, onclick) => h('button', { type: 'button', className: 'big', onclick }, label);
  const draw = () => {
    const has = blob || now, my = turn;
    if (blob) view.replaceChildren(zoomPhoto(blob, '商品の写真'));
    else {
      view.replaceChildren();
      if (now) S.getPhoto(now).catch(() => null).then(x => { if (my === turn) view.replaceChildren(x ? zoomPhoto(x, '商品の写真') : h('p', {}, '写真が見つかりませんでした。')); });
    }
    tools.replaceChildren(h('div', { className: 'pair' }, b(has ? '撮ってかえる' : '写真を撮る', () => cam.click()), b(has ? '選んでかえる' : '写真から選ぶ', () => lib.click())),
      ...[has && b('写真をはずす', () => { turn++; blob = null; now = ''; draw(); tell(id ? `「${done}」を押すと、写真がはずれます。` : ''); onphoto?.(null); }),
        id && now !== id && b('元の写真にもどす', () => { turn++; blob = null; now = id; draw(); tell(); })].filter(Boolean));
  };
  draw(); tell();
  if (initial) work = take(initial, ++turn);
  return {
    el: h('div', { className: 'pic' }, h('h3', {}, '自分の写真'), view, say, tools, cam, lib),
    /** 保存して写真の番号を返す。失敗したら知らせて null を返す（前の写真はそのまま） */
    async store() {
      await work;
      try { return blob ? await S.putPhoto(blob) : now; }
      catch (e) { console.error(e); alert('写真を保存できませんでした。iPhoneの空き容量を確かめてください。前の内容は変わっていません。'); return null; }
    },
  };
}
const adOf = r => r?.ad && S.data.ads.find(a => a.id === r.ad);
/** 元のチラシへのボタン。一覧から消したチラシは写真だけ見せる */
const adButton = r => { const ad = adOf(r); return ad ? h('button', { className: 'big', onclick: () => adSheet(ad) }, '元のチラシを見る・選び直す') : photoButton(r); };
function photoButton(r, label = '元の広告を見る', alt = '元の広告の写真') {
  return r.photo && h('button', { className: 'big', onclick: async () => {
    const blob = await S.getPhoto(r.photo).catch(() => null);
    if (!blob) return toast('写真が見つかりませんでした');
    const url = URL.createObjectURL(blob);
    sheet(closeButton('とじる'), h('img', { className: 'shot', src: url, alt, onload: () => URL.revokeObjectURL(url) }));
  } }, label);
}

// ---------- 買うもの ----------
/** タイムセールの時刻の欄。空のままでもよい */
function hoursField(start = '', end = '') {
  const a = h('input', { type: 'time', value: start }), b = h('input', { type: 'time', value: end });
  const ok = () => !(a.value && b.value && a.value >= b.value) || (alert('「何時から」が「何時まで」より後か、同じ時刻になっています。'), false);
  const clear = h('button', { type: 'button', className: 'clear', onclick: () => { a.value = b.value = ''; show(); } }, '時刻を消す');
  const show = () => clear.hidden = !a.value && !b.value;
  for (const x of [a, b]) for (const e of ['input', 'change']) x.addEventListener(e, show);
  show();
  return { ok, get values() { return { start: a.value.slice(0, 5), end: b.value.slice(0, 5) }; },
    el: h('div', { className: 'time' }, h('div', { className: 'two' }, h('label', {}, '何時から', a), h('label', {}, '何時まで', b)), clear, h('p', { className: 'sub' }, 'タイムセールのときだけ入れてください。')) };
}
function dateBadge({ from, until }) {
  if (!from && !until) return '';
  const s = from ? S.daysUntil(from) : -1, n = until ? S.daysUntil(until) : 99;
  const [cls, label] = n < 0 ? ['past', '期限がすぎました']
    : s > 0 ? ['soon', from === until ? period(from, until) : (s === 1 ? 'あした' : jpDay(from)) + 'から']
    : n === 0 ? ['now', from === until ? '今日だけ' : '今日まで'] : n === 1 ? ['now', 'あしたまで']
    : s === 0 ? ['', '今日から'] : until ? ['', jpDay(until) + 'まで'] : ['', '売り出し中'];
  return h('span', { className: `until ${cls}` }, label);
}
let byAisle = false;
function suggestions(input) {
  const box = h('div', { className: 'suggestions', hidden: true });
  const counts = new Map();
  for (const r of S.purchases()) {
    const key = S.norm(r.name);
    if (!counts.has(key)) counts.set(key, { item: r, count: 0 });
    counts.get(key).count++;
  }
  const ranked = [...counts.values()].sort((a, b) => b.count - a.count);
  const fill = () => {
    const q = S.norm(input.value);
    const matches = ranked.filter(({ item }) => [item.name, item.reading].some(s => S.norm(s).includes(q))).slice(0, 3);
    box.hidden = !matches.length;
    box.replaceChildren(...matches.map(({ item }) => h('button', { type: 'button', onclick: () => {
      input.value = item.name;
      input.focus();
      box.hidden = true;
    } }, item.name)));
  };
  input.addEventListener('input', fill);
  input.addEventListener('focus', fill);
  input.addEventListener('keydown', e => { if (e.key === 'Escape') box.hidden = true; });
  return box;
}

function planSummary(items, deadlines) {
  const priced = items.filter(i => i.price !== null);
  const notes = [];
  if (priced.length < items.length) notes.push('値段なし ' + (items.length - priced.length) + '品');
  if (priced.some(i => i.tax !== 'in')) notes.push('税抜・税不明を含む');
  if (priced.some(i => !started(i) || (i.until && S.daysUntil(i.until) < 0))) notes.push('期間外の価格を含む');
  const total = priced.reduce((sum, i) => sum + i.price * i.qty, 0);
  return h('section', { className: 'plan', role: 'status' },
    h('strong', {}, '予定額 ' + (priced.length ? yen(total) : '未定')),
    h('span', { id: 'basket-count' }, basketCount(items)),
    notes.length > 0 && h('small', {}, notes.join('・')),
    h('div', { id: 'deadlines', hidden: !deadlines.length }, deadlines.join(' ／ ')));
}
function basketCount(items) {
  return 'カゴ ' + items.filter(i => i.inCart).length + ' / ' + items.length + '品';
}
function groupedItems(items) {
  const book = S.priceBook();
  if (!byAisle) return h('ul', {}, items.map(i => itemRow(i, book)));
  const groups = new Map(S.AISLES.map(name => [name, []]));
  for (const item of items) groups.get(S.aisleOf(item)).push(item);
  return h('div', {}, [...groups].filter(([, rows]) => rows.length).map(([name, rows]) =>
    h('section', {}, h('h3', { className: 'aisle' }, name + '　' + rows.length + '品'), h('ul', {}, rows.map(i => itemRow(i, book))))));
}

function viewList() {
  if (calendar) return viewCalendar();
  const all = S.data.items;
  const names = [...new Set(all.map(i => i.store).filter(Boolean))];
  if (!names.includes(storeFilter)) storeFilter = '';
  // 売り出し中は終わりが近い順、次に始まりが近い順、日付なし、期限切れの順
  const rank = i => i.until && S.daysUntil(i.until) < 0 ? 1e7 : !started(i) ? 1e4 + S.daysUntil(i.from) : i.until ? S.daysUntil(i.until) : 1e6;
  const items = all.filter(i => !storeFilter || i.store === storeFilter).sort((a, b) => rank(a) - rank(b) || b.created - a.created);
  const deadlines = () => [0, 1].map(days => {
    const count = items.filter(i => !i.inCart && i.until && started(i) && S.daysUntil(i.until) === days).length;
    return count ? (days ? 'あしたまで ' : '今日まで ') + count + '品' : '';
  }).filter(Boolean);
  const panel = h('div');
  const order = (label, value) => h('button', { 'aria-pressed': String(byAisle === value), onclick: () => {
    byAisle = value;
    refresh();
  } }, label);
  const refresh = () => panel.replaceChildren(planSummary(items, deadlines()),
    h('div', { className: 'sortBar' },
      h('strong', {}, items.length + '品'),
      h('div', { className: 'chips', role: 'group', ariaLabel: '並べ方' },
        order('期限順', false), order('売り場別', true))), groupedItems(items));
  panel.addEventListener('basketchange', () => {
    panel.querySelector('#basket-count').textContent = basketCount(items);
    const notice = panel.querySelector('#deadlines');
    notice.textContent = deadlines().join(' ／ ');
    notice.hidden = !notice.textContent;
  });
  if (items.length) refresh();

  const input = h('input', { placeholder: '商品名', ariaLabel: '買いたいもの', enterKeyHint: 'done', autocomplete: 'off', maxLength: 100 });
  const add = e => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return input.focus();
    if (addItem({ name, store: storeFilter })) { render(); $('#main .add input').focus(); toast(`「${name}」を入れました`); }
  };
  const chip = (label, v) => h('button', { 'aria-pressed': String(storeFilter === v), onclick: () => {
    storeFilter = v; render();
  } }, label);
  const shops = h('div', { className: 'chips shops', role: 'group', ariaLabel: 'お店で絞り込む' },
    chip('ぜんぶ', ''), names.map(n => chip(n, n)));
  if (storeFilter) requestAnimationFrame(() => {
    const active = shops.querySelector('[aria-pressed=true]');
    if (shops.isConnected && active) shops.scrollLeft = active.offsetLeft - (shops.clientWidth - active.offsetWidth) / 2;
  });
  const photo = h('button', { type: 'button', className: 'addpic', ariaLabel: '商品の写真から入れる',
    onclick: () => newItem(input.value.trim()) }, icon('camera'), all.length ? '写真' : '商品の写真から入れる');
  return [viewSwitch(),
    h('form', { className: 'add quick', onsubmit: add }, input, h('button', {}, '入れる'), all.length > 0 && photo),
    suggestions(input),
    all.length ? '' : photo,
    names.length > 0 && shops,
    items.length ? panel
      : empty('bag', '買うものはまだありません。上に書くか、「写真で入れる」から入れてください。'),
  ];
}
/** 決まった絵だけに使う（読み取った文字は絶対に渡さない） */
const paths = {
  camera: 'M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  basket: 'M2 9h20l-3 11H5z M7 9l3-6 M17 9l-3-6 M10 13v3 M14 13v3',
  check: 'M4 12l5 5L20 6',
  list: 'M3 6l2 2 3-4 M11 6h10 M3 16l2 2 3-4 M11 16h10',
  calendar: 'M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4 M8 15h2 M14 15h2',
  money: 'M3 20h18 M6 16v-5 M12 16V4 M18 16V8'
};
function icon(key) {
  return svg('<svg class="symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="' + paths[key] + '"/></svg>');
}
function svg(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup;
  return t.content.firstChild;
}
const art = {
  flyer: '<svg class="art" viewBox="0 0 96 96" aria-hidden="true"><g transform="rotate(-7 48 48)"><rect x="16" y="10" width="64" height="76" rx="5" fill="#fff"/><path d="M16 15a5 5 0 015-5h54a5 5 0 015 5v13H16z" fill="var(--red)"/><path d="M25 19h30" stroke="#fff" stroke-width="5" stroke-linecap="round"/><circle cx="33" cy="45" r="9" fill="var(--coral)"/><path d="M54 40h17M54 49h11" stroke="var(--navy)" stroke-width="4" stroke-linecap="round"/><path d="M25 70h16M25 78h10" stroke="var(--navy)" stroke-width="4" stroke-linecap="round"/><path d="M52 63h21v15H52z" fill="#fff" stroke="var(--navy)" stroke-width="2.5" stroke-dasharray="4 3"/></g></svg>',
  receipt: '<svg class="art" viewBox="0 0 96 96" aria-hidden="true"><g transform="rotate(6 48 48)"><path d="M24 8h48v78l-6-5-6 5-6-5-6 5-6-5-6 5-6-5-6 5z" fill="var(--paper)"/><path d="M36 21h24" stroke="var(--navy)" stroke-width="5" stroke-linecap="round"/><path d="M32 34h18M32 44h14M32 54h20M60 34h4M60 44h4M60 54h4" stroke="var(--soft)" stroke-width="3.5" stroke-linecap="round"/><path d="M32 67h32" stroke="var(--coral)" stroke-width="10"/><path d="M32 67h12M54 67h10" stroke="var(--navy)" stroke-width="4" stroke-linecap="round"/></g></svg>',
  bag: '<svg class="art" viewBox="0 0 96 96" aria-hidden="true"><path d="M33 34v-7a15 15 0 0130 0v7" fill="none" stroke="var(--navy)" stroke-width="5" stroke-linecap="round"/><path d="M20 33h56l-5 50H25z" fill="var(--coral)"/><path d="M37 57l8 8 15-17" fill="none" stroke="var(--navy)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
const empty = (pic, msg) => h('div', { className: 'empty' }, svg(pic === 'bag' ? flower(Number(S.today().slice(5, 7))) : art[pic]), h('p', {}, msg));
function priceGroups(item, book) {
  const taxes = item.price === null ? ['in', 'ex', ''] : [item.tax];
  return taxes.map(tax => S.findPrice(book, { ...item, tax })).filter(Boolean);
}
const sizeNote = g => g.rough ? `（${g.size || '容量の記録なし'}）` : '';
function priceHint(item, book) {
  if (item.price === null) {
    const groups = priceGroups(item, book);
    return groups.length > 0 && h('span', { className: 'priceHint' }, groups.some(g => g.rough) ? '参考最安 ' : '過去最安 ',
      groups.map(g => (TAX[g.tax] || '税不明・参考') + ' ' + yen(g.low.price) + sizeNote(g)).join(' ／ '));
  }
  const [group] = priceGroups(item, book);
  if (!group) return '';
  const low = group.low.price;
  // 容量が分からないものとは、高い・安いを言い切らない
  if (group.rough) return h('span', { className: 'priceHint' }, '参考最安 ' + yen(low) + sizeNote(group));
  const delta = item.price - low;
  const label = !item.tax ? '参考最安 ' + yen(low) + '（税不明）'
    : delta < 0 ? '過去最安より' + yen(-delta) + '安い'
    : delta === 0 ? '過去最安と同じ' : '過去最安 ' + yen(low) + '（＋' + yen(delta) + '）';
  return h('span', { className: 'priceHint' }, label);
}
function priceCard(group) {
  const { last, low, count, sum, stores, size } = group;
  const where = r => [jpDate(r.date), r.detail].filter(Boolean).join('　');
  const shops = [...stores.values()].sort((a, b) => a.price - b.price);
  return h('section', { className: 'priceCard' },
    h('span', { className: 'sub' }, [size, TAX[last.tax] || '税不明・参考', count + '件'].filter(Boolean).join(' ／ ')),
    h('strong', {}, '最安 ' + yen(low.price)),
    h('span', { className: 'sub' }, (low.store || 'お店の記録なし') + '　' + where(low)),
    h('div', { className: 'priceStats' }, h('span', {}, '平均 ' + yen(Math.round(sum / count))), h('span', {}, '直近 ' + yen(last.price))),
    shops.length > 0 && h('details', {}, h('summary', {}, 'お店別の最安値'),
      shops.map(r => h('div', { className: 'shopLow' }, h('span', {}, r.store, h('small', { className: 'sub' }, where(r))), h('b', {}, yen(r.price))))));
}
const priceNote = () => h('p', { className: 'sub' }, '1個あたりの記録。商品名・容量・税区分が同じものをまとめます。メーカーのちがうものや、容量の書かれていないものも入ることがあります。');
function livePrice(name, detail, price) {
  const book = S.priceBook(), box = h('div');
  const update = () => {
    const item = S.clean({ name: name.value, detail: detail.value, ...price.values });
    const groups = priceGroups(item, book);
    box.replaceChildren(...groups.map(priceCard));
    if (groups.length && item.price !== null) box.prepend(priceHint(item, book));
  };
  name.addEventListener('input', update);
  detail.addEventListener('input', update);
  price.el.addEventListener('input', update);
  price.el.addEventListener('click', e => { if (e.target.closest('button')) update(); });
  update();
  return box;
}

function itemRow(i, book) {
  const last = book.get(S.priceKey(i))?.last || S.lastPurchase(i);
  return h('li', { className: 'row ticket' },
    h('button', { className: 'body', onclick: () => editItem(i) },
      i.pic && thumb(i.pic), h('span', { className: 'name' }, i.name),
      i.detail && h('span', { className: 'sub' }, i.detail),
      (i.price !== null || i.from || i.until || S.hours(i)) && h('span', { className: 'deal' }, i.price !== null && priceTag(i.price, i.tax, i.qty), dateBadge(i), S.hours(i) && h('span', { className: 'hours' }, S.hours(i))),
      i.price === null && i.qty > 1 && h('span', { className: 'sub' }, i.qty + '個'),
      i.store && h('span', { className: 'sub' }, i.store),
      priceHint(i, book),
      last && h('span', { className: 'last' }, `${S.priceKey(last) === S.priceKey(i) ? '前回' : '参考'} ${jpDate(last.date)}：${last.store || 'お店の記録なし'} `, h('span', { className: 'paidAmount' }, paid(last)),
        S.norm(last.name) !== S.norm(i.name) && h('span', { className: 'sub' }, `（${last.name}）`))),
    h('div', { className: 'ticketActions' },
      h('button', { className: 'basket', ariaLabel: i.name + 'をカゴに入れる', 'aria-pressed': String(i.inCart), onclick: e => {
        i.inCart = !i.inCart;
        if (!persist()) { i.inCart = !i.inCart; return; }
        const button = e.currentTarget;
        button.setAttribute('aria-pressed', String(i.inCart));
        button.replaceChildren(icon(i.inCart ? 'check' : 'basket'), i.inCart ? 'カゴ内' : 'カゴへ');
        button.dispatchEvent(new Event('basketchange', { bubbles: true }));
      } }, icon(i.inCart ? 'check' : 'basket'), i.inCart ? 'カゴ内' : 'カゴへ'),
      h('button', { className: 'done', ariaLabel: i.name + 'を買った', onclick: () => buySheet(i) }, '買った')));
}
function buySheet(i) {
  const store = storeField(i.store || lastStore, 'どこで買いましたか？'), price = priceField('1個の値段（円）', i.price, i.tax), qty = qtyField(i.qty);
  const date = h('input', { type: 'date', value: S.today(), max: S.today() });
  sheet(h('h2', {}, i.name), store.el, price.el, qty.el, h('label', {}, '買った日', date),
    h('button', { className: 'big main', onclick: () => {
      const rec = S.clean({ ...i, inCart: false, id: '', from: '', until: '', start: '', end: '', period: '', store: store.input.value, ...price.values, qty: qty.value, kind: S.kindBefore(i), date: date.value || S.today(), created: Date.now() });
      const pos = S.data.items.indexOf(i);
      S.data.items.splice(pos, 1); S.data.history.push(rec);
      const undo = () => { S.data.history = S.data.history.filter(x => x !== rec); S.data.items.splice(pos, 0, i); };
      if (!persist()) return undo();
      if (rec.store) lastStore = rec.store;
      closeSheet(); render(); toast('買ったものに記録しました', undo);
    } }, '記録する'), closeButton());
}
const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** iPhoneはアプリを閉じている間に通知を出せないので、カレンダーの予定として知らせる */
function remindSheet(items) {
  const all = reminders(items).length;
  if (!all) return;
  const timed = reminders(items).some(r => r.start);
  let lead = timed && reminders(items, 30).length === all ? 30 : 0, list = [];
  const goods = h('ul', { className: 'goods' }), note = h('p', { className: 'danger', role: 'status' });
  const add = h('button', { className: 'big main', onclick: () => { openCalendar(toIcs(list)); closeSheet(); } }, 'カレンダーに入れる');
  const btns = [[0, '始まるとき'], [30, '30分前'], [60, '1時間前']].map(([v, label]) => [v, h('button', { type: 'button', onclick: () => { lead = v; fill(); } }, label)]);
  const fill = () => {
    list = reminders(items, lead);
    for (const [v, b] of btns) b.setAttribute('aria-pressed', String(v === lead));
    goods.replaceChildren(...list.map(r => h('li', {}, h('span', {}, `${jpDay(r.date)} ${r.kind}`, S.hours(r) && h('span', { className: 'hours' }, S.hours(r)),
      h('span', { className: 'sub' }, [r.store, r.items.map(i => i.name).join('、')].filter(Boolean).join('：')), h('strong', {}, `${r.ring}にお知らせ`)))));
    note.hidden = list.length === all; note.textContent = list.length ? 'お知らせの時刻が過ぎたものは入りません。' : 'この時刻はもう過ぎています。ほかの時刻を選んでください。';
    add.disabled = !list.length;
  };
  fill();
  sheet(h('h2', {}, '売り出し日にお知らせしますか？'),
    h('p', {}, `iPhoneのカレンダーに予定を入れます。${timed ? '' : 'その日の朝9時に知らせます。'}次の画面で「追加」を押してください。`),
    timed && [h('h3', {}, 'いつ知らせますか？'), h('div', { className: 'chips' }, btns.map(x => x[1]))].flat(), goods, note, add,
    h('p', { className: 'sub' }, '後で日付や時刻を直したり買い終わったりしても、カレンダーの予定は変わりません。いらない予定はカレンダーで消してください。'), closeButton('入れない'));
}
function openCalendar(ics) {
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
/** 商品の写真から新しく入れる */
function newItem(value, batch, memo = '', shop = storeFilter) {
  const advance = () => {
    turn++;
    if (batch && nextPhoto(batch)) newItem('', batch, '', store.input.value);
    else closeSheet();
  };
  const name = h('input', { value, placeholder: '例：しょうゆ', maxLength: 100 }), detail = h('input', { placeholder: 'メーカーや大きさなど' });
  detail.value = memo;
  let read = null, turn = 0;
  const say = h('p', { role: 'status', hidden: true }), again = h('button', { type: 'button', className: 'big', hidden: true }, '写真から名前を読む');
  const tell = (msg, cls = 'sub') => { say.textContent = msg; say.className = cls; say.hidden = !msg; };
  const readName = async blob => {
    const my = ++turn, before = [name.value, detail.value];
    again.hidden = true;
    if (!S.getApiKey()) return tell('名前を下に書いてください。');
    tell('AIが商品名を読んでいます…', 'wait');
    try {
      const out = await readProduct(blob, S.getApiKey());
      if (my !== turn) return;
      if (!out) { again.hidden = false; return tell('商品名が分かりませんでした。下に書くか、名前のあたりを大きく撮ってください。', 'danger'); }
      // 待っているあいだに自分で書いたところは、書きかえない
      if (name.value === before[0]) { name.value = out.name; read = out; }
      if (detail.value === before[1]) detail.value = out.detail;
      tell('写真から読みました。ちがっていたら直してください。');
    } catch (e) {
      if (my !== turn) return;
      if (!(e instanceof AiError)) console.error(e);
      again.hidden = false; tell(e instanceof AiError ? e.message : 'うまく読み取れませんでした。', 'danger');
    }
  };
  let shot = null;
  again.addEventListener('click', () => shot && readName(shot));
  // 名前がまだないときだけ、すぐ読む。もう書いてあれば、たのまれたときだけ読む（料金がかかるため）
  const store = storeField(shop), pic = picField('', '買うものに入れる', b => {
    shot = b; turn++; tell(''); again.hidden = true;
    if (b && !name.value.trim()) readName(b); else if (b && S.getApiKey()) again.hidden = false;
  }, batch ? null : files => {
    turn++;
    newItem(name.value, { files, index: 0 }, detail.value, store.input.value);
  }, batch?.files[batch.index]);
  const fields = [h('label', {}, 'ほしいもの', name), h('label', {}, 'メモ', detail)];
  sheet(h('h2', {}, '商品の写真から入れる'),
    batch ? progress(batch) : h('p', { className: 'sub' }, '写真は複数選べます。1枚につき1商品ずつ入れます。'),
    pic.el, say, again, ...fields, store.el,
    h('button', { className: 'big main', onclick: async e => {
      const b = e.currentTarget;
      if (!name.value.trim()) return name.focus();
      b.disabled = true;
      const id = await pic.store();
      if (!b.isConnected || !$('#sheet').open) return;
      if (id === null) return void (b.disabled = false);
      const rec = S.clean({ name: name.value, reading: read && name.value.trim() === read.name.trim() ? read.reading : '', detail: detail.value, store: store.input.value, pic: id });
      S.data.items.push(rec);
      if (!persist()) { S.data.items = S.data.items.filter(x => x !== rec); b.disabled = false; return; }
      render(); advance(); toast(`「${rec.name}」を入れました`);
    } }, '買うものに入れる'),
    batch && h('button', { className: 'big', onclick: advance }, 'この写真を飛ばす'),
    closeButton(batch ? 'ここで終了' : 'やめる'));
}
/** 通販の検索結果を開くボタン。アプリは値段を読み取らず、押したときに商品名とメモで検索するだけ */
const NET_SHOPS = [['Amazon', q => `https://www.amazon.co.jp/s?k=${q}`], ['ヨドバシ', q => `https://www.yodobashi.com/?word=${q}`]];
function netShops(name, detail) {
  const links = NET_SHOPS.map(([shop, url]) => {
    const a = h('a', { className: 'big', target: '_blank', rel: 'noopener noreferrer', ariaLabel: `${shop}で探す` }, shop);
    // 直している途中の名前でも探せるように、押すたびに作り直す
    const set = () => { a.href = url(encodeURIComponent(`${name.value} ${detail.value}`.replace(/\s+/g, ' ').trim())); };
    set(); for (const f of [name, detail]) f.addEventListener('input', set);
    return a;
  });
  return h('div', { className: 'net' }, h('p', { className: 'sub' }, 'ネットのお店で値段を見る'), h('div', { className: 'pair' }, links));
}
function editItem(i) {
  const qty = qtyField(i.qty);
  const aisle = h('select', {}, h('option', { value: '' }, '自動'),
    S.AISLES.map(name => h('option', { value: name }, name)));
  aisle.value = i.aisle;
  const f = { name: h('input', { value: i.name, maxLength: 100 }), detail: h('input', { value: i.detail, placeholder: 'メーカーや大きさなど' }), price: priceField('1個の値段（円）', i.price, i.tax) }, when = periodField(i.from, i.until), time = hoursField(i.start, i.end);
  const store = storeField(i.store), pic = picField(i.pic);
  sheet(h('h2', {}, i.name), pic.el, i.photo && h('p', { className: 'sub' }, `${jpDay(dayOf(i.created))}に入れた広告` + (i.period ? `。広告の表記「${i.period}」` : '')), adButton(i),
    h('label', {}, '商品', f.name), h('label', {}, 'メモ', f.detail), netShops(f.name, f.detail), store.el, h('label', {}, '売り場', aisle), f.price.el, livePrice(f.name, f.detail, f.price), qty.el, when.el, time.el,
    h('button', { className: 'big main', onclick: async e => {
      const b = e.currentTarget;
      if (!f.name.value.trim()) return f.name.focus();
      if (!when.ok() || !time.ok()) return;
      b.disabled = true;
      const id = await pic.store();
      if (id === null) return void (b.disabled = false);
      const before = { ...i };
      Object.assign(i, S.clean({ ...i, aisle: aisle.value, qty: qty.value, pic: id, name: f.name.value, reading: f.name.value.trim() === i.name ? i.reading : '', detail: f.detail.value, ...f.price.values, from: when.a.value, until: when.b.value, ...time.values, store: store.input.value }));
      if (!persist()) { Object.assign(i, before); b.disabled = false; return; }
      closeSheet(); render(); toast('直しました');
      if (['from', 'until', 'start', 'end'].some(k => i[k] !== before[k])) remindSheet([i]);
    } }, 'これでよい'),
    reminders([i]).length && h('button', { className: 'big', onclick: () => remindSheet([i]) }, 'カレンダーにお知らせを入れる'),
    h('button', { className: 'big danger', onclick: () => confirmRemoveItem(i) }, 'リストから消す'), closeButton());
}
/** 「買うもの」から消す前に2回たしかめる。やめると、書きかけの内容を残したまま商品の画面にもどる */
function confirmRemoveItem(i) {
  const d = $('#sheet'), back = [...d.childNodes], top = d.scrollTop;
  const stop = () => h('button', { className: 'big main', onclick: () => { d.replaceChildren(...back); d.scrollTop = top; } }, '消さずにもどる');
  const go = (label, onclick) => h('button', { className: 'big danger', onclick }, label);
  const target = () => h('div', { className: 'target' }, h('strong', {}, i.name), i.detail && h('span', {}, i.detail), h('span', {}, i.store || 'お店の記録なし'),
    i.price !== null && h('span', {}, yen(i.price, i.tax)), (i.from || i.until) && h('span', {}, period(i.from, i.until)), S.hours(i) && h('span', {}, S.hours(i)));
  // 続けて押しても消えないよう、進むボタンの位置を1回目と2回目で入れかえ、2回目は出てすぐには押せなくする
  const last = go('この商品を消す', () => remove('items', i));
  sheet(h('h2', {}, 'この商品をリストから消しますか？'), h('p', { className: 'sub' }, '確認 1回目（全部で2回）'), target(), stop(),
    go('消す（もう一度確認します）', () => { last.disabled = true; setTimeout(() => last.disabled = false, 800); sheet(h('h2', {}, '本当に消しますか？'), h('p', { className: 'sub' }, '確認 2回目（これで最後）'), target(),
      h('p', { className: 'danger' }, '下の赤いボタンを押すと、「買うもの」から消えます。'), last, stop()); }));
}
function remove(kind, r) {
  const pos = S.data[kind].indexOf(r);
  S.data[kind].splice(pos, 1);
  const undo = () => S.data[kind].splice(pos, 0, r);
  if (!persist()) return undo();
  closeSheet(); render(); toast(kind === 'ads' ? 'チラシを消しました' : kind === 'receipts' ? 'レシートを消しました（買った記録は残ります）' : `「${r.name}」を消しました`, undo);
}

// ---------- 広告を撮る ----------
async function shrink(file, small) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const make = (edge, pixels, q) => {
      const w = img.naturalWidth, ht = img.naturalHeight, k = Math.min(1, edge / Math.max(w, ht), Math.sqrt(pixels / (w * ht)));
      const c = h('canvas', { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(ht * k)) });
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return new Promise((ok, ng) => c.toBlob(b => b ? ok(b) : ng(new Error('canvas')), 'image/jpeg', q));
    };
    // 商品に付ける写真は、容量をとらないよう小さくする
    if (small) return await make(1200, 1.2e6, .75);
    // full: AIに送り、保存もする（小さな文字が読める大きさ）。keep: 確認画面に出す軽いもの
    return { full: await make(2576, 3.6e6, .85), keep: await make(1600, 1.6e6, .7) };
  } finally { URL.revokeObjectURL(url); }
}
// 選んだ順に1枚だけ展開する。残りの写真は順番が来るまで送信しない。
function progress(batch) {
  return h('p', { className: 'plan', role: 'status' }, '写真 ' + (batch.index + 1) + ' / ' + batch.files.length + '枚');
}
function nextPhoto(batch) {
  batch.files[batch.index] = null;
  return ++batch.index < batch.files.length;
}
async function startScan(batch, kind) {
  const my = scan = { state: 'wait', kind, batch };
  render();
  scrollTo(0, 0);
  try { Object.assign(my, await shrink(batch.files[batch.index])); }
  catch {
    if (scan === my) { my.state = 'failed'; render(); }
    return;
  }
  if (scan !== my) return;
  my.url = URL.createObjectURL(my.keep);
  if (kind === 'receipt' && globalThis.crypto?.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', await my.full.arrayBuffer());
      my.imageId = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
    } catch { /* 日付と合計による確認は引き続き使える */ }
    if (scan !== my) return;
    if (my.imageId && S.data.receipts.some(r => r.imageId === my.imageId)) {
      my.state = 'duplicate'; render(); return;
    }
  }
  runAi(my);
}
function advanceScan(my, destination) {
  if (scan !== my) return;
  endScan();
  if (my.batch && nextPhoto(my.batch)) startScan(my.batch, my.kind);
  else go(destination);
}
async function runAi(my) {
  if (!S.getApiKey()) { my.state = 'manual'; return render(); }
  my.state = 'wait'; render();
  const image = my.batch?.light ? my.keep : my.full;
  try {
    if (my.kind === 'receipt') {
      const out = await readReceipt(image, S.getApiKey());
      const r = S.cleanReceipt(out);
      my.found = out.items.map(x => S.clean(x)).filter(x => x.name);
      my.clear = null; my.chosen = null;
      my.picked = new Set(my.found);
      my.read = { store: r.store, date: r.date > S.today() ? '' : r.date, total: r.total, text: r.text };
      my.msg = my.found.length ? '' : '商品を読み取れませんでした。レシートの写真だけを残すこともできます。';
      my.retry = !my.found.length;
      my.state = 'pick';
    } else {
    const out = await readAd(image, S.getApiKey());
    const ad = S.clean({ from: out.from, until: out.until, period: out.period_text });
    if (ad.from && ad.until && ad.from > ad.until) ad.from = ad.until = '';
    my.ad = ad;
    // own: 日替わりなど、広告全体とはちがう日付が書かれた商品
    my.found = out.items.map(x => S.clean({ ...x, store: out.store, period: ad.period })).filter(x => x.name);
    my.own = new Set(my.found.filter(x => (x.from || x.until) && !(x.from && x.until && x.from > x.until)));
    my.picked = new Set(my.found.length === 1 ? my.found : []);
    my.store = String(out.store || ''); my.more = out.has_more === true;
    my.state = my.found.length ? 'pick' : 'manual';
    my.msg = my.found.length ? '' : '商品が見つかりませんでした。';
    if (my.found.length && scan === my) await keepAd(my);
    }
  } catch (e) {
    if (!(e instanceof AiError)) console.error(e);
    my.state = 'manual'; my.retry = true; my.msg = e instanceof AiError ? e.message : 'うまく読み取れませんでした。';
  }
  if (scan === my && tab === 'scan') render();
  else if (scan === my) toast('写真を読み終わりました');
}
function endScan() { if (scan?.url) URL.revokeObjectURL(scan.url); scan = null; }
/** 読み取れたチラシは、商品を選ばずにやめても残す。読み取りなおしたときは同じ1枚を新しくする */
async function keepAd(my) {
  const old = my.saved, D = S.data, before = { ads: D.ads, items: D.items };
  try {
    const photo = old?.photo || await S.putPhoto(my.full);
    if (scan !== my) return;
    const own = x => my.own.has(x) ? x : { ...x, from: '', until: '' };
    const ad = S.cleanAd({ ...my.ad, id: old?.id, created: old?.created, store: my.store, photo, more: my.more, found: my.found.map(own) });
    D.ads = old ? D.ads.map(a => a === old ? ad : a) : [...D.ads, ad];
    // 前から「買うもの」にある同じ商品は、選んであるものとして扱う
    if (old) D.items = D.items.map(i => { const x = i.ad === ad.id && my.found.find(f => S.sameName(f, i)); return x ? { ...i, pick: x.id } : i; });
    S.save();
    my.saved = ad;
    if (old) markPicked(my);
  } catch (e) { console.error(e); Object.assign(D, before); my.lost = true; }
}
/** いま「買うもの」に入っている商品に、はじめから印をつける */
function markPicked(my) {
  my.was = new Set(my.found.filter(x => S.data.items.some(i => i.pick === x.id)));
  my.picked = new Set(my.was);
}
async function reopenAd(ad) {
  const blob = await S.getPhoto(ad.photo).catch(() => null);
  endScan(); closeSheet();
  const my = { state: 'pick', kind: 'ad', saved: ad, full: blob, ad: { from: ad.from, until: ad.until, period: ad.period }, store: ad.store, more: ad.more, url: blob ? URL.createObjectURL(blob) : '' };
  my.found = ad.found.map(x => S.clean({ ...x, period: ad.period }));
  my.own = new Set(my.found.filter(x => x.from || x.until));
  markPicked(my);
  go('scan'); scan = my; render();
}
async function rereadAd(ad) {
  const blob = await S.getPhoto(ad.photo).catch(() => null);
  if (!blob) return toast('写真が見つかりませんでした');
  endScan(); closeSheet(); go('scan');
  runAi(scan = { kind: 'ad', saved: ad, full: blob, keep: blob, url: URL.createObjectURL(blob) });
}
/** 選んだ商品を入れ、印をはずした商品は「買うもの」から消す */
function applyPick(my, store, dated) {
  const D = S.data, before = { items: D.items, ads: D.ads }, old = my.saved, was = my.was || new Set();
  const recs = my.found.filter(x => my.picked.has(x) && !was.has(x)).map(x => S.clean({ ...dated(x), id: '', pick: x.id, store, photo: old?.photo, ad: old?.id, created: Date.now() }));
  const gone = new Set(my.found.filter(x => was.has(x) && !my.picked.has(x)).map(x => x.id));
  let items = D.items.filter(i => !(i.pick && gone.has(i.pick)));
  if (old) {
    const ad = S.cleanAd({ ...old, ...my.ad, store });
    D.ads = D.ads.map(a => a.id === old.id ? ad : a);
    // お店や日付を直したら、前に入れた商品のうち元のままのものも一緒に直す
    items = items.map(i => i.ad !== old.id ? i : S.clean({ ...i, store: i.store === old.store ? ad.store : i.store, ...(i.from === old.from && i.until === old.until && { from: ad.from, until: ad.until }) }));
  }
  const removed = D.items.length - items.length;
  D.items = [...items, ...recs];
  const undo = () => Object.assign(S.data, before);
  if (!persist()) { undo(); return false; }
  storeFilter = ''; advanceScan(my, 'list');
  toast([recs.length && `${recs.length}つ入れました`, removed && `${removed}つ消しました`].filter(Boolean).join('、') + (my.lost ? '（写真は保存できませんでした）' : '') || 'チラシを直しました', my.was ? undo : undefined);
  if (recs.length) remindSheet(recs);
  return true;
}
async function addFromScan(list) {
  const my = scan;
  let photo = my.saved?.photo || '';
  if (!photo) try { photo = await S.putPhoto(my.full); } catch (e) { console.error(e); }
  const recs = list.map(x => S.clean({ ...x, photo })), ads = S.data.ads;
  const ad = my.saved || (photo && S.cleanAd({ ...recs[0], id: '', photo }));
  if (ad) for (const r of recs) r.ad = ad.id;
  if (ad && !my.saved) S.data.ads = [...ads, ad];
  S.data.items.push(...recs);
  if (!persist()) { S.data.ads = ads; S.data.items = S.data.items.filter(x => !recs.includes(x)); return; }
  storeFilter = ''; advanceScan(my, 'list');
  toast(`${recs.length}つ入れました` + (photo ? '' : '（写真は保存できませんでした）'));
  remindSheet(recs);
}
function reviewMark(x) {
  const issues = [];
  if (x.price === null) issues.push('値段なし');
  else if (!x.tax) issues.push('税区分不明');
  if (/[□�]/.test(x.name + x.detail)) issues.push('読めない文字');
  return issues.length > 0 && h('span', { className: 'priceHint' }, '要確認　' + issues.join('・'));
}
function inspectPhoto(my) {
  const blob = my.full || my.keep;
  const preview = h('img', { className: 'shot', src: my.url, alt: '選んだ写真' });
  if (!blob) return preview;
  return h('button', { className: 'inspectPhoto', onclick: () => {
    sheet(h('h2', {}, '写真を確認'), zoomPhoto(blob, '選んだ写真'), closeButton('もどる'));
  } }, preview, '写真を拡大して確認');
}
let lightScan = false;
function viewScan() {
  if (!scan) {
    const pick = (kind, capture) => h('input', { type: 'file', accept: 'image/*', capture, multiple: !capture, hidden: true, onchange: e => {
      const files = Array.from(e.target.files);
      if (files.length) startScan({ files, index: 0, light: lightScan }, kind);
    } });
    const cam = pick('ad', 'environment'), lib = pick('ad'), rcam = pick('receipt', 'environment'), rlib = pick('receipt');
    return [
      h('p', { className: 'scanIntro' }, '写真は複数選べます。チラシとレシートは別々に選んでください。'),
      S.getApiKey() && h('label', { className: 'pick' }, h('input', { type: 'checkbox', checked: lightScan, onchange: e => lightScan = e.target.checked }),
        h('span', {}, '小さい画像で読み取る', h('span', { className: 'sub' }, 'AIへの送信量を抑えます。細かい文字は読みにくくなることがあります。'))),
      h('section', { className: 'panel ad' }, h('div', { className: 'lead' }, svg(art.flyer), h('h2', {}, 'チラシから商品を選ぶ')),
        h('div', { className: 'pair' }, h('button', { className: 'big main', onclick: () => cam.click() }, 'チラシを撮る'),
          h('button', { className: 'big', onclick: () => lib.click() }, '写真から選ぶ')),
        S.data.ads.length ? h('button', { className: 'big kept', onclick: adList }, `撮ったチラシを見る（${S.data.ads.length}枚）`) : ''),
      h('section', { className: 'panel' }, h('div', { className: 'lead' }, svg(art.receipt), h('h2', {}, 'レシートで支出を記録')),
        h('div', { className: 'pair' }, h('button', { className: 'big main', onclick: () => rcam.click() }, 'レシートを撮る'),
          h('button', { className: 'big', onclick: () => rlib.click() }, '写真から選ぶ'))),
      h('details', {}, h('summary', {}, 'うまく撮るこつ'),
        h('p', {}, 'チラシは、ほしい商品のあたりを大きく写してください。商品と値段を読み取ります。'),
        h('p', {}, 'スマホで見た広告は、画面を写真に撮って（スクリーンショット）から「写真から選ぶ」を押してください。'),
        h('p', {}, 'レシートは、のばして明るい所で撮ってください。お店・日付・商品・値段を読み取り、写真もとっておきます。')),
      cam, lib, rcam, rlib,
    ];
  }
  const my = scan;
  const many = my.batch?.files.length > 1;
  const shot = h('div', {}, many && progress(my.batch),
    many && my.saved && h('p', { className: 'sub' }, '読み取ったチラシは飛ばしても一覧に残ります。'),
    my.url && inspectPhoto(my));
  const cancel = h('div', {},
    many && my.state !== 'wait' && h('button', { className: 'big', onclick: () => {
      if (!my.saving) advanceScan(my, 'scan');
    } }, 'この写真を飛ばす'),
    h('button', { className: 'big', onclick: () => {
      if (my.saving || (many && !confirm('残りの写真の確認をやめますか？ 保存済みの記録は残ります。'))) return;
      const kept = my.saved && !my.was && my.state === 'pick';
      endScan(); render();
      if (kept) toast('チラシは「撮ったチラシを見る」に残しました');
    } }, many ? 'ここで終了' : 'やめる'));
  if (my.state === 'failed') return [shot, h('p', { role: 'alert' }, 'この写真は開けませんでした。'), cancel];
  if (my.saving) return [shot, h('p', { role: 'status' }, '保存しています…')];
  if (my.state === 'wait') return [shot || '', h('div', { className: 'wait', role: 'status' }, '写真を読んでいます。1分ほどかかることがあります。'), cancel];

  if (my.state === 'duplicate') return [shot, h('p', { className: 'alert' }, '同じ写真のレシートがすでにあります。'),
    h('button', { className: 'big', onclick: () => runAi(my) }, '別の記録として続ける'), cancel];
  if (my.kind === 'receipt') return viewReceiptCheck(my, shot, cancel);
  if (my.state === 'pick') {
    const when = periodField(my.ad.from, my.ad.until), note = h('p', { role: 'status' });
    const dated = x => my.own.has(x) ? x : { ...x, from: when.a.value, until: when.b.value };
    const book = S.priceBook();
    const familiar = new Set(S.data.history.map(r => S.norm(r.name)));
    const bought = x => familiar.has(S.norm(x.name));
    const ordered = [...my.found].sort((a, b) => Number(bought(b)) - Number(bought(a)));
    const badges = ordered.map(x => [x, h('span')]);
    const check = () => {
      Object.assign(my.ad, { from: when.a.value, until: when.b.value });
      const a = my.ad.from, b = my.ad.until, bad = b && S.daysUntil(b) < 0;
      note.className = bad || (!a && !b) ? 'alert' : 'sub';
      note.textContent = bad ? `この広告は${jpDay(b)}に終わっています。日付を確かめてください。`
        : !a && !b ? '売り出し日が読めませんでした。広告を見て入れてください。' : `${period(a, b)}の広告です。ちがっていたら上で直してください。`;
      for (const [x, el] of badges) el.replaceChildren(dateBadge(dated(x)), S.data.history.some(r => r.pick === x.id) ? h('span', { className: 'sub' }, '前に買いました') : '', my.own.has(x) ? h('span', { className: 'sub' }, `この商品は${period(x.from, x.until)}`) : '');
    };
    when.a.addEventListener('change', check); when.b.addEventListener('change', check);
    check();
    const store = storeField(my.store);
    store.input.addEventListener('change', () => my.store = store.input.value);
    const btn = h('button', { className: 'big main sticky', onclick: () => { if (!when.ok()) return; btn.disabled = true; if (!applyPick(my, store.input.value, dated)) btn.disabled = false; } });
    const count = () => {
      if (my.was) {
        const a = [...my.picked].filter(x => !my.was.has(x)).length, r = [...my.was].filter(x => !my.picked.has(x)).length;
        btn.textContent = [a && `${a}つ入れる`, r && `${r}つ消す`].filter(Boolean).join('・') || 'これでよい';
        return;
      }
      btn.disabled = !my.picked.size; btn.textContent = my.picked.size ? `${my.picked.size}つを買うものに入れる` : 'ほしいものを選んでください'; };
    count();
    return [shot, store.el, h('h2', {}, 'いつの広告ですか？'), my.ad.period ? h('p', { className: 'sub' }, `広告の表記「${my.ad.period}」`) : '', when.el, note, h('h2', {}, 'ほしいものはどれですか？'), my.was ? h('p', { className: 'sub' }, '印のついたものが、いま「買うもの」に入っています。印をはずすと「買うもの」から消えます。') : '',
      badges.map(([x, badge]) => h('label', { className: 'pick' },
        h('input', { type: 'checkbox', checked: my.picked.has(x), onchange: e => { e.target.checked ? my.picked.add(x) : my.picked.delete(x); count(); } }),
        h('span', {}, h('span', { className: 'name' }, x.name), x.detail && h('span', { className: 'sub' }, x.detail),
          x.price !== null && priceTag(x.price, x.tax), priceHint(x, book), reviewMark(x), bought(x) && h('span', { className: 'sub' }, '購入履歴に同じ名前あり'), badge))),
      my.more ? h('p', { className: 'sub' }, '商品が多いので一部だけ出しています。ほかの商品は、近くで大きく撮りなおしてください。') : '',
      btn, h('p'), cancel].flat();
  }
  const name = h('input', { placeholder: '例：しょうゆ', maxLength: 100 }), price = priceField('値段（円）', null), when = periodField('', ''), time = hoursField(), store = storeField('');
  return [shot, my.msg ? h('p', { role: 'alert' }, my.msg) : '',
    my.retry ? h('button', { className: 'big', onclick: () => runAi(my) }, 'もう一度読み取る') : '',
    h('h2', {}, '自分で書いて入れる'),
    h('label', {}, 'ほしいもの', name), store.el, price.el, when.el, time.el,
    h('button', { className: 'big main', onclick: async e => {
      if (!name.value.trim()) return name.focus();
      if (!when.ok() || !time.ok() || my.saving) return;
      const button = e.currentTarget;
      button.disabled = my.saving = true;
      try { await addFromScan([{ name: name.value, store: store.input.value, ...price.values, from: when.a.value, until: when.b.value, ...time.values }]); }
      finally { button.disabled = my.saving = false; if (scan === my && !button.isConnected) render(); }
    } }, '写真といっしょに入れる'), cancel];
}

// ---------- 撮ったチラシ ----------
const adPeriod = a => a.from || a.until ? period(a.from, a.until) : '売り出し日の記録なし';
function adList() {
  const list = [...S.data.ads].sort((a, b) => b.created - a.created);
  sheet(h('h2', {}, '撮ったチラシ'), h('ul', {}, list.map(a => {
    const names = (a.found.length ? a.found : S.data.items.concat(S.data.history).filter(i => i.ad === a.id)).map(x => x.name), n = S.data.items.filter(i => i.ad === a.id).length;
    return h('li', { className: 'row' }, h('button', { className: 'body', onclick: () => adSheet(a) },
      h('span', { className: 'name' }, a.store || 'お店の記録なし'), h('span', { className: 'sub' }, adPeriod(a)), a.until && S.daysUntil(a.until) < 0 && dateBadge(a),
      names.length > 0 && h('span', { className: 'sub' }, names.slice(0, 4).join('、') + (names.length > 4 ? ` ほか${names.length - 4}つ` : '')),
      n > 0 && h('span', { className: 'where' }, h('mark', {}, `買うものに${n}つ`))));
  })), closeButton('とじる'));
}
async function adSheet(a) {
  const blob = await S.getPhoto(a.photo).catch(() => null);
  sheet(h('h2', {}, a.store || 'お店の記録なし'), h('p', {}, `${adPeriod(a)}（${jpDate(dayOf(a.created))}に撮影）`),
    a.found.length ? h('button', { className: 'big main', onclick: () => reopenAd(a) }, '商品を選び直す') : '',
    blob ? zoomPhoto(blob, 'チラシの写真') : h('p', {}, '写真が見つかりませんでした。'),
    blob && !a.found.length && S.getApiKey() && [h('p', { className: 'sub' }, 'このチラシは商品の一覧が残っていません。もう一度読み取ると、選び直せるようになります（読み取りの料金がかかります）。'),
      h('button', { className: 'big main', onclick: () => rereadAd(a) }, 'もう一度読み取る')],
    blob && h('button', { className: 'big', onclick: () => shareFile(new File([blob], `chirashi-${dayOf(a.created)}.jpg`, { type: 'image/jpeg' })) }, '写真を保存・送る'),
    h('button', { className: 'big danger', onclick: () => remove('ads', a) }, 'このチラシを消す'), closeButton('とじる'));
}

// ---------- レシート ----------
/** 読み取った内容を確かめる画面。AIが使えないときも、写真とお店・日付だけは残せる */
function viewReceiptCheck(my, shot, cancel) {
  const read = my.read || {}, found = my.found || [], picked = my.picked || new Set();
  const store = storeField(read.store || '', 'どこで買いましたか？'), total = priceInput(read.total);
  const date = h('input', { type: 'date', value: read.date || S.today(), max: S.today() });
  const warning = h('div', { className: 'alert', role: 'status' }, '同じ日・同じ合計のレシートがあります。');
  const updateWarning = () => {
    warning.hidden = !S.hasReceipt(date.value || S.today(), total.value);
  };
  date.oninput = total.oninput = updateWarning;
  updateWarning();
  // 金額はチェックした商品だけを対象にする。個数を含め、税や値引きは推測しない。
  const summary = h('div', { className: 'receiptSum', role: 'status' });
  const balance = () => {
    const rows = found.filter(x => picked.has(x));
    const missing = rows.filter(x => x.price === null).length;
    const sum = rows.reduce((n, x) => n + (x.price ?? 0) * x.qty, 0);
    const paid = S.toPrice(total.value);
    const delta = paid === null ? null : paid - sum;
    const note = !rows.length ? '商品が選ばれていません。'
      : missing ? '単価が未入力のため差額は未計算です（' + missing + '品）。'
      : delta === null ? '支払額を入れると差額が分かります。'
      : delta === 0 ? '支払額と一致しています。'
      : '支払額のほうが' + yen(Math.abs(delta)) + (delta > 0 ? '多い' : '少ない') + 'です。税・値引き・選択した商品を確認してください。';
    summary.replaceChildren(h('strong', {}, '選択した明細 ' + yen(sum)), h('span', { className: 'sub' }, note));
  };
  total.addEventListener('input', balance);
  const box = (set, x, ...body) => h('label', { className: 'pick' }, h('input', { type: 'checkbox', checked: set.has(x), onchange: e => {
    if (e.target.checked) set.add(x); else set.delete(x);
    if (set === picked) { balance(); syncClear(); }
    else my.chosen.set(x, e.target.checked);
  } }), h('span', {}, body));
  const clearRows = h('div');
  const matches = i => found.some(x => picked.has(x) && S.sameName(x, i));
  // chosen=自分で付けた・外した印。ほかの欄を直しても、こちらを優先する
  my.clear ||= new Set(); my.chosen ||= new Map();
  const syncClear = () => {
    const related = S.data.items.filter(i => found.some(x => S.sameName(x, i) || S.similarName(x, i)));
    my.clear.clear();
    for (const i of related) {
      if (my.chosen.get(i) ?? (matches(i) && S.compatibleStore(i, { store: store.input.value }))) my.clear.add(i);
    }
    clearRows.replaceChildren();
    if (related.length) clearRows.append(h('h2', { className: 'gap' }, '「買うもの」から消すもの'),
      ...related.map(i => box(my.clear, i, h('span', { className: 'name' }, i.name), i.store && h('span', { className: 'sub' }, i.store))));
  };
  store.input.addEventListener('input', syncClear);
  syncClear();
  const goods = h('div'), taxes = h('div');
  const fillTaxes = () => {
    const same = found.length && found.every(x => x.tax === found[0].tax) ? found[0].tax : '';
    taxes.replaceChildren(taxButtons(same, v => {
      for (const x of found) if (x.price !== null) x.tax = v;
      fillGoods();
    }).el);
  };
  const correct = x => {
    const name = h('input', { value: x.name, maxLength: 100 });
    const detail = h('input', { value: x.detail, maxLength: 200 });
    const price = priceField('1個の値段（円）', x.price, x.tax), qty = qtyField(x.qty);
    sheet(h('h2', {}, '明細を直す'), zoomPhoto(my.full, 'レシート'),
      h('label', {}, '商品名', name), h('label', {}, 'メモ', detail), price.el, qty.el,
      h('button', { className: 'big main', onclick: () => {
        if (!name.value.trim()) return name.focus();
        if (price.values.price.trim() && S.toPrice(price.values.price) === null) return alert('値段を数字で入力してください。');
        Object.assign(x, S.clean({ ...x, name: name.value, detail: detail.value, ...price.values,
          reading: name.value.trim() === x.name ? x.reading : '', qty: qty.value }));
        closeSheet(); fillTaxes(); fillGoods(); syncClear();
      } }, '修正を反映'), closeButton());
  };
  const fillGoods = () => {
    goods.replaceChildren(...found.map(x => h('div', { className: 'receiptLine' },
      box(picked, x, h('span', { className: 'name' }, x.name), x.detail && h('span', { className: 'sub' }, x.detail),
        x.price !== null && priceTag(x.price, x.tax, x.qty),
        x.kind && h('span', { className: 'sub' }, S.KINDS[x.kind]), reviewMark(x)),
      h('button', { className: 'correct', ariaLabel: x.name + 'の明細を直す', onclick: () => correct(x) }, '直す'))));
    balance();
  };
  fillTaxes(); fillGoods();
  return [shot,
    my.msg ? h('p', { role: 'alert' }, my.msg) : '',
    my.retry ? h('button', { className: 'big', onclick: () => runAi(my) }, 'もう一度読み取る') : '',
    warning,
    my.read && (!read.store || read.total === null) && h('p', { className: 'danger' }, '要確認　' + [!read.store && 'お店', read.total === null && '合計'].filter(Boolean).join('・') + 'が読み取れませんでした。'),
    store.el, h('label', {}, '買った日', date), my.read && !read.date ? h('p', { className: 'danger' }, '日付が読めませんでした。買った日を確かめてください。') : '',
    h('label', {}, '合計（円・支払った金額）', total),
    found.length ? [h('h2', {}, '買ったもの'), h('p', { className: 'sub' }, '下の値段は税込みですか、税抜きですか？ちがっていたら押して直してください。'), taxes, summary] : '',
    goods,
    clearRows,
    h('button', { className: 'big main sticky', onclick: async e => {
      const b = e.currentTarget; b.disabled = true;
      if (total.value.trim() && S.toPrice(total.value) === null) {
        b.disabled = false; alert('合計を数字で入力してください。'); return total.focus();
      }
      const head = { store: store.input.value, date: date.value || S.today() };
      if (my.saving) return;
      my.saving = true;
      try { await saveReceipt(my, { ...head, total: total.value, text: read.text }, found.filter(x => picked.has(x)).map(x => ({ ...x, ...head })), my.clear); }
      finally { my.saving = b.disabled = false; if (scan === my && !b.isConnected) render(); }
    } }, found.length ? '記録する' : 'レシートの写真を残す'), h('p'), cancel].flat(2);
}
async function saveReceipt(my, info, list, clear) {
  if (S.hasReceipt(info.date, info.total) &&
      !confirm('同じ日・同じ合計のレシートがあります。別のレシートとして記録しますか？')) return false;
  let photo;
  try { photo = await S.putPhoto(my.full); }
  catch (e) { console.error(e); alert('レシートの写真を保存できませんでした。iPhoneの空き容量を確かめてください。'); return false; }
  const D = S.data, before = { items: D.items, history: D.history, receipts: D.receipts };
  const undo = () => Object.assign(S.data, before);
  const receipt = S.cleanReceipt({ ...info, photo, imageId: my.imageId });
  let history = [...D.history];
  for (const x of list) {
    // 「買うもの」から消す商品の、元のチラシを買った記録に引きつぐ
    const same = [...clear].filter(i => S.sameName(i, x)), from = same.find(i => S.compatibleStore(i, x)) || same[0] || {};
    const rec = S.clean({ ...x, id: '', receipt: receipt.id, photo: from.photo, pic: from.pic, ad: from.ad, pick: from.pick });
    rec.kind ||= S.kindBefore(rec);
    // お店で「買った」を押した分は、二重にせずレシートの内容で書きかえる
    const old = S.purchaseIndex(history, rec);
    if (old < 0) history.push(rec);
    else history[old] = { ...rec, id: history[old].id, ...(history[old].photo && { photo: history[old].photo, ad: history[old].ad, pick: history[old].pick }), ...(history[old].pic && { pic: history[old].pic }), store: rec.store || history[old].store, ...(rec.price === null && { price: history[old].price, tax: history[old].tax }) };
  }
  Object.assign(D, { history, receipts: [...D.receipts, receipt], items: D.items.filter(i => !clear.has(i)) });
  if (!persist()) { undo(); return false; }
  if (receipt.store) lastStore = receipt.store;
  query = ''; advanceScan(my, 'history'); toast('レシートを記録しました', undo);
  return true;
}
const receiptRow = (r, extra) => h('li', { className: 'row paper' }, h('button', { className: 'body', onclick: () => receiptSheet(r) },
  h('span', { className: 'where' }, r.store || 'お店の記録なし'), extra, h('span', { className: 'sub' }, [!extra && jpDate(r.date), r.total !== null && '合計 ' + yen(r.total)].filter(Boolean).join('　'))));
function receiptList() {
  const list = [...S.data.receipts].sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
  sheet(h('h2', {}, 'とってあるレシート'), h('ul', {}, list.map(r => receiptRow(r))), closeButton('とじる'));
}
async function receiptSheet(r) {
  const blob = await S.getPhoto(r.photo).catch(() => null), url = blob && URL.createObjectURL(blob);
  const goods = S.data.history.filter(x => x.receipt === r.id);
  sheet(h('h2', {}, r.store || 'お店の記録なし'), h('p', {}, `${jpDate(r.date)}　${r.total === null ? '' : '合計 ' + yen(r.total)}`),
    url ? h('img', { className: 'shot', src: url, alt: 'レシートの写真', onload: () => URL.revokeObjectURL(url) }) : h('p', {}, '写真が見つかりませんでした。'),
    goods.length && h('ul', { className: 'goods paid' }, goods.map(x => h('li', {}, h('span', {}, x.name), h('span', {}, paid(x))))),
    r.text && h('details', {}, h('summary', {}, 'レシートの文字を全部見る'), h('pre', {}, r.text)),
    blob && h('button', { className: 'big', onclick: () => shareFile(new File([blob], `receipt-${r.date}.jpg`, { type: 'image/jpeg' })) }, '写真を保存・送る'),
    h('button', { className: 'big danger', onclick: () => remove('receipts', r) }, 'このレシートを消す'), closeButton('とじる'));
}

// ---------- カレンダー ----------
function viewSwitch() {
  const b = (label, v) => h('button', { 'aria-pressed': String(calendar === v), onclick: () => { calendar = v; calMonth = calDay = ''; render(); } }, icon(v === 'money' ? 'money' : v ? 'calendar' : 'list'), label);
  return h('div', { className: 'switch', role: 'group', ariaLabel: '見かた' }, b('リスト', false), b('カレンダー', true), tab === 'history' && b('家計簿', 'money'));
}
/** その日に関係するもの。売り出しは期間中の毎日、片方の日付しかなければその日だけ */
function onDay(d) {
  const receipts = S.data.receipts.filter(r => r.date === d), ids = new Set(receipts.map(r => r.id));
  return {
    sales: S.data.items.filter(i => (i.from || i.until) && d >= (i.from || i.until) && d <= (i.until || i.from)),
    receipts,
    bought: S.data.history.filter(r => r.date === d && !ids.has(r.receipt)),
  };
}
function viewCalendar() {
  const book = S.priceBook();
  calDay ||= S.today(); calMonth ||= calDay.slice(0, 7);
  const [y, m] = calMonth.split('-').map(Number), pad = n => String(n).padStart(2, '0');
  const move = n => { const d = new Date(y, m - 1 + n, 1); calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; calDay = S.today().startsWith(calMonth) ? S.today() : `${calMonth}-01`; render(); };
  const detail = h('div'), cells = [], off = [];
  for (let n = 1; n <= new Date(y, m, 0).getDate(); n++) {
    const d = `${calMonth}-${pad(n)}`, x = onDay(d), rest = holiday(d), week = new Date(y, m - 1, n).getDay(), got = x.receipts.length + x.bought.length;
    if (rest) off.push(`${n}日 ${rest}`);
    const label = [jpDay(d), rest, d === S.today() && '今日', x.sales.length && `売り出し${x.sales.length}つ`, x.receipts.length && `レシート${x.receipts.length}枚`, x.bought.length && `買ったもの${x.bought.length}つ`].filter(Boolean).join('、');
    const cell = h('button', { className: [d === S.today() && 'today', rest || week === 0 ? 'sun' : week === 6 && 'sat'].filter(Boolean).join(' '), ariaLabel: label, onclick: () => {
      calDay = d; show();
      // 下に出る内容が隠れていたら、見えるところまで動かす
      const hidden = detail.getBoundingClientRect().top - (innerHeight - 300);
      if (hidden > 0) scrollBy({ top: hidden });
    } }, String(n),
      h('span', { className: 'marks' }, x.sales.length ? h('i', { className: 'sale' }) : '', got ? h('i', { className: 'got' }) : ''));
    cell.dataset.day = d;
    cells.push(cell);
  }
  const show = () => {
    cells.forEach(c => c.setAttribute('aria-pressed', String(c.dataset.day === calDay)));
    const x = onDay(calDay);
    detail.replaceChildren(h('h2', {}, jpDay(calDay), holiday(calDay) && h('span', { className: 'rest' }, holiday(calDay))), ...[
      x.sales.length && [h('h3', {}, '売り出し'), h('ul', {}, x.sales.map(i => itemRow(i, book)))],
      x.receipts.length && [h('h3', {}, 'レシート'), h('ul', {}, x.receipts.map(r => {
        const names = S.data.history.filter(p => p.receipt === r.id).map(p => p.name);
        return receiptRow(r, h('span', { className: 'sub' }, names.slice(0, 4).join('、') + (names.length > 4 ? ` ほか${names.length - 4}つ` : '')));
      }))],
      x.bought.length && [h('h3', {}, '買ったもの'), h('ul', {}, x.bought.map(r => h('li', { className: 'row' }, h('button', { className: 'body', onclick: () => editPurchase(r) },
        h('span', { className: 'name' }, r.name), h('span', { className: 'where' }, r.store || 'お店の記録なし'), paid(r) && h('span', { className: 'sub' }, paid(r))))))],
    ].filter(Boolean).flat(), !x.sales.length && !x.receipts.length && !x.bought.length ? h('p', { className: 'sub' }, 'この日の売り出しや買い物はありません。') : '');
  };
  show();
  const undated = S.data.items.filter(i => !i.from && !i.until).length;
  return [viewSwitch(),
    h('div', { className: 'month' }, h('button', { ariaLabel: '前の月', onclick: () => move(-1) }, '‹'), h('h2', { role: 'status' }, `${y}年${m}月`), h('button', { ariaLabel: '次の月', onclick: () => move(1) }, '›')),
    h('div', { className: 'cal' }, [...'日月火水木金土'].map((w, n) => h('b', { ariaHidden: 'true', className: n === 0 ? 'sun' : n === 6 ? 'sat' : '' }, w)), Array.from({ length: new Date(y, m - 1, 1).getDay() }, () => h('span')), cells),
    off.length ? h('p', { className: 'off' }, off.join('　')) : '',
    h('p', { className: 'legend' }, h('span', {}, h('i', { className: 'sale' }), '売り出し'), h('span', {}, h('i', { className: 'got' }), '買った日')),
    detail,
    undated ? h('p', { className: 'sub' }, `売り出し日のない買うものが${undated}つあります。「リスト」で見られます。`) : '',
  ];
}

// ---------- 家計簿 ----------
/** 金額の大きさを棒で見せる1行。rows の中でいちばん大きい金額を端までとする */
function moneyRows(rows) {
  const top = Math.max(1, ...rows.map(r => r.yen));
  return h('ul', {}, rows.map(r => {
    const bar = h('i', { className: 'bar', ariaHidden: 'true' });
    if (r.color) bar.style.backgroundColor = r.color;
    bar.style.width = Math.max(0, r.yen) / top * 100 + '%';
    const body = [h('span', { className: 'line' }, h('span', {}, r.label), h('b', {}, yen(r.yen))), r.yen > 0 && bar, r.note && h('span', { className: 'sub' }, r.note)];
    return h('li', { className: 'row' }, r.open ? h('button', { className: 'body', onclick: r.open }, body) : h('div', { className: 'body' }, body));
  }));
}
function editBudget(month, previous) {
  const old = S.data.budgets[month], last = S.data.budgets[previous];
  const amount = h('input', { inputMode: 'numeric', value: old ?? '', placeholder: '例：50,000', maxLength: 16 });
  const error = h('p', { className: 'danger', role: 'alert' });
  const change = value => {
    const before = S.data.budgets;
    S.data.budgets = { ...before };
    if (value) S.data.budgets[month] = value;
    else delete S.data.budgets[month];
    if (!persist()) { S.data.budgets = before; return; }
    closeSheet(); render(); toast(value ? '予算を保存しました' : '予算を解除しました');
  };
  sheet(h('h2', {}, monthLabel(month) + 'の予算'),
    h('label', {}, '予算（円）', amount), error,
    last && h('button', { className: 'big', onclick: () => {
      amount.value = last; error.textContent = '';
    } }, '前月と同じ ' + yen(last) + ' を使う'),
    h('button', { className: 'big main', onclick: () => {
      const raw = amount.value.normalize('NFKC').trim();
      const value = Number(raw.replaceAll(',', ''));
      if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw) || !Number.isSafeInteger(value) || value < 1) {
        error.textContent = '1円以上の金額を整数で入力してください。';
        return amount.focus();
      }
      change(value);
    } }, '予算を保存'),
    old && h('button', { className: 'big danger', onclick: () => {
      if (confirm(monthLabel(month) + 'の予算を解除しますか？ 買い物の記録は残ります。')) change(null);
    } }, 'この月の予算を解除'), closeButton());
}
function monthLabel(key) {
  return key.slice(0, 4) + '年' + Number(key.slice(5)) + '月';
}
function budgetPanel(month, previous, total) {
  const limit = S.data.budgets[month];
  const button = h('button', { className: 'budgetEdit', onclick: () => editBudget(month, previous) },
    limit ? '予算を変更' : 'この月の予算を設定');
  if (!limit) return button;
  const left = limit - total;
  const fill = h('span');
  fill.style.width = Math.min(100, total / limit * 100) + '%';
  return h('section', { className: left < 0 ? 'budget over' : 'budget' },
    h('div', { className: 'line' }, h('span', {}, '予算 ' + yen(limit)), h('span', {}, Math.floor(total / limit * 100) + '％使用')),
    h('div', { className: 'meter', ariaHidden: 'true' }, fill),
    h('strong', {}, left < 0 ? yen(-left) + ' オーバー' : '残り ' + yen(left)), button);
}
function monthChart(month, current, previous) {
  const points = Array.from({ length: 6 }, (_, n) => {
    const key = month(n - 5);
    const value = n === 5 ? current : n === 4 ? previous : S.spending(key);
    return { key, total: value.total, recorded: value.stores.size > 0 };
  });
  const max = Math.max(1, ...points.map(p => p.total));
  return h('section', { className: 'panel months' }, h('h2', {}, '6か月の支出'),
    h('p', { className: 'sub' }, '月を押すと内訳が見られます。'),
    points.map(({ key, total, recorded }) => {
      const bar = h('i');
      bar.style.width = total / max * 100 + '%';
      const label = recorded ? yen(total) : '記録なし';
      return h('button', { ariaLabel: monthLabel(key) + ' ' + label, 'aria-pressed': String(key === calMonth),
        onclick: () => { calMonth = key; render(); $('.month').scrollIntoView(); } },
        h('span', {}, Number(key.slice(5)) + '月'), h('span', { className: 'track' }, bar), h('b', {}, label));
    }));
}
// 明細に配分できない値引き・税などは、円グラフから除いて金額を別に示す。
const kindColors = { food: '#22365c', daily: '#cc604e', care: '#27857c', wear: '#9768ac', other: '#cc9131', '': '#899ab1' };
function categoryChart(rows, rest, sum) {
  if (!sum) return '';
  let start = 0;
  const stops = rows.filter(r => r.yen > 0).map(r => {
    const end = start + 100 * r.yen / sum;
    const part = r.color + ' ' + start + '% ' + end + '%';
    start = end;
    return part;
  });
  const ring = h('div', { className: 'ring', ariaHidden: 'true' },
    h('span', {}, '明細合計', h('b', {}, yen(sum))));
  ring.style.backgroundImage = 'conic-gradient(' + stops.join(',') + ')';
  return h('div', { className: 'breakdown' }, ring,
    rest !== 0 && h('p', { className: 'sub' }, '円グラフは明細の割合です。消費税・値引きなどの差額 ' + yen(rest) + ' は含みません。'));
}
function viewMoney() {
  const now = S.today().slice(0, 7); calMonth ||= now;
  const [y, m] = calMonth.split('-').map(Number), month = n => { const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const move = n => { calMonth = month(n); render(); };
  const s = S.spending(calMonth), before = S.spending(month(-1)), diff = s.total - before.total;
  const kinds = Object.entries({ ...S.KINDS, '': 'まだ分けていない' }).map(([k, label]) => {
    const lines = s.lines.filter(x => x.kind === k);
    return { label, color: kindColors[k], count: lines.length, yen: lines.reduce((n, x) => n + x.cost, 0), open: () => kindSheet(k), note: k ? '' : '押すと、種類を選べます' };
  }).filter(r => r.count);
  // 「まだ分けていない」は金額に関係なく最後
  kinds.sort((a, b) => !!a.note - !!b.note || b.yen - a.yen);
  const subtotal = kinds.reduce((sum, r) => sum + r.yen, 0);
  if (subtotal) for (const row of kinds) {
    row.label += '　' + (row.yen * 100 / subtotal).toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + '％';
  }
  const chart = categoryChart(kinds, s.rest, subtotal);
  if (s.rest) kinds.push({ label: '消費税・値引きなど', yen: s.rest, note: 'レシートの合計と、記録した商品の値段との差です' });
  const stores = [...s.stores].map(([k, v]) => ({ label: k || 'お店の記録なし', yen: v })).sort((a, b) => b.yen - a.yen);
  const any = s.lines.length || s.total;
  return [viewSwitch(),
    h('div', { className: 'month' }, h('button', { ariaLabel: '前の月', onclick: () => move(-1) }, '‹'), h('h2', { role: 'status' }, `${y}年${m}月`), h('button', { ariaLabel: '次の月', disabled: calMonth >= now, onclick: () => move(1) }, '›')),
    h('div', { className: 'panel total' }, h('p', {}, calMonth === now ? '今月つかったお金' : 'つかったお金'), h('p', { className: 'sum' }, s.total.toLocaleString('ja-JP'), h('small', {}, '円')),
      before.total ? h('p', { className: 'sub' }, calMonth === now ? `先月は1か月で ${yen(before.total)}` : diff ? `前の月より ${yen(Math.abs(diff))} ${diff > 0 ? '多い' : '少ない'}` : '前の月と同じ') : '',
      budgetPanel(calMonth, month(-1), s.total)),
    monthChart(month, s, before),
    any ? [h('h2', {}, '種類ごと'), chart, moneyRows(kinds), h('h2', { className: 'gap' }, 'お店ごと'), moneyRows(stores)] : s.noPrice ? '' : empty('receipt', 'この月の買い物の記録はありません。レシートを撮るか、「買った」で値段を入れると、ここに出ます。'),
    s.noPrice ? h('p', { className: 'sub' }, `値段のない記録が${s.noPrice}件あります。合計には入っていません。`) : '',
    s.exTax ? h('p', { className: 'sub' }, `税抜きの記録が${s.exTax}件あります。消費税の分は合計に入っていません。`) : '',
  ].flat();
}
/** 1つの種類の内訳。続けて分けられるように、直したあとはここに戻る */
function kindSheet(kind) {
  const lines = S.spending(calMonth).lines.filter(x => x.kind === kind).sort((a, b) => b.date.localeCompare(a.date));
  if (!lines.length) return;
  sheet(h('h2', {}, S.KINDS[kind] || 'まだ分けていないもの'), h('p', { className: 'sub' }, kind ? '押すと、記録や種類を直せます。' : '押して種類を選んでください。同じ名前のものは、まとめて分けます。'),
    h('ul', {}, lines.map(x => h('li', { className: 'row' }, h('button', { className: 'body', onclick: () => x.receipt ? receiptSheet(x.receipt) : editPurchase(x.rec, () => kindSheet(kind)) },
      h('span', { className: 'line' }, h('span', {}, x.name), h('b', {}, yen(x.cost))), h('span', { className: 'sub' }, [jpDate(x.date), x.rec?.qty > 1 && paid(x.rec)].filter(Boolean).join('　')))))), closeButton('とじる'));
}

// ---------- どこで買った？ ----------
let showBook = false;
function viewHistory() {
  if (calendar === 'money') return viewMoney();
  if (calendar) return viewCalendar();
  const box = h('div');
  const input = h('input', { type: 'search', value: query, placeholder: '商品やお店の名前', ariaLabel: '買ったものをさがす', autocomplete: 'off', oninput: () => { query = input.value; fill(); } });
  const fill = () => {
    const q = S.norm(query), groups = new Map();
    if (showBook) {
      const records = S.purchases();
      const matches = new Set(records.filter(r => [r.name, r.reading, r.detail, r.store].some(v => S.norm(v).includes(q))).map(S.priceKey));
      const cards = [...S.priceBook(records)].filter(([key]) => matches.has(key)).map(([, group]) =>
        h('article', {}, h('button', { className: 'bookName', onclick: () => historySheet(group.last.name) }, group.last.name, ' ›'), priceCard(group)));
      box.replaceChildren(priceNote(), ...cards);
      if (!cards.length) box.append(empty('receipt', q ? '該当する値段の記録がありません。' : '値段を記録すると、ここに最安値が並びます。'));
      return;
    }
    for (const r of S.purchases()) {
      if (q && ![r.name, r.reading, r.detail, r.store].some(v => S.norm(v).includes(q))) continue;
      const k = S.priceName(r.name);
      groups.has(k) ? groups.get(k).push(r) : groups.set(k, [r]);
    }
    box.replaceChildren(groups.size ? h('ul', {}, [...groups.values()].map(g => h('li', { className: 'row' },
      h('button', { className: 'body', onclick: () => historySheet(g[0].name) },
        h('span', { className: 'name' }, g[0].name), g[0].detail && h('span', { className: 'sub' }, g[0].detail),
        h('span', { className: 'where' }, g[0].store ? h('mark', {}, g[0].store) : 'お店の記録なし'),
        h('span', { className: 'sub' }, `${jpDate(g[0].date)}　${paid(g[0])}`),
        g.length > 1 && h('span', { className: 'sub' }, `ほかに${g.length - 1}回`)))))
      : empty('receipt', q ? '見つかりませんでした。短い言葉や、ひらがなでもためしてください。' : '「買うもの」で「買った」を押すと、お店と値段がここに残ります。'));
  };
  fill();
  const n = S.data.receipts.length;
  const modes = h('div', { className: 'chips historyModes', role: 'group', ariaLabel: '履歴の見かた' });
  const mode = (text, value) => h('button', { 'aria-pressed': String(showBook === value), onclick: () => {
    showBook = value;
    for (const [i, button] of [...modes.children].entries()) button.setAttribute('aria-pressed', String(Boolean(i) === value));
    fill();
  } }, text);
  modes.append(mode('購入履歴', false), mode('底値帳', true));
  return [viewSwitch(), modes, h('div', { className: 'add' }, input), box, n ? h('button', { className: 'big', onclick: receiptList }, `レシートを見る（${n}枚）`) : '', h('button', { className: 'big', onclick: () => editPurchase() }, '前に買ったものを書いておく')];
}
function historySheet(name) {
  const list = S.purchases().filter(r => S.priceName(r.name) === S.priceName(name));
  const keys = new Set(list.map(S.priceKey)), prices = [...S.priceBook()].filter(([key]) => keys.has(key)).map(([, g]) => g);
  sheet(h('h2', {}, name),
    h('button', { className: 'big main', onclick: () => {
      const l = list[0];
      if (addItem({ name: l.name, reading: l.reading, detail: l.detail, store: l.store })) { closeSheet(); render(); toast('買うものに入れました'); }
    } }, 'また買う'),
    prices.length > 0 && h('div', {}, h('h3', {}, '底値帳'), priceNote(), prices.map(priceCard)),
    h('h3', {}, '購入履歴'),
    h('ul', {}, list.map(r => h('li', { className: 'row' }, h('button', { className: 'body', onclick: () => editPurchase(r) },
      h('span', { className: 'where' }, r.store || 'お店の記録なし'), h('span', { className: 'sub' }, `${jpDate(r.date)}　${paid(r)}`), r.detail && h('span', { className: 'sub' }, r.detail))))),
    h('p', { className: 'sub' }, '記録を押すと、直したり消したりできます。'), closeButton('とじる'));
}
function editPurchase(r, after) {
  const detail = h('input', { value: r?.detail || '', placeholder: '例：1000ml', maxLength: 100 });
  const name = h('input', { value: r?.name ?? '', maxLength: 100 }), price = priceField('1個の値段（円）', r?.price, r?.tax), qty = qtyField(r?.qty), kind = kindField(r?.kind), date = h('input', { type: 'date', value: r?.date ?? S.today(), max: S.today() }), store = storeField(r?.store ?? '');
  const receipt = r?.receipt && S.data.receipts.find(x => x.id === r.receipt);
  sheet(h('h2', {}, r ? '記録を直す' : '前に買ったもの'), receipt && h('button', { className: 'big', onclick: () => receiptSheet(receipt) }, 'レシートを見る'), r?.pic && photoButton({ photo: r.pic }, '自分の写真を見る', '自分の写真'), r && adButton(r),
    h('label', {}, '商品', name), h('label', {}, 'メモ（容量・メーカーなど）', detail), store.el, price.el, qty.el, h('label', {}, '買った日', date), kind.el,
    h('button', { className: 'big main', onclick: () => {
      if (!name.value.trim()) return name.focus();
      const rec = S.clean({ ...r, detail: detail.value, name: name.value, reading: r && name.value.trim() === r.name ? r.reading : '', store: store.input.value, ...price.values, qty: qty.value, kind: kind.value, date: date.value || S.today() });
      if (!r) rec.kind ||= S.kindBefore(rec);
      const before = S.data.history;
      // 種類を選んだら、同じ名前でまだ分けていない記録も同じ種類にする
      let more = 0;
      const also = x => rec.kind && rec.kind !== r?.kind && !x.kind && S.sameName(x, rec) ? (more++, { ...x, kind: rec.kind }) : x;
      S.data.history = r ? before.map(x => x === r ? rec : also(x)) : [...before.map(also), rec];
      if (!persist()) { S.data.history = before; return; }
      closeSheet(); render(); after?.(); toast(more ? `記録しました。同じ名前のほか${more}件も分けました` : '記録しました');
    } }, '記録する'),
    r && h('button', { className: 'big danger', onclick: () => remove('history', r) }, 'この記録を消す'), closeButton());
}

// ---------- 設定 ----------
function settings() {
  const key = h('input', { type: 'password', placeholder: S.getApiKey() ? '設定ずみ（変えるときだけ入力）' : 'sk-ant-…', autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
  const file = h('input', { type: 'file', hidden: true, onchange: async () => {
    try {
      if (!confirm('今のメモと記録を、控えの内容に入れかえます。よろしいですか？')) return;
      await S.importBackup(file.files[0]); closeSheet(); render(); toast('控えから戻しました');
    } catch { alert('このファイルからは戻せませんでした。'); }
  } });
  const sizes = h('div', { className: 'sizes' }, [['s', 'ふつう', 20], ['m', '大きめ', 27], ['l', '特大', 35]].map(([v, label, px]) => {
    const sample = h('b', {}, 'あ');
    sample.style.fontSize = px + 'px';
    return h('button', { 'aria-pressed': String(S.getSize() === v), onclick: e => {
      S.setSize(v); applySize();
      sizes.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
    } }, sample, label);
  }));
  sheet(h('h2', {}, '文字の大きさ'), sizes,
    h('h2', {}, '写真の読み取り'), h('p', {}, '使っているモデル：', h('b', {}, MODEL_NAME)), h('p', { className: 'sub' }, `アプリの版：${VERSION}`),
    h('label', {}, '写真を読むAIのキー（Claude API）', key),
    h('p', { className: 'sub' }, 'キーはこのiPhoneの中にだけ保存します。広告・レシート・商品の写真は、読み取りのためAnthropic社に送られます。'),
    h('button', { className: 'big main', onclick: () => {
      const k = key.value.trim();
      if (!k) return key.focus();
      if (!/^sk-ant-[\x21-\x7e]+$/.test(k)) return alert('キーは「sk-ant-」で始まります。もう一度確かめてください。');
      S.setApiKey(k); closeSheet(); toast('キーを保存しました');
    } }, 'キーを保存'),
    S.getApiKey() && h('button', { className: 'big danger', onclick: () => { S.setApiKey(''); closeSheet(); toast('キーを消しました'); } }, 'キーを消す'),
    h('h2', {}, '控え'),
    h('p', { className: 'sub' }, '機種変更の前などに、メモと記録、レシートや広告の写真をファイルに残せます（AIのキーは入りません）。'),
    h('button', { className: 'big', onclick: backup }, '控えを作る'), h('button', { className: 'big', onclick: () => file.click() }, '控えから戻す'), file, closeButton('とじる'));
}
async function backup() {
  let f;
  try { f = new File([await S.exportBackup()], `okaimono-${S.today()}.okaimono`, { type: 'application/octet-stream' }); }
  catch (e) { console.error(e); return alert('控えを作れませんでした。'); }
  // 写真をまとめた後は、もう一度押してもらわないとiPhoneの共有画面が開かない
  sheet(h('h2', {}, '控えができました'), h('p', {}, `大きさは約${Math.max(1, Math.round(f.size / 1e6))}MBです。「ファイル」などに保存してください。`),
    h('button', { className: 'big main', onclick: () => shareFile(f) }, '保存する'), closeButton('とじる'));
}
async function shareFile(f) {
  if (navigator.canShare?.({ files: [f] })) {
    try { return await navigator.share({ files: [f] }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(f);
  h('a', { href: url, download: f.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const applySize = () => document.documentElement.dataset.size = S.getSize();
applySize();
S.load();
$('#main').before($('#toast'));
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
$('#open-settings').addEventListener('click', settings);
render();
// 日付が変わってから開き直したとき「今日まで」を正しくする（入力中は触らない）
let shownDay = S.today();
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && shownDay !== S.today()) { shownDay = S.today(); $('#today').textContent = '今日は ' + jpDay(shownDay); if (tab === 'list') render(); }
});
S.prunePhotos().catch(console.error);
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) {
  // 開いてすぐ、まだ何も触っていないうちに新しい版が届いたら、その場で切りかえる
  let touched = !navigator.serviceWorker.controller;
  for (const type of ['pointerdown', 'keydown', 'input']) addEventListener(type, () => { touched = true; }, { once: true, capture: true });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!touched && performance.now() < 20000 && !$('#sheet').open) location.reload(); });
  navigator.serviceWorker.register('sw.js').catch(console.error);
}
