/* ZCL Command Centre: Windows updates (30 Dec 2026). Same Apps Script project as Code.gs: the files share one scope.
Each computer asks Windows itself what it is missing, about once a day, and reports it through the office server (zcl-patch.ps1).
An admin approves an update for chosen computers here; each computer then downloads it from Microsoft and installs it by itself.
Servers only report. Nothing restarts a computer: an update that needs it waits for the next restart. */
const W_COLS = ["Computer ID", "Computer", "Reported", "System", "Build", "Last installed", "Restart due", "Error", "Missing"]; // Missing: JSON list of [KB, kind, released, installed but waiting for a restart, title]
const X_COLS = ["KB", "Title", "Computer ID", "Computer", "State", "By", "When", "ID", "Result"]; // State: go, or done. Result: ok, restart, failed or none (not needed)
const X_KEEP = 3000;
function patchMiss_(v) { try { const l = JSON.parse(v || "[]"); return Array.isArray(l) ? l : []; } catch (x) { return []; } }
function patchRows_(n) { return sh_(n) ? rows_(n).filter(r => r["Computer ID"]) : []; }

/* Called by push_ on every push. Returns the approved updates the computers still have to do */
function patchPush_(p, b) {
  const g = b.patches; if (!g || typeof g !== "object" || !Array.isArray(g.pcs)) return [];
  const C = sh_("Computers") ? rows_("Computers").filter(c => c.ID) : [], by = {}, srv = {};
  C.forEach(c => { if (c.Kind === "Server") srv[c.ID] = 1; const k = String(c.Name).toUpperCase(); if (!by[k] || Number(c["Last seen"]) > Number(by[k]["Last seen"])) by[k] = c; });
  const l = g.pcs.slice(0, 500).filter(r => r && by[String(r.pc).toUpperCase()]).map(r => { const c = by[String(r.pc).toUpperCase()];
    const miss = (Array.isArray(r.miss) ? r.miss : []).slice(0, 60).filter(m => Array.isArray(m) && /^KB\d{5,8}$/.test(m[0])).map(m => [m[0], ["security", "critical"].includes(m[1]) ? m[1] : "other", (Number(m[2]) || 0) * 1000, Number(m[3]) ? 1 : 0, clean_(m[4], 110)]);
    return { "Computer ID": Number(c.ID), Computer: String(c.Name), Reported: (Number(r.at) || 0) * 1000, System: clean_(r.os, 60), Build: clean_(r.build, 10), "Last installed": (Number(r.last) || 0) * 1000, "Restart due": r.boot === true, Error: clean_(r.err, 20), Missing: JSON.stringify(miss) }; });
  // Nothing is written when nothing changed since last time
  const sum = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(l), Utilities.Charset.UTF_8));
  if (l.length && sum !== p.getProperty("patchSum")) { fill_("Updates", W_COLS, l); p.setProperty("patchSum", sum); }
  const X = patchRows_("Update approvals"), res = g.res && typeof g.res === "object" ? g.res : {}, rep = {}; l.forEach(r => rep[r["Computer ID"]] = r);
  let hit = false;
  X.forEach(x => {
    if (x.State !== "go") return;
    const r = Object.prototype.hasOwnProperty.call(res, x.ID) ? String(res[x.ID]) : "";
    if (["ok", "restart", "failed", "none"].includes(r) && r !== x.Result) { x.Result = r; hit = true; }
    // Finished once the computer said so and its own report, made after the approval, no longer lists the update
    const o = rep[x["Computer ID"]], m = o && patchMiss_(o.Missing).find(m => m[0] === x.KB);
    if (x.Result && x.Result !== "failed" && o && !o.Error && o.Reported > Number(x.When) && !m) { x.State = "done"; x.When = Date.now(); hit = true; }
  });
  if (hit) fill_("Update approvals", X_COLS, X);
  return X.filter(x => x.State === "go" && !srv[x["Computer ID"]] && !["ok", "restart", "failed", "none"].includes(x.Result)).map(x => ({ id: String(x.ID), kb: String(x.KB), pc: Number(x["Computer ID"]) }));
}

function patches_(me) {
  if (!isIT_(me)) return deny_();
  return { ok: true, on: !!sh_("Updates"),
    pcs: patchRows_("Updates").map(r => ({ id: Number(r["Computer ID"]), at: Number(r.Reported), os: String(r.System), build: String(r.Build), last: Number(r["Last installed"]) || 0, boot: r["Restart due"] === true, err: String(r.Error || ""), miss: patchMiss_(r.Missing) })),
    go: patchRows_("Update approvals").map(x => ({ kb: String(x.KB), title: String(x.Title), pc: Number(x["Computer ID"]), name: String(x.Computer), state: x.State, by: String(x.By), at: Number(x.When), res: String(x.Result || "") })) };
}
// Approve an update for computers that are missing it, or take an approval back while the computer hasn't done it yet
function patchGo_(me, b) {
  if (me.Role !== "admin") return deny_();
  const kb = String(b.kb || ""), srv = {}, want = (Array.isArray(b.pcs) ? b.pcs : []).map(Number); if (!/^KB\d{5,8}$/.test(kb) || !want.length) return { ok: false, error: "Choose an update and a computer." };
  let X = patchRows_("Update approvals");
  if (b.on === false) X = X.filter(x => !(x.State === "go" && x.KB === kb && want.includes(Number(x["Computer ID"])) && !["ok", "restart"].includes(x.Result)));
  else {
    if (sh_("Computers")) rows_("Computers").forEach(c => { if (c.Kind === "Server") srv[c.ID] = 1; });
    const L = patchRows_("Updates").filter(r => want.includes(Number(r["Computer ID"])) && !srv[r["Computer ID"]]).map(r => ({ r, m: patchMiss_(r.Missing).find(m => m[0] === kb && !m[3]) })).filter(x => x.m);
    if (!L.length) return { ok: false, error: "No computer you chose is missing that update any more." };
    const ids = L.map(x => Number(x.r["Computer ID"])), busy = {};
    X = X.filter(x => { const same = x.State === "go" && x.KB === kb && ids.includes(Number(x["Computer ID"])); if (same && x.Result !== "failed") busy[x["Computer ID"]] = 1; return !same || x.Result !== "failed"; });
    L.filter(x => !busy[x.r["Computer ID"]]).forEach(x => X.push({ KB: kb, Title: x.m[4], "Computer ID": Number(x.r["Computer ID"]), Computer: String(x.r.Computer), State: "go", By: me.Name, When: Date.now(), ID: Utilities.getUuid(), Result: "" }));
  }
  // Finished ones make room first
  if (X.length > X_KEEP) { let cut = X.length - X_KEEP; X = X.filter(x => !(cut > 0 && x.State === "done" && cut--)); }
  fill_("Update approvals", X_COLS, X); return patches_(me);
}
