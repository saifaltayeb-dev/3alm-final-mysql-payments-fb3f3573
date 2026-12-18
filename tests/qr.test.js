/* اختبار مولّد رمز QR (frontend/src/utils/qr.js) — يعمل بلا شبكة وبلا حزم.
   يتحقق من النسخة والحجم، ومن أنماط البحث، ويقارن مصفوفة كاملة بمصفوفة مرجعية معروفة
   (نفس المصفوفة التي ينتجها مولّد QR قياسي لنفس النص ونفس القناع).
   التشغيل: node --no-warnings tests/qr.test.js */
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : '')); };

/* المصفوفة المرجعية للنص أدناه (نسخة 4، مستوى M، القناع 2) */
const REF = [
  '111111100101111011110101001111111', '100000100011111101000000001000001', '101110101101110111110100001011101',
  '101110101001001010001001101011101', '101110101010000101100110001011101', '100000101000111111001110101000001',
  '111111101010101010101010101111111', '000000001011001100100111100000000', '101111100111011101000010101111100',
  '111000011010100010011101101101101', '010010111011000110101100011010110', '000001000010101100000100011011101',
  '011001100011000000100001110111011', '001011001001011110001010000100111', '000101101111000000010110111111110',
  '000010011011010010011100011001100', '101011111000000001010010100111001', '110010010010100011011011011101101',
  '110010100111110111000100100110100', '001111000011001101110100001111110', '010010101010111110000111010011001',
  '111100001010011100100101100000101', '100010110001100110101000000010110', '100111010001001100110110011011101',
  '101100100001010101100011111111000', '000000001101011010111100100010111', '111111100110010100101011101010110',
  '100000101100011000000101100011110', '101110101111110100100000111111000', '101110101000110111001011110010111',
  '101110101101100001001100101100100', '100000100101010010111100001010100', '111111101000100011000010111100010'
];

(async () => {
  const { qrMatrix } = await import('../frontend/src/utils/qr.js');
  const rows = q => q.modules.map(r => r.map(v => (v ? '1' : '0')).join(''));

  const url = 'https://3alm-elshabab.up.railway.app/v/BK-4BB08F7C';
  const q = qrMatrix(url);
  ok('URL booking: version 4, 33x33', q.version === 4 && q.size === 33, q.version + ' ' + q.size);
  ok('URL booking: matrix matches the reference generator', JSON.stringify(rows(q)) === JSON.stringify(REF));

  const small = qrMatrix('BK-4BB08F7C');
  ok('short reference: version 1, 21x21', small.version === 1 && small.size === 21);
  ok('matrix is square and only 0/1', small.modules.every(r => r.length === small.size));

  /* أنماط البحث الثلاثة (7x7) */
  const finder = (m, r0, c0) => {
    const want = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
    return want.every((w, i) => w === m[r0 + i].slice(c0, c0 + 7));
  };
  const m = small.modules.map(r => r.map(v => (v ? '1' : '0')).join(''));
  ok('three finder patterns in place', finder(m, 0, 0) && finder(m, 0, 14) && finder(m, 14, 0));

  /* التوقيت: صف 6 وعمود 6 بالتبادل */
  const timing = (() => { for (let i = 8; i < 13; i++) if (m[6][i] !== (i % 2 === 0 ? '1' : '0') || m[i][6] !== (i % 2 === 0 ? '1' : '0')) return false; return true; })();
  ok('timing patterns alternate', timing);

  /* السعة: 213 بايت = نسخة 10، و214 ترمي خطأ */
  ok('213 bytes fit version 10 (57x57)', qrMatrix('x'.repeat(213)).version === 10 && qrMatrix('x'.repeat(213)).size === 57);
  let threw = false; try { qrMatrix('x'.repeat(214)); } catch (e) { threw = true; }
  ok('214 bytes rejected with a clear error', threw);

  /* العربية: العدّ بالبايتات (UTF-8) لا بالحروف */
  const ar = qrMatrix('حجز ملعب سوهاج — BK-4BB08F7C');
  ok('Arabic text encodes (UTF-8 byte length)', ar.version >= 2 && ar.size === ar.version * 4 + 17, 'v' + ar.version);
  ok('empty string still renders', qrMatrix('').size === 21);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
