import { api } from "./api.js";
import { adminBase } from "./admin.js";
import { renderPrintQuestion, mediaPaths, lettersFor } from "./render.js";
import { sheetSvg, mockCode, SHEET } from "./sheet.js";
import { loadPhoto, processPhoto, readBubbles, rowCrop, warp } from "./omr.js";
import { $, $$, esc, toast } from "./util.js";

const QR_GEN = "../vendor/qrcode-generator-1.4.4/qrcode.min.js";
const QR_READ = "../vendor/jsqr-1.4.0/jsQR.min.js";
const PDF_LIB = "../vendor/jspdf-2.5.2/jspdf.umd.min.js";
const H2C = "../vendor/html2canvas-1.4.1/html2canvas.min.js";
const MJ = "../vendor/mathjax-3.2.2/tex-svg-full.js";
const PAGE_PX = 11.5 * 96 / 72, EX = 0.5209, MATH_RES = 4;
const LOGO = "/img/logo.svg";
const MM = 96 / 25.4;
const BODY_H = 250, GAP = 14;

const loaded = {};
function loadScript(src) {
  return (loaded[src] = loaded[src] || new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = src; s.onload = res;
    s.onerror = () => { delete loaded[src]; rej(new Error("Couldn't load " + src)); };
    document.head.append(s);
  }));
}
const subjName = m => ((m && m.subject) === "math" ? "Mathematics" : "Critical Thinking");
const fmtD = iso => (iso ? iso.split("-").reverse().join(".") : "");
const studentName = s => s.display_name || s.username;

function printNode(node, title) {
  const holder = document.createElement("div"); holder.id = "printRoot";
  const style = document.createElement("style"); style.textContent = "@page { size: A4 portrait; margin: 0; }";
  const parent = node.parentNode, next = node.nextSibling, oldTitle = document.title;
  holder.append(node); document.body.append(holder); document.head.append(style);
  document.body.classList.add("print-mode"); document.title = title;
  let done = false;
  const restore = () => {
    if (done) return; done = true;
    parent.insertBefore(node, next); holder.remove(); style.remove();
    document.body.classList.remove("print-mode"); document.title = oldTitle;
    window.removeEventListener("afterprint", restore);
  };
  window.addEventListener("afterprint", restore);
  window.addEventListener("hashchange", restore, { once: true });
  setTimeout(() => window.print(), 50);
}

let logoData = null;
async function logoDataUrl() {
  if (logoData) return logoData;
  try {
    const txt = await (await fetch(LOGO)).text();
    logoData = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(txt);
  } catch (_) { logoData = ""; }
  return logoData;
}

async function loadMathJax() {
  if (!window.MathJax || !window.MathJax.tex2svg) {
    window.MathJax = { startup: { typeset: false }, options: { enableMenu: false }, svg: { fontCache: "none" } };
    await loadScript(MJ);
  }
  await window.MathJax.startup.promise;
  return window.MathJax;
}

async function svgMath(html, mj) {
  const t = document.createElement("template");
  t.innerHTML = html;
  const px = v => (parseFloat(v) * EX * PAGE_PX).toFixed(2) + "px";
  t.content.querySelectorAll(".katex").forEach(k => {
    const ann = k.querySelector('annotation[encoding="application/x-tex"]');
    if (!ann) return;
    const holder = k.parentElement && k.parentElement.classList.contains("katex-display") ? k.parentElement : k;
    const display = holder !== k;
    let svg;
    try {
      const out = mj.tex2svg(display ? ann.textContent : "\\displaystyle " + ann.textContent, { display });
      if (out.querySelector("[data-mjx-error], [data-mml-node='merror'], [data-mml-node='mtext'][fill='red']")) return;
      svg = out.querySelector("svg");
    } catch (_) { return; }
    if (!svg) return;
    ["width", "height"].forEach(a => { const v = svg.getAttribute(a); if (v && /ex$/.test(v)) svg.setAttribute(a, px(v)); });
    svg.setAttribute("style", (svg.getAttribute("style") || "").replace(/(-?[\d.]+)ex/g, (_, v) => px(v)));
    svg.removeAttribute("focusable"); svg.removeAttribute("role");
    svg.setAttribute("aria-label", ann.textContent);
    const wrap = document.createElement(display ? "div" : "span");
    wrap.className = display ? "pp-math pp-math-d" : "pp-math";
    wrap.append(svg);
    holder.replaceWith(wrap);
  });
  await Promise.all([...t.content.querySelectorAll(".pp-math svg")].map(async svg => {
    try {
      const w = parseFloat(svg.getAttribute("width")), h = parseFloat(svg.getAttribute("height"));
      if (!(w > 0 && h > 0)) return;
      svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      const img = new Image();
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await img.decode();
      const c = document.createElement("canvas");
      c.width = Math.ceil(w * MATH_RES); c.height = Math.ceil(h * MATH_RES);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      const png = document.createElement("img");
      png.src = c.toDataURL("image/png");
      png.width = w; png.height = h;
      png.alt = svg.getAttribute("aria-label") || "";
      png.setAttribute("style", svg.getAttribute("style") || "");
      svg.replaceWith(png);
    } catch (_) {}
  }));
  return t.innerHTML;
}

