/* رمز QR كرسم SVG من مولّدنا الداخلي (utils/qr.js) — بلا حزم ولا صور ولا شبكة. */
import { useMemo } from 'react';
import { qrMatrix } from '../utils/qr';

export default function QrCode({ value, size = 180, label }) {
  const qr = useMemo(() => qrMatrix(String(value || '')), [value]);
  const quiet = 4, dim = qr.size + quiet * 2;
  let d = '';
  qr.modules.forEach((row, r) => row.forEach((on, c) => { if (on) d += 'M' + (c + quiet) + ' ' + (r + quiet) + 'h1v1h-1z'; }));
  return (
    <svg className="qr-svg" width={size} height={size} viewBox={'0 0 ' + dim + ' ' + dim} role="img" aria-label={label || 'QR'}
      shapeRendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
      <rect width={dim} height={dim} fill="#ffffff" />
      <path d={d} fill="#0b0f0d" />
    </svg>
  );
}
