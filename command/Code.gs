/* ZCL Command Centre: Apps Script backend (Google Sheet tabs: Tickets, Log, Users, Network, Alerts, Computers, Usage, Apps, App rules, App decisions).
   Sign-in is name + 6-digit PIN. It returns a token, so the PIN is sent once and never stored on the device.
   Every rule is checked here, not in the page: staff only ever receive their own tickets, without private IT notes.
   Assets are READ from the live ZCL IT Assets sheet and never changed from here.
   The office server pushes LibreNMS devices and GLPI computers in with a connection key. Only a hash of that key is kept here.
   Roles: admin (everything + people), it (all tickets), staff (own tickets). */

const ADMIN_NAME = "Kenny Rodgers";
// The "ZCL Command Centre" Google Sheet (owned by zclsystems@gmail.com)
const SHEET_ID = "1oFWO4HUZeJNnBathNjoaa1HA1wkM8VOPiolS0UH6zAM";
const ASSETS_SHEET_ID = "1DnKjjJV4Bj8NDo4VmSimu8YgumK-COf2yfRuEW0732Y";
const ROLES = ["staff", "it", "admin"];
const T_COLS = ["ID", "Kind", "Raised by", "Department", "About", "Summary", "Details", "Impact", "Urgency", "Asset tag",
  "Created", "Status", "Owner", "First reply", "Held ms", "Held since", "Done", "Fix", "Updated"];
const L_COLS = ["When", "Ticket", "Who", "Text", "Private"];
const U_COLS = ["Name", "Department", "Role", "Salt", "PIN hash", "Active", "Must change PIN", "Username"];
const N_COLS = ["ID", "Name", "IP", "Type", "Model", "Serial", "System", "Status", "Reason", "Uptime", "Last polled"];
const A_COLS = ["Key", "Device", "Name", "What", "Level", "Since", "Seen", "Ticket", "Cleared"];
const C_COLS = ["ID", "Name", "Kind", "Make and model", "Serial", "IP", "MAC", "System", "Memory MB", "Disk used %", "User", "Last seen", "Domain",
  "On network", "Gone from GLPI", "Set domain", "Set department", "Set user"]; // the last three are typed by IT and never replaced by the office server
