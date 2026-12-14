import { api } from "./api.js";
import { renderQuestion, mediaPaths, richBlock } from "./render.js";
import { deriveItems, summarize, groupBy, timeline, insights, targetMs } from "./analytics.js";
import { timelineChart, timeBars, accBar, ratioPill } from "./charts.js";
import { $, $$, esc, fmtDur, fmtDate, pct, fmtPct, modal, toast } from "./util.js";
import { reportProblem } from "./runner.js";

const EV_TEXT = { in: "opened", out: "left", sel: "chose", clr: "cleared answer", x: "crossed out", ux: "un-crossed", flag: "flagged", unflag: "unflagged", hide: "switched away from the tab", show: "came back", idle: "no activity — clock paused", active: "active again" };

export function eventLog(events) {
  const rows = (events || []).filter(e => e.e !== "in" && e.e !== "out" || true).map(e =>
    `<li><span class="t">${fmtDur(e.t)}</span> ${esc(EV_TEXT[e.e] || e.e)}${e.v ? ` <b>${esc(e.v)}</b>` : ""}${e.src === "sheet" ? ' <span class="muted">(on answer sheet)</span>' : ""}</li>`);
  return `<ol class="evlog">${rows.join("")}</ol>`;
}

export async function showAttempt(root, id, ctx) {
  root.innerHTML = `<div class="loading">Loading…</div>`;
  const { attempt: a, items: rawItems } = await api.attempt(id);
  if (a.status === "in_progress") {
    const me = await api.me();
    if (a.user_id === me.id) { ctx.go(`#/run/${id}`); return; }
  }
  const qs = await api.questions(a.question_ids);
  const qById = Object.fromEntries(qs.map(q => [q.id, q]));
  const isAdmin = ctx.me.role === "admin";
  const isTeacher = ctx.me.role === "teacher" && a.user_id !== ctx.me.id;
  const staff = isAdmin || isTeacher;
  const own = a.user_id === ctx.me.id && a.status === "submitted";
  let unreleased = false, items = rawItems;
  if (isTeacher && ctx.me.teacher_level === "full" && rawItems.some(i => i.locked && !i.correct_answer)) {
    const keys = await api.answerKeys(a.question_ids);
    unreleased = true;
    items = rawItems.map(i => ({ ...i, correct_answer: i.correct_answer || (i.locked ? keys[i.question_id] : null) || null }));
  }
  const exBy = Object.fromEntries(items.map(i => [i.question_id, i]));
  const rows = deriveItems([{ ...a, excluded: false }], items.map(i => ({ ...i, excluded: false })), qById)
    .map(d => ({ ...d, isExcluded: !!exBy[d.question_id].excluded || a.excluded, selfHidden: !!exBy[d.question_id].self_hidden, note: exBy[d.question_id].admin_note, overridden: exBy[d.question_id].time_override_ms != null }))
    .sort((x, y) => x.position - y.position);
  const ds = rows.filter(d => !d.isExcluded);
  const s = summarize(ds);
  const tgt = targetMs(a);
  const used = ds.reduce((x, d) => x + d.time_ms, 0);
  const isMock = a.mode === "mock", paper = !!a.paper;
  const reveal = ds.some(d => d.correct_answer);
  const L = ctx.labels;
  let owner = "";
  if (staff && a.user_id !== ctx.me.id) {
    const p = (await api.profiles()).find(x => x.id === a.user_id);
    owner = p ? ` · <a href="#/stats/${p.id}">${esc(p.display_name || p.username)}</a>` : "";
  }

  const subs = [...groupBy(ds, d => d.subcategory)].map(([k, g]) => ({ k, cat: g[0].category, ...summarize(g) }))
    .sort((x, y) => x.cat.localeCompare(y.cat) || x.acc - y.acc);

  root.innerHTML = `
  <div class="page">
    <p class="crumbs"><a href="#/">Home</a>${isTeacher ? ` › <a href="#/teach">My groups</a>` : ""} › ${isMock ? "Mock" : "Practice"} result${owner}</p>
    <div class="result-head card">
      <div>
        <h1>${esc(a.title || (isMock ? "Mock" : "Practice"))}</h1>
        <p class="muted">${fmtDate(a.started_at, !paper)}${paper ? ' · <span class="pill">paper mock</span> answers entered by your teacher; no timing' : ""}${a.auto_submitted ? " · <b>submitted automatically</b> (time ran out)" : ""}</p>
        ${unreleased ? `<p class="note">Correct answers shown here are <b>not released to the student yet</b>.</p>` : ""}
        ${a.excluded ? `<p class="note">Your teacher has left this attempt out of your statistics${a.admin_note ? `: ${esc(a.admin_note)}` : ""}.</p>` : ""}
        ${!a.excluded && rows.some(d => d.isExcluded) ? `<p class="note">${rows.filter(d => d.isExcluded).length} question(s) are not counted in the statistics (set by your teacher).</p>` : ""}
      </div>
      ${own ? `<div class="self-box"><label class="check small"><input type="checkbox" id="selfHide" ${a.self_hidden ? "checked" : ""}> Leave this ${isMock ? "mock" : "set"} out of my statistics</label>
        <span class="muted small">For example, if you had seen these questions before. Only your own statistics change.</span></div>` : ""}
      ${!own && staff && a.self_hidden ? `<p class="note">The student has left this attempt out of their own statistics. It still counts for you.</p>` : ""}
      ${isAdmin ? `<div class="admin-box"><label class="check small"><input type="checkbox" id="exAttempt" ${a.excluded ? "checked" : ""}> Leave this whole attempt out of statistics</label>
        <button class="btn btn-ghost btn-sm danger" id="delAttempt">Delete attempt</button></div>` : ""}
      <div class="bigscore"><span>${a.score ?? 0}</span>/<small>${a.total}</small><div class="muted">${fmtPct(pct(a.score, a.total))}</div></div>
    </div>

    ${paper ? `<div class="tiles"><div class="tile"><b>${s.correct}</b><span>correct</span></div><div class="tile"><b>${s.n - s.correct - s.blanks}</b><span>wrong</span></div><div class="tile"><b>${s.blanks}</b><span>left blank</span></div></div>` : `<div class="tiles">
      <div class="tile"><b>${fmtDur(used)}</b><span>time on questions${a.time_limit_sec ? ` of ${fmtDur(a.time_limit_sec * 1000)}` : ""}</span></div>
      <div class="tile"><b>${fmtDur(s.avgMs)}</b><span>average per question (target ${fmtDur(tgt)})</span></div>
      <div class="tile"><b>${s.blanks}</b><span>left blank</span></div>
      <div class="tile"><b>${s.rushed}</b><span>rushed (wrong in &lt; ${fmtDur(tgt * 0.4)})</span></div>
      <div class="tile"><b>${s.stuck}</b><span>stuck (&gt; ${fmtDur(tgt * 2)})</span></div>
      <div class="tile"><b>${reveal ? `${s.wr} / ${s.rw}` : s.changed}</b><span>${reveal ? "changes wrong→right / right→wrong" : "answers changed"}</span></div>
      ${a.hidden_ms > 5000 ? `<div class="tile"><b>${fmtDur(a.hidden_ms)}</b><span>away from the tab</span></div>` : ""}
    </div>`}

    ${ds.length >= 5 ? `<section class="card"><h2>What this attempt shows</h2><ul class="insights">${insights(ds, L).map(i => `<li class="ins-${i.kind}">${esc(i.text)}</li>`).join("")}</ul></section>` : ""}

    ${paper ? "" : `<section class="card">
      <h2>Your path through the ${isMock ? "test" : "set"}</h2>
      <p class="muted small">Each dark bar is the time a question was open; dots are answer choices (<span class="c-good">●</span> right, <span class="c-bad">●</span> wrong${!reveal && isMock ? ", grey until your teacher releases the answers" : ""}). ${isMock ? "The dashed line is an even pace; the red line is the time limit." : "Breaks where you were away are squeezed and marked “away”; the axis counts active time only."}</p>
      <div class="chart-wrap">${timelineChart(timeline(items), { total: Math.max(a.question_ids?.length || 0, ...items.map(i => i.position)), limitMs: a.time_limit_sec ? a.time_limit_sec * 1000 : null })}</div>
    </section>

    <section class="card">
      <h2>Time per question</h2>
      <div class="chart-wrap">${timeBars(ds, { targetMs: tgt })}</div>
    </section>`}

    <section class="card">
      <h2>By question type</h2>
      <table class="tbl"><thead><tr><th>Type</th><th>Qs</th><th>Correct</th><th>Avg time</th><th>vs target</th><th>Rushed</th><th>Stuck</th></tr></thead>
      <tbody>${subs.map(r => `<tr><td><span class="cat cat-${esc(r.cat)}">${esc(r.cat)}</span> ${esc(L[r.k] || r.k)}</td><td>${r.n}</td><td>${accBar(r.acc)}</td><td>${fmtDur(r.avgMs)}</td><td>${ratioPill(r.avgRatio)}</td><td>${r.rushed || ""}</td><td>${r.stuck || ""}</td></tr>`).join("")}</tbody></table>
    </section>

    <section class="card">
      <h2>Question by question</h2>
      ${!reveal && isMock ? `<p class="note">${staff ? "Correct answers for this mock haven't been released yet." : "Correct answers for this mock will be shown after your teacher releases them."}</p>` : ""}
      <table class="tbl qtable"><thead><tr><th>#</th><th>Type</th><th>Yours</th><th>Correct</th><th>Time</th><th>1st answer after</th><th>Visits</th><th>Changes</th><th></th>${isAdmin ? "<th></th>" : ""}</tr></thead>
      <tbody>${rows.map(d => `
        <tr class="qrow st-${d.status} ${d.isExcluded ? "is-excluded" : ""}" data-q="${d.position}" title="${d.isExcluded ? "Not counted" + (d.note ? ": " + esc(d.note) : "") : ""}">
          <td><b>${d.position}</b></td>
          <td class="small">${esc(L[d.subcategory] || d.subcategory)}</td>
          <td><span class="ans ans-${d.status}">${esc(d.answer || "—")}</span></td>
          <td>${esc(d.correct_answer || (reveal ? "" : "?"))}</td>
          <td>${fmtDur(d.time_ms)}${d.overridden ? ` <span class="pill" title="Recorded ${fmtDur(d.raw_time_ms)}; corrected by teacher">edited</span>` : ""} ${d.isExcluded ? '<span class="pill">not counted</span>' : ""}${d.selfHidden ? `<span class="pill pill-self" title="${own ? "Left out of your statistics" : "The student left it out of their own statistics"}">left out</span>` : ""} ${d.stuck ? '<span class="pill pill-bad">stuck</span>' : d.rushed ? '<span class="pill pill-warn">rushed</span>' : ""}</td>
          <td>${d.decisionMs != null ? fmtDur(d.decisionMs) : "–"}</td>
          <td>${d.visits}</td>
          <td>${d.changes || ""}${d.change === "RW" ? ' <span class="pill pill-bad">R→W</span>' : d.change === "WR" ? ' <span class="pill pill-good">W→R</span>' : ""}</td>
          <td>${d.flagged ? "⚑" : ""}</td>
          ${isAdmin ? `<td><button class="btn btn-ghost btn-sm" data-edit="${d.position}">Edit</button></td>` : ""}
        </tr>
        <tr class="qdetail" hidden data-detail="${d.position}"><td colspan="${isAdmin ? 10 : 9}"></td></tr>`).join("")}</tbody></table>
    </section>
  </div>`;

  let urls = null, sols = null;
  const solutionHtml = (sol, u) => !sol || (!sol.text && !(sol.images || []).length) ? "" : `<details class="solution" open><summary>Worked solution</summary>
    ${sol.text ? `<div class="sol-text">${richBlock(sol.text)}</div>` : ""}${(sol.images || []).map(p => `<img class="sol-img" loading="lazy" data-path="${esc(p)}" src="${esc(u[p] || "")}" alt="handwritten solution">`).join("")}</details>`;
  if (isAdmin) {
    $("#exAttempt", root).onchange = async e => {
      const note = e.target.checked ? (await modal({ title: "Reason (optional)", body: `<label>Note<input id="nt" maxlength="200" placeholder="e.g. left the window open"></label>`,
        buttons: [{ label: "Save", value: box => $("#nt", box).value.trim(), kind: "primary" }] })) ?? "" : "";
      await api.adminUpdateAttempt(a.id, e.target.checked, note); toast("Saved", "good"); showAttempt(root, id, ctx);
    };
    $("#delAttempt", root).onclick = async () => {
      if (!(await modal({ title: "Delete this attempt?", body: "<p>All answers of this attempt are permanently deleted. To keep them but not count them, use the checkbox instead.</p>",
        buttons: [{ label: "Cancel", value: false }, { label: "Delete", value: true, kind: "danger" }] }))) return;
      await api.deleteAttempt(a.id); toast("Deleted", "good"); ctx.go("#/admin/cleanup");
    };
    $$("[data-edit]", root).forEach(b => b.addEventListener("click", async e => {
      e.stopPropagation();
      const d = rows.find(x => x.position === +b.dataset.edit);
      if (await editItemDialog(d, tgt)) showAttempt(root, id, ctx);
    }));
  }

  if (own) $("#selfHide", root).onchange = async e => {
    const on = e.target.checked;
    e.target.disabled = true;
    try { await api.setMyHidden(a.id, on); a.self_hidden = on; toast(on ? "Left out of your statistics" : "Counted in your statistics again", "good"); }
    catch (err) { e.target.checked = !on; toast(err.message, "error"); }
    e.target.disabled = false;
  };

  let urlsJob = null, solsJob = null;
  const getUrls = () => {
    if (urls) return Promise.resolve(urls);
    if (!urlsJob) urlsJob = api.mediaUrls(qs.flatMap(mediaPaths)).then(u => (urls = u)).finally(() => { urlsJob = null; });
    return urlsJob;
  };
  const getSols = () => {
    if (sols) return Promise.resolve(sols);
    if (!solsJob) solsJob = api.solutions(a.question_ids).then(list => (sols = Object.fromEntries(list.map(x => [x.question_id, x])))).finally(() => { solsJob = null; });
    return solsJob;
  };

  const opening = new Set();
  async function openDetail(pos) {
    const det = $(`[data-detail="${pos}"]`, root);
    if (!det || opening.has(pos)) return;
    const cell = det.firstElementChild;
    const d = rows.find(x => x.position === pos);
    const q = d && qById[d.question_id];
    if (!q) { cell.innerHTML = `<p class="muted">This question is no longer available.</p>`; det.hidden = false; return; }
    opening.add(pos);
    cell.innerHTML = `<p class="muted">Loading question ${pos}…</p>`;
    det.hidden = false;
    try {
      let u = {}, sol = null, solFailed = false;
      try { u = { ...(await getUrls()) }; } catch (_) {}
      if (d.correct_answer) {
        try { sol = (await getSols())[q.id] || null; } catch (_) { solFailed = true; }
        if (sol && (sol.images || []).length) Object.assign(u, await api.mediaUrls(sol.images).catch(() => ({})));
      }
      cell.innerHTML = `<div class="detail-grid">
      <div><div class="paper paper-small">${renderQuestion(q, u, { number: pos, answer: d.answer, crossed: new Set(d.crossed), correct: d.correct_answer, code: isAdmin })}</div>${solutionHtml(sol, u)}${solFailed ? `<p class="muted small">The worked solution couldn't be loaded. <button class="btn btn-ghost btn-sm" data-reopen="${pos}">Try again</button></p>` : ""}</div>
      <div><h3>What happened</h3>${eventLog(d.events)}
      ${staff ? `<p class="muted small">${esc(q.id)}${d.note ? ` · note: ${esc(d.note)}` : ""}</p>` : `<p class="detail-actions">${own ? `<button class="btn btn-ghost btn-sm" data-selfq="${esc(q.id)}" data-on="${d.selfHidden ? 0 : 1}">${d.selfHidden ? "Count it in my statistics again" : "Leave this question out of my statistics"}</button> ` : ""}<button class="btn btn-ghost btn-sm" data-report="${esc(q.id)}">Report a problem with this question</button></p>`}</div></div>`;
      cell.querySelector("[data-report]")?.addEventListener("click", () => reportProblem(q.id, a.id));
      cell.querySelector("[data-selfq]")?.addEventListener("click", async ev => {
        const b = ev.currentTarget, on = b.dataset.on === "1";
        b.disabled = true;
        try {
          await api.setMyHidden(a.id, on, q.id);
          d.selfHidden = on; exBy[q.id].self_hidden = on;
          b.dataset.on = on ? "0" : "1";
          b.textContent = on ? "Count it in my statistics again" : "Leave this question out of my statistics";
          const row = $(`.qrow[data-q="${pos}"]`, root), cellT = row && row.children[4];
          const pill = cellT && cellT.querySelector(".pill-self");
          if (on && cellT && !pill) cellT.insertAdjacentHTML("beforeend", '<span class="pill pill-self">left out</span>');
          if (!on && pill) pill.remove();
          toast(on ? "Left out of your statistics" : "Counted again", "good");
        } catch (err) { toast(err.message, "error"); }
        b.disabled = false;
      });
    } catch (e) {
      console.error(e);
      cell.innerHTML = `<p class="err">Question ${pos} couldn't be loaded. Check your internet connection.</p><p><button class="btn btn-sm" data-reopen="${pos}">Try again</button></p>`;
    } finally { opening.delete(pos); }
  }

  $$(".qrow", root).forEach(tr => tr.addEventListener("click", () => {
    const pos = +tr.dataset.q;
    const det = $(`[data-detail="${pos}"]`, root);
    if (opening.has(pos)) return;
    if (!det.hidden) { det.hidden = true; return; }
    openDetail(pos);
  }));

  const repaired = new Set();
  root._reviewAbort?.abort();
  const sig = (root._reviewAbort = new AbortController()).signal;
  root.addEventListener("click", e => {
    const re = e.target.closest("[data-reopen]");
    if (re) { e.stopPropagation(); openDetail(+re.dataset.reopen); return; }
    const b = e.target.closest("[data-retry]");
    if (b) { b.disabled = true; b.textContent = "Loading…"; repairPicture(b.dataset.retry, true); }
  }, { signal: sig });
  root.addEventListener("error", e => {
    const im = e.target;
    if (im.tagName === "IMG" && im.dataset.path) repairPicture(im.dataset.path, false);
  }, { capture: true, signal: sig });
  const retryBtn = path => { const b = document.createElement("button"); b.type = "button"; b.className = "img-retry"; b.dataset.retry = path; b.textContent = "Picture didn't load — tap to try again"; return b; };
  const giveUp = im => { if (im.dataset.gaveUp) return; im.dataset.gaveUp = "1"; im.style.display = "none"; im.after(retryBtn(im.dataset.path)); };
  async function repairPicture(path, manual) {
    const imgs = $$(`img[data-path="${CSS.escape(path)}"]`, root);
    if (!manual && repaired.has(path)) { imgs.forEach(giveUp); return; }
    repaired.add(path);
    try {
      const fresh = (await api.mediaUrls([path], true))[path];
      if (!fresh) throw new Error("no address");
      if (urls) urls[path] = fresh;
      $$(`button.img-retry[data-retry="${CSS.escape(path)}"]`, root).forEach(b => b.remove());
      imgs.forEach(im => { delete im.dataset.gaveUp; im.style.display = ""; im.src = fresh; });
    } catch (_) {
      imgs.forEach(giveUp);
      $$(`button.img-retry[data-retry="${CSS.escape(path)}"]`, root).forEach(b => { b.disabled = false; b.textContent = "Picture didn't load — tap to try again"; });
    }
  }
}

