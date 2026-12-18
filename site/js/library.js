import { api } from "./api.js";
import { deriveItems, summarize, groupBy } from "./analytics.js";
import { loadQuestionMeta } from "./stats.js";
import { $, esc, fmtDur, fmtDate, pct, toast, modal } from "./util.js";
import { CONFIG } from "./config.js";

const PLAN = { 1: ["ps-runs", "mocks"], 2: ["mocks", "ps-runs"], 3: ["mocks", "ps-runs"] };

export const myTier = ctx => (ctx.tiers || []).find(t => t.code === ctx.me.tier) || null;
export function upgradeUrl(ctx) {
  const who = ctx.me.email || ctx.me.username;
  return `https://t.me/${encodeURIComponent(CONFIG.TELEGRAM || "burkitoff")}?text=${encodeURIComponent(`Hi! I'd like full access to NUET Oqy. My account: ${who}`)}`;
}
export async function upgradeDialog(ctx) {
  const counts = (ctx.libCounts || []).filter(Boolean).join(" and ");
  await modal({ title: "Get full access", body: `<p>Full access opens ${counts ? "all " + esc(counts) : "every mock and every problem-solving run"}, plus all practice, with results and timing analysis for each.</p>
    <p>Write to us on Telegram and we'll open everything on your account.</p>
    <p><a class="btn btn-primary" href="${esc(upgradeUrl(ctx))}" target="_blank" rel="noopener">Write on Telegram</a></p>`,
    buttons: [{ label: "Close", value: true }] });
}

const subjOf = x => (x && x.subject) || "ct";

export async function loadLibrary(subject = "ct") {
  const [allSeries, mocks, status, attempts] = await Promise.all([api.series(), api.mocks(), api.myMockStatus(), api.myAttempts()]);
  const mById = Object.fromEntries(mocks.map(m => [m.id, m]));
  const allRows = status.filter(s => mById[s.mock_id]).map(s => ({ ...s, mock: mById[s.mock_id] }));
  const rows = allRows.filter(r => subjOf(r.mock) === subject);
  const series = allSeries.filter(s => subjOf(s) === subject);
  const otherAssigned = allRows.filter(r => subjOf(r.mock) !== subject && r.assignment_id && !r.closed_at && ["available", "in_progress", "upcoming"].includes(r.state));
  const lastAttempt = id => attempts.find(a => a.mock_id === id && a.status === "submitted");
  const openAttempt = id => attempts.find(a => a.mock_id === id && a.status === "in_progress");
  return { subject, series, rows, attempts, lastAttempt, openAttempt, otherAssigned };
}

export function relTime(iso) {
  const ms = Date.parse(iso) - Date.now(), abs = Math.abs(ms);
  const t = abs < 3600000 ? `${Math.max(1, Math.round(abs / 60000))} min` : abs < 172800000 ? `${Math.round(abs / 3600000)} h` : `${Math.round(abs / 86400000)} days`;
  return ms >= 0 ? `in ${t}` : `${t} ago`;
}

export function dueLine(r) {
  if (r.state === "upcoming") return `opens ${fmtDate(r.opens_at)} (${relTime(r.opens_at)})`;
  if (r.deadline_at && !r.closed_at) return `due ${fmtDate(r.deadline_at)} (${relTime(r.deadline_at)})`;
  return "";
}

export async function startMockFlow(r, ctx) {
  const m = r.mock, mins = fmtDur(r.time_limit_sec * 1000, { sec: false });
  const ok = await modal({ title: `Start “${m.title}”?`, body: `<p>${m.question_ids.length} questions, <b>${mins}</b>${r.extra_time_sec > 0 ? ` <span class="muted small">(includes ${fmtDur(r.extra_time_sec * 1000, { sec: false })} extra time)</span>` : ""}.</p>
    ${r.assignment_id && r.state === "available" && !r.released ? `<p class="muted small">Answers are shown after everyone assigned has finished${r.deadline_at ? " or the deadline passes" : ""}.</p>` : ""}
    <p>The timer starts now and keeps running even if you close the page. Find a quiet place and make sure you have time to finish.</p>
    <p class="muted small">Tip: you can hide the timer by clicking it; you'll still get warnings at 10, 5 and 1 minutes.</p>`,
    buttons: [{ label: "Not now", value: false }, { label: "Start the test", value: true, kind: "primary" }] });
  if (!ok) return;
  try { ctx.go(`#/run/${await api.startMock(m.id)}`); } catch (err) { toast(err.message, "error"); }
}