const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
const fileSafe = t => t.replace(/[^\w.-]+/g, "_");

function svgToCanvas(svg, dpi) {
  return new Promise((res, rej) => {
    const px = mm => Math.round(mm / 25.4 * dpi);
    const c = document.createElement("canvas"); c.width = px(SHEET.W); c.height = px(SHEET.H);
    const img = new Image();
    img.onload = () => { const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); res(c); };
    img.onerror = () => rej(new Error("Couldn't draw an answer sheet."));
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  });
}

const GIF1 = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const h2cBase = {};
function h2cBaseline(fam, size) {
  const k = fam + " " + size;
  if (h2cBase[k] != null) return h2cBase[k];
  const box = document.createElement("div"), img = document.createElement("img"), span = document.createElement("span");
  box.style.cssText = "visibility:hidden;margin:0;padding:0;white-space:nowrap";
  box.style.fontFamily = fam; box.style.fontSize = size;
  img.src = GIF1; img.width = 1; img.height = 1; img.style.cssText = "margin:0;padding:0;vertical-align:baseline";
  span.style.fontFamily = fam; span.style.fontSize = size; span.style.margin = "0"; span.style.padding = "0";
  span.textContent = "Hidden Text";
  box.append(span, img); document.body.append(box);
  const v = img.offsetTop - span.offsetTop + 2;
  box.remove();
  return (h2cBase[k] = v);
}

function fixMathBaselines(d) {
  const win = d.defaultView, fixes = [];
  d.querySelectorAll(".katex-html *").forEach(el => {
    const t = [...el.childNodes].find(n => n.nodeType === 3 && n.nodeValue.trim());
    if (!t) return;
    const cs = win.getComputedStyle(el);
    const r = d.createRange(); r.selectNodeContents(t);
    const rect = r.getClientRects()[0];
    if (!rect) return;
    const mk = d.createElement("span");
    mk.style.cssText = "display:inline-block;width:0;height:0;margin:0;padding:0;border:0;vertical-align:baseline";
    t.after(mk);
    const base = mk.getBoundingClientRect().bottom - rect.top;
    mk.remove();
    const adj = base + 1 - h2cBaseline(cs.fontFamily, cs.fontSize);
    if (Math.abs(adj) >= 0.3) fixes.push([el, cs, adj]);
  });
  fixes.forEach(([el, cs, adj]) => {
    const top = cs.position === "relative" ? parseFloat(cs.top) || 0 : 0;
    if (cs.position === "static") el.style.position = "relative";
    if (cs.position === "static" || cs.position === "relative") el.style.top = (top + adj).toFixed(2) + "px";
  });
  return fixes.length;
}

async function pageCanvas(node, scale) {
  const c = await window.html2canvas(node, {
    scale, useCORS: true, backgroundColor: "#ffffff", logging: false,
    onclone: async d => {
      d.querySelectorAll(".pp-preview").forEach(e => { e.style.zoom = "1"; });
      d.querySelectorAll(".pp-page").forEach(e => { e.style.boxShadow = "none"; e.style.margin = "0"; });
      if (d.fonts && d.fonts.ready) await d.fonts.ready;
      fixMathBaselines(d);
    },
  });
  return c;
}

async function savePdf(canvases, { twoUp, name, type, quality }) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: twoUp ? "landscape" : "portrait", compress: true });
  const fmt = type === "png" ? "PNG" : "JPEG";
  const data = c => (fmt === "PNG" ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", quality || 0.9));
  if (twoUp) {
    for (let i = 0; i < canvases.length; i += 2) {
      if (i) doc.addPage("a4", "landscape");
      doc.addImage(data(canvases[i]), fmt, 0, 0, 148.5, 210, undefined, "FAST");
      if (canvases[i + 1]) doc.addImage(data(canvases[i + 1]), fmt, 148.5, 0, 148.5, 210, undefined, "FAST");
    }
  } else {
    canvases.forEach((c, i) => { if (i) doc.addPage("a4", "portrait"); doc.addImage(data(c), fmt, 0, 0, 210, 297, undefined, "FAST"); });
  }
  doc.save(fileSafe(name) + ".pdf");
}

function waitImages(el) {
  return Promise.all($$("img", el).map(img => (img.complete ? Promise.resolve() : new Promise(r => { img.onload = img.onerror = r; }))));
}

