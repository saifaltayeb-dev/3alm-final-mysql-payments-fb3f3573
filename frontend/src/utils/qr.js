/* مولّد رمز QR بدون أي حزمة خارجية — وضع البايت (UTF-8)، مستوى تصحيح الأخطاء M، النسخ 1 إلى 10.
   يُستخدم لرسم رمز الحجز الذي يمسحه صاحب الملعب. لا يعتمد على الشبكة ولا على أي مكتبة. */

/* جدول النسخ 1..10 عند مستوى M: عدد كلمات التصحيح لكل بلوك، ومجموعات البيانات [العدد، طول البلوك] */
const SPEC = {
  1: { ec: 10, groups: [[1, 16]] },
  2: { ec: 16, groups: [[1, 28]] },
  3: { ec: 26, groups: [[1, 44]] },
  4: { ec: 18, groups: [[2, 32]] },
  5: { ec: 24, groups: [[2, 43]] },
  6: { ec: 16, groups: [[4, 27]] },
  7: { ec: 18, groups: [[4, 31]] },
  8: { ec: 22, groups: [[2, 38], [2, 39]] },
  9: { ec: 22, groups: [[3, 36], [2, 37]] },
  10: { ec: 26, groups: [[4, 43], [1, 44]] }
};
/* مراكز أنماط المحاذاة */
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

/* ---------- حساب جالوا GF(256) ---------- */
const EXP = new Array(512), LOG = new Array(256).fill(0);
(function () {
  let x = 1;
  for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function genPoly(n) {
  let g = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) { next[j] ^= g[j]; next[j + 1] ^= mul(g[j], EXP[i]); }
    g = next;
  }
  return g;
}
function rsEncode(data, n) {
  const g = genPoly(n), res = new Array(n).fill(0);
  for (const d of data) {
    const f = d ^ res[0];
    res.shift(); res.push(0);
    if (f) for (let i = 0; i < n; i++) res[i] ^= mul(g[i + 1], f);
  }
  return res;
}

/* ---------- ترميز البيانات ---------- */
const dataCodewords = v => SPEC[v].groups.reduce((n, [c, l]) => n + c * l, 0);

function encodeData(text, version) {
  const bytes = new TextEncoder().encode(text);
  const capBits = dataCodewords(version) * 8;
  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  push(0b0100, 4);                                   // وضع البايت
  push(bytes.length, version >= 10 ? 16 : 8);        // عدد البايتات
  bytes.forEach(b => push(b, 8));
  if (bits.length > capBits) throw new Error('النص أطول من سعة الرمز');
  push(0, Math.min(4, capBits - bits.length));       // نهاية البيانات
  while (bits.length % 8) bits.push(0);
  const cw = [];
  for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k]; cw.push(b); }
  for (let i = 0; cw.length < dataCodewords(version); i++) cw.push(i % 2 ? 0x11 : 0xec);   // حشو
  return cw;
}

function codewords(text, version) {
  const spec = SPEC[version], blocks = [];
  const all = encodeData(text, version);
  let pos = 0;
  for (const [count, len] of spec.groups) for (let i = 0; i < count; i++) { blocks.push(all.slice(pos, pos + len)); pos += len; }
  const ecs = blocks.map(b => rsEncode(b, spec.ec));
  const out = [], maxLen = Math.max(...blocks.map(b => b.length));
  for (let i = 0; i < maxLen; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < spec.ec; i++) for (const e of ecs) out.push(e[i]);
  return out;
}

/* ---------- بناء المصفوفة ---------- */
const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  r => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
];

function formatBits(mask) {          // مستوى M = 00
  const d = (0b00 << 3) | mask;
  let rem = d << 10;
  for (let i = 14; i >= 10; i--) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  return ((d << 10) | rem) ^ 0x5412;
}
function versionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
  return (version << 12) | rem;
}

/* مواضع بتات معلومات التنسيق: النسخة الأولى حول نمط البحث العلوي الأيسر */
const FMT_A = [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]];