export const LEVELS = { 1: "Entry", 2: "Medium", 3: "Hard" };
export const levelMark = m => m && LEVELS[m.level] ? `<span class="lv lv-${m.level}" role="img" aria-label="${LEVELS[m.level]} level">${"<i></i>".repeat(m.level)}</span>` : "";
const levelTitle = m => m && LEVELS[m.level] ? ` — ${LEVELS[m.level]} level` : "";

const LOCK = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor"/><path d="M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;

function tile(r, lib) {
  const m = r.mock, last = lib.lastAttempt(m.id), open = lib.openAttempt(m.id);
  const label = m.title + levelTitle(m);
  const n = `<span class="lt-n" aria-hidden="true">${r.seq ?? "•"}</span><span class="lt-t">${esc(m.title)}</span>${levelMark(m)}`;
  if (r.state === "in_progress" && open) return `<a id="mk-${m.id}" class="lt lt-go" href="#/run/${open.id}" title="${esc(label)}">${n}<span class="lt-s">Continue</span></a>`;
  if (r.state === "available") return `<button id="mk-${m.id}" class="lt lt-go${r.assignment_id && !r.closed_at ? " lt-asg" : ""}" data-start="${m.id}" title="${esc(label)}${r.assignment_id && !r.closed_at ? " — assigned to you" : ""}">${n}<span class="lt-s">${last ? "Retake" : "Start"}</span></button>`;
  if (r.state === "done" && last) return `<a id="mk-${m.id}" class="lt lt-done" href="#/attempt/${last.id}" title="${esc(label)}">${n}<span class="lt-s">${last.score ?? 0}/${last.total}</span></a>`;
  if (r.state === "done") return `<span id="mk-${m.id}" class="lt lt-done" title="${esc(label)}${r.skipped ? " — done on paper" : ""}">${n}<span class="lt-s">${r.skipped ? "paper" : "done"}</span></span>`;
  if (r.state === "upcoming") return `<span id="mk-${m.id}" class="lt lt-wait" title="${esc(label)}">${n}<span class="lt-s">${esc(fmtDate(r.opens_at, false))}</span></span>`;
  if (r.state === "missed") return `<span id="mk-${m.id}" class="lt lt-lock" title="${esc(label)} — the deadline passed">${n}<span class="lt-s">missed</span></span>`;
  if (r.state === "locked_tier") return `<button id="mk-${m.id}" class="lt lt-plan" data-upgrade title="${esc(label)} — not in your plan">${n}<span class="lt-s">${LOCK}</span></button>`;
  return `<span id="mk-${m.id}" class="lt lt-lock" title="${esc(label)} — finish the previous one first">${n}<span class="lt-s">${LOCK}</span></span>`;
}

export function assignedRows(lib) {
  return lib.rows.filter(r => r.assignment_id && !r.closed_at && ["available", "in_progress", "upcoming"].includes(r.state))
    .sort((a, b) => (a.deadline_at || "9").localeCompare(b.deadline_at || "9"));
}

function assignedCard(lib, skipId) {
  const rows = assignedRows(lib).filter(r => r.mock.id !== skipId);
  if (!rows.length) return "";
  return `<section class="card assigned"><h2>Assigned to you</h2>${rows.map(r => {
    const open = lib.openAttempt(r.mock.id);
    const soon = r.deadline_at && Date.parse(r.deadline_at) - Date.now() < 86400000;
    return `<div class="row-item"><div><b>${esc(r.mock.title)}</b> ${soon ? '<span class="pill pill-warn">due soon</span>' : ""}
      <div class="muted small">${r.mock.question_ids.length} questions · ${fmtDur(r.time_limit_sec * 1000, { sec: false })}${dueLine(r) ? " · " + esc(dueLine(r)) : ""}</div></div>
      ${r.state === "in_progress" && open ? `<a class="btn btn-primary" href="#/run/${open.id}">Continue</a>` : r.state === "available" ? `<button class="btn btn-primary" data-start="${r.mock.id}">Start</button>` : `<span class="muted small">not open yet</span>`}</div>`;
  }).join("")}</section>`;
}

