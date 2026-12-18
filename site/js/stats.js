import { api } from "./api.js";
import { deriveItems, summarize, groupBy, insights, byThirds, mockTrend } from "./analytics.js";
import { lineChart, accBar, ratioPill, timeBars } from "./charts.js";
import { $, esc, fmtDur, fmtDate, pct, fmtPct, h } from "./util.js";

export async function loadQuestionMeta(ids) {
  const qs = await api.questions([...new Set(ids)]);
  return Object.fromEntries(qs.map(q => [q.id, q]));
}

export function typeTable(ds, keyFn, labelFn, { showChanges = true } = {}) {
  const rows = [...groupBy(ds, keyFn)].map(([k, g]) => ({ k, ...summarize(g) })).sort((a, b) => (a.acc ?? 0) - (b.acc ?? 0));
  if (!rows.length) return `<p class="muted">No data yet.</p>`;
  return `<table class="tbl"><thead><tr><th>Type</th><th>Qs</th><th>Correct</th><th>Avg time</th><th>vs target</th><th title="Wrong after very little time">Rushed</th><th title="More than 2× target">Stuck</th>${showChanges ? "<th>W→R / R→W</th>" : ""}</tr></thead><tbody>
    ${rows.map(r => `<tr><td>${labelFn(r.k)}</td><td>${r.n}</td><td>${accBar(r.acc)}</td><td>${fmtDur(r.avgMs)}</td><td>${ratioPill(r.avgRatio)}</td>
      <td>${r.rushed ? `${r.rushed} <span class="muted">(${pct(r.rushed, r.n)}%)</span>` : ""}</td><td>${r.stuck ? `${r.stuck} <span class="muted">(${pct(r.stuck, r.n)}%)</span>` : ""}</td>
      ${showChanges ? `<td>${r.wr || r.rw ? `${r.wr} / ${r.rw}` : ""}</td>` : ""}</tr>`).join("")}</tbody></table>`;
}

