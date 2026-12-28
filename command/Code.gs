/* ZCL Command Centre: Apps Script backend (Google Sheet tabs: Tickets, Log, Users).
   Sign-in is name + 6-digit PIN. It returns a token, so the PIN is sent once and never stored on the device.
   Every rule is checked here, not in the page: staff only ever receive their own tickets, without private IT notes.
   Assets are READ from the live ZCL IT Assets sheet and never changed from here.
   Roles: admin (everything + people), it (all tickets), staff (own tickets). */

const ADMIN_NAME = "Kenny Rodgers";
// The "ZCL Command Centre" Google Sheet (owned by zclsystems@gmail.com)
const SHEET_ID = "1oFWO4HUZeJNnBathNjoaa1HA1wkM8VOPiolS0UH6zAM";
const ASSETS_SHEET_ID = "1DnKjjJV4Bj8NDo4VmSimu8YgumK-COf2yfRuEW0732Y";
const ROLES = ["staff", "it", "admin"];
const T_COLS = ["ID", "Kind", "Raised by", "Department", "About", "Summary", "Details", "Impact", "Urgency", "Asset tag",
  "Created", "Status", "Owner", "First reply", "Held ms", "Held since", "Done", "Fix", "Updated"];
const L_COLS = ["When", "Ticket", "Who", "Text", "Private"];
const U_COLS = ["Name", "Department", "Role", "Salt", "PIN hash", "Active", "Must change PIN"];
const TOKEN_SECS = 21600, MAX_FAILS = 5, LOCK_SECS = 900;

/* Run once from the editor. The first PIN is random and shown only in the execution log. */
function setup() {
  [["Tickets", T_COLS], ["Log", L_COLS], ["Users", U_COLS]].forEach(([n, cols]) => {
    const sh = ss_().getSheetByName(n) || ss_().insertSheet(n);
    if (sh.getLastRow() === 0) { sh.appendRow(cols); sh.setFrozenRows(1); }
  });
  if (rows_("Users").length) { console.log("Already set up. Nothing changed."); return; }
  const pin = newPin_();
  addUser_({ name: ADMIN_NAME, dep: "IT", role: "admin" }, pin);
  console.log("First sign-in: " + ADMIN_NAME + ", PIN " + pin);
}

function doGet() { return out_({ ok: true, app: "ZCL Command Centre" }); }
function doPost(e) {
  let b; try { b = JSON.parse(e.postData.contents); } catch (x) { return out_({ ok: false, error: "Bad request." }); }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (b.action === "login") return out_(login_(b));
    const me = session_(b.token);
    if (!me) return out_({ ok: false, expired: true, error: "Please sign in again." });
    if (b.action === "logout") { CacheService.getScriptCache().remove("tok:" + b.token); return out_({ ok: true }); }
    if (b.action === "changePin") return out_(changePin_(me, b));
    if (me["Must change PIN"] === true) return out_({ ok: false, mustChange: true, error: "Choose your own PIN first." });
    const A = { data: () => data_(me), newTicket: () => newTicket_(me, b.t || {}), ticket: () => ticket_(me, b),
      saveUser: () => saveUser_(me, b.u || {}), resetPin: () => resetPin_(me, b.name), toggleUser: () => toggleUser_(me, b.name) };
    return out_(Object.prototype.hasOwnProperty.call(A, b.action) ? A[b.action]() : { ok: false, error: "Unknown action." });
  } catch (err) { console.error(err); return out_({ ok: false, error: "Something went wrong. Try again in a moment." });
  } finally { try { lock.releaseLock(); } catch (x) {} }
}

