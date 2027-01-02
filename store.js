// データはすべてこの端末の中に保存する（メモ=localStorage、写真=IndexedDB）
const KEY = 'okaimono.data';
const API_KEY = 'okaimono.apikey';

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const daysUntil = ymd => Math.round((Date.parse(ymd) - Date.parse(today())) / 864e5);

const text = (v, max = 200) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const ymd = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) ? v : '';
const hm = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '';
export const toPrice = v => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).normalize('NFKC').replace(/[,円¥\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};
/** 値段の税: in=税込み、ex=税抜き、空=分からない（前からある記録もここ） */
const taxOf = r => toPrice(r.price) !== null && ['in', 'ex'].includes(r.tax) ? r.tax : '';
/** 買った個数。書いていない・おかしな数は1個とみなす（前からある記録もここ） */
const qtyOf = v => Number.isInteger(v) && v >= 1 && v <= 99 ? v : 1;
/** 家計簿の種類。空=まだ分けていない（前からある記録もここ） */
export const KINDS = { food: '食べもの・飲みもの', daily: '日用品', care: '薬・化粧品', wear: '服・くつ', other: 'その他' };
/** タイムセールの時間帯。例: 16:00〜18:00 */
export const hours = r => r.start || r.end ? `${r.start}〜${r.end}` : '';
/** start・end=売り出しの時刻（売り出し日の毎日に共通）。price=1個の値段、qty=買った個数。photo=元のチラシの写真、pic=自分で付けた商品の写真 */
export const clean = r => ({
  aisle: AISLES.includes(r.aisle) ? r.aisle : '', inCart: r.inCart === true,
  id: text(r.id) || uid(), name: text(r.name), reading: text(r.reading), detail: text(r.detail),
  store: text(r.store), price: toPrice(r.price), tax: taxOf(r), qty: qtyOf(r.qty), kind: Object.hasOwn(KINDS, r.kind) ? r.kind : '', from: ymd(r.from), until: ymd(r.until), start: hm(r.start), end: hm(r.end), period: text(r.period), date: ymd(r.date),
  photo: text(r.photo), pic: text(r.pic), receipt: text(r.receipt), ad: text(r.ad), pick: text(r.pick), created: Number(r.created) || Date.now(),
});
/** レシート1枚。photo=元の写真、text=印字された全文 */
export const cleanReceipt = r => ({
  imageId: text(r.imageId, 64),
  id: text(r.id) || uid(), store: text(r.store), date: ymd(r.date), total: toPrice(r.total),
  photo: text(r.photo), text: text(r.text, 20000), created: Number(r.created) || Date.now(),
});
/** 撮ったチラシ1枚。found=読み取った商品（空の項目は省いて小さくする）。商品側の ad・pick がここの id を指す */
export const cleanAd = r => ({
  id: text(r.id) || uid(), store: text(r.store), from: ymd(r.from), until: ymd(r.until), period: text(r.period),
  photo: text(r.photo), more: r.more === true, created: Number(r.created) || Date.now(),
  found: (Array.isArray(r.found) ? r.found : []).map(clean).filter(x => x.name).map(({ id, name, reading, detail, price, tax, from, until }) =>
    Object.fromEntries(Object.entries({ id, name, reading, detail, price, tax, from, until }).filter(([, v]) => v !== '' && v !== null))),
});
/** チラシ一覧ができる前に入れた広告の写真も、一覧に出す */
function linkOldPhotos(d) {
  for (const r of [...d.items, ...d.history]) {
    if (!r.photo || r.ad) continue;
    let ad = d.ads.find(a => a.photo === r.photo);
    if (!ad) d.ads.push(ad = cleanAd({ ...r, id: '' }));
    r.ad = ad.id;
  }
  return d;
}
const cleanAll = d => linkOldPhotos({
  budgets: Object.fromEntries(Object.entries(d?.budgets ?? {}).filter(([key, value]) =>
    /^\d{4}-(0[1-9]|1[0-2])$/.test(key) && Number.isSafeInteger(value) && value > 0)),
  ads: (Array.isArray(d?.ads) ? d.ads : []).map(cleanAd),
  items: (Array.isArray(d?.items) ? d.items : []).map(clean).filter(x => x.name),
  history: (Array.isArray(d?.history) ? d.history : []).map(clean).filter(x => x.name && x.date),
  receipts: (Array.isArray(d?.receipts) ? d.receipts : []).map(cleanReceipt).filter(x => x.date),
});

export let data = { budgets: {}, items: [], history: [], receipts: [], ads: [] };
let broken = false;
export function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return;
  try { data = cleanAll(JSON.parse(raw)); }
  catch { broken = true; localStorage.setItem(KEY + '.broken', raw); }
}
export const save = () => localStorage.setItem(KEY, JSON.stringify(data));
export function importJson(raw) {
  const d = JSON.parse(raw);
  if (d?.app !== 'okaimono' || !Array.isArray(d.items) || !Array.isArray(d.history)) throw new Error('not a backup');
  const before = data;
  data = cleanAll(d);
  try { save(); } catch (e) { data = before; throw e; }
}


