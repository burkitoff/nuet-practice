import { CONFIG } from "./config.js";

function toEmail(login) {
  const s = login.trim().toLowerCase();
  return s.includes("@") ? s : `${s}@${CONFIG.USERNAME_DOMAIN}`;
}

function must({ data, error }) {
  if (error) throw new Error(error.message || String(error));
  return data;
}

async function paged(mk, size = 1000, par = 6) {
  const { data, error, count } = await mk(true).range(0, size - 1);
  if (error) throw new Error(error.message || String(error));
  const out = [...data];
  if (data.length < size) return out;
  let from = size;
  if (Number.isFinite(count)) {
    const starts = [];
    for (let f = size; f < count; f += size) starts.push(f);
    for (let i = 0; i < starts.length; i += par) {
      const pages = await Promise.all(starts.slice(i, i + par).map(async f => must(await mk(false).range(f, f + size - 1))));
      for (const p of pages) out.push(...p);
    }
    if (out.length % size) return out;
    from = out.length;
  }
  for (; ; from += size) {
    const page = must(await mk(false).range(from, from + size - 1));
    out.push(...page);
    if (page.length < size) return out;
  }
}

async function chunked(ids, n, fetch) {
  const parts = [];
  for (let i = 0; i < ids.length; i += n) parts.push(ids.slice(i, i + n));
  return (await Promise.all(parts.map(fetch))).flat();
}

