import { api } from "./api.js";
import { CONFIG } from "./config.js";
import { $, esc, toast } from "./util.js";
import { showHome, showPractice, showAccount } from "./views.js";
import { showAuth, showLogin, showNewPassword, authText } from "./auth.js";
import { runAttempt } from "./runner.js";
import { showAttempt } from "./results.js";
import { showStats } from "./stats.js";
import { showClasses, showClassPage, showStudents, showMocks, showMockEdit, showMockResults, showQuestions, showCleanup, showAccess, showPaper, clearAdminCache } from "./admin.js";
import { showPrint, showScan } from "./paper.js";
import { showMocksPage, myTier, upgradeUrl } from "./library.js";

const app = $("#app");
const THEME_KEY = "nuetoqy-theme";
const readTheme = () => { try { const v = localStorage.getItem(THEME_KEY); return v === "dark" || v === "light" ? v : ""; } catch (_) { return ""; } };
const isDark = () => (readTheme() || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
function applyTheme() { const v = readTheme(); if (v) document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; }
applyTheme();
const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
const MOON = '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>';
const themeIcon = () => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${isDark() ? SUN : MOON}</svg>`;
const SUBJECTS = [["ct", "Critical Thinking", "CT"], ["math", "Math", "Math"]];
const readSubject = () => { try { const v = localStorage.getItem("nuetoqy-subject"); return SUBJECTS.some(x => x[0] === v) ? v : "ct"; } catch (_) { return "ct"; } };
const ctx = { me: null, taxonomy: [], labels: {}, go, idleSec: CONFIG.IDLE_AFTER_SEC, subject: readSubject(), subjectName: k => (SUBJECTS.find(x => x[0] === k) || SUBJECTS[0])[1], setSubject };
let current = null;
let shownHash = location.hash, restoring = false;

function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

function setSubject(k) {
  if (!SUBJECTS.some(x => x[0] === k) || k === ctx.subject) return;
  ctx.subject = k;
  try { localStorage.setItem("nuetoqy-subject", k); } catch (_) {}
  const [p0, p1] = (location.hash.replace(/^#\/?/, "").split("?")[0] || "").split("/");
  const staff = p0 === "admin" || p0 === "teach";
  if (p0 === "attempt") go("#/");
  else if (staff && ["mock", "mock-edit", "paper"].includes(p1)) go(`#/${p0}/mocks`);
  else route();
}

function shell(active) {
  const admin = ctx.me.role === "admin", teacher = ctx.me.role === "teacher";
  app.innerHTML = `
  <header class="topbar">
    <a class="brand" href="#/" aria-label="${esc(CONFIG.APP_NAME)} home"><img src="/img/logo.svg" alt="${esc(CONFIG.APP_NAME)}" width="125" height="36"></a>
    <div class="subj" role="group" aria-label="Subject">${SUBJECTS.map(([k, l, sh]) => `<button type="button" class="${ctx.subject === k ? "on" : ""}" data-subject="${k}" aria-pressed="${ctx.subject === k}" title="${esc(l)}"><span class="subj-long">${esc(l)}</span><span class="subj-short">${esc(sh)}</span></button>`).join("")}</div>
    <nav>
      <a href="#/" class="${active === "home" ? "on" : ""}">Home</a>
      ${teacher ? "" : `<a href="#/mocks" class="${active === "mocks" ? "on" : ""}">Mocks</a>`}
      <a href="#/practice" class="${active === "practice" ? "on" : ""}">Practice</a>
      <a href="#/stats" class="${active === "stats" ? "on" : ""}">My stats</a>
      ${admin ? `<a href="#/admin/classes" class="${active === "admin" ? "on" : ""}">Admin</a>` : ""}
      ${teacher ? `<a href="#/teach" class="${active === "admin" ? "on" : ""}">My groups</a>` : ""}
    </nav>
    <div class="who">${ctx.me.role === "student" ? planChip() : ""}<a href="#/account" title="Account">${esc(ctx.me.display_name || ctx.me.username)}</a>
      <button class="btn btn-ghost btn-sm theme-btn" id="themeBtn" type="button" aria-label="${isDark() ? "Switch to light mode" : "Switch to night mode"}" title="${isDark() ? "Light mode" : "Night mode"}">${themeIcon()}</button>
      <button class="btn btn-ghost btn-sm" id="logout">Log out</button></div>
  </header>
  <main id="view"></main>
  <nav class="tabbar" aria-label="Main">${tabbar(active, admin, teacher)}</nav>`;
  app.querySelectorAll("[data-subject]").forEach(b => (b.onclick = () => setSubject(b.dataset.subject)));
  $("#themeBtn").onclick = e => {
    const next = isDark() ? "light" : "dark";
    try { localStorage.setItem(THEME_KEY, next); } catch (_) {}
    applyTheme();
    const b = e.currentTarget; b.innerHTML = themeIcon(); b.title = isDark() ? "Light mode" : "Night mode"; b.setAttribute("aria-label", isDark() ? "Switch to light mode" : "Switch to night mode");
  };
  $("#logout").onclick = async () => { await current?.destroy?.(); current = null; await api.signOut(); ctx.me = null; clearAdminCache(); location.hash = "#/"; boot(); };
  return $("#view");
}