// 控えの形式: 「OKAIMONO2」+ 改行 + JSONのバイト数 + 改行 + JSON + 写真を順につないだもの
const MAGIC = 'OKAIMONO2\n';
export async function exportBackup() {
  const parts = [], photos = [];
  for (const id of usedPhotos()) {
    const blob = await getPhoto(id);
    if (blob) { parts.push(blob); photos.push({ id, size: blob.size }); }
  }
  const json = new Blob([JSON.stringify({ app: 'okaimono', version: 2, ...data, photos })]);
  return new Blob([MAGIC, json.size + '\n', json, ...parts]);
}
export async function importBackup(file) {
  const head = await file.slice(0, 40).text();
  if (!head.startsWith(MAGIC)) return importJson(await file.text()); // 写真なしの古い控え
  const size = head.slice(MAGIC.length).split('\n')[0];
  let pos = MAGIC.length + size.length + 1;
  const d = JSON.parse(await file.slice(pos, pos += Number(size)).text());
  if (d.app !== 'okaimono' || !Array.isArray(d.photos)) throw new Error('not a backup');
  if (pos + d.photos.reduce((n, p) => n + p.size, 0) !== file.size) throw new Error('truncated');
  // ads はチラシ一覧ができる前の控えにはない。あるのに形がおかしいときだけ断る
  if (d.version !== 2 || !['items', 'history', 'receipts'].every(k => Array.isArray(d[k])) || (d.ads !== undefined && !Array.isArray(d.ads)))
    throw new Error('invalid backup');
  const next = cleanAll(d);
  const ids = new Map();
  for (const p of d.photos) {
    if (typeof p.id !== 'string' || !p.id || ids.has(p.id) || !Number.isSafeInteger(p.size) || p.size <= 0)
      throw new Error('invalid photo');
    ids.set(p.id, uid());
  }
  // 元の写真を上書きしない。全件保存できたらメモの参照先を一括で切り替える。
  for (const row of [...next.items, ...next.history, ...next.receipts, ...next.ads]) {
    for (const field of ['photo', 'pic']) {
      if (row[field]) row[field] = ids.get(row[field]) || '';
    }
  }
  const staged = [];
  try {
    for (const p of d.photos) {
      const buf = await file.slice(pos, pos += p.size).arrayBuffer();
      const id = ids.get(p.id);
      await photos('readwrite', s => s.add(buf, id));
      staged.push(id);
    }
    localStorage.setItem(KEY, JSON.stringify(next));
    data = next;
  } catch (err) {
    for (const id of staged) await photos('readwrite', s => s.delete(id)).catch(console.error);
    throw err;
  }
}

const SIZE = 'okaimono.size';
export const getSize = () => ['s', 'm', 'l'].includes(localStorage.getItem(SIZE)) ? localStorage.getItem(SIZE) : 'm';
export const setSize = v => localStorage.setItem(SIZE, v);

export const getApiKey = () => localStorage.getItem(API_KEY) || '';
export const setApiKey = k => k ? localStorage.setItem(API_KEY, k) : localStorage.removeItem(API_KEY);

