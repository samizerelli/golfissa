import QRCode from 'qrcode';
import { useMemo } from 'react';

/**
 * QR Code SVG généré 100 % localement (aucun appel réseau, compatible CSP strict, net sur écrans Retina).
 * Toujours sur fond blanc avec marge réglementaire (4 modules) pour être scanné instantanément en mode clair ou sombre.
 */
export function QrCode({ value, size = 176, label }: { value: string; size?: number; label: string }) {
  const svg = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const data = qr.modules.data;
    const margin = 4;
    let d = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (data[y * n + x]) d += `M${x + margin},${y + margin}h1v1h-1z`;
      }
    }
    return { viewSize: n + margin * 2, d };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${svg.viewSize} ${svg.viewSize}`}
      shapeRendering="crispEdges"
      className="rounded-2xl bg-white shadow-xs ring-1 ring-black/10"
    >
      <rect width={svg.viewSize} height={svg.viewSize} fill="#ffffff" />
      <path d={svg.d} fill="#0f2920" />
    </svg>
  );
}