export async function showStats(root, userId, ctx) {
  root.innerHTML = `<div class="loading">Loading…</div>`;
  const L = ctx.labels;
  let who = ctx.me;
  if (userId !== ctx.me.id) who = (await api.profiles()).find(p => p.id === userId) || { display_name: "Student" };
  const subj = ctx.subject;
  const own = userId === ctx.me.id;
  const data = await api.statsData(userId);
  const inSubj = data.attempts.filter(a => (a.subject || "ct") === subj);
  const hiddenAtts = own ? inSubj.filter(a => a.self_hidden) : [];
  const attempts = own ? inSubj.filter(a => !a.self_hidden) : inSubj;
  const aIds = new Set(attempts.map(a => a.id));
  const items = data.items.filter(i => aIds.has(i.attempt_id) && !(own && i.self_hidden));
  const hiddenQs = own ? data.items.filter(i => aIds.has(i.attempt_id) && i.self_hidden).length : 0;
  const qmeta = await loadQuestionMeta(items.map(i => i.question_id));
  const all = deriveItems(attempts, items, qmeta);
  let mode = "all", days = 0;

  function render() {
    const since = days ? Date.now() - days * 86400000 : 0;
    const ds = all.filter(d => (mode === "all" || d.mode === mode) && Date.parse(d.attempt.started_at) >= since);
    const atts = attempts.filter(a => (mode === "all" || a.mode === mode) && Date.parse(a.started_at) >= since);
    const s = summarize(ds);
    const trend = mockTrend(atts, ds);
    const cats = { P: "Problem Solving", R: "Critical Thinking", ...L };
    const lbl = k => `${esc(L[k] || k)}`;
    const subLbl = k => { const c = ds.find(d => d.subcategory === k)?.category; return `<span class="cat cat-${esc(c)}">${esc(c)}</span> ${lbl(k)}`; };
    const hasSkills = ds.some(d => d.skills.length);
    const th = byThirds(ds);

    const tKey = `nuetoqy-target-${userId}-${subj}`;
    let target = null;
    try { target = +localStorage.getItem(tKey) || null; } catch (_) {}
    const over = overview(trend, ds, L, own ? target : null, own);
    $("#statsBody", root).innerHTML = !ds.length ? `<div class="card empty"><p>No finished ${subj === "math" ? "Math " : ""}questions yet${mode !== "all" || days ? " for this filter" : ""}.</p><p><a class="btn btn-primary" href="#/practice">Start practising</a></p></div>` : `${over}
      <h2 class="st-h">Details</h2>
      <div class="tiles">
        <div class="tile"><b>${s.n}</b><span>questions done</span></div>
        <div class="tile"><b>${fmtPct(s.acc)}</b><span>correct</span></div>
        <div class="tile"><b>${s.avgRatio ? s.avgRatio.toFixed(2) + "×" : "–"}</b><span>average time vs target</span></div>
        <div class="tile"><b>${trend.length}</b><span>mocks taken</span></div>
        <div class="tile"><b>${fmtPct(pct(s.rushed, s.n))}</b><span>rushed</span></div>
        <div class="tile"><b>${fmtPct(pct(s.stuck, s.n))}</b><span>stuck</span></div>
        <div class="tile"><b>${fmtDur(s.wastedMs, { sec: false })}</b><span>spent on questions answered wrong</span></div>
      </div>
      <section class="card"><h2>Key findings</h2><ul class="insights">${insights(ds, L).map(i => `<li class="ins-${i.kind}">${esc(i.text)}</li>`).join("")}</ul></section>
      ${trend.length ? `<section class="card"><h2>Mock scores over time</h2>
        <div class="chart-wrap">${lineChart(trend.map((t, i) => ({ v: t.scorePct ?? 0, x: fmtDate(t.date, false), title: t.attempt.title })))}</div>
        <table class="tbl"><thead><tr><th>Date</th><th>Mock</th><th>Score</th><th>Time used</th><th>Blanks</th><th>Rushed</th><th>Stuck</th><th></th></tr></thead><tbody>
        ${trend.slice().reverse().map(t => `<tr><td>${fmtDate(t.date)}</td><td>${esc(t.attempt.title)}</td><td><b>${t.attempt.score}/${t.attempt.total}</b> <span class="muted">${fmtPct(t.scorePct)}</span></td>
          <td>${t.attempt.paper ? '<span class="pill">paper</span>' : `${fmtDur(t.usedMs)}${t.attempt.time_limit_sec ? ` / ${fmtDur(t.attempt.time_limit_sec * 1000)}` : ""}${t.attempt.auto_submitted ? ' <span class="pill pill-warn">timed out</span>' : ""}`}</td>
          <td>${t.blanks || ""}</td><td>${t.rushed || ""}</td><td>${t.stuck || ""}</td><td><a href="#/attempt/${t.attempt.id}">Review →</a></td></tr>`).join("")}</tbody></table></section>` : ""}
      <section class="card"><h2>By section</h2>${typeTable(ds, d => d.category, k => `<span class="cat cat-${esc(k)}">${esc(k)}</span> ${esc(cats[k] || k)}`)}</section>
      <section class="card"><h2>By question type</h2><p class="muted small">Sorted weakest first. “vs target” compares your time with the time you can afford per question.</p>${typeTable(ds, d => d.subcategory, subLbl)}</section>
      ${hasSkills ? `<section class="card"><h2>By skill</h2>${typeTable(ds.filter(d => d.skills.length), d => d.skills, lbl, { showChanges: false })}</section>` : ""}
      ${th.some(t => t.n) ? `<section class="card"><h2>Stamina: position in the mock</h2><p class="muted small">If accuracy falls or blanks rise in the last third, time management — not knowledge — is costing marks.</p>
        <table class="tbl"><thead><tr><th>Part of the paper</th><th>Qs</th><th>Correct</th><th>Avg time</th><th>Blank</th><th>Rushed</th></tr></thead><tbody>
        ${th.map(t => `<tr><td>${t.label}</td><td>${t.n}</td><td>${accBar(t.acc)}</td><td>${fmtDur(t.avgMs)}</td><td>${t.blanks || ""}</td><td>${t.rushed || ""}</td></tr>`).join("")}</tbody></table></section>` : ""}
      ${hiddenAtts.length || hiddenQs ? `<p class="note">Left out by you: ${[hiddenAtts.length ? `${hiddenAtts.length} attempt${hiddenAtts.length === 1 ? "" : "s"}` : "", hiddenQs ? `${hiddenQs} question${hiddenQs === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")}. Open an attempt's review to count it again.</p>` : ""}
      <section class="card"><h2>All sessions</h2><table class="tbl"><thead><tr><th>Date</th><th>Type</th><th>Title</th><th>Score</th><th></th></tr></thead><tbody>
        ${atts.concat(hiddenAtts.filter(a => (mode === "all" || a.mode === mode) && Date.parse(a.started_at) >= since)).sort((x, y) => y.started_at.localeCompare(x.started_at)).map(a => `<tr class="${a.self_hidden ? "is-excluded" : ""}"><td>${fmtDate(a.started_at)}</td><td>${a.paper ? "mock (paper)" : a.mode}</td><td>${esc(a.title)}${a.self_hidden ? ' <span class="pill">left out</span>' : ""}</td><td>${a.score ?? "–"}/${a.total}</td><td><a href="#/attempt/${a.id}">Review →</a></td></tr>`).join("")}
      </tbody></table></section>`;
  }

  root.innerHTML = `<div class="page">
    <p class="crumbs"><a href="#/">Home</a>${userId !== ctx.me.id ? ` › <a href="${ctx.me.role === "admin" ? "#/admin/classes" : "#/teach/classes"}">Classes</a>${who.group_code ? ` › <a href="${ctx.me.role === "admin" ? "#/admin" : "#/teach"}/class/${encodeURIComponent(who.group_code)}">${esc(who.group_code)}</a>` : ""}` : ""} › Statistics</p>
    <div class="page-head"><h1>${userId === ctx.me.id ? "My statistics" : esc(who.display_name || who.username)} <span class="pill subj-pill">${esc(ctx.subjectName(subj))}</span></h1>
      <div class="filters">
        <select id="fMode" aria-label="Mode"><option value="all">Mocks + practice</option><option value="mock">Mocks only</option><option value="practice">Practice only</option></select>
        <select id="fDays" aria-label="Period"><option value="0">All time</option><option value="30">Last 30 days</option><option value="7">Last 7 days</option></select>
      </div></div>
    <div id="statsBody"></div></div>`;
  root.addEventListener("submit", e => {
    if (e.target.id !== "tgtForm") return;
    e.preventDefault();
    const v = Math.round(+e.target.t.value);
    try { if (v >= 1 && v <= 100) localStorage.setItem(`nuetoqy-target-${userId}-${subj}`, String(v)); else localStorage.removeItem(`nuetoqy-target-${userId}-${subj}`); } catch (_) {}
    render();
  });
  $("#fMode", root).onchange = e => { mode = e.target.value; render(); };
  $("#fDays", root).onchange = e => { days = +e.target.value; render(); };
  render();
}

const shortT = t => { const m = String(t || "").match(/^(.*?)(\d+)\s*(?:\(.*\))?\s*$/); return m ? (/run/i.test(m[1]) ? "Run " : /mini/i.test(m[1]) ? "Mini " : "Mock ") + m[2] : ""; };

function flight(trend, target) {
  const pts = trend.filter(t => t.scorePct != null).slice(-12);
  if (!pts.length) return "";
  const W = 440, H = 180, padL = 16, padR = 34, padT = 18, padB = 26;
  const vals = pts.map(t => t.scorePct).concat(target ? [target] : []);
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 8) / 10) * 10), hi = Math.min(100, Math.ceil((Math.max(...vals) + 6) / 10) * 10);
  const x = i => pts.length === 1 ? W / 2 : padL + (i / (pts.length - 1)) * (W - padL - padR);
  const y = v => padT + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - padT - padB);
  let g = "";
  if (target) {
    g += `<line x1="0" x2="${W}" y1="${y(target)}" y2="${y(target)}" stroke="var(--signal)" stroke-width="2" stroke-dasharray="5 5"/>`;
    g += `<circle cx="${W - 14}" cy="${y(target)}" r="9" fill="var(--surface)" stroke="var(--signal)" stroke-width="2"/><circle cx="${W - 14}" cy="${y(target)}" r="3" fill="var(--signal)"/>`;
  }
  g += `<polyline points="${pts.map((t, i) => `${x(i)},${y(t.scorePct)}`).join(" ")}" fill="none" stroke="var(--ink)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
  const L = pts.length - 1, lx = x(L), ly = y(pts[L].scorePct);
  if (L > 0) {
    const a = Math.atan2(ly - y(pts[L - 1].scorePct), lx - x(L - 1)), k = 10;
    const p1 = [lx - k * Math.cos(a - .5), ly - k * Math.sin(a - .5)], p2 = [lx - k * Math.cos(a + .5), ly - k * Math.sin(a + .5)];
    g += `<polyline points="${p1.join(",")} ${lx},${ly} ${p2.join(",")}" fill="none" stroke="var(--ink)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
    if (target && pts[L].scorePct < target) g += `<line x1="${lx}" y1="${ly}" x2="${W - 14}" y2="${y(target)}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="2 5" opacity=".5"/>`;
  }
  pts.forEach((t, i) => {
    g += `<circle cx="${x(i)}" cy="${y(t.scorePct)}" r="4" fill="var(--surface)" stroke="var(--ink)" stroke-width="2"><title>${esc(t.attempt.title)}: ${t.scorePct}%</title></circle>`;
    if (i === 0 || i === L) g += `<text x="${x(i)}" y="${Math.min(H - 6, y(t.scorePct) + 20)}" text-anchor="${i === 0 && L > 0 ? "start" : "middle"}" class="ax">${esc(shortT(t.attempt.title))} ${t.scorePct}%</text>`;
  });
  return `<svg class="fl-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Mock scores from ${pts[0].scorePct}% to ${pts[L].scorePct}%${target ? `, target ${target}%` : ""}">${g}</svg>`;
}

function aim(ds, L) {
  const rows = [...groupBy(ds, d => d.subcategory)].map(([k, g]) => ({ k, ...summarize(g) })).filter(r => r.n >= 3 && r.k && r.k !== "?")
    .sort((a, b) => b.n - a.n).slice(0, 6).sort((a, b) => b.acc - a.acc);
  if (rows.length < 2) return "";
  const R = 72, C = 78;
  let g = `<circle cx="${C}" cy="${C}" r="${R}" fill="var(--bg)" stroke="var(--line)"/>` + [54, 36].map(r => `<circle cx="${C}" cy="${C}" r="${r}" fill="none" stroke="var(--line)"/>`).join("") + `<circle cx="${C}" cy="${C}" r="18" fill="var(--accent-2)" stroke="var(--line)"/>`;
  rows.forEach((r, i) => {
    const d = (1 - (r.acc ?? 0) / 100) * (R - 8) + 4, t = (-90 + i * (360 / rows.length) + 25) * Math.PI / 180;
    const cx = C + d * Math.cos(t), cy = C + d * Math.sin(t), col = (r.acc ?? 0) < 50 ? "var(--wrong)" : "var(--ink)";
    g += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="9" fill="${col}"><title>${esc(L[r.k] || r.k)}: ${r.acc}%</title></circle><text x="${cx.toFixed(1)}" y="${(cy + 3.5).toFixed(1)}" text-anchor="middle" class="aim-i">${i + 1}</text>`;
  });
  return `<section class="card st-aim"><svg viewBox="0 0 156 156" class="aim-svg" role="img" aria-label="Accuracy by question type; closer to the centre is better">${g}</svg>
    <div class="aim-list"><span class="st-cap">Aim by question type</span>${rows.map((r, i) => `<span class="aim-row"><b>${i + 1}</b><span class="aim-n">${esc(L[r.k] || r.k)}</span><b class="${(r.acc ?? 0) < 50 ? "c-bad" : ""}">${r.acc}%</b></span>`).join("")}
    <span class="muted small">Closer to the centre = more accurate.</span></div></section>`;
}

function overview(trend, ds, L, target, own) {
  const ts = trend.filter(t => t.scorePct != null);
  const first = ts[0], last = ts[ts.length - 1];
  let head = "", sub = "";
  if (last) {
    const gain = last.scorePct - first.scorePct, sgn = v => (v > 0 ? "+" : "") + v;
    if (target && last.scorePct >= target) { head = `${last.scorePct}%`; sub = `target ${target}% reached`; }
    else if (target && ts.length > 1 && (last.scorePct - first.scorePct) / Math.max(1, target - first.scorePct) >= .5) { head = `${target - last.scorePct}`; sub = `points to go · ${sgn(gain)} since ${esc(shortT(first.attempt.title) || "first mock")}`; }
    else if (ts.length > 1) { head = sgn(gain); sub = `since ${esc(shortT(first.attempt.title) || "your first mock")}${target ? ` · ${target - last.scorePct} to go` : ""}`; }
    else { head = `${last.scorePct}%`; sub = "your first mock"; }
  }
  const timed = ts.filter(t => t.usedMs && t.attempt.total);
  const pace = timed.length ? timed[timed.length - 1].usedMs / timed[timed.length - 1].attempt.total : null;
  const pace0 = timed.length > 1 ? timed[0].usedMs / timed[0].attempt.total : null;
  const dp = pace0 != null ? Math.round((pace0 - pace) / 1000) : null;
  const flightCard = last ? `<section class="card st-flight">
      <div class="card-head"><span class="st-cap">Flight to target</span>${target ? `<span class="muted small">target ${target}%</span>` : ""}</div>
      <div class="st-head"><b>${head}</b><span>${sub}</span></div>
      ${flight(trend, target)}
      ${own ? `<form id="tgtForm" class="tgt-form"><label class="small">${target ? "Change target" : "Set your target score"} <input name="t" type="number" min="1" max="100" value="${target || ""}" placeholder="e.g. 75" inputmode="numeric">%</label><button class="btn btn-sm">Save</button></form>` : ""}
    </section>` : "";
  const paceCard = pace ? `<section class="card st-pace"><div><span class="st-cap">Pace in your last mock</span><b>${fmtDur(pace)} per question</b></div>
      ${dp ? `<span class="${dp > 0 ? "c-good" : "c-bad"}"><b>${Math.abs(dp)} s ${dp > 0 ? "faster" : "slower"}</b> than ${esc(shortT(timed[0].attempt.title) || "your first mock")}</span>` : ""}</section>` : "";
  const a = aim(ds, L);
  if (!flightCard && !a && !paceCard) return "";
  return `<div class="st-over">${flightCard}<div class="st-side">${a}${paceCard}</div></div>`;
}