export async function showPrint(root, ctx, mockId) {
  root.innerHTML = `<div class="page wide"><div class="loading">Loading…</div></div>`;
  const [b, mocks, series] = await Promise.all([adminBase(), api.mocks(), api.series()]);
  const m = mocks.find(x => x.id === mockId);
  if (!m) { root.innerHTML = `<div class="page"><h1>Mock not found</h1><p><a href="#/admin/mocks">Back</a></p></div>`; return; }
  const seriesById = Object.fromEntries(series.map(s => [s.id, s]));
  const code = mockCode(m, seriesById);
  const qs = m.question_ids.map(id => b.qById[id]).filter(q => q && q.active);
  const mins = Math.round(m.time_limit_sec / 60);
  await loadScript(QR_GEN);
  const urls = await api.mediaUrls([...new Set(qs.flatMap(mediaPaths))]);
  let grp = sessionStorage.getItem("nuet-print-grp") || "";
  if (grp && !b.groups.some(g => g.code === grp)) grp = "";
  let date = "", blanks = grp ? 0 : 10, named = !!grp;
  const back = `#/admin/mocks/${m.series_id ? "library" : "custom"}`;

  root.innerHTML = `<div class="page wide">
    <p class="crumbs"><a href="${back}">Mocks</a> › ${esc(m.title)} › print</p>
    <div class="toolbar"><h1 class="grow">Print ${esc(code)} <span class="muted small">${esc(m.title)} · ${qs.length} questions · ${mins} min</span></h1></div>
    <section class="card pp-opts-card">
      <div class="pp-form">
        <label>Date on the cover and sheets <input type="date" id="ppDate"></label>
        <label>Group <select id="ppGrp"><option value="">— leave a blank line —</option>${b.groups.map(g => `<option ${g.code === grp ? "selected" : ""}>${esc(g.code)}</option>`).join("")}</select></label>
        <label class="check"><input type="checkbox" id="ppNamed"> One named answer sheet per student of the group</label>
        <label>Blank answer sheets <input type="number" id="ppBlank" min="0" max="200" value="${blanks}" style="width:5em"></label>
      </div>
      <div class="toolbar"><button class="btn btn-primary" id="ppBookPdf" disabled>Download booklet PDF</button><button class="btn btn-primary" id="ppSheetsPdf">Download answer sheets PDF</button>
        <label class="small check-inline"><input type="checkbox" id="ppTwoUp"> Booklet already 2 pages per A4 sheet</label>
        <span class="grow"></span><span class="muted small" id="ppInfo">Laying out pages…</span></div>
      <div class="toolbar"><button class="btn btn-ghost btn-sm" id="ppBook" disabled>Print booklet in browser</button><button class="btn btn-ghost btn-sm" id="ppSheets">Print answer sheets in browser</button>
        <a class="btn btn-ghost btn-sm" href="#/admin/scan">Scan answer sheets</a></div>
      <p class="muted small">Open the booklet PDF and print it on A4 with <b>Layout → 2 pages per sheet</b> (pages 1–2 on the first sheet, 3–4 on the next, …), then staple. If you tick “already 2 pages per A4 sheet”, the PDF is made that way and you print it normally. Print the answer sheets one A4 page each, at <b>100% scale</b>. Students' answer sheets are read back with <a href="#/admin/scan">Scan answer sheets</a>.</p>
    </section>
    <div class="pp-tabs tabs subtabs"><a href="#" data-show="book" class="on">Booklet</a><a href="#" data-show="sheets">Answer sheets</a></div>
    <div class="pp-preview" id="ppPrevBook"><div class="pp-pages" id="ppBookPages"></div></div>
    <div class="pp-preview" id="ppPrevSheets" hidden><div class="pp-pages" id="ppSheetPages"></div></div>
    <div class="pp-measure" aria-hidden="true"><div class="pp-body" id="ppMeasure"></div></div>
  </div>`;

  const groupStudents = () => b.profiles.filter(p => p.role === "student" && p.active && grp && p.group_code === grp).sort((x, y) => studentName(x).localeCompare(studentName(y)));

  const cover = () => `<section class="pp-page pp-cover">
    <img class="pp-logo" src="${LOGO}" alt="NUET Oqy">
    <div class="pp-cv-code">${esc(code)}</div>
    <div class="pp-cv-sub">${esc(subjName(m))}</div>
    <div class="pp-cv-meta">${qs.length} questions · ${mins} minutes</div>
    <div class="pp-cv-fields">
      <div class="pp-f pp-f-wide"><span>Name</span><i></i></div>
      <div class="pp-f"><span>Group</span><i>${esc(grp)}</i></div>
      <div class="pp-f"><span>Date</span><i>${esc(fmtD(date))}</i></div>
      <div class="pp-f"><span>Time allowed</span><i>${mins} minutes</i></div>
    </div>
    <div class="pp-cv-ins"><h3>Instructions</h3><ul>
      <li>There are ${qs.length} questions. Each question has exactly one correct answer.</li>
      <li>Mark your answers on the separate answer sheet. Fill one bubble per question completely with a dark pen or pencil.</li>
      <li>There are no penalties for wrong answers, so answer every question.</li>
      ${m.subject === "math" ? "<li>Calculators are not allowed.</li>" : ""}
      <li>You may write in this booklet and use the blank space for rough work.</li>
    </ul></div>
    <div class="pp-cv-foot">Do not open this booklet until you are told to do so.</div>
  </section>`;

  let blocksHtml = qs.map((q, i) => renderPrintQuestion(q, urls, i + 1).replace(/<img /g, '<img crossorigin="anonymous" '));
  if (blocksHtml.some(h => h.includes("katex"))) {
    try { const mj = await loadMathJax(); blocksHtml = await Promise.all(blocksHtml.map(h => svgMath(h, mj))); }
    catch (_) {}
  }
  let pages = null;
  async function layoutBooklet() {
    const meas = $("#ppMeasure", root);
    meas.innerHTML = blocksHtml.join("");
    await waitImages(meas);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const hs = $$(".pp-q", meas).map(el => el.getBoundingClientRect().height);
    meas.innerHTML = "";
    const H = BODY_H * MM, G = GAP * MM;
    pages = []; let cur = [], used = 0;
    hs.forEach((h, i) => {
      const need = cur.length ? used + G + h : h;
      const ok = !cur.length || (need <= H * 0.94 && (used < H * 0.5 || (cur.length < 3 && !(cur.length === 2 && need > H * 0.82))));
      if (ok) { cur.push({ i, h }); used = need; } else { pages.push(cur); cur = [{ i, h }]; used = h; }
    });
    if (cur.length) pages.push(cur);
    drawBooklet();
  }
  function drawBooklet() {
    const H = BODY_H * MM;
    const body = pages.map((pg, k) => `<section class="pp-page"><div class="pp-body">${pg.map(({ i, h }) =>
      h > H ? `<div class="pp-fit" style="transform:scale(${(H / h).toFixed(3)});transform-origin:0 0;width:${(100 * h / H).toFixed(2)}%">${blocksHtml[i]}</div>` : blocksHtml[i]).join("")}</div>
      <div class="pp-foot"><span>${k + 2}</span><em>${esc(code)}</em></div></section>`);
    const total = 1 + body.length;
    $("#ppBookPages", root).innerHTML = cover() + body.join("");
    $("#ppInfo", root).textContent = `Booklet: ${total} A4 pages · ${groupStudents().length && named ? groupStudents().length + " named + " : ""}${blanks} blank answer sheet${blanks === 1 ? "" : "s"}`;
    $("#ppBook", root).disabled = false; $("#ppBookPdf", root).disabled = false;
  }
  function sheetList() { return [...(named ? groupStudents() : []), ...Array(Math.max(0, blanks)).fill(null)]; }
  let busy = false;
  async function withBusy(btn, fn) {
    if (busy) return; busy = true;
    const label = btn.textContent, info = $("#ppInfo", root), before = info.textContent;
    btn.disabled = true;
    try { await fn(t => { info.textContent = t; }); toast("PDF downloaded.", "good"); }
    catch (err) { toast(err.message || String(err), "error"); }
    finally { busy = false; btn.disabled = false; btn.textContent = label; info.textContent = before; }
  }
  function bookPdf(btn) {
    return withBusy(btn, async say => {
      say("Loading PDF tools…");
      await Promise.all([loadScript(PDF_LIB), loadScript(H2C)]);
      const nodes = $$("#ppBookPages > .pp-page", root);
      await waitImages($("#ppBookPages", root));
      const twoUp = $("#ppTwoUp", root).checked;
      const cs = [];
      for (let i = 0; i < nodes.length; i++) { say(`Making page ${i + 1} of ${nodes.length}…`); await nextFrame(); cs.push(await pageCanvas(nodes[i], 2.5)); }
      say("Saving PDF…"); await nextFrame();
      await savePdf(cs, { twoUp, name: `${code} booklet${twoUp ? " 2-up" : ""}`, type: "jpeg", quality: 0.9 });
    });
  }
  function sheetsPdf(btn) {
    const list = sheetList();
    if (!list.length) return toast("Choose named sheets or a number of blank sheets first.", "warn");
    return withBusy(btn, async say => {
      say("Loading PDF tools…");
      await loadScript(PDF_LIB);
      const logo = await logoDataUrl();
      const cs = [];
      for (let i = 0; i < list.length; i++) {
        say(`Making answer sheet ${i + 1} of ${list.length}…`); await nextFrame();
        const s = list[i];
        const svg = sheetSvg({ mock: m, qs, code, student: s, group: s ? s.group_code : grp, date: fmtD(date), subjectName: subjName(m), logo });
        cs.push(await svgToCanvas(svg, 300));
      }
      say("Saving PDF…"); await nextFrame();
      await savePdf(cs, { twoUp: false, name: `${code} answer sheets`, type: "png" });
    });
  }
  function drawSheets() {
    const list = [...(named ? groupStudents() : []), ...Array(Math.max(0, blanks)).fill(null)];
    const one = s => `<section class="pp-page pp-sheetpage">${sheetSvg({ mock: m, qs, code, student: s, group: s ? s.group_code : grp, date: fmtD(date), subjectName: subjName(m), logo: LOGO })}</section>`;
    $("#ppSheetPages", root).innerHTML = list.length ? list.slice(0, 2).map(one).join("") : `<p class="muted">No answer sheets selected.</p>`;
    $("#ppSheetPages", root).dataset.count = list.length;
    return list.map(one).join("");
  }

  $("#ppNamed", root).checked = named; $("#ppNamed", root).disabled = !grp;
  drawSheets();
  await layoutBooklet();

  root.addEventListener("change", e => {
    const t = e.target;
    if (t.id === "ppDate") date = t.value;
    if (t.id === "ppGrp") { grp = t.value; try { sessionStorage.setItem("nuet-print-grp", grp); } catch (_) {} $("#ppNamed", root).disabled = !grp; if (!grp) { named = false; $("#ppNamed", root).checked = false; } }
    if (t.id === "ppNamed") named = t.checked;
    if (t.id === "ppBlank") blanks = Math.max(0, Math.min(200, +t.value || 0));
    if (pages) drawBooklet();
    drawSheets();
  });
  root.addEventListener("click", e => {
    const tab = e.target.closest("[data-show]");
    if (tab) {
      e.preventDefault();
      $$("[data-show]", root).forEach(a => a.classList.toggle("on", a === tab));
      $("#ppPrevBook", root).hidden = tab.dataset.show !== "book"; $("#ppPrevSheets", root).hidden = tab.dataset.show !== "sheets";
      return;
    }
    if (e.target.id === "ppBookPdf") return bookPdf(e.target);
    if (e.target.id === "ppSheetsPdf") return sheetsPdf(e.target);
    if (e.target.id === "ppBook") printNode($("#ppBookPages", root), `${code} booklet`);
    if (e.target.id === "ppSheets") {
      const all = document.createElement("div"); all.className = "pp-pages"; all.innerHTML = drawSheets();
      if (!all.children.length || !all.querySelector("svg")) return toast("Choose named sheets or a number of blank sheets first.", "warn");
      const tmp = document.createElement("div"); tmp.hidden = true; tmp.append(all); root.append(tmp);
      printNode(all, `${code} answer sheets`);
      setTimeout(() => tmp.remove(), 2000);
    }
  });
}

