// 今月の花。画像ファイルは使わず、その場で絵を組み立てる（電波がなくても出る）
const round = (w, l) => `M0 0C${-w} ${-l * .25} ${-w} ${-l} 0 ${-l}C${w} ${-l} ${w} ${-l * .25} 0 0Z`;
const notch = (w, l) => `M0 0C${-w} ${-l * .3} ${-w * 1.1} ${-l * .95} ${-w * .35} ${-l}L0 ${-l * .87}L${w * .35} ${-l}C${w * 1.1} ${-l * .95} ${w} ${-l * .3} 0 0Z`;
const ring = (n, d, fill, off = 0, line = '#22365c22') => Array.from({ length: n }, (_, i) => `<path d="${d}" fill="${fill}" stroke="${line}" transform="rotate(${off + i * 360 / n})"/>`).join('');
const dot = (r, fill, x = 0, y = 0) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const stamens = (n, l, line, tip) => Array.from({ length: n }, (_, i) => `<g transform="rotate(${i * 360 / n + 9})"><path d="M0 0V${-l}" stroke="${line}" stroke-width="1.6"/>${dot(2.4, tip, 0, -l)}</g>`).join('');
const GOLD = '#f2c062';
const hydrangea = () => {
  const spots = [[0, 0], ...[0, 1, 2, 3, 4, 5].map(i => [19 * Math.cos(i * 1.047), 19 * Math.sin(i * 1.047)]), ...Array.from({ length: 11 }, (_, i) => [36 * Math.cos(i * .571), 34 * Math.sin(i * .571)])];
  const blue = ['#a9bdf0', '#c3b5ea', '#8fb2e6', '#d6cdf3'];
  return spots.reverse().map(([x, y], i) => `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${i * 23})">${ring(4, round(8, 13), blue[i % 4])}${dot(2, '#fff6df')}</g>`).join('');
};
/** 1月から12月まで。[名前, 絵（中心0,0・半径およそ46）] */
const FLOWERS = [
  ['すいせん', () => ring(6, round(19, 46), '#fffaf0') + dot(16, '#e9a93f') + dot(12, GOLD) + dot(5, '#d98f2b')],
  ['うめ', () => ring(5, round(27, 42), '#ffb3b6') + stamens(12, 19, '#c4475c', GOLD) + dot(5, '#c4475c')],
  ['チューリップ', () => `<path d="M0 30V70" stroke="#86b08d" stroke-width="6"/><path d="M-28 -34C-36 22 -18 36 0 36C18 36 36 22 28 -34L13 -12L0 -40L-13 -12Z" fill="#f0746f"/><path d="M0 -40C-22 -12 -20 30 0 36C20 30 22 -12 0 -40Z" fill="#ffa79d"/>`],
  ['さくら', () => ring(5, notch(25, 46), '#ffdbe1') + stamens(10, 17, '#e58a9c', GOLD) + dot(4, '#d9667f')],
  ['カーネーション', () => ring(12, notch(15, 46), '#e9606c') + ring(10, notch(14, 35), '#f47d84', 14) + ring(8, notch(12, 25), '#ff9c9c', 5) + ring(6, notch(9, 15), '#ffbcb8', 20)],
  ['あじさい', hydrangea],
  ['あさがお', () => dot(45, '#7f92e3') + ring(5, round(8, 45), '#dfe5ff', 0, 'none') + dot(15, '#dfe5ff') + dot(8, '#fffaf0') + dot(3, GOLD)],
  ['ひまわり', () => ring(14, round(10, 47), '#eda93a', 13) + ring(14, round(10, 44), '#ffcb57') + dot(20, '#7a4b34') + dot(13, '#5d3726') + stamens(12, 16.5, 'none', '#a8744f')],
  ['コスモス', () => ring(8, notch(15, 46), '#f7a8c9') + ring(8, round(5, 26), '#e07fab', 0, 'none') + dot(9, GOLD) + dot(5, '#dd9736')],
  ['ダリア', () => ring(16, round(9, 47), '#b93a50') + ring(14, round(9, 37), '#d2525f', 11) + ring(11, round(8, 27), '#e87272', 4) + ring(8, round(7, 17), '#f79a8c', 12) + dot(4, '#ffc9b5')],
  ['きく', () => ring(26, round(5, 47), '#e3a83f') + ring(22, round(5, 38), '#f2bf57', 8) + ring(17, round(5, 28), '#fbd47c', 3) + ring(11, round(5, 18), '#ffe6a6', 14)],
  ['つばき', () => ring(5, round(33, 46), '#c8324a') + ring(5, round(23, 33), '#de5464', 36) + dot(13, '#fff0d8') + stamens(12, 12, '#fff0d8', '#efb443') + dot(5, '#efb443')],
];
const leaf = (x, y, turn, l, fill) => `<path d="${round(l * .32, l)}" fill="${fill}" transform="translate(${x} ${y}) rotate(${turn})"/><path d="M0 0V${-l * .8}" stroke="#22365c55" transform="translate(${x} ${y}) rotate(${turn})"/>`;
export const flowerName = m => FLOWERS[m - 1][0];
export const flower = m => `<svg class="art" viewBox="-50 -50 100 100" aria-hidden="true">${FLOWERS[m - 1][1]()}</svg>`;
/** 上の紺色の帯に飾る、花3つと葉 */
export function bouquet(m) {
  const one = FLOWERS[m - 1][1](), at = (x, y, k, r) => `<g transform="translate(${x} ${y}) scale(${k}) rotate(${m === 3 ? r / 2 : r})">${one}</g>`;
  const a = '#6f9a7c', b = '#8fb596';
  return `<svg viewBox="0 0 200 120" aria-hidden="true">${leaf(120, 92, -62, 66, a)}${leaf(140, 74, 48, 62, b)}${leaf(74, 104, -70, 46, b)}${leaf(128, 82, -22, 62, b)}${leaf(168, 100, 78, 50, a)}${at(180, 48, .5, 20)}${at(80, 96, .54, -14)}${at(136, 80, .92, 6)}</svg>`;
}