export function otherSubjectNote(lib, ctx) {
  const rs = lib.otherAssigned || [];
  if (!rs.length) return "";
  const other = subjOf(rs[0].mock);
  const name = ctx.subjectName(other);
  return `<section class="card other-subj"><div class="row-item"><div><b>${rs.length} ${esc(name)} mock${rs.length === 1 ? " is" : "s are"} assigned to you</b>
    <div class="muted small">${rs.map(r => esc(r.mock.title)).join(", ")}</div></div><button class="btn" data-switch="${other}">Go to ${esc(name)}</button></div></section>`;
}

export function seriesProgress(lib) {
  return lib.series.map(s => {
    const rs = lib.rows.filter(r => r.series_id === s.id);
    return { s, rs, done: rs.filter(r => r.state === "done").length, inPlan: rs.filter(r => r.state !== "locked_tier").length };
  }).filter(x => x.rs.length);
}

export function planBanner(lib, ctx) {
  const t = myTier(ctx), prog = seriesProgress(lib);
  ctx.libCounts = prog.map(x => (x.s.id === "ps-runs" ? `${x.rs.length} problem-solving runs` : x.s.kind === "mock" ? `${x.rs.length} ${lib.subject === "math" ? "Math " : ""}mocks` : ""));
  const name = esc((ctx.me.display_name || ctx.me.username || "").split(" ")[0]);
  const count = (x, one, many) => `${x.rs.length} ${x.rs.length === 1 ? one : many}`;
  const what = prog.map(x => x.s.id === "ps-runs" ? count(x, "problem-solving run", "problem-solving runs") : x.s.kind === "mock" ? count(x, lib.subject === "math" ? "Math mock" : "mock", lib.subject === "math" ? "Math mocks" : "mocks") : `${x.rs.length} × ${esc(x.s.title)}`);
  const list = what.length > 1 ? what.slice(0, -1).join(", ") + " and " + what[what.length - 1] : what[0] || "every mock";
  if (t && t.unlimited) return `<section class="card plan-banner is-full"><div class="pb-mark" aria-hidden="true">✓</div><div>
    <h2>${esc(t.label)}</h2><p>Welcome${name ? ", " + name : ""}! You have full access: all ${list}, plus all practice. Mocks open one at a time, in order${ctx.me.group_code ? "; your teacher may also assign some with a deadline" : ""}.</p></div></section>`;
  const inc = prog.map(x => `${x.inPlan} of ${x.rs.length} ${x.s.id === "ps-runs" ? "runs" : x.s.kind === "mock" ? (lib.subject === "math" ? "Math mocks" : "mocks") : esc(x.s.title)}`).join(" · ");
  return `<section class="card plan-banner"><div><h2>${t ? esc(t.label) : "No plan yet"}</h2>
    <p>${t ? esc(t.description) : "Your account doesn't include library mocks yet."}${inc ? ` <span class="muted small">(${inc})</span>` : ""}</p></div>
    <button class="btn btn-primary" data-upgrade>Get full access</button></section>`;
}


const RAIL = { in_progress: "go", available: "go", done: "done", upcoming: "wait", missed: "lock", locked_tier: "plan" };
function rail(rs, nextId) {
  if (rs.length < 2) return "";
  return `<div class="rail" role="group" aria-label="Jump to a mock">${rs.map(r => {
    const st = RAIL[r.state] || "lock";
    return `<button type="button" class="rail-n rail-${st}${r.mock.id === nextId ? " rail-next" : ""}" data-jump="${r.mock.id}" aria-label="${esc(r.mock.title)}: ${esc(r.state.replace("_", " "))}">${r.seq ?? "•"}</button>`;
  }).join("")}</div>`;
}

export function nextUp(lib, ctx) {
  const open = lib.rows.find(r => r.state === "in_progress" && lib.openAttempt(r.mock.id));
  const asg = assignedRows(lib).find(r => r.state === "available");
  const rec = recommendMock(lib, ctx.me.skill_level);
  return open || asg || (rec && rec.r) || null;
}

function heroCard(r, lib) {
  if (!r) return "";
  const m = r.mock, open = r.state === "in_progress" ? lib.openAttempt(m.id) : null;
  const why = open ? "Unfinished" : r.assignment_id && !r.closed_at ? "Set by your teacher" : "Next up";
  return `<section class="mk-hero">
    <span class="mk-big" aria-hidden="true">${r.seq ?? ""}</span>
    <div class="mk-txt"><span class="mk-cap">${why}</span><b>${esc(m.title)}</b> ${levelMark(m)}
      <span class="mk-meta">${m.question_ids.length} questions · ${fmtDur(r.time_limit_sec * 1000, { sec: false })}${dueLine(r) ? " · " + esc(dueLine(r)) : ""}</span></div>
    ${open ? `<a class="btn mk-go" href="#/run/${open.id}">Continue</a>` : `<button class="btn mk-go" data-start="${m.id}">Start</button>`}
  </section>`;
}