export async function showScan(root, ctx) {
  root.innerHTML = `<div class="page wide"><div class="loading">Loading…</div></div>`;
  const [b, mocks, series, atts] = await Promise.all([adminBase(), api.mocks(), api.series(), api.allAttempts()]);
  await loadScript(QR_READ);
  const seriesById = Object.fromEntries(series.map(s => [s.id, s]));
  const mById = Object.fromEntries(mocks.map(x => [x.id, x]));
  const qsOf = id => (mById[id] ? mById[id].question_ids.map(q => b.qById[q]).filter(q => q && q.active) : null);
  const students = b.profiles.filter(p => p.role === "student").sort((x, y) => (x.group_code || "~").localeCompare(y.group_code || "~") || studentName(x).localeCompare(studentName(y)));
  const pBy = Object.fromEntries(b.profiles.map(p => [p.id, p]));
  const keysBy = {};
  const keysFor = async id => (keysBy[id] = keysBy[id] || await api.answerKeys(qsOf(id).map(q => q.id)));
  let date = new Date().toISOString().slice(0, 10);
  const cls = (ctx.query && ctx.query.get("class")) || "";
  const sheets = [];
  let seq = 0;

  root.innerHTML = `<div class="page wide">
    <p class="crumbs">${cls ? `<a href="#/admin/classes">Classes</a> › <a href="#/admin/class/${encodeURIComponent(cls)}/mocks">${esc(cls)}</a>` : `<a href="#/admin/mocks/library">Mocks</a>`} › scan answer sheets</p>
    <div class="toolbar"><h1 class="grow">Scan answer sheets</h1>
      <label class="small inline-form">Date of the paper mock <input type="date" id="scDate" value="${date}"></label></div>
    <section class="card sc-drop" id="scDrop">
      <p><b>Add photos of filled answer sheets</b> — one sheet per photo, flat, all 4 black squares visible, no strong shadows.</p>
      <label class="btn btn-primary">Choose photos<input type="file" id="scFiles" accept="image/*" multiple hidden></label>
      <span class="muted small">or drop them here. Photos stay on this computer: only the letters are saved.</span>
      <div class="small" id="scProg"></div>
    </section>
    <div class="toolbar sc-bar" hidden id="scBar"><span id="scSum" class="grow small"></span><button class="btn btn-primary" id="scSaveAll">Save all ready sheets</button></div>
    <div id="scList"></div>
  </div>`;

  const state = s => {
    if (s.saved) return ["saved", "pill-good"];
    if (s.error) return ["can't read", "pill-bad"];
    if (!s.mockId) return ["choose the mock", "pill-warn"];
    if (!s.userId) return ["choose the student", "pill-warn"];
    if (s.online) return ["took it online", "pill-bad"];
    const open = s.flags.filter(f => !f.done).length;
    if (open) return [`${open} to check`, "pill-warn"];
    return ["ready", "pill-good"];
  };
  const ready = s => state(s)[0] === "ready";
  const dupOf = s => sheets.find(o => o !== s && o.mockId && o.mockId === s.mockId && o.userId && o.userId === s.userId);

  function canvasOf(imgData, scale = 1) {
    const c = document.createElement("canvas"); c.width = imgData.width; c.height = imgData.height;
    c.getContext("2d").putImageData(imgData, 0, 0);
    if (scale !== 1) { c.style.width = imgData.width * scale + "px"; }
    return c;
  }

  function checkStudent(s) {
    s.online = !!(s.mockId && s.userId && atts.some(a => a.mock_id === s.mockId && a.user_id === s.userId && !a.paper));
    s.hadPaper = !!(s.mockId && s.userId && atts.some(a => a.mock_id === s.mockId && a.user_id === s.userId && a.paper));
  }

  function applyMarks(s, marks) {
    s.answers = marks.map(r => r.answer);
    s.flags = marks.filter(r => r.flag).map(r => ({ i: r.i, why: r.flag, done: false, crop: s.img ? canvasOf(rowCrop(s.img, s.H, r.row)) : null }));
    s.rows = marks.map(r => r.row);
  }

  function finishImage(s) {
    if (s.H && s.img) {
      s.thumb = canvasOf(warp(s.img, s.H, 0, 0, SHEET.W, SHEET.H, 4));
      if (s.mockId) s.img = null;
    }
  }

  async function handle(file) {
    const s = { id: ++seq, name: file.name, flags: [], answers: [] };
    sheets.push(s);
    try {
      s.img = await loadPhoto(file);
    } catch (_) {
      s.error = "Couldn't open this photo. iPhone HEIC photos open in Safari; or set Camera → Formats → Most Compatible.";
      return;
    }
    const r = processPhoto(s.img, qsOf);
    if (!r.ok) { s.error = r.reason; s.manual = true; s.preview = previewOf(s.img); return; }
    s.H = r.H;
    if (r.info && mById[r.info.mockId]) {
      s.mockId = r.info.mockId; s.fromQr = true;
      if (r.info.userId && pBy[r.info.userId]) { s.userId = r.info.userId; s.named = true; }
      applyMarks(s, r.marks);
    } else if (r.qr) s.note = "The sheet's code belongs to a mock that no longer exists. Choose the mock.";
    else s.note = "Couldn't read the sheet's code. Choose the mock and the student.";
    checkStudent(s);
    finishImage(s);
  }

  function previewOf(img) {
    const k = Math.min(1, 640 / img.w);
    const w = Math.round(img.w * k), h = Math.round(img.h * k);
    const d = new ImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = img.g[Math.floor(y / k) * img.w + Math.floor(x / k)], i = (y * w + x) * 4; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
    return { c: canvasOf(d), k };
  }

  function mockSelect(s) {
    const bySeries = series.map(se => [se.title, mocks.filter(x => x.series_id === se.id).sort((a, c) => a.seq - c.seq)]).filter(x => x[1].length);
    const other = mocks.filter(x => !x.series_id);
    const opt = x => `<option value="${x.id}" ${x.id === s.mockId ? "selected" : ""}>${esc(mockCode(x, seriesById))} · ${esc(x.title)}</option>`;
    return `<select data-mock><option value="">Choose the mock…</option>${bySeries.map(([t, ms]) => `<optgroup label="${esc(t)}">${ms.map(opt).join("")}</optgroup>`).join("")}${other.length ? `<optgroup label="Other mocks">${other.map(opt).join("")}</optgroup>` : ""}</select>`;
  }
  function studentSelect(s) {
    const groups = [...new Set(students.map(p => p.group_code || ""))].sort((x, y) => (y === cls) - (x === cls));
    return `<select data-user><option value="">Choose the student…</option>${groups.map(g => `<optgroup label="${esc(g || "No group")}">${students.filter(p => (p.group_code || "") === g).map(p => `<option value="${p.id}" ${p.id === s.userId ? "selected" : ""}>${esc(studentName(p))}${p.active ? "" : " (disabled)"}</option>`).join("")}</optgroup>`).join("")}</select>`;
  }

  function card(s) {
    const [st, cls] = state(s);
    const m = mById[s.mockId];
    const keys = s.mockId ? keysBy[s.mockId] || {} : {};
    const qs = s.mockId ? qsOf(s.mockId) : [];
    const right = s.answers.filter((a, i) => a && qs[i] && a === keys[qs[i].id]).length;
    const flagged = new Set(s.flags.filter(f => !f.done).map(f => f.i));
    const dup = dupOf(s);
    const el = document.createElement("section");
    el.className = "card sc-card"; el.dataset.id = s.id;
    el.innerHTML = `<div class="sc-head"><b class="grow">${esc(s.name)}</b><span class="pill ${cls}">${st}</span>
        ${s.thumb ? `<button class="btn btn-ghost btn-sm" data-thumb>Show sheet</button>` : ""}<button class="btn btn-ghost btn-sm" data-drop title="Remove from this list">✕</button></div>
      ${s.error ? `<p class="sc-err">${esc(s.error)}</p>` : ""}
      ${s.manual && s.preview ? `<p class="small">Click the 4 black corner squares of the sheet (any order). <button class="btn btn-ghost btn-sm" data-reset>Start again</button></p><div class="sc-manual"></div>` : ""}
      ${s.note ? `<p class="small muted">${esc(s.note)}</p>` : ""}
      ${s.H && !s.error ? `<div class="sc-who">
        <label>Mock ${s.fromQr ? `<b>${esc(mockCode(m, seriesById))}</b> <span class="muted small">${esc(m.title)} · from the sheet</span>` : mockSelect(s)}</label>
        <label>Student ${s.named && !s.saved ? `<b>${esc(studentName(pBy[s.userId]))}</b> <span class="muted small">${esc(pBy[s.userId].group_code || "")} · named sheet</span> <button class="btn btn-ghost btn-sm" data-change>change</button>` : studentSelect(s)}</label>
        ${s.mockId && s.answers.length ? `<span class="sc-score"><b>${right}</b>/${qs.length}</span>` : ""}</div>
        ${s.online ? `<p class="sc-err">This student took this mock online, so a paper result can't be saved.</p>` : ""}
        ${s.hadPaper && !s.saved ? `<p class="small sc-warn">This student already has a paper result for this mock: saving replaces it.</p>` : ""}
        ${dup && !s.saved ? `<p class="small sc-warn">Another photo in this list is the same student and mock.</p>` : ""}
        ${s.answers.length ? `<div class="sc-grid">${s.answers.map((a, i) => {
          const k = qs[i] && keys[qs[i].id];
          return `<button class="sc-c ${flagged.has(i) ? "is-flag" : ""} ${a && k ? (a === k ? "ok" : "bad") : ""}" data-cell="${i}" title="Question ${i + 1}"><small>${i + 1}</small>${a || "–"}</button>`;
        }).join("")}</div>` : ""}
        <div class="sc-fix"></div>
        <div class="toolbar">${s.saved ? `<span class="small muted">Saved.</span>` : `<button class="btn btn-primary btn-sm" data-save ${ready(s) ? "" : "disabled"}>Save</button>`}</div>` : ""}
      <div class="sc-thumb" hidden></div>`;
    const fix = $(".sc-fix", el);
    if (fix && !s.saved) s.flags.filter(f => !f.done).forEach(f => fix.append(fixRow(s, f.i, f.why, f.crop)));
    if (s.manual && s.preview) {
      const box = $(".sc-manual", el); box.append(s.preview.c);
      (s.clicks || []).forEach(([x, y]) => { const d = document.createElement("i"); d.style.left = x * s.preview.k + "px"; d.style.top = y * s.preview.k + "px"; box.append(d); });
    }
    return el;
  }

  function fixRow(s, i, why, crop) {
    const qs = qsOf(s.mockId);
    const row = document.createElement("div"); row.className = "sc-fixrow"; row.dataset.i = i;
    row.innerHTML = `<div class="sc-q">Q${i + 1}${why ? ` <span class="pill pill-warn">${esc(why)}</span>` : ""}</div><div class="sc-crop"></div>
      <div class="sc-pick">${lettersFor(qs[i]).map(L => `<button class="btn btn-sm ${s.answers[i] === L ? "btn-primary" : ""}" data-pick="${L}">${L}</button>`).join("")}<button class="btn btn-sm ${!s.answers[i] ? "btn-primary" : ""}" data-pick="">blank</button></div>`;
    const c = $(".sc-crop", row);
    if (crop) { crop.style.width = crop.width * 1.2 + "px"; c.append(crop); }
    else if (s.thumb && s.rows) {
      const r = s.rows[i], k = 4, cv = document.createElement("canvas");
      cv.width = SHEET.colW * k * 2; cv.height = 9 * k * 2;
      cv.getContext("2d").drawImage(s.thumb, r.x0 * k, (r.y - 4.5) * k, SHEET.colW * k, 9 * k, 0, 0, cv.width, cv.height);
      c.append(cv);
    }
    return row;
  }

  function redraw(s) {
    const list = $("#scList", root);
    const old = $(`.sc-card[data-id="${s.id}"]`, list);
    const el = card(s);
    if (old) old.replaceWith(el); else list.append(el);
    summary();
  }
  function redrawAll() { $("#scList", root).innerHTML = ""; sheets.forEach(redraw); }
  function summary() {
    $("#scBar", root).hidden = !sheets.length;
    const n = sheets.filter(ready).length, sv = sheets.filter(s => s.saved).length, chk = sheets.length - n - sv;
    $("#scSum", root).textContent = `${sheets.length} sheet${sheets.length === 1 ? "" : "s"} · ${n} ready · ${chk} need you · ${sv} saved`;
    $("#scSaveAll", root).disabled = !n;
  }

  async function addFiles(files) {
    const list = [...files].filter(f => /^image\//.test(f.type) || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name));
    let k = 0;
    for (const f of list) {
      $("#scProg", root).textContent = `Reading ${++k} of ${list.length}…`;
      await new Promise(r => setTimeout(r, 20));
      await handle(f);
      const s = sheets[sheets.length - 1];
      if (s.mockId) await keysFor(s.mockId).catch(() => {});
      redraw(s);
    }
    $("#scProg", root).textContent = list.length ? `Done: ${list.length} photo${list.length === 1 ? "" : "s"} read.` : "No photos found in that selection.";
  }

  async function save(s) {
    const takenAt = date ? new Date(date + "T12:00:00").toISOString() : null;
    await api.recordPaper(s.mockId, s.userId, s.answers.map(a => a || null), takenAt);
    s.saved = true;
    atts.push({ mock_id: s.mockId, user_id: s.userId, paper: true });
  }

  const sOf = el => sheets.find(x => x.id === +el.closest(".sc-card").dataset.id);
  root.addEventListener("change", async e => {
    const t = e.target;
    if (t.id === "scDate") { date = t.value; return; }
    if (t.id === "scFiles") { await addFiles(t.files); t.value = ""; return; }
    if (t.matches("[data-mock]")) {
      const s = sOf(t); s.mockId = t.value || null;
      if (s.mockId) {
        if (!s.img) { toast("This photo has to be added again to read it for another mock.", "warn"); return; }
        await keysFor(s.mockId).catch(() => {});
        applyMarks(s, readBubbles(s.img, s.H, qsOf(s.mockId)));
        s.img = null;
      }
      checkStudent(s); redraw(s);
    }
    if (t.matches("[data-user]")) { const s = sOf(t); s.userId = t.value || null; checkStudent(s); sheets.forEach(redraw); }
  });
  root.addEventListener("click", async e => {
    const t = e.target;
    if (t.id === "scSaveAll") {
      t.disabled = true; let ok = 0;
      for (const s of sheets.filter(ready)) { try { await save(s); ok++; } catch (err) { toast(`${s.name}: ${err.message}`, "error"); } redraw(s); }
      toast(`Saved ${ok} sheet${ok === 1 ? "" : "s"}`, "good"); summary(); return;
    }
    const cardEl = t.closest(".sc-card"); if (!cardEl) return;
    const s = sOf(cardEl);
    if (t.closest("[data-drop]")) { sheets.splice(sheets.indexOf(s), 1); cardEl.remove(); summary(); return; }
    if (t.closest("[data-thumb]")) { const th = $(".sc-thumb", cardEl); if (!th.childElementCount) { s.thumb.style.width = "100%"; s.thumb.style.maxWidth = "640px"; th.append(s.thumb); } th.hidden = !th.hidden; return; }
    if (t.closest("[data-change]")) { s.named = false; redraw(s); return; }
    if (t.closest("[data-reset]")) { s.clicks = []; redraw(s); return; }
    if (t.closest("[data-save]")) {
      try { await save(s); toast("Saved", "good"); } catch (err) { toast(err.message, "error"); }
      redraw(s); return;
    }
    const cell = t.closest("[data-cell]");
    if (cell) {
      const i = +cell.dataset.cell, fix = $(".sc-fix", cardEl);
      const ex = $(`.sc-fixrow[data-i="${i}"]`, fix);
      if (ex) { ex.remove(); return; }
      const f = s.flags.find(x => x.i === i);
      fix.prepend(fixRow(s, i, f && !f.done ? f.why : "", f && f.crop));
      return;
    }
    const pick = t.closest("[data-pick]");
    if (pick) {
      const i = +pick.closest(".sc-fixrow").dataset.i;
      s.answers[i] = pick.dataset.pick;
      s.flags.filter(f => f.i === i).forEach(f => (f.done = true));
      redraw(s); return;
    }
    const man = t.closest(".sc-manual");
    if (man && s.manual) {
      const r = man.querySelector("canvas").getBoundingClientRect();
      const x = (e.clientX - r.left) / s.preview.k, y = (e.clientY - r.top) / s.preview.k;
      (s.clicks = s.clicks || []).push([x, y]);
      if (s.clicks.length === 4) {
        const res = processPhoto(s.img, qsOf, orderClicks(s.clicks));
        s.clicks = [];
        if (!res.ok) { s.error = "Still couldn't line the sheet up. Retake the photo flat, with all 4 squares in view."; redraw(s); return; }
        s.error = null; s.manual = false; s.preview = null; s.H = res.H;
        if (res.info && mById[res.info.mockId]) {
          s.mockId = res.info.mockId; s.fromQr = true;
          if (res.info.userId && pBy[res.info.userId]) { s.userId = res.info.userId; s.named = true; }
          await keysFor(s.mockId).catch(() => {});
          applyMarks(s, res.marks);
        } else s.note = "Couldn't read the sheet's code. Choose the mock and the student.";
        checkStudent(s); finishImage(s);
      }
      redraw(s);
    }
  });
  const drop = $("#scDrop", root);
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("is-over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
  drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("is-over"); addFiles(e.dataTransfer.files); });
}

function orderClicks(p) {
  const cx = p.reduce((s, q) => s + q[0], 0) / 4, cy = p.reduce((s, q) => s + q[1], 0) / 4;
  const s = [...p].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0; s.forEach((q, i) => { if (q[0] + q[1] < s[k][0] + s[k][1]) k = i; });
  return [...s.slice(k), ...s.slice(0, k)];
}
