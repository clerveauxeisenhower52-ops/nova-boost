// Icônes PNG de l'application Cash Boost (écran d'accueil du téléphone) : /app-icon-192.png et /app-icon-512.png.
// Elles sont dessinées à partir du logo « CB » de public/icon.svg (même dessin, fond bleu nuit).
// Le logo occupe le centre de l'image : il reste entier quand Android l'arrondit en cercle.
// Les fichiers sont normalement créés à la construction du site (scripts/app-icons.mjs, dans public/) et servis
// directement ; le dessin par le Worker n'est qu'un secours (gardé en mémoire), au cas où un fichier manquerait.
const SIZES = { '/app-icon-192.png': 192, '/app-icon-512.png': 512 };
const BG = [7, 19, 45]; // bleu nuit de l'icône Cash Boost
const SCALE = 0.91, CX = 236.5, CY = 106.5; // centre du logo dans ses propres coordonnées (comme icon.svg)
const SUB = 4; // sous-lignes par pixel (bords lissés) ; 16 pour les fichiers créés à la construction du site

const cache = new Map();

const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

// Chemins du logo : « M x,y x,y … Z » répétés, remplissage pair-impair (fill-rule evenodd).
function shapes(svg) {
  const out = [];
  for (const m of svg.matchAll(/<path[^>]*fill="(#[0-9a-fA-F]{6})"[^>]*d="([^"]+)"/g)) {
    const rings = m[2].split('M').map(s => s.replace(/Z/g, ' ').trim()).filter(Boolean)
      .map(s => s.split(/\s+/).map(p => p.split(',').map(Number)));
    out.push({ color: hex(m[1]), rings });
  }
  return out;
}

// Couverture (0 à 1) de chaque pixel par une forme, avec bords lissés.
function coverage(size, rings, sub) {
  const k = (size / 512) * SCALE, ox = size / 2 - CX * k, oy = size / 2 - CY * k;
  const edges = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
      if (y1 !== y2) edges.push([ox + x1 * k, oy + y1 * k, ox + x2 * k, oy + y2 * k]);
    }
  }
  const cov = new Float32Array(size * size);
  const add = (row, a, b, w) => {
    a = Math.max(0, a); b = Math.min(size, b);
    if (b <= a) return;
    const ia = Math.floor(a), ib = Math.floor(b);
    if (ia === ib) { cov[row + ia] += (b - a) * w; return; }
    cov[row + ia] += (ia + 1 - a) * w;
    for (let x = ia + 1; x < ib; x++) cov[row + x] += w;
    if (ib < size) cov[row + ib] += (b - ib) * w;
  };
  const xs = [];
  for (let y = 0; y < size; y++) {
    for (let s = 0; s < sub; s++) {
      const sy = y + (s + 0.5) / sub;
      xs.length = 0;
      for (const [x1, y1, x2, y2] of edges) {
        if ((sy >= y1 && sy < y2) || (sy >= y2 && sy < y1)) xs.push(x1 + (sy - y1) * (x2 - x1) / (y2 - y1));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) add(y * size, xs[i], xs[i + 1], 1 / sub);
    }
  }
  return cov;
}

function crc32(bytes) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < bytes.length; n++) {
    c = (crc ^ bytes[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

async function deflate(data) {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function drawIcon(size, svg, sub = SUB) {
  const raw = new Uint8Array(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set(BG, y * (size * 3 + 1) + 1 + x * 3);
  for (const { color, rings } of shapes(svg)) {
    const cov = coverage(size, rings, sub);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const a = Math.min(1, cov[y * size + x]);
      if (a <= 0) continue;
      const p = y * (size * 3 + 1) + 1 + x * 3;
      for (let c = 0; c < 3; c++) raw[p + c] = Math.round(raw[p + c] * (1 - a) + color[c] * a);
    }
  }
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, size); dv.setUint32(4, size);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bits, couleurs RVB
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array(0))];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { png.set(p, o); o += p.length; }
  return png;
}

// Retourne la réponse PNG, ou null si l'adresse n'est pas une icône de l'application.
export async function handleAppIcon(request, env) {
  const path = new URL(request.url).pathname;
  const size = SIZES[path];
  if (!size || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  let png = cache.get(size);
  if (!png) {
    const svg = await (await env.ASSETS.fetch(new Request(new URL('/icon.svg', request.url)))).text();
    png = await drawIcon(size, svg);
    cache.set(size, png);
  }
  return new Response(request.method === 'HEAD' ? null : png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
}