/* ---------- Sheet helpers ---------- */
function ss_() { return SpreadsheetApp.openById(SHEET_ID); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function sh_(n) { return ss_().getSheetByName(n); }
function table_(sh) { const v = sh.getDataRange().getValues(), h = v.shift(); return v.map((r, i) => { const o = { _row: i + 2 }; h.forEach((k, j) => o[k] = r[j]); return o; }); }
function rows_(n) { return table_(sh_(n)); }
// Typed text must stay text: Sheets would run "=..." as a formula and turn "1-2" into a date
function txt_(v) { return typeof v === "string" && /^[=+\-@'\d]/.test(v) ? "'" + v : v; }
function line_(cols, o) { return cols.map(k => txt_(o[k] === undefined || o[k] === null ? "" : o[k])); }
function write_(n, cols, o) { sh_(n).getRange(o._row, 1, 1, cols.length).setValues([line_(cols, o)]); }
function clean_(v, max) { return String(v === undefined || v === null ? "" : v).trim().slice(0, max || 100); }
function same_(a, b) { return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); }
function deny_() { return { ok: false, error: "You don't have permission for that." }; }
function isIT_(me) { return me.Role === "it" || me.Role === "admin"; }

/* ---------- Sign-in ---------- */
function hash_(salt, pin) {
  let h = salt + "|" + pin;
  for (let i = 0; i < 200; i++) h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + h));
  return h;
}
function newPin_() { return String(parseInt(Utilities.getUuid().replace(/-/g, "").slice(0, 12), 16) % 900000 + 100000); }
function weak_(p) { return !/^\d{6}$/.test(p) || /^(\d)\1+$/.test(p) || "0123456789".includes(p) || "9876543210".includes(p); }
function user_(name) { return rows_("Users").find(u => same_(u.Name, name)); }
function login_(b) {
  const c = CacheService.getScriptCache(), key = "fail:" + clean_(b.name).toLowerCase().replace(/\s+/g, "_"), fails = Number(c.get(key) || 0);
  if (fails >= MAX_FAILS) return { ok: false, error: "Too many wrong tries. Wait 15 minutes, or ask IT to reset your PIN." };
  const u = user_(clean_(b.name));
  if (!u || u.Active !== true || u["PIN hash"] !== hash_(u.Salt, clean_(b.pin, 20))) { c.put(key, String(fails + 1), LOCK_SECS); return { ok: false, error: "Wrong name or PIN." }; }
  c.remove(key);
  return { ok: true, token: token_(u), mustChange: u["Must change PIN"] === true };
}
// The token carries part of the PIN hash, so changing or resetting a PIN signs out every other device
function token_(u) { const t = Utilities.getUuid() + Utilities.getUuid(); CacheService.getScriptCache().put("tok:" + t, JSON.stringify([u.Name, String(u["PIN hash"]).slice(0, 16)]), TOKEN_SECS); return t; }
function session_(t) {
  if (!t || typeof t !== "string") return null;
  const c = CacheService.getScriptCache(), v = c.get("tok:" + t); if (!v) return null;
  const [name, part] = JSON.parse(v), u = user_(name);
  if (!u || u.Active !== true || String(u["PIN hash"]).slice(0, 16) !== part) return null;
  c.put("tok:" + t, v, TOKEN_SECS); return u;
}
function changePin_(me, b) {
  if (me["PIN hash"] !== hash_(me.Salt, clean_(b.oldPin, 20))) return { ok: false, error: "Your current PIN is wrong." };
  const p = clean_(b.newPin, 20);
  if (weak_(p)) return { ok: false, error: "Use 6 digits that aren't all the same or in order." };
  if (p === clean_(b.oldPin, 20)) return { ok: false, error: "Choose a PIN you haven't just used." };
  me.Salt = Utilities.getUuid(); me["PIN hash"] = hash_(me.Salt, p); me["Must change PIN"] = false; write_("Users", U_COLS, me);
  return { ok: true, token: token_(me) };
}

