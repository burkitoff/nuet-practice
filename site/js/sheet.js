import { esc } from "./util.js";

export const SHEET = {
  W: 210, H: 297,
  MARK: 8,
  marks: [[10, 10], [192, 10], [192, 279], [10, 279]],
  ori: [24, 12, 4],
  qr: [162, 16, 28],
  qrBox: [156, 10, 198, 52],
  colW: 58, rowH: 9, top: 92, bubR: 2.6, gap: 8.5, firstBub: 15,
};
export const markCenters = () => SHEET.marks.map(([x, y]) => [x + SHEET.MARK / 2, y + SHEET.MARK / 2]);

export function layout(qs) {
  const n = qs.length;
  const cols = Math.max(1, Math.ceil(n / 20));
  const rows = Math.ceil(n / cols);
  const left = (SHEET.W - cols * SHEET.colW) / 2;
  return qs.map((q, i) => {
    const c = Math.floor(i / rows), r = i % rows;
    const x0 = left + c * SHEET.colW, y = SHEET.top + r * SHEET.rowH;
    const letters = q.n_options === 4 ? ["A", "B", "C", "D"] : ["A", "B", "C", "D", "E"];
    return { i, x0, y, numX: x0 + 9, letters, bubbles: letters.map((L, k) => ({ L, x: x0 + SHEET.firstBub + k * SHEET.gap, y })) };
  });
}

const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "==".slice(0, (4 - (s.length % 4)) % 4)), c => c.charCodeAt(0));
const uuidBytes = u => Uint8Array.from(u.replace(/-/g, "").match(/../g).map(h => parseInt(h, 16)));
const bytesUuid = b => [...b].map(x => x.toString(16).padStart(2, "0")).join("").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

export function encodeSheet(mockId, userId) {
  return "N1" + b64u(uuidBytes(mockId)) + (userId ? b64u(uuidBytes(userId)) : "");
}
export function decodeSheet(s) {
  if (!s || !s.startsWith("N1")) return null;
  const body = s.slice(2);
  if (body.length !== 22 && body.length !== 44) return null;
  try {
    return { mockId: bytesUuid(unb64u(body.slice(0, 22))), userId: body.length === 44 ? bytesUuid(unb64u(body.slice(22))) : null };
  } catch (_) { return null; }
}

export function mockCode(m, seriesById = {}) {
  if (!m) return "";
  const s = m.series_id ? seriesById[m.series_id] : null;
  const two = n => String(n ?? "").padStart(2, "0");
  if (s) {
    const pre = s.id === "math-mocks" ? "MA" : s.id === "ps-runs" ? "PS" : s.id === "mocks" ? "CT" : (s.id.replace(/[^a-z]/gi, "").slice(0, 2).toUpperCase() || "MK");
    return `${pre}-${two(m.seq)}`;
  }
  return `${(m.subject || "ct") === "math" ? "MX" : "CX"}-${m.id.replace(/-/g, "").slice(0, 4).toUpperCase()}`;
}

function qrPath(text, x, y, size) {
  const qr = window.qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount(), c = size / n;
  let d = "";
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) d += `M${(x + k * c).toFixed(3)} ${(y + r * c).toFixed(3)}h${c.toFixed(3)}v${c.toFixed(3)}h-${c.toFixed(3)}z`;
  return `<path d="${d}" fill="#000"/>`;
}

export function sheetSvg({ mock, qs, code, student, group, date, subjectName, logo }) {
  const L = layout(qs);
  const t = (x, y, s, txt, o = "") => `<text x="${x}" y="${y}" font-size="${s}" ${o}>${esc(txt)}</text>`;
  const marks = SHEET.marks.map(([x, y]) => `<rect x="${x}" y="${y}" width="${SHEET.MARK}" height="${SHEET.MARK}" fill="#000"/>`).join("");
  const [ox, oy, os] = SHEET.ori;
  const [qx, qy, qs_] = SHEET.qr;
  const line = (x1, x2, y) => `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#444" stroke-width=".25"/>`;
  const field = (label, x, y, w, val) => t(x, y, 3.4, label, 'fill="#555"') + (val ? t(x + 17, y - .3, 4.6, val, 'font-weight="700"') : "") + line(x + 16, x + w, y + 1.2);
  const rows = L.map(r => t(r.numX, r.y + 1.3, 3.6, String(r.i + 1), 'text-anchor="end" font-weight="700"') + r.bubbles.map(b =>
    `<circle cx="${b.x}" cy="${b.y}" r="${SHEET.bubR}" fill="none" stroke="#8a8a8a" stroke-width=".3"/>` + t(b.x, b.y + 1.05, 2.9, b.L, 'text-anchor="middle" fill="#b4b4b4"')).join("")).join("");
  const n = qs.length;
  return `<svg class="pp-sheet" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET.W} ${SHEET.H}" width="${SHEET.W}mm" height="${SHEET.H}mm" font-family="Arial, Helvetica, sans-serif" fill="#111">
    <rect width="${SHEET.W}" height="${SHEET.H}" fill="#fff"/>
    ${marks}<rect x="${ox}" y="${oy}" width="${os}" height="${os}" fill="#000"/>
    ${logo ? `<image href="${esc(logo)}" x="34" y="11" height="7" width="24.4" preserveAspectRatio="xMinYMid meet"/>` : ""}
    ${t(34, 29, 5.2, "ANSWER SHEET", 'font-weight="700" letter-spacing=".4"')}
    ${t(34, 42, 10, code, 'font-weight="700"')}
    ${t(34, 49, 3.4, `${subjectName} · ${n} questions`, 'fill="#555"')}
    ${qrPath(encodeSheet(mock.id, student ? student.id : null), qx, qy, qs_)}
    ${field("Name", 22, 64, 150, student ? (student.display_name || student.username) : "")}
    ${field("Group", 22, 75, 80, group || "")}
    ${field("Date", 104, 75, 172 - 104, date || "")}
    ${t(105, 84, 3.1, "Fill one bubble per question completely with a dark pen or pencil. Do not write near the black squares.", 'text-anchor="middle" fill="#555"')}
    ${rows}
    ${t(105, 284.3, 2.8, `NUET Oqy · ${code}`, 'text-anchor="middle" fill="#888"')}
  </svg>`;
}
