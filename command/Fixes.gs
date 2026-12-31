/* ZCL Command Centre: fixing a computer (30 Dec 2026). Same Apps Script project as Code.gs: the files share one scope.
1. Update or remove a program from the Security page. Removals use the approvals of the Apps page (Code.gs). Updates have their own list here;
   the office server signs both and each computer does its own (zcl-apps.ps1), with the maker's own installer.
2. One helpdesk ticket per computer that needs someone's work. It keeps its own list up to date and resolves itself when nothing is left. */
const F_COLS = ["App", "Computer ID", "Computer", "By", "When", "ID", "Result"]; // Result: ok, manual or failed, as the computer said
const M_COLS = ["Computer ID", "Computer", "Ticket", "Items", "Restart since"]; // Items: JSON, what the ticket asks for
const CHECKER = "Computer check", WORK_EVERY = 30 * 60000, WORK_NEW = 5, WORK_AGAIN = 14 * 86400000, RESTART_WAIT = 2 * 86400000;
// The programs zcl-apps.ps1 knows how to update. Its list decides; this one only decides which buttons show
const UPDATABLE = /^(google chrome|microsoft edge|microsoft edge webview2 runtime|mozilla (firefox|thunderbird) \((x64|x86) [a-z-]{2,10}\)|zoom workplace( \((64-bit|x64)\))?|microsoft (windows desktop runtime|\.net (runtime|host|host fx resolver)) - (8|9|10)\.0\.\d+ \(x64\))$/i;
const WINDOWS = /^(microsoft )?windows (\d|server)/i;
const canUp_ = n => UPDATABLE.test(n), canRm_ = n => !PROTECTED.test(n) && !WINDOWS.test(n) && !/^microsoft edge/i.test(n);
function upRows_() { return sh_("App updates") ? rows_("App updates").filter(r => r.App !== "") : []; }

// The approved updates for the office server to pass on, after noting what the computers reported
function appUps_(res) {
  const U = upRows_(), old = Date.now() - 30 * 86400000; let hit = false;
  U.forEach(u => { const r = Object.prototype.hasOwnProperty.call(res, u.ID) ? res[u.ID] : ""; if (["ok", "manual", "failed"].includes(r) && r !== u.Result) { u.Result = r; hit = true; } });
  const K = U.filter(u => !u.Result || Number(u.When) > old); if (hit || K.length < U.length) fill_("App updates", F_COLS, K);
  return K.filter(u => !u.Result).map(u => ({ id: String(u.ID), app: String(u.App), pc: Number(u["Computer ID"]) }));
}
function secFix_(me, b) {
  if (me.Role !== "admin") return deny_();
  const w = secRows_("Security weaknesses").find(r => r.Program === b.app), find = pcFinder_(), ids = {}; if (!w || !["update", "remove", ""].includes(b.do)) return { ok: false, error: "That program is no longer on the list." };
  String(w.Computers).split(",").forEach(n => { const c = n && find(n); if (c && c.Kind !== "Server") ids[c.ID] = String(c.Name); });
  const app = String(w.Program), pcs = (Array.isArray(b.pcs) ? b.pcs : []).map(Number).filter(i => ids[i]); if (!pcs.length) return { ok: false, error: "Choose a computer that has it. Servers are done by hand." };
  if (b.do === "update" && !canUp_(app)) return { ok: false, error: "This program can't be updated from here." };
  if (b.do === "remove") {
    if (!canRm_(app)) return { ok: false, error: "This program is protected and can't be removed from here." };
    const a = sh_("Apps") && rows_("Apps").find(x => same_(x.Name, app)), on = a ? appIds_(a.Computers) : [];
    if (!pcs.every(i => on.includes(i))) return { ok: false, error: "The office server hasn't listed it on that computer yet. Try again in an hour." };
  }
  // A new choice replaces the old one for the same program on the same computer
  const mine = r => same_(r.App, app) && pcs.includes(Number(r["Computer ID"])), row = i => ({ App: app, "Computer ID": i, Computer: ids[i], By: me.Name, When: Date.now(), ID: Utilities.getUuid(), Result: "" });
  const U = upRows_().filter(u => !mine(u)); if (b.do === "update") pcs.forEach(i => U.push(row(i))); fill_("App updates", F_COLS, U);
  const D = appRows_("App decisions"), K = D.filter(k => k.Choice !== "remove" && !(k.Choice === "keep" && b.do === "remove") || !mine(k)); if (b.do === "remove") pcs.forEach(i => K.push({ ...row(i), Choice: "remove" }));
  if (b.do === "remove" || K.length !== D.length) fill_("App decisions", K_COLS, K);
  return sec_(me);
}
// For the Security page: which holes, what was chosen, and which buttons fit
function secMore_() {
  const id = r => Number(r["Computer ID"]);
  return { upd: PropertiesService.getScriptProperties().getProperty("updater") === "1",
    holes: secRows_("Security holes").map(h => ({ pc: String(h.Computer), name: String(h.Program), ver: String(h.Version), c: Number(h.Critical), h: Number(h.High), top: String(h.Worst).split(",").filter(Boolean) })),
    cve: Object.fromEntries(secRows_("Security notes").map(n => [String(n.Key), [n.Level, String(n.Text)]])),
    fix: upRows_().map(u => ({ app: String(u.App), pc: id(u), do: "update", res: String(u.Result || ""), by: String(u.By), at: Number(u.When) }))
      .concat(appRows_("App decisions").filter(k => k.Choice === "remove").map(k => ({ app: String(k.App), pc: id(k), do: "remove", res: String(k.Result || ""), by: String(k.By), at: Number(k.When) }))) };
}

