import { SHEET, markCenters, layout, decodeSheet } from "./sheet.js";

export const TH = { mark: 0.42, faint: 0.2, second: 0.3, gapMin: 0.25 };

export async function loadPhoto(file, maxSide = 2600) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0, w, h);
  bmp.close && bmp.close();
  return fromImageData(cx.getImageData(0, 0, w, h));
}

export function fromImageData(id) {
  const { width: w, height: h, data } = id;
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  return { g, w, h };
}

function shrink(img, target) {
  const f = Math.max(1, Math.floor(Math.max(img.w, img.h) / target));
  const w = Math.floor(img.w / f), h = Math.floor(img.h / f);
  const g = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let dy = 0; dy < f; dy++) { const row = (y * f + dy) * img.w + x * f; for (let dx = 0; dx < f; dx++) s += img.g[row + dx]; }
    g[y * w + x] = s / (f * f);
  }
  return { g, w, h, f };
}

function components(sm) {
  const { g, w, h } = sm;
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
  const R = Math.max(4, Math.round(Math.min(w, h) / 16));
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1);
      const s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      const mean = s / ((x1 - x0) * (y1 - y0));
      dark[y * w + x] = g[y * w + x] < mean * 0.62 ? 1 : 0;
    }
  }
  const lab = new Int32Array(w * h), out = [], stack = new Int32Array(w * h);
  let id = 0;
  for (let p = 0; p < w * h; p++) {
    if (!dark[p] || lab[p]) continue;
    id++; let sp = 0; stack[sp++] = p; lab[p] = id;
    let n = 0, sx = 0, sy = 0, minx = w, miny = h, maxx = 0, maxy = 0;
    while (sp) {
      const q = stack[--sp], x = q % w, y = (q / w) | 0;
      n++; sx += x; sy += y;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      if (x > 0 && dark[q - 1] && !lab[q - 1]) { lab[q - 1] = id; stack[sp++] = q - 1; }
      if (x < w - 1 && dark[q + 1] && !lab[q + 1]) { lab[q + 1] = id; stack[sp++] = q + 1; }
      if (y > 0 && dark[q - w] && !lab[q - w]) { lab[q - w] = id; stack[sp++] = q - w; }
      if (y < h - 1 && dark[q + w] && !lab[q + w]) { lab[q + w] = id; stack[sp++] = q + w; }
    }
    const bw = maxx - minx + 1, bh = maxy - miny + 1;
    out.push({ n, cx: sx / n + 0.5, cy: sy / n + 0.5, bw, bh, fill: n / (bw * bh) });
  }
  return out;
}

function orderQuad(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const s = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0; s.forEach((p, i) => { if (p[0] + p[1] < s[k][0] + s[k][1]) k = i; });
  return [...s.slice(k), ...s.slice(0, k)];
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function quadArea(q) { let a = 0; for (let i = 0; i < 4; i++) { const p = q[i], r = q[(i + 1) % 4]; a += p[0] * r[1] - r[0] * p[1]; } return Math.abs(a) / 2; }
function convex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (!z) return false; const sg = Math.sign(z); if (sign && sg !== sign) return false; sign = sg;
  }
  return true;
}

export function findMarks(img) {
  const sm = shrink(img, 900);
  const side = Math.min(sm.w, sm.h);
  const cand = components(sm).filter(c => {
    const s = Math.max(c.bw, c.bh);
    return s >= side * 0.012 && s <= side * 0.09 && c.fill >= 0.5 && c.bw / c.bh > 0.5 && c.bw / c.bh < 2;
  }).sort((a, b) => b.n - a.n).slice(0, 24);
  const ratio = (SHEET.marks[3][1] - SHEET.marks[0][1]) / (SHEET.marks[1][0] - SHEET.marks[0][0]);
  let best = null;
  const N = cand.length;
  for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) for (let c = b + 1; c < N; c++) for (let d = c + 1; d < N; d++) {
    const set = [cand[a], cand[b], cand[c], cand[d]];
    const sz = set.map(x => Math.sqrt(x.n)), mean = sz.reduce((s, x) => s + x, 0) / 4;
    if (sz.some(x => Math.abs(x - mean) / mean > 0.4)) continue;
    const q = orderQuad(set.map(x => [x.cx, x.cy]));
    if (!convex(q)) continue;
    const e = [dist(q[0], q[1]), dist(q[1], q[2]), dist(q[2], q[3]), dist(q[3], q[0])];
    const r1 = (e[1] + e[3]) / (e[0] + e[2]);
    const rr = Math.max(r1, 1 / r1);
    if (Math.abs(rr - ratio) / ratio > 0.3) continue;
    if (Math.min(...e) < mean * 8) continue;
    const exp = Math.max(e[0] + e[2], e[1] + e[3]) / 2 / (SHEET.marks[3][1] - SHEET.marks[0][1]) * SHEET.MARK;
    if (Math.abs(mean - exp) / exp > 0.6) continue;
    const area = quadArea(q);
    if (!best || area > best.area) best = { area, q };
  }
  if (!best) return null;
  return best.q.map(([x, y]) => [x * sm.f, y * sm.f]);
}