/* ---------- People (admin only) ---------- */
function addUser_(u, pin) { const salt = Utilities.getUuid(); sh_("Users").appendRow(line_(U_COLS, { Name: u.name, Department: u.dep, Role: u.role, Salt: salt, "PIN hash": hash_(salt, pin), Active: true, "Must change PIN": true })); }
function saveUser_(me, x) {
  if (me.Role !== "admin") return deny_();
  const u = { name: clean_(x.name, 60).replace(/\s+/g, " "), dep: clean_(x.dep, 40), role: x.role };
  if (u.name.length < 3) return { ok: false, error: "Enter the person's full name." };
  if (!ROLES.includes(u.role)) return { ok: false, error: "Pick what they can see." };
  if (user_(u.name) || same_(u.name, "Network alert")) return { ok: false, error: "That name is already used." };
  const pin = newPin_(); addUser_(u, pin); return { ok: true, pin, people: people_() };
}
function resetPin_(me, name) {
  if (me.Role !== "admin") return deny_();
  const u = user_(clean_(name)); if (!u) return { ok: false, error: "Person not found." };
  if (same_(u.Name, me.Name)) return { ok: false, error: "Use Change PIN for your own." };
  const pin = newPin_(); u.Salt = Utilities.getUuid(); u["PIN hash"] = hash_(u.Salt, pin); u["Must change PIN"] = true; write_("Users", U_COLS, u);
  CacheService.getScriptCache().remove("fail:" + u.Name.toLowerCase().replace(/\s+/g, "_"));
  return { ok: true, pin };
}
function toggleUser_(me, name) {
  if (me.Role !== "admin") return deny_();
  const u = user_(clean_(name)); if (!u) return { ok: false, error: "Person not found." };
  if (same_(u.Name, me.Name)) return { ok: false, error: "You can't switch off your own account." };
  u.Active = u.Active !== true; write_("Users", U_COLS, u); return { ok: true, people: people_() };
}
function people_() { return rows_("Users").map(u => ({ name: u.Name, dep: u.Department, role: u.Role, active: u.Active === true })); }

/* ---------- Data ---------- */
function shape_(t, log, it) {
  return { id: t.ID, kind: t.Kind, by: t["Raised by"], dep: t.Department, cat: t.About, sub: t.Summary, det: t.Details, imp: Number(t.Impact), urg: Number(t.Urgency),
    tag: t["Asset tag"], at: t.Created, status: t.Status, owner: t.Owner, reply: t["First reply"] || undefined, held: Number(t["Held ms"]) || 0,
    heldAt: t["Held since"] || undefined, done: t.Done || undefined, fix: t.Fix,
    log: log.filter(l => l.Ticket === t.ID && (it || l.Private !== true)).map(l => ({ t: l.When, who: l.Who, x: l.Text, ...(l.Private === true && { c: 2 }) })) };
}
function assets_(me) {
  let a; try { a = table_(SpreadsheetApp.openById(ASSETS_SHEET_ID).getSheetByName("Assets")); } catch (x) { console.error(x); return null; }
  a = a.filter(r => r.Tag && r.Removed !== true);
  if (!isIT_(me)) a = a.filter(r => same_(r["Assigned to"], me.Name) || (r.Category === "Printer / scanner" && me.Department && same_(r.Department, me.Department)));
  return a.map(r => { const o = { tag: String(r.Tag), name: String(r.Hostname || [r.Make, r.Model].filter(Boolean).join(" ")), make: [r.Make, r.Model].filter(Boolean).join(" "), cat: r.Category, serial: String(r.Serial || "") };
    return isIT_(me) ? { ...o, status: r.Status, who: r["Assigned to"], dep: r.Department, loc: r.Location } : o; });
}
function data_(me) {
  const it = isIT_(me), log = rows_("Log"), T = rows_("Tickets").filter(t => it || same_(t["Raised by"], me.Name)), A = assets_(me);
  const d = { ok: true, me: { name: me.Name, dep: me.Department, role: it ? "it" : "staff", admin: me.Role === "admin" }, T: T.map(t => shape_(t, log, it)).reverse(), A: A || [], assetsDown: !A };
  if (it) d.IT = rows_("Users").filter(u => u.Active === true && isIT_(u)).map(u => u.Name);
  if (me.Role === "admin") d.people = people_();
  return d;
}