// A domain computer stays on file after GLPI stops listing it. Active means the office server found it on the network in the last 15 minutes
const PC_KEEP = 1000, ACTIVE_MS = 15 * 60000;
const O_COLS = ["IP", "MAC", "Maker", "Private card", "Seen by"]; /* other machines on the network now (cameras, phones...): Seen by is lan or internet */ const G_COLS = ["Key", "IP", "Name", "User", "Computer ID", "Down today", "Up today", "Down week", "Up week", "Down month", "Up month"]; // internet use in MB
const P_COLS = ["Name", "Publisher", "Computers"]; // installed apps, with the IDs of the computers that have each one
const R_COLS = ["App", "Rule", "By", "When"]; // Rule: must or no
const K_COLS = ["App", "Computer ID", "Computer", "Choice", "By", "When", "ID", "Result"]; // Choice: remove, keep, block, new (turned up on that computer, waiting for Block or Let it stay) or gone (was approved for removal and has left the computer). Result: what the computer said: ok, manual, failed or protected
// Never removed or blocked automatically, whatever is approved: every Microsoft and Adobe product, Sage and Tally are always allowed (Kenny, 30 Dec). The script on the computers has the same list
const PROTECTED = /microsoft|adobe|acrobat|kaspersky|check ?point|endpoint security|\btally|\bsage\b|glpi|\.net (framework|runtime|host|sdk|core)|windows desktop runtime|visual c\+\+|driver|chipset|firmware|bios|windows (sdk|defender|update)|microsoft update|edge webview|bitlocker|symantec|sql server/i;
const DEPS = ["Operations", "Finance", "HR", "Admin", "Technical", "Procurement", "Commercial", "IT", "Management"];
const ROBOT = "Network alert"; // the name on tickets that the network opens by itself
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
    if (b.action === "push") return out_(push_(b));
    if (b.action === "secPush") return out_(secPush_(b)); // from the Wazuh server: Security.gs
    if (b.action === "adLogin") return out_(adLogin_(b));
    if (b.action === "pwPush") return out_(pwPush_(b)); // password reminders: Passwords.gs
    if (b.action === "code") return out_(code_(b));
    if (b.action === "hello") { const p = PropertiesService.getScriptProperties(); return out_({ ok: true, ad: p.getProperty("adShow") === "1" ? p.getProperty("adUrl") : "" }); }
    const me = session_(b.token);
    if (!me) return out_({ ok: false, expired: true, error: "Please sign in again." });
    if (b.action === "logout") { CacheService.getScriptCache().remove("tok:" + b.token); return out_({ ok: true }); }
    if (b.action === "changePin") return out_(changePin_(me, b));
    if (me["Must change PIN"] === true && !me._win) return out_({ ok: false, mustChange: true, error: "Choose your own PIN first." });
    const A = { data: () => data_(me), newTicket: () => newTicket_(me, b.t || {}), ticket: () => ticket_(me, b),
      saveUser: () => saveUser_(me, b.u || {}), resetPin: () => resetPin_(me, b.name), toggleUser: () => toggleUser_(me, b.name), newKey: () => newKey_(me),
      setDep: () => setDep_(me, b.dep), setLogin: () => setLogin_(me, b), adKey: () => adKey_(me), adShow: () => adShow_(me, b.on),
      apps: () => apps_(me), appRule: () => appRule_(me, b), appChoice: () => appChoice_(me, b), pcSet: () => pcSet_(me, b), alerts: () => alerts_(me, b), alertTest: () => alertTest_(me), audit: () => audit_(me, b), depAdd: () => depAdd_(me, b), depDel: () => depDel_(me, b), patches: () => patches_(me), patchGo: () => patchGo_(me, b), weekly: () => weekly_(me, b), pw: () => pw_(me), pwTest: () => pwTest_(me, b), sec: () => sec_(me), secKey: () => secKey_(me), secFix: () => secFix_(me, b), secCheck: () => secCheck_(me, b) };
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
  if (!u || u.Active !== true || !u["PIN hash"] || u["PIN hash"] !== hash_(u.Salt, clean_(b.pin, 20))) { c.put(key, String(fails + 1), LOCK_SECS); return { ok: false, error: "Wrong name or PIN." }; }
  c.remove(key);
  // Once Windows sign-in is on the sign-in page, a PIN is only for IT: their way in when the office server is down
  if (u.Role === "staff" && PropertiesService.getScriptProperties().getProperty("adShow") === "1") return { ok: false, error: "Staff sign in with their Windows username and password. Use the Sign in with Windows button." };
  return { ok: true, token: token_(u), mustChange: u["Must change PIN"] === true };
}
// The token carries part of the PIN hash, so changing or resetting a PIN signs out every other device
function token_(u, win) { const t = Utilities.getUuid() + Utilities.getUuid(); CacheService.getScriptCache().put("tok:" + t, JSON.stringify([u.Name, String(u["PIN hash"]).slice(0, 16), win ? 1 : 0]), TOKEN_SECS); return t; }
function session_(t) {
  if (!t || typeof t !== "string") return null;
  const c = CacheService.getScriptCache(), v = c.get("tok:" + t); if (!v) return null;
  const [name, part, win] = JSON.parse(v), u = user_(name);
  if (!u || u.Active !== true || String(u["PIN hash"]).slice(0, 16) !== part) return null;
  c.put("tok:" + t, v, TOKEN_SECS); u._win = !!win; return u;
}
function changePin_(me, b) {
  if (!me["PIN hash"]) return { ok: false, error: "You sign in with your Windows password." };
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
  if (user_(u.name) || same_(u.name, ROBOT) || same_(u.name, CHECKER)) return { ok: false, error: "That name is already used." };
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
function people_() { return rows_("Users").map(u => ({ name: u.Name, dep: u.Department, role: u.Role, active: u.Active === true, login: String(u.Username || ""), pin: !!u["PIN hash"] })); }

/* ---------- Windows sign-in (checked by the office server against the domain controller) ----------
   The office server proves itself with its own key and says who signed in. It gets a code that works once, for two minutes.
   A Windows account opens an IT or admin account only after an admin has linked the two by hand. */
function login__(v) { return clean_(v, 64).toLowerCase(); }
function users_() { const sh = sh_("Users"), v = rows_("Users"); if (sh.getDataRange().getValues()[0].indexOf("Username") < 0) sh.getRange(1, U_COLS.length, 1, 1).setValues([["Username"]]); return v; }
function adLogin_(b) {
  const p = PropertiesService.getScriptProperties(), h = p.getProperty("adHash");
  if (!h || typeof b.key !== "string" || h !== hash_(p.getProperty("adSalt"), b.key)) return { ok: false, error: "Wrong sign-in key." };
  if (b.test === true) { if (!/^https:\/\/(10|172|192)\.\d+\.\d+\.\d+\/$/.test(b.url)) return { ok: false, error: "Bad address." }; p.setProperty("adUrl", b.url); return { ok: true }; }
  const login = login__(b.user), dep = clean_(b.dep, 40), all = users_(); let name = clean_(b.name, 60).replace(/\s+/g, " ");
  if (!/^[a-z0-9][a-z0-9._ -]*$/.test(login)) return { ok: false, error: "Bad request." };
  if (name.length < 3 || same_(name, ROBOT) || same_(name, CHECKER)) name = login;
  let u = all.find(x => same_(x.Username || "", login));
  if (!u) {
    const twin = all.find(x => same_(x.Name, name));
    if (twin && twin.Role !== "staff") return { ok: false, error: "This account has extra rights, so it has to be linked once. Sign in with your PIN, open People and add your Windows username." };
    if (twin && !twin.Username) { twin.Username = login; u = twin; write_("Users", U_COLS, u); }
    else {
      if (twin) name = (name + " (" + login + ")").slice(0, 80);
      if (all.some(x => same_(x.Name, name))) return { ok: false, error: "Your name is already used. Ask IT." };
      u = { Name: name, Department: dep, Role: "staff", Salt: "", "PIN hash": "", Active: true, "Must change PIN": false, Username: login };
      sh_("Users").appendRow(line_(U_COLS, u));
    }
  }
  if (u.Active !== true) return { ok: false, error: "Your helpdesk account is switched off. Ask IT." };
  if (!u.Department && dep) { u.Department = dep; if (u._row) write_("Users", U_COLS, u); }
  const code = Utilities.getUuid() + Utilities.getUuid();
  CacheService.getScriptCache().put("one:" + code, u.Name, 120);
  return { ok: true, code };
}
function code_(b) {
  const c = CacheService.getScriptCache(), k = "one:" + clean_(b.code, 80), name = c.get(k); c.remove(k);
  const u = name && user_(name);
  return u && u.Active === true ? { ok: true, token: token_(u, true) } : { ok: false, error: "That sign-in has expired. Please sign in again." };
}
// Departments: the standard list above plus the ones IT added on the Assets page (script property "deps")
function depsMore_() { try { const l = JSON.parse(PropertiesService.getScriptProperties().getProperty("deps") || "[]"); return Array.isArray(l) ? l : []; } catch (x) { return []; } }
function deps_() { return DEPS.concat(depsMore_()); }
function depsOut_() { return { list: deps_(), more: depsMore_() }; }
function depAdd_(me, b) {
  if (!isIT_(me)) return deny_();
  const n = clean_(b.name, 40).replace(/\s+/g, " "), l = depsMore_();
  if (n.length < 2 || !/^[\p{L}\d][\p{L}\d &.,'()\/-]*$/u.test(n)) return { ok: false, error: "Write the department's name in letters and numbers." };
  const had = deps_().find(d => same_(d, n)); if (had) return { ok: false, error: had + " is already on the list." };
  if (l.length >= 60) return { ok: false, error: "The list is full. Take one off first." };
  l.push(n); PropertiesService.getScriptProperties().setProperty("deps", JSON.stringify(l)); return { ok: true, name: n, deps: depsOut_() };
}
// Only a department IT added, and only while no person, computer or asset is in it
function depDel_(me, b) {
  if (!isIT_(me)) return deny_();
  const l = depsMore_(), n = l.find(d => same_(d, clean_(b.name, 40))); if (!n) return { ok: false, error: "That one can't be taken off." };
  const A = assets_(me); if (!A) return { ok: false, error: "The register couldn't be read just now. Try again in a moment." };
  if (rows_("Users").some(u => same_(u.Department, n)) || (sh_("Computers") && rows_("Computers").some(c => same_(c["Set department"], n))) || A.some(a => same_(a.dep, n))) return { ok: false, error: n + " is in use. Move its people and machines first." };
  PropertiesService.getScriptProperties().setProperty("deps", JSON.stringify(l.filter(d => d !== n))); return { ok: true, name: n, deps: depsOut_() };
}
function setDep_(me, dep) {
  if (me.Department) return { ok: false, error: "Your department is already set. Ask IT to change it." };
  if (!deps_().includes(dep)) return { ok: false, error: "Choose your department." };
  me.Department = dep; write_("Users", U_COLS, me); return { ok: true };
}
function setLogin_(me, b) {
  if (me.Role !== "admin") return deny_();
  const login = login__(b.login), all = users_(), u = all.find(x => same_(x.Name, clean_(b.name))); if (!u) return { ok: false, error: "Person not found." };
  if (login && !/^[a-z0-9][a-z0-9._ -]*$/.test(login)) return { ok: false, error: "Type only the username, without the domain." };
  if (!login && !u["PIN hash"]) return { ok: false, error: "This person has no PIN, so they need the username to sign in." };
  const other = login && all.find(x => x._row !== u._row && same_(x.Username || "", login)); if (other) return { ok: false, error: "That username belongs to " + other.Name + "." };
  u.Username = login; write_("Users", U_COLS, u); return { ok: true, people: people_() };
}
function adKey_(me) {
  if (me.Role !== "admin") return deny_();
  const key = "zcs-" + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ""), salt = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperties({ adSalt: salt, adHash: hash_(salt, key) });
  return { ok: true, key };
}
function adShow_(me, on) {
  if (me.Role !== "admin") return deny_();
  PropertiesService.getScriptProperties().setProperty("adShow", on === true ? "1" : "0"); return { ok: true };
}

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
  const d = { ok: true, me: { name: me.Name, dep: me.Department, role: it ? "it" : "staff", admin: me.Role === "admin", pin: !!me["PIN hash"] }, T: T.map(t => shape_(t, log, it)).reverse(), A: A || [], assetsDown: !A, deps: depsOut_() };
  if (it) d.IT = rows_("Users").filter(u => u.Active === true && isIT_(u)).map(u => u.Name);
  { const p = PropertiesService.getScriptProperties(); d.adUrl = p.getProperty("adShow") === "1" ? p.getProperty("adUrl") : ""; }
  if (it) d.net = net_();
  if (me.Role === "admin") { const p = PropertiesService.getScriptProperties(); d.ad = { key: !!p.getProperty("adHash"), url: p.getProperty("adUrl") || "", show: p.getProperty("adShow") === "1" }; }
  if (me.Role === "admin") d.people = people_(); if (me.Role === "admin") { d.alerts = alertOut_(alertCfg_()); d.weekly = weeklyOut_(); } // Alerts.gs and Weekly.gs
  return d;
}

/* ---------- Tickets ---------- */
function log_(id, who, x, priv) { sh_("Log").appendRow(line_(L_COLS, { When: Date.now(), Ticket: id, Who: who, Text: x, Private: priv === true })); }
function newTicket_(me, x) {
  const sub = clean_(x.sub, 90), imp = Number(x.imp), urg = Number(x.urg), tag = clean_(x.tag, 20);
  if (!sub) return { ok: false, error: "Write a short summary." };
  if (![1, 2, 3].includes(imp) || ![1, 2, 3].includes(urg) || !["INC", "REQ"].includes(x.kind)) return { ok: false, error: "Fill in every choice." };
  if (tag && !(assets_(me) || []).some(a => a.tag === tag)) return { ok: false, error: "Pick a machine from the list." };
  const id = open_(me.Name, me.Department, { kind: x.kind, cat: clean_(x.cat, 40), sub, det: clean_(x.det, 1500), imp, urg, tag }); note_("ticket", "New ticket " + id + " from " + me.Name + (me.Department ? " (" + me.Department + ")" : "") + ": " + sub + ". Priority " + prio_(imp, urg) + "."); flush_(); return one_(me, id);
}
function open_(by, dep, x) {
  const n = rows_("Tickets").reduce((m, t) => Math.max(m, Number(String(t.ID).split("-")[1]) || 0), 0) + 1, id = x.kind + "-" + String(n).padStart(4, "0"), now = Date.now();
  sh_("Tickets").appendRow(line_(T_COLS, { ID: id, Kind: x.kind, "Raised by": by, Department: dep, About: x.cat, Summary: x.sub, Details: x.det,
    Impact: x.imp, Urgency: x.urg, "Asset tag": x.tag, Created: now, Status: "New", Owner: "", "Held ms": 0, Updated: now }));
  log_(id, by, "Raised the ticket"); return id;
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

/* ---------- Network (pushed from the office server every 5 minutes) ---------- */
function tab_(n, cols) { let sh = sh_(n); if (!sh) { sh = ss_().insertSheet(n); sh.appendRow(cols); sh.setFrozenRows(1); } return sh; }
function fill_(n, cols, list) {
  const sh = tab_(n, cols), old = sh.getLastRow() - 1; sh.getRange(1, 1, 1, cols.length).setValues([cols]); // newer columns get their heading too
  if (list.length) sh.getRange(2, 1, list.length, cols.length).setValues(list.map(o => line_(cols, o)));
  if (old > list.length) sh.getRange(list.length + 2, 1, old - list.length, cols.length).clearContent();
}
function newKey_(me) {
  if (me.Role !== "admin") return deny_();
  const key = "zcl-" + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ""), salt = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperties({ pushSalt: salt, pushHash: hash_(salt, key) }); // replaces the old key
  return { ok: true, key };
}
function push_(b) {
  const p = PropertiesService.getScriptProperties(), h = p.getProperty("pushHash");
  if (!h || typeof b.key !== "string" || h !== hash_(p.getProperty("pushSalt"), b.key)) return { ok: false, error: "Wrong connection key." };
  if (b.test === true) return { ok: true };
  if (!Array.isArray(b.devices) || !Array.isArray(b.alerts)) return { ok: false, error: "Bad request." };
  const now = Date.now(), devs = b.devices.slice(0, 300).map(d => ({ ID: Number(d.id) || 0, Name: clean_(d.name, 60), IP: clean_(d.ip, 45), Type: clean_(d.type, 20), Model: clean_(d.hardware, 80),
    Serial: clean_(d.serial, 60), System: clean_(d.os, 40), Status: Number(d.status) === 1 ? "up" : "down", Reason: clean_(d.reason, 60), Uptime: Number(d.uptime) || 0, "Last polled": Number(d.polled) || 0 })).filter(d => d.ID && d.Name);
  const by = {}; devs.forEach(d => by[d.ID] = d);
  // What is wrong right now. A device that is down says it all, so its other alerts are left out.
  const seen = devs.filter(d => d.Status === "down").map(d => ({ Key: "down:" + d.ID, Device: d.ID, Name: d.Name, What: "Not replying", Level: "critical" }))
    .concat(b.alerts.slice(0, 300).map(a => ({ Key: "rule:" + Number(a.id), Device: Number(a.dev), What: clean_(a.name, 90), Level: a.severity === "critical" ? "critical" : "warning" }))
      .filter(a => by[a.Device] && by[a.Device].Status === "up").map(a => ({ ...a, Name: by[a.Device].Name })));
  tab_("Alerts", A_COLS);
  const live = {}; rows_("Tickets").forEach(t => { if (!["Resolved", "Closed"].includes(t.Status)) live[t.ID] = 1; });
  const old = {}; rows_("Alerts").forEach(a => { if (a.Key) old[a.Key] = a; });
  const drops = [], list = seen.map(a => {
    const o = old[a.Key], n = { ...a, Since: now, Seen: 1, Ticket: "", Cleared: "" };
    if (o && !o.Cleared) { n.Since = o.Since; n.Seen = Number(o.Seen) + 1; n.Ticket = o.Ticket; }
    else if (o && live[o.Ticket]) { n.Ticket = o.Ticket; log_(o.Ticket, ROBOT, a.Name + ": " + a.What + " again"); } if (n.Seen === 1 && a.Key.startsWith("down:")) drops.push(a); // a new drop, for the unstable-connection alert
    return n;
  });
  // Seen twice in a row (about 5 minutes) before it opens a ticket, so a short blip doesn't
  const due = list.filter(a => !a.Ticket && a.Seen === 2);
  const raise = (l, sub) => {
    const crit = l.some(a => a.Level === "critical"), fw = l.some(a => a.Key.startsWith("down:") && by[a.Device].Type === "firewall"), s = l.length === 1 && by[l[0].Device].Serial;
    const as = s && (assets_({ Role: "it" }) || []).find(x => same_(x.serial, s));
    const id = open_(ROBOT, "IT", { kind: "INC", cat: "Internet and Wi-Fi", sub: sub.slice(0, 90), det: l.map(a => a.Name + (by[a.Device].IP ? " (" + by[a.Device].IP + ")" : "") + ": " + a.What).join("\n").slice(0, 1500),
      imp: fw || crit ? 3 : 2, urg: fw ? 3 : 2, tag: as ? as.tag : "" });
    l.forEach(a => a.Ticket = id); note_(l.some(a => a.Key.startsWith("down:")) ? "down" : "ticket", (l.length === 1 ? l[0].Name + (by[l[0].Device].IP ? " (" + by[l[0].Device].IP + ")" : "") + ": " + l[0].What.toLowerCase() : sub) + ". Ticket " + id + ".");
  };
  // Many at once usually has one cause, such as a switch: one ticket, not thirty
  if (due.length > 3) raise(due, due.length + " network alerts at the same time"); else due.forEach(a => raise([a], a.Name + ": " + a.What.toLowerCase()));
  const now_ = {}; list.forEach(a => now_[a.Key] = 1);
  Object.values(old).filter(a => !now_[a.Key] && a.Ticket && live[a.Ticket]).forEach(a => {
    if (!a.Cleared) { a.Cleared = now; log_(a.Ticket, ROBOT, a.Name + (String(a.Key).startsWith("down:") ? " is replying again" : ": " + a.What + " has cleared")); if (String(a.Key).startsWith("down:")) note_("down", a.Name + " is replying again. Ticket " + a.Ticket + "."); }
    list.push(a);
  });
  fill_("Network", N_COLS, devs); fill_("Alerts", A_COLS, list);
  if (Array.isArray(b.computers)) { if (b.here === true) p.setProperty("hereAt", String(now)); fill_("Computers", C_COLS, keepPcs_(b.computers.slice(0, 500).map(c => ({ ID: Number(c.id) || 0, Name: clean_(c.name, 60), Kind: ["Laptop", "Server"].includes(c.kind) ? c.kind : "Desktop",
    "Make and model": [clean_(c.maker, 40), clean_(c.model, 60)].filter(Boolean).join(" "), Serial: clean_(c.serial, 60), IP: clean_(c.ip, 45), MAC: clean_(c.mac, 20), System: clean_(c.os, 80),
    "Memory MB": Number(c.ram) || 0, "Disk used %": Number(c.disk) || 0, User: clean_(c.user, 60), "Last seen": Number(c.seen) || 0, Domain: clean_(c.domain, 60), _here: c.here === true })).filter(c => c.ID && c.Name), now)); }
  if (b.usage && Array.isArray(b.usage.list)) {
    const mb = v => Math.round((Number(v) || 0) / 1e4) / 100;
    fill_("Usage", G_COLS, b.usage.list.slice(0, 400).map(r => { const v = Array.isArray(r.v) ? r.v : []; return { Key: clean_(r.key, 40), IP: clean_(r.ip, 45), Name: clean_(r.name, 60), User: clean_(r.user, 60), "Computer ID": Number(r.pc) || 0,
      "Down today": mb(v[0]), "Up today": mb(v[1]), "Down week": mb(v[2]), "Up week": mb(v[3]), "Down month": mb(v[4]), "Up month": mb(v[5]) }; }).filter(r => r.Key));
    const days = {}; Object.keys(b.usage.days || {}).filter(d => /^\d{8}$/.test(d)).slice(-31).forEach(d => days[d] = mb(b.usage.days[d]));
    p.setProperty("usage", JSON.stringify({ days, lost: mb(b.usage.lost) }));
  }
  if (Array.isArray(b.apps)) {
    const l = b.apps.slice(0, 5000).map(a => ({ Name: clean_(a.name, 150), Publisher: clean_(a.maker, 80), Computers: String(a.ids || "").replace(/[^\d,]/g, "").slice(0, 40000) })).filter(a => a.Name && a.Computers);
    // Nothing is written when nothing changed since last time
    const sum = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(l), Utilities.Charset.UTF_8));
    if (sum !== p.getProperty("appsSum")) { fill_("Apps", P_COLS, l); appsGone_(l); appsNew_(l); p.setProperty("appsSum", sum); }
  }
  if (Array.isArray(b.others)) fill_("Other devices", O_COLS, b.others.slice(0, 400).map(o => ({ IP: clean_(o.ip, 45), MAC: clean_(o.mac, 20), Maker: clean_(o.maker, 60), "Private card": o.private === true ? "yes" : "", "Seen by": o.how === "lan" ? "lan" : "internet" })).filter(o => o.IP || o.MAC)); hist_(p, now, devs, b); auditPush_(p, now, b); flaps_(drops, by, now); { const q = Number(p.getProperty("silentFrom")) || 0; if (q) { p.deleteProperty("silentFrom"); note_("silent", "The office server is sending again. It was silent from " + hm_(q) + " to " + hm_(now) + "."); } } p.setProperty("pushAt", String(now)); p.setProperty("remover", b.remover === true ? "1" : ""); flush_();
  let patch = []; try { patch = patchPush_(p, b); } catch (x) { console.error(x); } // Windows updates: Patches.gs
  if (p.getProperty("weeklySet") !== "1") try { weeklyOn_(); } catch (x) { console.error(x); } // the Monday report: Weekly.gs, switched on once
  p.setProperty("updater", b.updater === true ? "1" : "");
  // An office server that doesn't know blocks yet would take one for a removal, so it gets none
  return { ok: true, remove: b.remover === true ? removals_(b.results || {}).filter(j => j.act !== "block" || b.updater === true) : [], update: b.updater === true ? appUps_(b.results || {}) : [], patch }; // update: Fixes.gs
}
/* ---------- Computers on file ----------
   What GLPI says is refreshed every push; what IT typed (Set domain, Set department, Set user) is never touched by it.
   A computer GLPI no longer lists is kept, with the day it went, if it is in the ZCL domain or IT typed something for it. */