const ICONS = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  mocks: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>',
  practice: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/>',
  stats: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
  admin: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5a3 3 0 0 1 0 6M18 14c2 .7 3 2.8 3 6"/>',
};
function tabbar(active, admin, teacher) {
  const item = (href, key, label) => `<a href="${href}" class="${active === key ? "on" : ""}"${active === key ? ' aria-current="page"' : ""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[key]}</svg>${label}</a>`;
  return [item("#/", "home", "Home"), teacher ? "" : item("#/mocks", "mocks", "Mocks"), item("#/practice", "practice", "Practice"), item("#/stats", "stats", "Stats"),
    admin ? item("#/admin/classes", "admin", "Admin") : teacher ? item("#/teach", "admin", "Groups") : ""].join("");
}

function planChip() {
  const t = myTier(ctx);
  const full = t && t.unlimited;
  return `<span class="plan-chip ${full ? "is-full" : "is-limited"}" tabindex="0" aria-describedby="planPop">${full ? "✓ " : ""}${esc(t ? t.label : "No plan")}
    <span class="plan-pop" id="planPop" role="tooltip"><b>${esc(t ? t.label : "No plan yet")}</b>
      <span>${esc(t ? t.description : "Your account doesn't include library mocks yet.")}</span>
      ${full ? "" : `<a class="btn btn-primary btn-sm" href="${esc(upgradeUrl(ctx))}" target="_blank" rel="noopener">Get full access</a>`}</span></span>`;
}