// ひらがな・カタカナ・全角半角のちがいを無視してくらべる
export const norm = s => (s || '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s・、。]/g, '');

const byNewest = (a, b) => b.date.localeCompare(a.date) || b.created - a.created;
export const purchases = () => [...data.history].sort(byNewest);

/** 同じ商品と思われる、いちばん最近の買い物。同じ名前を優先し、なければ名前を含むもの。 */
export function lastPurchase(item) {
  const n = norm(item.name), list = purchases();
  const same = list.find(h => norm(h.name) === n);
  if (same || n.length < 2) return same;
  return list.find(h => { const m = norm(h.name); return m.length >= 2 && (m.includes(n) || n.includes(m)); });
}

const keys = r => [norm(r.name), norm(r.reading)].filter(Boolean);
/** 漢字とひらがなのちがい（卵・たまご）も、読みがあれば同じとみなす */
export const sameName = (a, b) => keys(a).some(k => keys(b).includes(k));
export const similarName = (a, b) => keys(a).some(k => keys(b).some(m => k.length >= 2 && m.length >= 2 && (k.includes(m) || m.includes(k))));

/** 同じ名前のものを前にどの種類に入れたか。なければ空 */
export const kindBefore = r => purchases().find(p => p.kind && sameName(p, r))?.kind || '';

/**
 * 1か月に使った金額。month は YYYY-MM。
 * レシートがある分は「支払った合計」を使い、その商品の値段は内訳にだけ使う（二重に足さない）。
 * rest=レシートの合計と商品の値段の差（消費税・値引き・レジ袋など）。lines=内訳の1行ずつ
 */
export function spending(month) {
  const out = { total: 0, rest: 0, lines: [], stores: new Map(), noPrice: 0, exTax: 0 };
  const pay = (store, yen) => { out.total += yen; out.stores.set(store, (out.stores.get(store) || 0) + yen); };
  const line = rec => { const cost = rec.price * rec.qty; out.lines.push({ kind: rec.kind, name: rec.name, date: rec.date, cost, rec }); return cost; };
  const ids = new Set(data.receipts.map(r => r.id));
  for (const receipt of data.receipts) {
    if (!receipt.date.startsWith(month)) continue;
    const goods = data.history.filter(r => r.receipt === receipt.id && r.price !== null);
    if (receipt.total === null && !goods.length) { out.noPrice++; continue; }
    const sum = goods.reduce((n, r) => n + line(r), 0), total = receipt.total ?? sum;
    if (goods.length) out.rest += total - sum;
    else out.lines.push({ kind: '', name: 'レシート（商品の記録なし）', date: receipt.date, cost: total, receipt });
    pay(receipt.store, total);
  }
  for (const r of data.history) {
    if (!r.date.startsWith(month) || ids.has(r.receipt)) continue;
    if (r.price === null) { out.noPrice++; continue; }
    if (r.tax === 'ex') out.exTax++;
    pay(r.store, line(r));
  }
  return out;
}

/** よく使う順のお店 */
export function stores() {
  const count = new Map();
  for (const r of [...data.history, ...data.items]) if (r.store) count.set(r.store, (count.get(r.store) || 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(x => x[0]);
}

let dbp;
const db = () => dbp ||= new Promise((ok, ng) => {
  const r = indexedDB.open('okaimono', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { dbp = null; ng(r.error); };
});
async function photos(mode, fn) {
  const tx = (await db()).transaction('photos', mode), req = fn(tx.objectStore('photos'));
  return new Promise((ok, ng) => { tx.oncomplete = () => ok(req.result); tx.onerror = tx.onabort = () => ng(tx.error); });
}
// iOSのSafariはBlobの保存が不安定なことがあるので、ArrayBufferで保存する
export async function putPhoto(blob) {
  const id = uid(), buf = await blob.arrayBuffer();
  await photos('readwrite', s => s.put(buf, id));
  return id;
}
export async function getPhoto(id) {
  const buf = await photos('readonly', s => s.get(id));
  return buf && new Blob([buf], { type: 'image/jpeg' });
}
const usedPhotos = () => new Set([...data.items, ...data.history, ...data.receipts, ...data.ads].flatMap(r => [r.photo, r.pic]).filter(Boolean));
/** どこからも使われていない写真を消す（起動時だけ。取り消し操作とぶつからないように） */
export async function prunePhotos() {
  if (broken) return; // メモを読めなかったときは、写真まで消さない
  const used = usedPhotos();
  for (const k of await photos('readonly', s => s.getAllKeys())) if (!used.has(k)) await photos('readwrite', s => s.delete(k));
}


export function hasReceipt(date, total) {
  const amount = toPrice(total);
  return amount !== null && data.receipts.some(r => r.date === date && r.total === amount);
}
/** 同じお店とみなせるか。「イオン」と「イオン 新宿店」は同じ、「ライフ 新宿店」と「ライフ 渋谷店」は別 */
export function compatibleStore(a, b) {
  const [x, y] = [norm(a.store), norm(b.store)];
  return !x || !y || x === y || (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x)));
}

// お店の名前が同じもの、支店名だけちがうもの、お店の記録がないものの順にさがす。ちがうお店の候補が残るときは上書きしない。
export function purchaseIndex(history, rec) {
  const matches = history.filter(r => !r.receipt && r.date === rec.date &&
    sameName(r, rec) && compatibleStore(r, rec));
  const choices = [matches.filter(r => norm(r.store) === norm(rec.store)), matches.filter(r => norm(r.store)), matches].find(x => x.length) || [];
  if (new Set(choices.map(r => norm(r.store))).size !== 1) return -1;
  return history.indexOf(choices.find(r => r.price === rec.price) || choices[0]);
}

// 家計簿の費目とは別に、売り場は商品ごとに変更できる。
const aisles = [
  ['日用品・薬', /洗剤|せっけん|石鹸|しゃんぷー|てぃっしゅ|といれっと|らっぷ|ごみ袋|歯磨|歯ぶらし|おむつ|薬|化粧/],
  ['冷凍食品', /冷凍|あいす/],
  ['パン・お菓子', /ぱん|菓子|ちょこ|くっきー|せんべい|けーき|ぽてとちっぷ/],
  ['乳製品・卵', /牛乳|みるく|よーぐると|ちーず|ばたー|卵|たまご/],
  ['肉・魚', /牛肉|豚|鶏|とり肉|ひき肉|挽肉|肉|はむ|べーこん|そーせーじ|魚|鮭|さけ切|さば|まぐろ|刺身|さーもん|えび/],
  ['野菜・果物', /野菜|果物|とまと|きゃべつ|れたす|白菜|ねぎ|葱|玉ねぎ|人参|にんじん|じゃが|芋|いも|大根|だいこん|きゅうり|なす|ぴーまん|ぶろっこりー|ほうれん|もやし|きのこ|しめじ|えのき|りんご|ばなな|みかん|いちご|ぶどう/],
  ['飲みもの', /飲料|お茶|緑茶|麦茶|こーひー|じゅーす|びーる|わいん|炭酸|天然水|^水$/],
  ['食品・調味料', /米|豆腐|納豆|麺|うどん|そば|ぱすた|味噌|みそ|醤油|しょうゆ|塩|砂糖|油|まよねーず|だし/],
];
export const AISLES = [...aisles.map(([name]) => name), 'その他'];
export function aisleOf(item) {
  if (item.aisle) return item.aisle;
  return aisles.find(([, pattern]) => pattern.test(norm(item.name)))?.[0] || 'その他';
}

// 容量の小数点を残して比較する。
export const priceName = value => norm(value).replace(/(\d+(?:\.\d+)?)\s*(kg|l)(?![a-wyz])/g,
  (_, amount, unit) => Math.round(Number(amount) * 1e6) / 1000 + (unit === 'kg' ? 'g' : 'ml'));
const SIZE_TEXT = /[×*x]?(\d+(?:\.\d+)?)(g|ml|個|枚|本|袋|缶|箱|切れ?|玉|錠|包|組|ろーる|ぱっく|こ(?![ぁ-んー])|入)(?![a-wyz])(?:入り?|切り?|り)?/g;
const UNIT_NAMES = { 切: '切れ', ろーる: 'ロール', ぱっく: 'パック', こ: '個', 入: '個' };
const sizeText = v => priceName((v || '').normalize('NFKC').replace(/(\d),(?=\d{3})/g, '$1'));
/** 名前から容量を除いたもの。「牛乳 900ml」も「牛乳」も同じ */
export const baseName = r => sizeText(r.name).replace(SIZE_TEXT, '').replace(/[()[\]]/g, '') || priceName(r.name);
/** 名前かメモに書かれた容量。例: 900ml、350ml・6本。なければ空 */
export function sizeOf(r) {
  const found = [...`${sizeText(r.name)}|${sizeText(r.detail)}`.matchAll(SIZE_TEXT)].map(([, n, unit]) => [Number(n), UNIT_NAMES[unit] || unit]);
  return [...new Set(found.filter(([n, unit]) => n !== 1 || /^(g|ml)$/.test(unit)).map(x => x.join('')))].sort().join('・');
}
/**
 * 底値をくらべる単位。商品名・容量・税区分が同じならまとめる。
 * メモにはレシートごとに印字のちがう商品名が入るので、容量だけを見る。
 */
export const priceKey = item => JSON.stringify([baseName(item), sizeOf(item), item.tax || '']);
/** 底値帳から同じ商品をさがす。同じ容量がなければ、どちらかの容量が書かれていないものを参考（rough）として返す */
export function findPrice(book, item) {
  const same = book.get(priceKey(item));
  if (same) return { ...same, rough: false };
  const base = baseName(item), size = sizeOf(item);
  const near = [...book.values()].filter(g => g.base === base && g.tax === (item.tax || '') && (!size || !g.size)).sort((a, b) => a.low.price - b.low.price)[0];
  return near && { ...near, rough: true };
}

// 1件につき1個の値段を1回集計。直近・同額の最安値は新しい記録を優先。
export function priceBook(records = purchases()) {
  const groups = new Map();
  for (const r of records) {
    if (r.price === null) continue;
    const key = priceKey(r);
    if (!groups.has(key)) groups.set(key, { base: baseName(r), size: sizeOf(r), tax: r.tax, last: r, low: r, sum: 0, count: 0, stores: new Map() });
    const g = groups.get(key);
    g.sum += r.price;
    g.count++;
    if (r.price < g.low.price) g.low = r;
    const shop = norm(r.store);
    if (shop && (!g.stores.has(shop) || r.price < g.stores.get(shop).price)) g.stores.set(shop, r);
  }
  return groups;
}