/* ---------- Tickets ---------- */
function log_(id, who, x, priv) { sh_("Log").appendRow(line_(L_COLS, { When: Date.now(), Ticket: id, Who: who, Text: x, Private: priv === true })); }
function newTicket_(me, x) {
  const sub = clean_(x.sub, 90), imp = Number(x.imp), urg = Number(x.urg), tag = clean_(x.tag, 20);
  if (!sub) return { ok: false, error: "Write a short summary." };
  if (![1, 2, 3].includes(imp) || ![1, 2, 3].includes(urg) || !["INC", "REQ"].includes(x.kind)) return { ok: false, error: "Fill in every choice." };
  if (tag && !(assets_(me) || []).some(a => a.tag === tag)) return { ok: false, error: "Pick a machine from the list." };
  const n = rows_("Tickets").reduce((m, t) => Math.max(m, Number(String(t.ID).split("-")[1]) || 0), 0) + 1, id = x.kind + "-" + String(n).padStart(4, "0"), now = Date.now();
  sh_("Tickets").appendRow(line_(T_COLS, { ID: id, Kind: x.kind, "Raised by": me.Name, Department: me.Department, About: clean_(x.cat, 40), Summary: sub, Details: clean_(x.det, 1500),
    Impact: imp, Urgency: urg, "Asset tag": tag, Created: now, Status: "New", Owner: "", "Held ms": 0, Updated: now }));
  log_(id, me.Name, "Raised the ticket"); return one_(me, id);
}
function one_(me, id) { return { ok: true, t: shape_(rows_("Tickets").find(t => t.ID === id), rows_("Log"), isIT_(me)) }; }
function ticket_(me, b) {
  const it = isIT_(me), t = rows_("Tickets").find(x => x.ID === b.id), a = b.do, m = clean_(b.msg, 1500), now = Date.now();
  if (!t || (!it && !same_(t["Raised by"], me.Name))) return { ok: false, error: "Ticket not found." };
  const live = !["Resolved", "Closed"].includes(t.Status), STAFF = ["reply", "close", "reopen"];
  if (!it && !STAFF.includes(a)) return deny_();
  if (t.Status === "Closed") return { ok: false, error: "This ticket is closed. Raise a new one." };
  if (["close", "reopen"].includes(a) ? t.Status !== "Resolved" : !["reply", "note"].includes(a) && !live) return { ok: false, error: "The ticket has changed. Refresh and try again." };
  if (["reply", "note", "hold", "fix"].includes(a) && !m) return { ok: false, error: "Write a message first." };
  const resume = () => { if (t.Status === "On hold") { t["Held ms"] = (Number(t["Held ms"]) || 0) + now - t["Held since"]; t["Held since"] = ""; } };
  const touch = () => { if (it) { t["First reply"] = t["First reply"] || now; if (live && !t.Owner) t.Owner = me.Name; } };
  const D = {
    reply() { touch(); if (it && t.Status === "New") t.Status = "In progress"; return m; },
    note() { return m; },
    hold() { if (t.Status === "On hold") return null; touch(); t.Status = "On hold"; t["Held since"] = now; return "On hold: " + m; },
    go() { if (t.Status !== "On hold") return null; resume(); t.Status = "In progress"; return "Started work again"; },
    fix() { touch(); resume(); t.Status = "Resolved"; t.Done = now; t.Fix = m; return "Resolved: " + m; },
    close() { t.Status = "Closed"; return "Closed the ticket"; },
    reopen() { t["Held ms"] = (Number(t["Held ms"]) || 0) + now - t.Done; t.Done = ""; t.Fix = ""; t.Status = "In progress"; return "Reopened: " + (m || "still not working"); },
    own() { const o = clean_(b.v, 60); if (o && !rows_("Users").some(u => u.Name === o && u.Active === true && isIT_(u))) return null;
      t.Owner = o; if (o) { t["First reply"] = t["First reply"] || now; if (t.Status === "New") t.Status = "In progress"; } return o ? "Assigned to " + o : "Removed the owner"; },
    pri() { const p = { Critical: [3, 3], High: [3, 2], Medium: [2, 2], Low: [1, 1] }[b.v]; if (!p) return null; t.Impact = p[0]; t.Urgency = p[1]; return "Priority changed to " + b.v; },
    tag() { const v = clean_(b.v, 20), s = v && (assets_(me) || []).find(x => x.tag === v); if (v && !s) return null; t["Asset tag"] = v; return v ? "Linked to " + s.name + " (" + v + ")" : "Removed the linked machine"; }
  };
  const x = Object.prototype.hasOwnProperty.call(D, a) ? D[a]() : null;
  if (x === null) return { ok: false, error: "That can't be done on this ticket now." };
  t.Updated = now; write_("Tickets", T_COLS, t); log_(t.ID, me.Name, x, a === "note"); return one_(me, t.ID);
}