async function route() {
  if (!ctx.me) { if (!authView) return; return showAuth($("#view") || app, { onLogin: afterLogin }); }
  if (restoring && location.hash === shownHash) { restoring = false; return; }
  if (current?.confirmLeave && location.hash !== shownHash && !(await current.confirmLeave())) {
    if (location.hash !== shownHash) { restoring = true; location.hash = shownHash; }
    return;
  }
  shownHash = location.hash;
  if (current?.destroy) { try { await current.destroy(); } catch (_) {} }
  current = null;
  const [path, qs] = location.hash.replace(/^#\/?/, "").split("?");
  ctx.query = new URLSearchParams(qs || "");
  const parts = (path || "").split("/");
  const [p0, p1, p2, p3] = parts;
  const admin = ctx.me.role === "admin", teacher = ctx.me.role === "teacher";
  try {
    if (p0 === "run" && p1) {
      app.innerHTML = `<div id="view" class="fullscreen"></div>`;
      current = await runAttempt($("#view"), p1, ctx);
      return;
    }
    const tab = p0 === "admin" || p0 === "teach" ? "admin" : p0 === "practice" ? "practice" : p0 === "mocks" ? "mocks" : p0 === "stats" ? "stats" : p0 === "" ? "home" : "";
    const view = shell(tab);
    if (!p0) await showHome(view, ctx);
    else if (p0 === "practice") await showPractice(view, ctx);
    else if (p0 === "mocks" && !teacher) await showMocksPage(view, ctx);
    else if (p0 === "attempt" && p1) await showAttempt(view, p1, ctx);
    else if (p0 === "stats") await showStats(view, p1 && (admin || teacher) ? p1 : ctx.me.id, ctx);
    else if (p0 === "account") showAccount(view, ctx);
    else if (p0 === "admin" && admin) {
      if (!p1 || p1 === "classes" || (p1 === "class" && !p2)) await showClasses(view, ctx);
      else if (p1 === "class") await showClassPage(view, ctx, p2, p3);
      else if (p1 === "students") await showStudents(view, ctx);
      else if (p1 === "mocks") await showMocks(view, ctx, p2);
      else if (p1 === "mock" && p2) await showMockResults(view, p2, ctx, p3);
      else if (p1 === "mock-edit" && p2) await showMockEdit(view, p2, ctx);
      else if (p1 === "access" || p1 === "settings") await showAccess(view, ctx);
      else if (p1 === "paper" && p2) await showPaper(view, ctx, p2, p3);
      else if (p1 === "print" && p2) await showPrint(view, ctx, p2);
      else if (p1 === "scan") await showScan(view, ctx);
      else if (p1 === "questions") await showQuestions(view, ctx);
      else if (p1 === "cleanup") await showCleanup(view, ctx);
    } else if (p0 === "teach" && teacher) {
      if (!p1 || p1 === "classes" || (p1 === "class" && !p2)) await showClasses(view, ctx);
      else if (p1 === "class") await showClassPage(view, ctx, p2, p3);
      else if (p1 === "mocks") await showMocks(view, ctx, p2);
      else if (p1 === "mock" && p2) await showMockResults(view, p2, ctx, p3);
      else view.innerHTML = `<div class="page"><h1>Not found</h1><p><a href="#/teach">Back</a></p></div>`;
    } else view.innerHTML = `<div class="page"><h1>Not found</h1><p><a href="#/">Go home</a></p></div>`;
  } catch (e) {
    console.error(e);
    if (/JWT|not logged in|session/i.test(e.message)) { ctx.me = null; return boot(); }
    const v = $("#view") || app;
    v.innerHTML = `<div class="page"><div class="card"><h2>Something went wrong</h2><p class="err">${esc(e.message)}</p><p><a href="#/">Back to home</a></p></div></div>`;
  }
}

async function afterLogin() {
  authView = false;
  ctx.me = await api.me(true);
  if (!ctx.me) throw new Error("Your account has no profile yet. Ask your teacher.");
  ctx.myGroups = ctx.me.role === "teacher" ? await api.myTeacherGroups() : null;
  if (!ctx.me.active) { await api.signOut(); throw new Error("This account is disabled. Ask your teacher."); }
  [ctx.taxonomy, ctx.levels, ctx.tiers] = await Promise.all([api.taxonomy(), api.skillLevels(), api.tiers()]);
  ctx.labels = Object.fromEntries(ctx.taxonomy.map(t => [t.code, t.label]));
  Object.assign(ctx.labels, { "P:untagged": "Problem Solving (type not tagged yet)", "R:untagged": "Critical Thinking (type not tagged yet)", untagged: "Not tagged yet" });
  route();
}

let authView = false;
async function boot() {
  let red = null;
  try { red = await api.consumeAuthRedirect(); } catch (_) {}
  if (red && red.type === "recovery" && await api.session().catch(() => null)) {
    app.innerHTML = `<main id="view"></main>`;
    return showNewPassword($("#view"), { onDone: afterLogin });
  }
  try {
    if (await api.session()) { if (red && red.type === "signup") toast(authText("confirmed"), "good"); return await afterLogin(); }
  } catch (e) { toast(e.message, "error"); }
  app.innerHTML = `<main id="view"></main>`;
  authView = true;
  if (red && red.error) return showLogin($("#view"), { onLogin: afterLogin, notice: authText("link_bad") });
  showAuth($("#view"), { onLogin: afterLogin });
}

window.addEventListener("hashchange", route);
boot();