export function homography(src, dst) {
  const A = [], B = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); B.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); B.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [B[c], B[p]] = [B[p], B[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      B[r] -= f * B[c];
    }
  }
  const h = B.map((b, i) => b / A[i][i]);
  return (x, y) => { const z = h[6] * x + h[7] * y + 1; return [(h[0] * x + h[1] * y + h[2]) / z, (h[3] * x + h[4] * y + h[5]) / z]; };
}

function px(img, x, y) {
  if (x < 0 || y < 0 || x >= img.w - 1 || y >= img.h - 1) return 255;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * img.w + x0, g = img.g;
  return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + img.w] * (1 - fx) + g[i + img.w + 1] * fx) * fy;
}

function disk(img, H, cx, cy, r, steps = 9) {
  let s = 0, n = 0;
  for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) {
    const dx = (i / (steps - 1) * 2 - 1) * r, dy = (j / (steps - 1) * 2 - 1) * r;
    if (dx * dx + dy * dy > r * r) continue;
    const [u, v] = H(cx + dx, cy + dy); s += px(img, u, v); n++;
  }
  return s / n;
}
function ring(img, H, cx, cy, r0, r1, k = 32) {
  const v = [];
  for (let i = 0; i < k; i++) {
    const a = (i / k) * 2 * Math.PI;
    for (const r of [r0, (r0 + r1) / 2, r1]) { const [u, w] = H(cx + Math.cos(a) * r, cy + Math.sin(a) * r); v.push(px(img, u, w)); }
  }
  v.sort((a, b) => a - b);
  return v[Math.floor(v.length * 0.6)];
}

export function warp(img, H, x0, y0, x1, y1, ppm) {
  const w = Math.round((x1 - x0) * ppm), h = Math.round((y1 - y0) * ppm);
  const out = new ImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [u, v] = H(x0 + x / ppm, y0 + y / ppm);
    const c = px(img, u, v), i = (y * w + x) * 4;
    out.data[i] = out.data[i + 1] = out.data[i + 2] = c; out.data[i + 3] = 255;
  }
  return out;
}

function readQr(img, H) {
  const [x0, y0, x1, y1] = SHEET.qrBox;
  for (const ppm of [12, 8, 17]) {
    const d = warp(img, H, x0, y0, x1, y1, ppm);
    const r = window.jsQR(d.data, d.width, d.height, { inversionAttempts: "dontInvert" });
    if (r && r.data) return r.data;
  }
  return null;
}

export function orient(img, corners) {
  const S = markCenters();
  const tries = [];
  for (let k = 0; k < 4; k++) {
    const dst = [0, 1, 2, 3].map(i => corners[(i + k) % 4]);
    const H = homography(S, dst);
    const [ox, oy, os] = SHEET.ori;
    const black = S.reduce((s, [x, y]) => s + disk(img, H, x, y, 2.6), 0) / 4;
    const oriV = disk(img, H, ox + os / 2, oy + os / 2, 1.2);
    const white = ring(img, H, ox + os / 2, oy + os / 2 + 7, 0.5, 2.5);
    tries.push({ k, H, score: (white - oriV) / Math.max(1, white - black) });
  }
  tries.sort((a, b) => b.score - a.score);
  for (const t of tries) {
    const raw = readQr(img, t.H);
    if (raw) return { H: t.H, qr: raw, info: decodeSheet(raw) };
  }
  return { H: tries[0].score > 0.5 ? tries[0].H : null, qr: null, info: null };
}

export function readBubbles(img, H, qs) {
  const S = markCenters();
  const black = S.reduce((s, [x, y]) => s + disk(img, H, x, y, 2.6), 0) / 4;
  return layout(qs).map(row => {
    const d = row.bubbles.map(b => {
      const I = disk(img, H, b.x, b.y, 1.75);
      const W = ring(img, H, b.x, b.y, 3.15, 3.7);
      return Math.max(0, Math.min(1, (W - I) / Math.max(20, W - black)));
    });
    const order = d.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
    const [top, second] = [order[0], order[1] || [0, -1]];
    const marked = d.filter(v => v >= TH.mark).length;
    let answer = "", flag = "";
    if (marked === 1 && second[0] < TH.second && top[0] - second[0] >= TH.gapMin) answer = row.letters[top[1]];
    else if (marked === 0 && top[0] < TH.faint) answer = "";
    else if (marked >= 2) { flag = "two marks"; answer = ""; }
    else if (marked === 1) { flag = "unclear"; answer = row.letters[top[1]]; }
    else { flag = "faint mark"; answer = top[0] >= 0.3 ? row.letters[top[1]] : ""; }
    return { i: row.i, d, answer, flag, row };
  });
}

export function rowCrop(img, H, row, ppm = 7) {
  return warp(img, H, row.x0, row.y - 4.5, row.x0 + SHEET.colW, row.y + 4.5, ppm);
}

export function processPhoto(img, qsForMock, corners) {
  const c = corners || findMarks(img);
  if (!c) return { ok: false, reason: "Couldn't find the 4 black corner squares." };
  const o = orient(img, c);
  if (!o.H) return { ok: false, reason: "Found the corners but couldn't tell which way up the sheet is.", corners: c };
  const res = { ok: true, corners: c, H: o.H, qr: o.qr, info: o.info };
  if (o.info) {
    const qs = qsForMock(o.info.mockId);
    if (qs) res.marks = readBubbles(img, o.H, qs);
  }
  return res;
}