function serialOk_(v) { const s = String(v || "").trim().toLowerCase(); return s.length >= 4 && !/^(0+|none|n\/a|unknown|default string|system serial number|to be filled.*|not specified|123456789\d*)$/.test(s) ? s : ""; }
function zcl_(c) { const d = String(c["Set domain"] || c.Domain || ""); return !d || /^tzmofed(\.|$)/i.test(d); }
function keepPcs_(list, now) {
  const old = sh_("Computers") ? rows_("Computers").filter(c => c.ID) : [], byId = {}, bySn = {}, used = {};
  old.forEach(o => { byId[o.ID] = o; const s = serialOk_(o.Serial); if (s && !bySn[s]) bySn[s] = o; });
  const keep = ["On network", "Set domain", "Set department", "Set user"];
  const out = list.map(c => {
    // Same GLPI record, or the same machine under a new GLPI record (reinstalled or deleted and found again)
    let o = byId[c.ID]; const s = serialOk_(c.Serial);
    if ((!o || used[o.ID]) && s && bySn[s] && !used[bySn[s].ID] && !list.some(x => x.ID === bySn[s].ID)) o = bySn[s];
    if (o) { used[o.ID] = 1; keep.forEach(k => c[k] = o[k]); }
    if (c._here) c["On network"] = now;
    c["Gone from GLPI"] = ""; delete c._here; return c;
  });
  old.filter(o => !used[o.ID] && !list.some(c => c.ID === o.ID) && (zcl_(o) || o["Set department"] || o["Set user"]))
    .forEach(o => { if (!o["Gone from GLPI"]) o["Gone from GLPI"] = now; out.push(o); });
  return out.slice(0, PC_KEEP);
}
function pcSet_(me, b) {
  if (!isIT_(me)) return deny_();
  const c = sh_("Computers") && rows_("Computers").find(x => Number(x.ID) === Number(b.id)); if (!c) return { ok: false, error: "That computer is no longer on file. Refresh and try again." };
  const dom = clean_(b.dom, 60), dep = clean_(b.dep, 40).replace(/\s+/g, " "), user = clean_(b.user, 60).replace(/\s+/g, " ");
  if (dom && !/^[a-z0-9][a-z0-9.-]*$/i.test(dom)) return { ok: false, error: "Write the domain like tzmofed.co.tz, or leave it empty." };
  c["Set domain"] = dom; c["Set department"] = dep; c["Set user"] = user; write_("Computers", C_COLS, c);
  return { ok: true, c: pcOut_(c) };
}
function pcOut_(c) {
  return { id: Number(c.ID), name: String(c.Name), type: c.Kind, make: String(c["Make and model"]), serial: String(c.Serial), ip: String(c.IP), mac: String(c.MAC),
    os: String(c.System), ram: Number(c["Memory MB"]) || 0, disk: Number(c["Disk used %"]) || 0, user: String(c.User), seen: Number(c["Last seen"]) || 0, dom: String(c.Domain || ""),
    here: Number(c["On network"]) || 0, gone: Number(c["Gone from GLPI"]) || 0, sdom: String(c["Set domain"] || ""), sdep: String(c["Set department"] || ""), suser: String(c["Set user"] || "") };
}
/* 24 hours of readings for the Overview graphs: one every 15 minutes, 96 kept: [minutes, network devices up, devices, domain computers on the network or -1, internet down and up in Mbps x10, firewall CPU % or -1, other machines or -1] */ const HIST_EVERY = 15, HIST_KEEP = 96; function hist_(p, now, devs, b) { let h = []; try { h = JSON.parse(p.getProperty("hist") || "[]"); } catch (x) {} const bk = b.stats && Array.isArray(b.stats.back) ? b.stats.back : []; if (bk.length > 8 && !p.getProperty("backDone")) { const m0 = Math.floor(now / 60000), ok = x => typeof x === "number" && isFinite(x) && x >= 0 ? Math.round(x) : -1; bk.forEach(r => { if (!Array.isArray(r) || r.length < 4) return; const t = Number(r[0]) || 0; if (t > m0 || m0 - t > HIST_EVERY * HIST_KEEP) return; const v = [ok(r[1]), ok(r[2]), ok(r[3])], e = h.find(x => Math.abs(x[0] - t) < 8); if (e) [4, 5, 6].forEach((k, i) => { if (e[k] < 0) e[k] = v[i]; }); else h.push([t, -1, -1, -1, v[0], v[1], v[2], -1]); }); h.sort((x, y) => x[0] - y[0]); h = h.slice(-HIST_KEEP); p.setProperty("hist", JSON.stringify(h)); p.setProperty("backDone", "1"); } const m = Math.floor(now / 60000), s = b.stats && typeof b.stats === "object" ? b.stats : {}, n = v => typeof v === "number" && isFinite(v) && v >= 0; if (h.length && m - h[h.length - 1][0] < HIST_EVERY - 1) return; const pcs = Array.isArray(b.computers) && b.here === true ? b.computers.filter(c => c.here === true && (!c.domain || /^tzmofed(\.|$)/i.test(String(c.domain)))).length : -1; h.push([m, devs.filter(d => d.Status === "up").length, devs.length, pcs, n(s.down) ? Math.round(s.down * 10) : -1, n(s.up) ? Math.round(s.up * 10) : -1, n(s.cpu) ? Math.round(s.cpu) : -1, Array.isArray(b.others) ? b.others.length : -1]); p.setProperty("hist", JSON.stringify(h.filter(x => m - x[0] <= HIST_EVERY * HIST_KEEP).slice(-HIST_KEEP))); } function net_() {
  const p = PropertiesService.getScriptProperties(), at = Number(p.getProperty("pushAt")) || 0;
  if (!at) return { at: 0, key: !!p.getProperty("pushHash") };
  let U = null; try { U = JSON.parse(p.getProperty("usage") || "null"); } catch (x) {}
  if (U && sh_("Usage")) U.list = rows_("Usage").filter(r => r.Key).map(r => ({ k: String(r.Key), ip: String(r.IP), name: String(r.Name), user: String(r.User), pc: Number(r["Computer ID"]) || 0, v: G_COLS.slice(5).map(c => Number(r[c]) || 0) }));
  return { at, key: true, here: Number(p.getProperty("hereAt")) || 0, active: ACTIVE_MS, U, H: (() => { try { return JSON.parse(p.getProperty("hist") || "[]"); } catch (x) { return []; } })(), O: sh_("Other devices") ? rows_("Other devices").filter(o => o.IP || o.MAC).map(o => ({ ip: String(o.IP), mac: String(o.MAC), maker: String(o.Maker), priv: o["Private card"] === "yes", how: String(o["Seen by"]) })) : [], C: sh_("Computers") ? rows_("Computers").filter(c => c.ID).map(c => ({ id: Number(c.ID), name: String(c.Name), type: c.Kind, make: String(c["Make and model"]), serial: String(c.Serial), ip: String(c.IP), mac: String(c.MAC),
      os: String(c.System), ram: Number(c["Memory MB"]) || 0, disk: Number(c["Disk used %"]) || 0, user: String(c.User), seen: Number(c["Last seen"]) || 0, dom: String(c.Domain || ""), here: Number(c["On network"]) || 0, gone: Number(c["Gone from GLPI"]) || 0, sdom: String(c["Set domain"] || ""), sdep: String(c["Set department"] || ""), suser: String(c["Set user"] || "") })) : [], D: rows_("Network").filter(d => d.ID).map(d => ({ id: Number(d.ID), name: String(d.Name), ip: String(d.IP), kind: d.Type, make: String(d.Model), serial: String(d.Serial), os: String(d.System), up: d.Status === "up", uptime: Number(d.Uptime) || 0, polled: Number(d["Last polled"]) || 0 })),
    L: rows_("Alerts").filter(a => a.Key && !a.Cleared).map(a => ({ dev: Number(a.Device), what: String(a.What), level: a.Level, since: Number(a.Since), tk: a.Ticket })) };
}