export async function editItemDialog(d, targetMs) {
  const cur = d.overridden ? Math.round(d.time_ms / 1000) : "";
  const res = await modal({
    title: `Question ${d.position} — fix data`,
    body: `<p class="small muted">Recorded time: <b>${fmtDur(d.raw_time_ms)}</b> (target ${fmtDur(targetMs)}). Answer: <b>${esc(d.answer || "blank")}</b>. Nothing is deleted — you can undo this any time.</p>
      <label class="check"><input type="checkbox" id="exi" ${d.isExcluded ? "checked" : ""}> Don't count this question (misclick, opened by mistake…)</label>
      <label>Corrected time in seconds <span class="muted small">(empty = use recorded time)</span>
        <span class="inline-form"><input id="tov" type="number" min="0" max="86400" value="${cur}" style="width:110px">
        <button type="button" class="btn btn-sm" id="cap2">Cap at 2× target</button><button type="button" class="btn btn-sm" id="clr">Clear</button></span></label>
      <label>Note <span class="muted small">(the student can see it)</span><input id="nte" maxlength="200" value="${esc(d.note || "")}" placeholder="e.g. left the question open"></label>`,
    buttons: [{ label: "Cancel", value: null }, { label: "Save", kind: "primary", value: box => ({
      excluded: $("#exi", box).checked, tov: $("#tov", box).value.trim(), note: $("#nte", box).value.trim() }) }],
    onOpen: box => {
      $("#cap2", box).onclick = () => { $("#tov", box).value = Math.round(Math.min(d.raw_time_ms, 2 * targetMs) / 1000); };
      $("#clr", box).onclick = () => { $("#tov", box).value = ""; };
    },
  });
  if (!res) return false;
  try {
    await api.adminUpdateItems([{ attempt_id: d.attempt_id, question_id: d.question_id, excluded: res.excluded,
      time_override_ms: res.tov === "" ? null : Math.round(+res.tov * 1000), note: res.note, reviewed: true }]);
    toast("Saved", "good"); return true;
  } catch (e) { toast(e.message, "error"); return false; }
}