export async function showMocksPage(root, ctx) {
  root.innerHTML = `<div class="loading">Loading…</div>`;
  const lib = await loadLibrary(ctx.subject);
  const other = lib.rows.filter(r => !r.series_id && !(r.assignment_id && !r.closed_at && ["available", "in_progress", "upcoming"].includes(r.state)));
  const nxt = ctx.me.role === "student" || ctx.me.role === "admin" ? nextUp(lib, ctx) : null;
  root.innerHTML = `<div class="page">
    <div class="page-head"><h1>${lib.subject === "math" ? "Math mocks" : "Mocks"} <span class="pill subj-pill">${esc(ctx.subjectName(lib.subject))}</span></h1></div>
    ${ctx.me.role === "student" && lib.rows.length ? planBanner(lib, ctx) : ""}
    ${heroCard(nxt, lib)}
    ${assignedCard(lib, nxt && nxt.mock.id)}${otherSubjectNote(lib, ctx)}
    ${seriesProgress(lib).map(({ s, rs, done, inPlan }) => `<section class="card lib-series">
      <div class="card-head"><h2>${esc(s.title)}</h2><span class="muted small">${done} of ${inPlan} done${inPlan < rs.length ? ` · ${rs.length - inPlan} more with full access` : ""}</span></div>
      ${s.description ? `<p class="muted small">${esc(s.description)}</p>` : ""}
      ${rail(rs, nxt && nxt.mock.id)}
      <div class="lib-grid">${rs.map(r => tile(r, lib)).join("")}</div></section>`).join("")}
    ${other.length ? `<section class="card"><h2>Other mocks</h2>${other.map(r => {
      const last = lib.lastAttempt(r.mock.id), open = lib.openAttempt(r.mock.id);
      return `<div class="row-item"><div><b>${esc(r.mock.title)}</b><div class="muted small">${r.mock.question_ids.length} questions · ${fmtDur(r.time_limit_sec * 1000, { sec: false })}${r.mock.description ? " · " + esc(r.mock.description) : ""}${r.used ? ` · taken ${r.used}×` : ""}</div></div>
        ${r.state === "in_progress" && open ? `<a class="btn" href="#/run/${open.id}">Continue</a>` : r.state === "available" ? `<button class="btn btn-primary" data-start="${r.mock.id}">Start</button>` : last ? `<a class="btn btn-ghost" href="#/attempt/${last.id}">${last.score ?? 0}/${last.total} · Review</a>` : `<span class="muted small">${r.state === "missed" ? "missed" : "done"}</span>`}</div>`;
    }).join("")}</section>` : ""}
    ${lib.rows.length ? `<p class="muted small lib-legend"><span class="lt-key lt-go"></span> open <span class="lt-key lt-done"></span> done (your score) <span class="lt-key lt-lock"></span> opens after the previous one ${lib.rows.some(r => r.state === "locked_tier") ? '<span class="lt-key lt-plan"></span> full access only' : ""}${lib.rows.some(r => r.mock.level) ? ' · level: <span class="lv lv-1"><i></i></span> Entry <span class="lv lv-2"><i></i><i></i></span> Medium <span class="lv lv-3"><i></i><i></i><i></i></span> Hard' : ""}</p>` : `<div class="card empty"><p class="muted">No ${lib.subject === "math" ? "Math " : ""}mocks yet.</p></div>`}
  </div>`;
  root.onclick = e => {
    const sw = e.target.closest("[data-switch]");
    if (sw) return ctx.setSubject(sw.dataset.switch);
    const j = e.target.closest("[data-jump]");
    if (j) {
      const t = document.getElementById("mk-" + j.dataset.jump);
      if (t) { t.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" }); t.classList.remove("lt-flash"); void t.offsetWidth; t.classList.add("lt-flash"); }
      return;
    }
    const b = e.target.closest("[data-start]");
    if (b) startMockFlow(lib.rows.find(r => r.mock.id === b.dataset.start), ctx);
    if (e.target.closest("[data-upgrade]")) upgradeDialog(ctx);
  };
}

async function weakestType(ctx) {
  const sd = await api.statsData(ctx.me.id);
  const attempts = sd.attempts.filter(a => !a.self_hidden);
  const keep = new Set(attempts.map(a => a.id));
  const items = sd.items.filter(i => keep.has(i.attempt_id) && !i.self_hidden);
  if (items.length < 10) return null;
  const qmeta = await loadQuestionMeta(items.map(i => i.question_id));
  const ds = deriveItems(attempts, items, qmeta).filter(d => d.category !== "?" && d.subject === ctx.subject);
  const rows = [...groupBy(ds, d => d.subcategory)].map(([k, g]) => ({ k, cat: g[0].category, ...summarize(g) }))
    .filter(r => r.n >= 5 && r.acc < 75).sort((a, b) => a.acc - b.acc);
  return rows[0] || null;
}

export function recommendMock(lib, level) {
  const assigned = new Set(assignedRows(lib).map(r => r.mock.id));
  const order = PLAN[level] || PLAN[3];
  const ids = [...order, ...lib.series.map(s => s.id).filter(id => !order.includes(id))];
  for (const id of ids) {
    const r = lib.rows.filter(x => x.series_id === id && x.state === "available" && !assigned.has(x.mock.id)).sort((a, b) => a.seq - b.seq)[0];
    if (r) return { r, why: () => `Next in ${esc(lib.series.find(s => s.id === id)?.title || "the library")}.` };
  }
  return null;
}

export async function nextStepCard(el, lib, ctx) {
  const rec = recommendMock(lib, ctx.me.skill_level);
  const lvl = ctx.levels.find(l => l.level === ctx.me.skill_level);
  const parts = [];
  if (rec) parts.push(`<div class="row-item"><div><b>${esc(rec.r.mock.title)}</b><div class="muted small">${rec.why(rec.r)} ${rec.r.mock.question_ids.length} questions · ${fmtDur(rec.r.time_limit_sec * 1000, { sec: false })}</div></div>
    <button class="btn btn-primary" data-start="${rec.r.mock.id}">Start</button></div>`);
  else if (lib.rows.some(r => r.state === "locked_tier")) parts.push(`<div class="row-item"><div><b>You've done everything in your plan</b><div class="muted small">Full access opens every mock and problem-solving run.</div></div>
    <button class="btn btn-primary" data-upgrade>Get full access</button></div>`);
  parts.push(`<div class="row-item" id="weakRow"><div><b>Practice</b><div class="muted small">Looking at your answers…</div></div></div>`);
  el.innerHTML = `<section class="card next-step"><div class="card-head"><h2>Next step</h2>${lvl ? `<span class="pill">${esc(lvl.label)}</span>` : ""}</div>${parts.join("")}</section>`;
  el.onclick = e => {
    const b = e.target.closest("[data-start]");
    if (b) return startMockFlow(lib.rows.find(r => r.mock.id === b.dataset.start), ctx);
    if (e.target.closest("[data-upgrade]")) return upgradeDialog(ctx);
    const p = e.target.closest("[data-weak]");
    if (p) {
      p.disabled = true;
      const o = JSON.parse(p.dataset.weak);
      api.startPractice({ count: 10, ...o, subject: ctx.subject }).then(id => ctx.go(`#/run/${id}`)).catch(err => {
        toast(/no questions/.test(err.message) ? "No more practice questions of this type yet — try a mock first." : err.message, "error"); p.disabled = false; });
    }
  };
  let w = null;
  try { w = await weakestType(ctx); } catch (_) {}
  const row = $("#weakRow", el); if (!row) return;
  if (w) {
    const label = ctx.labels[w.k] || w.k;
    const o = w.k.endsWith(":untagged") || w.k === "untagged" ? { category: w.cat } : { subcategory: w.k };
    row.innerHTML = `<div><b>Practise: ${esc(label)}</b><div class="muted small">Your weakest question type so far: ${w.acc}% correct over ${w.n} questions.</div></div>
      <button class="btn" data-weak='${esc(JSON.stringify(o))}'>10 questions</button>`;
  } else {
    row.innerHTML = `<div><b>Practice</b><div class="muted small">A short untimed set to keep your accuracy up.</div></div><button class="btn" data-weak='{}'>10 questions</button>`;
  }
}

export { assignedCard };
