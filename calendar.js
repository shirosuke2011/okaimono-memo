// 売り出し日のお知らせを、iPhoneのカレンダーに入れるファイル（.ics）にする
import { today, hours } from './store.js';

const esc = s => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
/** 1行75バイトまでという決まりに合わせて折り返す（文字の途中では切らない） */
function fold(line) {
  let out = '', size = 0;
  for (const c of line) {
    const n = new TextEncoder().encode(c).length;
    if (size + n > 73) { out += '\r\n '; size = 1; }
    out += c; size += n;
  }
  return out;
}

const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;

/**
 * 同じお店・同じ期間・同じ時刻の商品はひとつの予定にまとめる。知らせる時刻が過ぎたものは入れない。
 * 開始時刻のある商品は、その lead 分前に知らせる。ない商品は朝9時
 */
export function reminders(items, lead = 0, now = new Date()) {
  const groups = new Map();
  const put = (i, date, kind) => {
    if (!date || date < today()) return;
    const at = new Date(`${date}T${i.start || '09:00'}:00`), ring = new Date(at - (i.start ? lead : 0) * 6e4);
    if (ring <= now || (!i.start && i.end && i.end <= '09:00')) return;
    const k = [date, kind, i.store, i.start, i.end].join('|');
    groups.has(k) ? groups.get(k).items.push(i) : groups.set(k, { date, kind, store: i.store, start: i.start, end: i.end, at, lead: i.start ? lead : 0, ring: `${ring.getHours()}:${pad(ring.getMinutes())}`, items: [i] });
  };
  for (const i of items) {
    const oneDay = i.from && i.from === i.until;
    put(i, i.from, oneDay ? '今日だけ' : '今日から');
    if (!oneDay) put(i, i.until, '今日まで');
  }
  return [...groups.values()].sort((a, b) => a.at - b.at);
}

export function toIcs(list) {
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//okaimono//JA', 'CALSCALE:GREGORIAN'];
  for (const r of list) {
    // 開始と終了の両方があればその時間帯、なければ30分の予定にする
    const till = r.start && r.end ? new Date(`${r.date}T${r.end}:00`) : new Date(+r.at + 30 * 6e4);
    const day = r.date.replace(/-/g, ''), time = hours(r), title = `${r.kind} ${time && time + ' '}${r.store || '売り出し'}：${r.items.map(i => i.name).join('、')}`;
    lines.push('BEGIN:VEVENT', `UID:${r.items[0].id}-${day}${r.start.replace(':', '')}@okaimono`, `DTSTAMP:${stamp}`, `DTSTART:${local(r.at)}`, `DTEND:${local(till)}`,
      `SUMMARY:${esc(title)}`,
      `DESCRIPTION:${esc(r.items.map(i => [i.name, i.detail, i.price === null ? '' : i.price + '円' + ({ in: '（税込）', ex: '（税抜）' }[i.tax] || '')].filter(Boolean).join(' ')).join('\n'))}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, r.lead ? `TRIGGER:-PT${r.lead}M` : 'TRIGGER:PT0S', 'END:VALARM', 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