function buildMatrix(version, mask) {
  const size = version * 4 + 17;
  const m = Array.from({ length: size }, () => new Array(size).fill(0));
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));   // خلايا الأنماط الثابتة (لا تُقنَّع)
  const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < size && c < size) { m[r][c] = v; fn[r][c] = true; } };

  /* أنماط البحث (المربعات الثلاثة) + الفواصل */
  for (const [br, bc] of [[0, 0], [0, size - 7], [size - 7, 0]])
    for (let i = -1; i <= 7; i++) for (let j = -1; j <= 7; j++) {
      const on = (i >= 0 && i <= 6 && (j === 0 || j === 6)) || (j >= 0 && j <= 6 && (i === 0 || i === 6)) || (i >= 2 && i <= 4 && j >= 2 && j <= 4);
      set(br + i, bc + j, on ? 1 : 0);
    }
  /* أنماط التوقيت */
  for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0 ? 1 : 0); set(i, 6, i % 2 === 0 ? 1 : 0); }
  /* أنماط المحاذاة */
  for (const r of ALIGN[version]) for (const c of ALIGN[version]) {
    if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) set(r + i, c + j, Math.max(Math.abs(i), Math.abs(j)) !== 1 ? 1 : 0);
  }
  /* خانات معلومات التنسيق (تُملأ بعد اختيار القناع) + الوحدة الداكنة */
  for (let i = 0; i <= 8; i++) if (i !== 6) { set(i, 8, 0); set(8, i, 0); }   // (6,8) و(8,6) من نمط التوقيت
  for (let i = 0; i <= 7; i++) { set(8, size - 1 - i, 0); set(size - 1 - i, 8, 0); }
  set(size - 8, 8, 1);                                  // الوحدة الداكنة
  /* معلومات النسخة (النسخ 7 وأكبر) */
  if (version >= 7) {
    const vb = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vb >> i) & 1;
      set(size - 11 + (i % 3), Math.floor(i / 3), bit);
      set(Math.floor(i / 3), size - 11 + (i % 3), bit);
    }
  }
  return { size, m, fn };
}

function placeData(size, m, fn, cws, maskFn) {
  const total = cws.length * 8;
  let idx = 0, up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col = 5;                       // تجاوز عمود التوقيت
    for (let i = 0; i < size; i++) {
      const row = up ? size - 1 - i : i;
      for (let k = 0; k < 2; k++) {
        const c = col - k;
        if (fn[row][c]) continue;
        let bit = 0;
        if (idx < total) { bit = (cws[idx >> 3] >> (7 - (idx & 7))) & 1; idx++; }
        m[row][c] = maskFn(row, c) ? bit ^ 1 : bit;
      }
    }
    up = !up;
  }
}

function placeFormat(size, m, mask) {
  const fb = formatBits(mask);
  FMT_A.forEach(([r, c], i) => { m[r][c] = (fb >> i) & 1; });          // النسخة الأولى
  for (let i = 0; i <= 7; i++) m[8][size - 1 - i] = (fb >> i) & 1;      // الثانية: أسفل اليسار
  for (let i = 8; i <= 14; i++) m[size - 15 + i][8] = (fb >> i) & 1;    // الثانية: أعلى اليمين
}

function penalty(m) {
  const n = m.length;
  let p = 0;
  const scan = arr => {
    let s = 0;
    for (let i = 0; i < arr.length; i++) { let j = i; while (j < arr.length && arr[j] === arr[i]) j++; const len = j - i; if (len >= 5) s += 3 + (len - 5); i = j - 1; }
    const str = arr.join('');
    for (let i = 0; i + 11 <= str.length; i++) { const w = str.slice(i, i + 11); if (w === '10111010000' || w === '00001011101') s += 40; }
    return s;
  };
  for (let r = 0; r < n; r++) p += scan(m[r]);
  for (let c = 0; c < n; c++) p += scan(m.map(row => row[c]));
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) { const v = m[r][c]; if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) p += 3; }
  const dark = m.reduce((a, row) => a + row.reduce((x, v) => x + v, 0), 0);
  p += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
  return p;
}

/* الواجهة: نص ← مصفوفة { size, modules: boolean[][] } */
export function qrMatrix(text) {
  const str = String(text == null ? '' : text);
  const bytes = new TextEncoder().encode(str).length;
  let version = 0;
  for (let v = 1; v <= 10; v++) {
    const cap = dataCodewords(v) * 8 - 4 - (v >= 10 ? 16 : 8);
    if (bytes * 8 <= cap) { version = v; break; }
  }
  if (!version) throw new Error('النص أطول من سعة رمز QR (الحد 10 نسخ)');
  const cws = codewords(str, version);
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const { size, m, fn } = buildMatrix(version, mask);
    placeData(size, m, fn, cws, MASKS[mask]);
    placeFormat(size, m, mask);
    const score = penalty(m);
    if (!best || score < best.score) best = { score, m };
  }
  return { version, size: best.m.length, modules: best.m.map(row => row.map(v => v === 1)) };
}

export default qrMatrix;
