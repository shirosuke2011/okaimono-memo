// 売り出し日のお知らせを、iPhoneのカレンダーに入れるファイル（.ics）にする
import { today } from './store.js';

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

/** 同じお店・同じ期間の商品はひとつの予定にまとめる。朝9時が過ぎた日は入れない */
export function reminders(items, now = new Date()) {
  const groups = new Map();
  const put = (i, date, kind) => {
    if (!date || date < today() || new Date(date + 'T09:00:00') <= now) return;
    const k = [date, kind, i.store].join('|');
    groups.has(k) ? groups.get(k).items.push(i) : groups.set(k, { date, kind, store: i.store, items: [i] });
  };
  for (const i of items) {
    const oneDay = i.from && i.from === i.until;
    put(i, i.from, oneDay ? '今日だけ' : '今日から');
    if (!oneDay) put(i, i.until, '今日まで');
  }
  return [...groups.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function toIcs(list) {
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//okaimono//JA', 'CALSCALE:GREGORIAN'];
  for (const r of list) {
    const day = r.date.replace(/-/g, ''), title = `${r.kind} ${r.store || '売り出し'}：${r.items.map(i => i.name).join('、')}`;
    lines.push('BEGIN:VEVENT', `UID:${r.items[0].id}-${day}@okaimono`, `DTSTAMP:${stamp}`, `DTSTART:${day}T090000`, `DTEND:${day}T093000`,
      `SUMMARY:${esc(title)}`,
      `DESCRIPTION:${esc(r.items.map(i => [i.name, i.detail, i.price === null ? '' : i.price + '円' + ({ in: '（税込）', ex: '（税抜）' }[i.tax] || '')].filter(Boolean).join(' ')).join('\n'))}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, 'TRIGGER:PT0S', 'END:VALARM', 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