/* ---------- Applications: what must be there, what may not, and what was decided about each find ---------- */
function words_(s) { return " " + String(s).toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim() + " "; } // the page matches the same way
function appIds_(v) { return String(v).split(",").map(Number).filter(Boolean); }
function appRows_(n) { return sh_(n) ? rows_(n).filter(r => r.App !== "") : []; }
// An approved removal is finished once the computer stops reporting the app. If it is installed again later, it needs a new decision.
// A new app that leaves the computer before anyone decided needs no decision any more. A block stays, in case the app comes back
function appsGone_(l) {
  const K = appRows_("App decisions"); if (!K.some(k => k.Choice === "remove" || k.Choice === "new")) return;
  const has = {}, seen = {}; l.forEach(a => appIds_(a.Computers).forEach(i => { seen[i] = 1; has[a.Name.toLowerCase() + "|" + i] = 1; }));
  let hit = false; const keep = K.filter(k => {
    const off = (k.Choice === "remove" || k.Choice === "new") && seen[k["Computer ID"]] && !has[String(k.App).toLowerCase() + "|" + k["Computer ID"]];
    if (off && k.Choice === "new") { hit = true; return false; }
    if (off) { k.Choice = "gone"; k.When = Date.now(); hit = true; }
    return true;
  });
  if (hit) fill_("App decisions", K_COLS, keep);
}
/* ---------- New apps (31 Dec 2026) ----------
An app that turns up on a computer for the first time is never blocked by itself: it waits on the Apps page for Block or Let it stay, and an alert says so.
"Apps seen" remembers every app and computer pair ever reported. The first time, everything already installed counts as seen, and so does everything on a computer seen for the first time.
Servers and the always-allowed apps never wait. */
const SEEN = "Apps seen", NEW_NOTE_MAX = 15, SEEN_MAX = 30000;
function appsNew_(l) {
  const now = {}; l.forEach(a => appIds_(a.Computers).forEach(i => now[a.Name.toLowerCase() + "|" + i] = [a.Name, i]));
  const first = !sh_(SEEN), old = {}, pcs = {};
  if (!first) rows_(SEEN).forEach(r => { const k = String(r.Key); if (k) { old[k] = 1; pcs[k.slice(k.lastIndexOf("|") + 1)] = 1; } });
  const add = Object.keys(now).filter(k => !old[k]);
  if (!add.length && !first) return;
  fill_(SEEN, ["Key"], Object.keys(old).concat(add).slice(-SEEN_MAX).map(k => ({ Key: k })));
  if (first) return;
  const K = appRows_("App decisions"), has = {}, srv = {}, names = {};
  K.forEach(k => { if (k.Choice !== "gone") has[String(k.App).toLowerCase() + "|" + k["Computer ID"]] = 1; });
  if (sh_("Computers")) rows_("Computers").forEach(c => { names[c.ID] = String(c.Name); if (c.Kind === "Server") srv[c.ID] = 1; });
  const fresh = add.map(k => now[k]).filter(([n, i]) => pcs[i] && !srv[i] && !PROTECTED.test(n) && !has[n.toLowerCase() + "|" + i]).slice(0, 500);
  if (!fresh.length) return;
  fresh.forEach(([n, i]) => K.push({ App: n, "Computer ID": i, Computer: names[i] || "", Choice: "new", By: "", When: Date.now(), ID: "", Result: "" }));
  fill_("App decisions", K_COLS, K);
  const l1 = fresh.slice(0, NEW_NOTE_MAX).map(([n, i]) => n + " on " + (names[i] || "computer " + i)), more = fresh.length - l1.length;
  note_("newapp", (fresh.length > 1 ? "New apps found: " : "New app found: ") + l1.join("; ") + (more ? "; and " + more + " more" : "") + ". Nothing is blocked until you choose Block or Let it stay on the Apps page.");
}
// The approved removals for the office server to pass on, after noting what the computers reported
function removals_(res) {
  const K = appRows_("App decisions"), srv = {}; let hit = false;
  if (sh_("Computers")) rows_("Computers").forEach(c => { if (c.Kind === "Server") srv[c.ID] = 1; });
  K.forEach(k => {
    if (k.Choice !== "remove" && k.Choice !== "block") return;
    if (!k.ID) { k.ID = Utilities.getUuid(); hit = true; }
    const r = srv[k["Computer ID"]] || PROTECTED.test(k.App) ? "protected" : Object.prototype.hasOwnProperty.call(res, k.ID) && ["ok", "manual", "failed", "protected"].includes(res[k.ID]) ? res[k.ID] : k.Result || "";
    if (r !== (k.Result || "")) { k.Result = r; hit = true; }
  });
  if (hit) fill_("App decisions", K_COLS, K);
  return K.filter(k => (k.Choice === "remove" || k.Choice === "block") && k.Result !== "protected").map(k => ({ id: k.ID, app: String(k.App), pc: Number(k["Computer ID"]), act: k.Choice }));
}
function apps_(me) {
  if (!isIT_(me)) return deny_();
  return { ok: true, got: !!sh_("Apps"), apps: sh_("Apps") ? rows_("Apps").filter(a => a.Name !== "").map(a => ({ name: String(a.Name), maker: String(a.Publisher), ids: appIds_(a.Computers) })) : [],
    rules: appRows_("App rules").map(r => ({ app: String(r.App), rule: r.Rule })),
    picks: appRows_("App decisions").map(k => ({ app: String(k.App), pc: Number(k["Computer ID"]), name: String(k.Computer), choice: k.Choice, by: k.By, at: Number(k.When), res: k.Result || "" })), auto: PropertiesService.getScriptProperties().getProperty("remover") === "1" };
}
function appRule_(me, b) {
  if (me.Role !== "admin") return deny_();
  const app = clean_(b.app, 80); if (!/[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(app)) return { ok: false, error: "Write the name of the application." };
  const R = appRows_("App rules").filter(r => !same_(r.App, app));
  if (b.rule === "must" || b.rule === "no") { if (R.length >= 200) return { ok: false, error: "The list is full." }; R.push({ App: app, Rule: b.rule, By: me.Name, When: Date.now() }); }
  fill_("App rules", R_COLS, R); return apps_(me);
}
function appChoice_(me, b) {
  if (me.Role !== "admin") return deny_();
  const a = sh_("Apps") && rows_("Apps").find(x => same_(x.Name, b.app)), on = a ? appIds_(a.Computers) : [], pcs = (Array.isArray(b.pcs) ? b.pcs : []).map(Number).filter(i => on.includes(i));
  if (!pcs.length || !["remove", "keep", "block", ""].includes(b.choice)) return { ok: false, error: "That app is no longer on that computer." };
  if (b.choice === "block" && PROTECTED.test(a.Name)) return { ok: false, error: "Microsoft, Adobe, Sage, Tally and the security programs are always allowed." };
  if (b.choice === "remove" && !appRows_("App rules").some(r => r.Rule === "no" && words_(a.Name).includes(words_(r.App)))) return { ok: false, error: "Put it on the Not allowed list first." };
  const names = {}; rows_("Computers").forEach(c => names[c.ID] = String(c.Name));
  const K = appRows_("App decisions").filter(k => k.Choice === "gone" || !same_(k.App, a.Name) || !pcs.includes(Number(k["Computer ID"])));
  if (b.choice) pcs.forEach(i => K.push({ App: String(a.Name), "Computer ID": i, Computer: names[i] || "", Choice: b.choice, By: me.Name, When: Date.now(), ID: Utilities.getUuid(), Result: "" }));
  fill_("App decisions", K_COLS, K); return apps_(me);
}