/* ---------- One ticket per computer that needs work ---------- */
function oldWin_(os, build) { os = String(os); build = Number(build); return !/ltsc|ltsb|server/i.test(os) && (/windows (xp|vista|7|8|8\.1|10)\b/i.test(os) || /windows 11/i.test(os) && (build < 26100 || build === 26100 && !/enterprise|education/i.test(os))); }
// What each computer needs. k names the job, t says it, soft ones never open a ticket by themselves
function work_() {
  const W = {}, find = pcFinder_(), cs = {}, pl = (n, a, b) => n + " " + (n === 1 ? a : b); rows_("Computers").forEach(c => { if (c.ID && !c["Gone from GLPI"]) cs[c.ID] = c; });
  const add = (id, k, t, x) => { if (cs[id]) (W[id] = W[id] || { name: String(cs[id].Name), items: [] }).items.push({ k, t, ...x }); }, idOf = n => { const c = find(n); return c && c.ID; };
  const seen = {}; secRows_("Security checked").forEach(c => { seen[c.Key] = Number(c.When); });
  secRows_("Security alerts").filter(a => !(seen[a.Key] >= Number(a.Last))).forEach(a => add(idOf(a.Computer), "a|" + a.Title, "Look at a " + a.Level + " security alert: " + a.Title, { top: a.Level === "critical" }));
  secRows_("Security holes").filter(h => Number(h.Critical) && !WINDOWS.test(h.Program)).forEach(h => add(idOf(h.Computer), "h|" + h.Program, (canUp_(h.Program) ? "Update " : canRm_(h.Program) ? "Remove or replace " : "Update ") + h.Program + " (" + pl(Number(h.Critical), "critical hole", "critical holes") + ")"));
  // Until the Wazuh server sends the holes per computer: only programs that are on a single computer
  if (!sh_("Security holes")) secRows_("Security weaknesses").filter(w => Number(w.Critical) && !WINDOWS.test(w.Program) && !String(w.Computers).includes(",")).forEach(w => add(idOf(w.Computers), "h|" + w.Program, (canUp_(w.Program) ? "Update " : "Remove or replace ") + w.Program + " (" + pl(Number(w.Critical), "critical hole", "critical holes") + ")"));
  patchRows_("Updates").forEach(r => { const id = r["Computer ID"], n = patchMiss_(r.Missing).filter(m => !m[3] && m[1] !== "other").length;
    if (n) add(id, "w", "Install " + pl(n, "Windows security update", "Windows security updates"));
    if (r["Restart due"] === true) add(id, "r", "Restart it to finish its Windows updates", { soft: true });
    if (r.Error) add(id, "e", "Windows Update can't check for updates (error " + r.Error + ")");
    if (oldWin_(r.System, r.Build)) add(id, "o", "Move it to a newer version of Windows (it has " + String(r.System).replace(/^Microsoft /, "") + ", build " + r.Build + ")"); });
  const hand = (r, what) => add(r["Computer ID"], "f|" + what, "Do this by hand, because the computer couldn't: " + what);
  upRows_().filter(u => ["manual", "failed"].includes(u.Result)).forEach(u => hand(u, "update " + u.App));
  appRows_("App decisions").filter(k => k.Choice === "remove" && ["manual", "failed", "protected"].includes(k.Result)).forEach(k => hand(k, "remove " + k.App));
  patchRows_("Update approvals").filter(x => x.State === "go" && x.Result === "failed").forEach(x => hand(x, "install " + x.KB));
  return W;
}
function workPush_(p, now) {
  if (now - (Number(p.getProperty("workAt")) || 0) < WORK_EVERY || !sh_("Computers")) return;
  const W = work_(), old = {}, T = {}, out = [], made = []; let more = false;
  (sh_("Computer work") ? rows_("Computer work") : []).filter(r => r["Computer ID"]).forEach(r => { old[r["Computer ID"]] = r; if (!W[r["Computer ID"]]) W[r["Computer ID"]] = { name: String(r.Computer), items: [] }; });
  rows_("Tickets").forEach(t => { T[t.ID] = t; });
  Object.keys(W).forEach(id => {
    const w = W[id], o = old[id] || {}, t = T[o.Ticket], live = t && !["Resolved", "Closed"].includes(t.Status); let had = {}; try { had = JSON.parse(o.Items || "{}"); } catch (x) {}
    const due = w.items.some(i => i.k === "r"), since = due ? Number(o["Restart since"]) || now : "", now_ = {}, row = { "Computer ID": Number(id), Computer: w.name, Ticket: o.Ticket || "", "Restart since": since };
    w.items.sort((a, b) => !!b.top - !!a.top || !!a.soft - !!b.soft); w.items.forEach(i => { now_[i.k] = i.t; });
    const sub = w.items.length ? (w.name + ": " + w.items[0].t.replace(/ \(.*\)$/, "") + (w.items.length > 1 ? " and " + (w.items.length - 1) + " more" : "")).slice(0, 90) : "";
    const det = (w.items.slice(0, 15).map((i, n) => (n + 1) + ". " + i.t).join("\n") + (w.items.length > 15 ? "\nand " + (w.items.length - 15) + " more" : "")).slice(0, 1350) + "\n\nThis list keeps itself up to date. The ticket resolves by itself once the computer reports that everything is done.";
    if (live) {
      if (!w.items.length) { if (t.Status === "On hold") { t["Held ms"] = (Number(t["Held ms"]) || 0) + now - Number(t["Held since"]); t["Held since"] = ""; }
        t.Status = "Resolved"; t.Done = now; t.Fix = "The computer reports that nothing is left to do."; t.Updated = now; write_("Tickets", T_COLS, t); log_(t.ID, CHECKER, "Resolved: " + t.Fix); return; }
      const plus = Object.keys(now_).filter(k => !(k in had)), minus = Object.keys(had).filter(k => !(k in now_));
      if (plus.length || minus.length || t.Details !== det) { t.Summary = sub; t.Details = det; if (plus.length || minus.length) t.Updated = now; write_("Tickets", T_COLS, t); }
      if (plus.length || minus.length) log_(t.ID, CHECKER, minus.map(k => "Done: " + had[k]).concat(plus.map(k => "New: " + now_[k])).join("\n").slice(0, 1500));
      row.Items = JSON.stringify(now_); out.push(row); return;
    }
    if (!w.items.length) return;
    // Someone resolved the last ticket: the same jobs don't open a new one for two weeks, but a new job does
    const quiet = t && now - Number(t.Done || t.Updated) < WORK_AGAIN, fresh = w.items.filter(i => !(quiet && i.k in had) && (!i.soft || now - since > RESTART_WAIT));
    if (fresh.length && made.length < WORK_NEW) {
      const top = w.items.some(i => i.top), low = fresh.every(i => ["r", "o"].includes(i.k));
      row.Ticket = open_(CHECKER, "IT", { kind: "INC", cat: "Computer", sub, det, imp: low ? 1 : 2, urg: top ? 3 : low ? 1 : 2, tag: "" }); row.Items = JSON.stringify(now_); made.push(w.name + " (" + row.Ticket + ")");
    } else { if (fresh.length) more = true; Object.keys(had).forEach(k => { if (!(k in now_)) delete had[k]; }); row.Items = JSON.stringify(quiet ? had : {}); }
    out.push(row);
  });
  fill_("Computer work", M_COLS, out); if (!more) p.setProperty("workAt", String(now));
  if (made.length) note_("ticket", (made.length === 1 ? "This computer needs" : "These computers need") + " some work, and a ticket was opened: " + made.join(", ") + ".");
}