function createSupabaseApi() {
  const sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  const urlCache = new Map();
  let profile = null;

  const api = {

    async session() {
      const { data } = await sb.auth.getSession();
      return data.session;
    },
    async signIn(login, password, captchaToken) {
      must(await sb.auth.signInWithPassword({ email: toEmail(login), password, options: captchaToken ? { captchaToken } : undefined }));
      profile = null;
    },
    async signUp(f, captchaToken) {
      const { email, password, ...info } = f;
      must(await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + "/app/", data: info, ...(captchaToken ? { captchaToken } : {}) } }));
    },
    async resendSignup(email, captchaToken) {
      must(await sb.auth.resend({ type: "signup", email, options: { emailRedirectTo: location.origin + "/app/", ...(captchaToken ? { captchaToken } : {}) } }));
    },
    async resetPassword(email, captchaToken) {
      must(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + "/app/", ...(captchaToken ? { captchaToken } : {}) }));
    },
    async consumeAuthRedirect() {
      const h = location.hash.replace(/^#/, "");
      if (!/(^|&)(access_token|error_description|error)=/.test(h)) return null;
      const p = new URLSearchParams(h);
      history.replaceState(null, "", location.pathname + location.search + "#/");
      if (p.get("error") || p.get("error_description")) return { error: p.get("error_description") || p.get("error") };
      const { error } = await sb.auth.setSession({ access_token: p.get("access_token"), refresh_token: p.get("refresh_token") });
      profile = null;
      return error ? { error: error.message } : { type: p.get("type") || "signup" };
    },
    async signOut() { await sb.auth.signOut(); profile = null; urlCache.clear(); },
    async changePassword(pw) { must(await sb.auth.updateUser({ password: pw })); },
    async me(force = false) {
      if (profile && !force) return profile;
      const { data: { user } } = await sb.auth.getUser();
      if (!user) return null;
      profile = must(await sb.from("profiles").select("*").eq("id", user.id).single());
      return profile;
    },
    async serverNow() { return new Date(must(await sb.rpc("server_now"))).getTime(); },

    async taxonomy() { return must(await sb.from("taxonomy").select("*").order("sort")); },
    async groups() { return must(await sb.from("groups").select("*").order("code")); },
    async exams(subject) {
      let q = sb.from("questions").select("exam_code").eq("active", true);
      if (subject) q = q.eq("subject", subject);
      const rows = must(await q);
      return [...new Set(rows.map(r => r.exam_code))].sort();
    },
    async questions(ids) {
      if (!ids.length) return [];
      return chunked(ids, 100, async part => must(await sb.from("questions").select("*").in("id", part)));
    },
    async mediaUrls(paths, force = false) {
      const now = Date.now(), res = {}, need = [];
      for (const p of new Set(paths)) {
        const c = urlCache.get(p);
        if (c && !force && c.exp > now + 60000) res[p] = c.url; else need.push(p);
      }
      if (need.length) {
        const data = must(await sb.storage.from("media").createSignedUrls(need, 3600));
        for (const d of data) {
          if (d.signedUrl) { urlCache.set(d.path, { url: d.signedUrl, exp: now + 3600000 }); res[d.path] = d.signedUrl; }
        }
      }
      return res;
    },

    async solutions(ids) {
      if (!ids.length) return [];
      return chunked(ids, 100, async part => must(await sb.from("solutions").select("*").in("question_id", part)));
    },
    async mocks() { return must(await sb.from("mocks").select("*").order("created_at", { ascending: false })); },
    async myAttempts() {
      const me = await api.me();
      return must(await sb.from("attempts").select("*").eq("user_id", me.id).order("started_at", { ascending: false }));
    },
    async startPractice(o) {
      return must(await sb.rpc("start_practice", {
        p_count: o.count, p_category: o.category || null, p_subcategory: o.subcategory || null,
        p_skill: o.skill || null, p_exam: o.exam || null, p_subject: o.subject || null,
      }));
    },
    async startMock(id) { return must(await sb.rpc("start_mock", { p_mock: id })); },
    async attemptReady(id) { return must(await sb.rpc("attempt_ready", { p_attempt: id })); },
    async finalizeExpired() { return must(await sb.rpc("finalize_my_expired")); },
    async attempt(id) {
      const attempt = must(await sb.from("attempts").select("*").eq("id", id).single());
      const items = must(await sb.from("attempt_items").select("*").eq("attempt_id", id).order("position"));
      return { attempt, items };
    },
    async saveProgress(id, items, elapsed, hidden) {
      return must(await sb.rpc("save_progress", { p_attempt: id, p_items: items, p_elapsed_ms: elapsed, p_hidden_ms: hidden }));
    },
    async discardPractice(id) { must(await sb.rpc("discard_practice", { p_attempt: id })); },
    async submit(id, items, elapsed, hidden, auto) {
      return must(await sb.rpc("submit_attempt", { p_attempt: id, p_items: items, p_elapsed_ms: elapsed, p_hidden_ms: hidden, p_auto: !!auto }));
    },
    async statsData(userId) {
      const cols = "attempt_id,user_id,question_id,position,answer,correct_answer,is_correct,locked,time_ms,first_seen_ms,first_answer_ms,last_answer_ms,visits,changes,flagged,crossed,events,excluded,time_override_ms,reviewed,admin_note,self_hidden";
      const scope = q => (userId === "*" ? q : q.eq("user_id", userId));
      const [attempts, all] = await Promise.all([
        must(await scope(sb.from("attempts").select("*").eq("status", "submitted")).order("started_at")),
        paged(c => scope(sb.from("attempt_items").select(cols, c ? { count: "exact" } : undefined)).order("attempt_id").order("position")),
      ]);
      const ids = new Set(attempts.map(a => a.id));
      return { attempts, items: all.filter(i => ids.has(i.attempt_id)) };
    },
    async statsDataFor(userIds) {
      if (!userIds.length) return { attempts: [], items: [] };
      const cols = "attempt_id,user_id,question_id,position,answer,correct_answer,is_correct,locked,time_ms,first_seen_ms,first_answer_ms,last_answer_ms,visits,changes,flagged,crossed,events,excluded,time_override_ms,reviewed,admin_note,self_hidden";
      const [attempts, all] = await Promise.all([
        chunked(userIds, 100, part => paged(c => sb.from("attempts").select("*", c ? { count: "exact" } : undefined).eq("status", "submitted").in("user_id", part).order("id"))),
        chunked(userIds, 100, part => paged(c => sb.from("attempt_items").select(cols, c ? { count: "exact" } : undefined).in("user_id", part).order("attempt_id").order("position"))),
      ]);
      attempts.sort((a, b) => a.started_at.localeCompare(b.started_at));
      const ids = new Set(attempts.map(a => a.id));
      return { attempts, items: all.filter(i => ids.has(i.attempt_id)) };
    },
    async setMyHidden(attemptId, hidden, questionId) {
      return must(await sb.rpc("set_my_hidden", { p_attempt: attemptId, p_hidden: !!hidden, p_question: questionId || null }));
    },

    async profiles() { return must(await sb.from("profiles").select("*").order("display_name")); },
    async adminUsers(payload) {
      const { data, error } = await sb.functions.invoke("admin-users", { body: payload });
      if (error) {
        let msg = error.message;
        try { const j = await error.context.json(); if (j.error) msg = j.error; } catch (_) {}
        throw new Error(msg);
      }
      if (data && data.error) throw new Error(data.error);
      return data;
    },
    async myTeacherGroups() {
      const me = await api.me();
      return must(await sb.from("teacher_groups").select("group_code").eq("teacher_id", me.id)).map(r => r.group_code);
    },
    async teacherGroups() { return must(await sb.from("teacher_groups").select("*")); },
    async setTeacher(id, level, groups) { must(await sb.rpc("admin_set_teacher", { p_user: id, p_level: level, p_groups: groups })); },
    async updateProfile(id, fields) { must(await sb.from("profiles").update(fields).eq("id", id)); },
    async saveGroup(g) { must(await sb.from("groups").upsert(g)); },
    async deleteGroup(code) { must(await sb.from("groups").delete().eq("code", code)); },
    async allQuestions() {
      return paged(c => sb.from("questions").select("*", c ? { count: "exact" } : undefined).order("id"));
    },
    async answerKeys(ids) {
      const me = await api.me();
      if (me.role === "teacher" && me.teacher_level !== "full") return {};
      const fn = me.role === "teacher" ? "teacher_answer_keys" : "admin_answer_keys";
      const out = {};
      for (const r of await paged(c => sb.rpc(fn, { p_ids: ids || null }, c ? { count: "exact" } : undefined).order("question_id"))) out[r.question_id] = r.answer;
      return out;
    },
    async saveMock(m) {
      const row = { ...m };
      if (!row.id) delete row.id;
      return must(await sb.from("mocks").upsert(row).select().single());
    },
    async deleteMock(id) { must(await sb.from("mocks").delete().eq("id", id)); },
    async releaseReview(id) { return must(await sb.rpc("admin_release_review", { p_mock: id })); },
    async adminFinalize(id) { must(await sb.rpc("admin_finalize", { p_attempt: id })); },
    async deleteAttempt(id) { must(await sb.from("attempts").delete().eq("id", id)); },
    async adminUpdateItems(list) { return must(await sb.rpc("admin_update_items", { p: list })); },
    async adminUpdateAttempt(id, excluded, note) { must(await sb.rpc("admin_update_attempt", { p_attempt: id, p_excluded: excluded, p_note: note ?? null })); },
    async voidQuestion(mockId, qid, excluded) { return must(await sb.rpc("admin_void_question", { p_mock: mockId, p_question: qid, p_excluded: excluded })); },
    async reportQuestion(qid, attemptId, message) {
      must(await sb.from("question_reports").insert({ question_id: qid, attempt_id: attemptId || null, message }));
    },
    async reports() { return must(await sb.from("question_reports").select("*").order("created_at", { ascending: false })); },
    async setReportStatus(id, status) { must(await sb.from("question_reports").update({ status }).eq("id", id)); },
    async allAttempts() {
      return paged(c => sb.from("attempts").select("*", c ? { count: "exact" } : undefined).order("started_at", { ascending: false }).order("id"));
    },

    async series() { return must(await sb.from("series").select("*").order("sort")); },
    async tiers() { return must(await sb.from("tiers").select("*").order("sort")); },
    async skillLevels() { return must(await sb.from("skill_levels").select("*").order("level")); },
    async myMockStatus() { return must(await sb.rpc("my_mock_status")); },
    async assignments() { return must(await sb.from("assignments").select("*").order("opens_at", { ascending: false })); },
    async assignmentTargets() { return must(await sb.from("assignment_targets").select("*")); },
    async saveAssignment(a) {
      return must(await sb.rpc("admin_save_assignment", {
        p_id: a.id || null, p_mock: a.mock_id, p_note: a.note || "", p_opens: a.opens_at || null, p_deadline: a.deadline_at || null,
        p_release: a.release_mode, p_max_attempts: a.max_attempts || 1, p_groups: a.groups || [], p_users: a.users || [],
      }));
    },
    async closeAssignment(id, release) { must(await sb.rpc("admin_close_assignment", { p_id: id, p_release: !!release })); },
    async releaseAssignment(id) { must(await sb.rpc("admin_release_assignment", { p_id: id })); },
    async deleteAssignment(id) { must(await sb.from("assignments").delete().eq("id", id)); },
    async sweepAssignments() { must(await sb.rpc("sweep_assignments")); },
    async saveTier(t) { must(await sb.from("tiers").upsert(t)); },
    async updateTier(code, fields) { must(await sb.from("tiers").update(fields).eq("code", code)); },
    async deleteTier(code) { must(await sb.from("tiers").delete().eq("code", code)); },
    async saveSkillLevel(l) { must(await sb.from("skill_levels").upsert(l)); },
    async itemsFor(attemptIds) {
      return chunked(attemptIds, 100, part => paged(c => sb.from("attempt_items").select("attempt_id,question_id,position,answer", c ? { count: "exact" } : undefined).in("attempt_id", part).order("attempt_id").order("position")));
    },
    async mockSkips() { return must(await sb.from("mock_skips").select("*")); },
    async recordPaper(mockId, userId, answers, takenAt) {
      return must(await sb.rpc("admin_record_paper", { p_mock: mockId, p_user: userId, p_answers: answers, p_taken_at: takenAt || null }));
    },
    async setSkips(mockId, userIds, done) { return must(await sb.rpc("admin_set_skips", { p_mock: mockId, p_users: userIds, p_done: !!done })); },
  };
  return api;
}

export const api = createSupabaseApi();
