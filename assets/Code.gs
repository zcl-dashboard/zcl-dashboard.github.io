/* ZCL IT Assets — Apps Script backend (Google Sheet: Assets, History, Users)
   Same pattern as the other ZCL apps: name + PIN sign-in, one script lock per request,
   every change written to History (this app's own audit log).
   Roles: admin (everything), it (add, edit, check out/in), viewer (read only). */

const ADMIN_NAME = "Kenny Rodgers";
// The "ZCL IT Assets" Google Sheet (owned by zclsystems@gmail.com)
const SHEET_ID = "1DnKjjJV4Bj8NDo4VmSimu8YgumK-COf2yfRuEW0732Y";
const ROLES = ["it", "viewer", "admin"];
const EDIT_ROLES = ["it", "admin"];
const STATUSES = ["Ready", "Deployed", "In repair", "Retired", "Lost / stolen"];
const TAG_PREFIX = "ZCL-IT-";

const ASSET_COLS = ["Tag", "Category", "Make", "Model", "Serial", "Hostname", "Location", "Department", "Status",
  "Assigned to", "Assigned since", "Purchase date", "Cost", "Currency", "Supplier", "Invoice no", "Warranty end", "Notes",
  "Created", "Created by", "Updated", "Removed", "Removed by", "Removed reason"];
const EDITABLE = ["Category", "Make", "Model", "Serial", "Hostname", "Location", "Department", "Purchase date", "Cost",
  "Currency", "Supplier", "Invoice no", "Warranty end", "Notes"];
const DATE_COLS = ["Assigned since", "Purchase date", "Warranty end", "Created", "Updated"];
const USER_COLS = ["Name", "PIN hash", "Role", "Active", "Must change PIN"];
const HIST_COLS = ["When", "Tag", "Who", "Action", "From", "To", "Note"];

/* ---------- Setup (run once from the editor) ---------- */
function setup() {
  const ss = ss_();
  const mk = (name, cols) => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) { sh.appendRow(cols); sh.setFrozenRows(1); sh.getRange(1, 1, 1, cols.length).setFontWeight("bold"); }
    return sh;
  };
  mk("Assets", ASSET_COLS); mk("History", HIST_COLS);
  const u = mk("Users", USER_COLS);
  if (u.getLastRow() < 2) u.appendRow([ADMIN_NAME, hash_(ADMIN_NAME, "1234"), "admin", true, true]);
  const s1 = ss.getSheetByName("Sheet1"); if (s1 && s1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s1);
}

/* ---------- Web entry points ---------- */
function doGet(e) {
  if (e.parameter.action === "names") return out_({ ok: true, names: users_().filter(u => u.Active === true).map(u => u.Name).sort() });
  return out_({ ok: true, app: "ZCL IT Assets" });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: "Bad request." }); }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const me = auth_(b.name, b.pin);
    if (!me) return out_({ ok: false, error: "Wrong name or PIN." });
    const A = {
      login: () => ({ ok: true, role: me.Role, mustChange: me["Must change PIN"] === true }),
      changePin: () => changePin_(me, b.newPin),
      data: () => data_(me),
      saveAsset: () => saveAsset_(me, b.asset || {}),
      checkOut: () => checkOut_(me, b.tag, b.person, b.location, b.department, b.note),
      checkIn: () => checkIn_(me, b.tag, b.status, b.location, b.note),
      setStatus: () => setStatus_(me, b.tag, b.status, b.note),
      removeAsset: () => removeAsset_(me, b.tag, b.reason),
      auditLog: () => auditLog_(me, b.limit),
      listUsers: () => me.Role === "admin" ? { ok: true, users: users_().map(u => ({ name: u.Name, role: u.Role, active: u.Active === true })) } : deny_(),
      saveUser: () => saveUser_(me, b.user || {}),
      toggleUser: () => toggleUser_(me, b.target)
    };
    if (!A[b.action]) return out_({ ok: false, error: "Unknown action." });
    if (me["Must change PIN"] === true && !["login", "changePin"].includes(b.action)) return out_({ ok: false, error: "Choose your own PIN first." });
    return out_(A[b.action]());
  } catch (err) {
    return out_({ ok: false, error: String(err.message || err) });
  } finally { try { lock.releaseLock(); } catch (e2) {} }
}

/* ---------- Helpers ---------- */
function ss_() { return SpreadsheetApp.getActive() || SpreadsheetApp.openById(SHEET_ID); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function deny_() { return { ok: false, error: "You don't have permission for that." }; }
function sh_(n) { return ss_().getSheetByName(n); }
function hash_(name, pin) {
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "zcl-assets|" + String(name).trim().toLowerCase() + "|" + pin);
  return raw.map(b => ("0" + (b & 255).toString(16)).slice(-2)).join("");
}
function rows_(name) {
  const sh = sh_(name), v = sh.getDataRange().getValues(), h = v.shift();
  return v.map((r, i) => { const o = { _row: i + 2 }; h.forEach((k, j) => o[k] = r[j]); return o; });
}
function users_() { return rows_("Users"); }
function auth_(name, pin) {
  if (!name || !pin) return null;
  const u = users_().find(x => x.Name === name && x.Active === true);
  return u && u["PIN hash"] === hash_(name, pin) ? u : null;
}
function toDate_(v) {
  if (!v) return "";
  if (v instanceof Date) return v;
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : "";
}
function ms_(v) { return v instanceof Date ? v.getTime() : (v || ""); }
function num_(v) { const n = Number(String(v ?? "").replace(/[, ]/g, "")); return v === "" || v == null || isNaN(n) ? "" : n; }
function clean_(v) { return String(v ?? "").trim().slice(0, 300); }
function history_(tag, who, action, from, to, note) {
  sh_("History").appendRow([new Date(), tag, who, action, from || "", to || "", note || ""]);
}
function writeRow_(row, obj) {
  sh_("Assets").getRange(row, 1, 1, ASSET_COLS.length).setValues([ASSET_COLS.map(k => obj[k] === undefined ? "" : obj[k])]);
}
function find_(tag) { return rows_("Assets").find(a => a.Tag === tag && a.Removed !== true); }
function nextTag_() {
  const n = rows_("Assets").reduce((m, a) => Math.max(m, Number(String(a.Tag).replace(TAG_PREFIX, "")) || 0), 0) + 1;
  return TAG_PREFIX + String(n).padStart(4, "0");
}

/* ---------- Data ---------- */
function data_(me) {
  const assets = rows_("Assets").filter(a => a.Tag && a.Removed !== true).map(a => {
    const o = {}; ASSET_COLS.slice(0, 21).forEach(k => o[k] = DATE_COLS.includes(k) ? ms_(a[k]) : a[k]); return o;
  });
  const hs = sh_("History"), last = hs.getLastRow();
  const from = Math.max(2, last - 3000 + 1);
  const history = last < 2 ? [] : hs.getRange(from, 1, last - from + 1, 7).getValues()
    .map(r => ({ When: ms_(r[0]), Tag: r[1], Who: r[2], Action: r[3], From: r[4], To: r[5], Note: r[6] }));
  return { ok: true, role: me.Role, assets, history };
}

/* ---------- Assets ---------- */
function saveAsset_(me, x) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const f = {};
  EDITABLE.forEach(k => { if (x[k] !== undefined) f[k] = clean_(x[k]); });
  if (!f.Category) return { ok: false, error: "Pick a category." };
  if (!f.Make && !f.Model) return { ok: false, error: "Enter the make or model." };
  f["Purchase date"] = toDate_(f["Purchase date"]); f["Warranty end"] = toDate_(f["Warranty end"]);
  f.Cost = num_(f.Cost); f.Currency = f.Currency || "TZS";
  if (f.Serial) {
    const dup = rows_("Assets").find(a => a.Removed !== true && a.Tag !== x.Tag && String(a.Serial).toLowerCase() === f.Serial.toLowerCase());
    if (dup) return { ok: false, error: "Serial " + f.Serial + " is already on " + dup.Tag + "." };
  }
  const now = new Date();
  if (x.Tag) {
    const a = find_(x.Tag);
    if (!a) return { ok: false, error: "Asset not found." };
    const changed = EDITABLE.filter(k => String(ms_(a[k])) !== String(ms_(f[k])) && f[k] !== undefined);
    const row = Object.assign({}, a, f, { Updated: now });
    writeRow_(a._row, row);
    if (changed.length) history_(a.Tag, me.Name, "Edited", "", "", changed.join(", "));
    return { ok: true, tag: a.Tag };
  }
  const tag = nextTag_();
  sh_("Assets").appendRow(ASSET_COLS.map(k => ({ ...f, Tag: tag, Status: "Ready", Created: now, "Created by": me.Name, Updated: now, Removed: false })[k] ?? ""));
  history_(tag, me.Name, "Added", "", "Ready", [f.Make, f.Model].filter(Boolean).join(" "));
  return { ok: true, tag };
}

function checkOut_(me, tag, person, location, department, note) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const a = find_(tag); person = clean_(person);
  if (!a) return { ok: false, error: "Asset not found." };
  if (a.Status !== "Ready") return { ok: false, error: tag + " is " + a.Status + ". Only Ready assets can be checked out." };
  if (person.length < 3) return { ok: false, error: "Enter who is receiving it." };
  const now = new Date();
  writeRow_(a._row, Object.assign({}, a, { Status: "Deployed", "Assigned to": person, "Assigned since": now,
    Location: clean_(location) || a.Location, Department: clean_(department) || a.Department, Updated: now }));
  history_(tag, me.Name, "Checked out", "", person, clean_(note));
  return { ok: true };
}

function checkIn_(me, tag, status, location, note) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const a = find_(tag);
  if (!a) return { ok: false, error: "Asset not found." };
  if (a.Status !== "Deployed") return { ok: false, error: tag + " is not checked out." };
  status = status || "Ready";
  if (!["Ready", "In repair"].includes(status)) return { ok: false, error: "Return it as Ready or In repair." };
  const now = new Date();
  writeRow_(a._row, Object.assign({}, a, { Status: status, "Assigned to": "", "Assigned since": "", Location: clean_(location) || a.Location, Updated: now }));
  history_(tag, me.Name, "Checked in", a["Assigned to"], status, clean_(note));
  return { ok: true };
}

function setStatus_(me, tag, status, note) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const a = find_(tag);
  if (!a) return { ok: false, error: "Asset not found." };
  if (!STATUSES.includes(status) || status === "Deployed") return { ok: false, error: "Use Check out to deploy an asset." };
  if (a.Status === "Deployed") return { ok: false, error: "Check it in first." };
  if (["Retired", "Lost / stolen"].includes(status) && !clean_(note)) return { ok: false, error: "Add a note saying why." };
  writeRow_(a._row, Object.assign({}, a, { Status: status, Updated: new Date() }));
  history_(tag, me.Name, "Status", a.Status, status, clean_(note));
  return { ok: true };
}

// Admin only. The row stays in the sheet (flagged Removed) so the audit trail still makes sense.
function removeAsset_(me, tag, reason) {
  if (me.Role !== "admin") return deny_();
  const a = find_(tag);
  if (!a) return { ok: false, error: "Asset not found." };
  if (clean_(reason).length < 3) return { ok: false, error: "Give a reason." };
  writeRow_(a._row, Object.assign({}, a, { Removed: true, "Removed by": me.Name, "Removed reason": clean_(reason), Updated: new Date() }));
  history_(tag, me.Name, "Removed", a.Status, "", clean_(reason));
  return { ok: true };
}

/* ---------- Audit log (IT + admin) ---------- */
function auditLog_(me, limit) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const sh = sh_("History"), last = sh.getLastRow();
  if (last < 2) return { ok: true, rows: [] };
  const n = Math.min(Number(limit) || 2000, 5000), from = Math.max(2, last - n + 1);
  const label = {};
  rows_("Assets").forEach(a => { if (a.Tag) label[a.Tag] = [a.Make, a.Model].filter(Boolean).join(" ") + (a.Removed === true ? " (removed)" : ""); });
  return { ok: true, rows: sh.getRange(from, 1, last - from + 1, 7).getValues().reverse().map(r => ({
    when: ms_(r[0]), record: r[1] === "-" ? "Users" : r[1] + (label[r[1]] ? " · " + label[r[1]] : ""), by: r[2], action: r[3],
    details: [r[4] || r[5] ? (r[4] || "—") + " → " + (r[5] || "—") : "", r[6] ? String(r[6]) : ""].filter(Boolean).join(" · ") })) };
}

/* ---------- Users ---------- */
function changePin_(me, p) {
  if (!/^\d{4,6}$/.test(String(p || ""))) return { ok: false, error: "PIN must be 4–6 digits." };
  const sh = sh_("Users");
  sh.getRange(me._row, 2).setValue(hash_(me.Name, p)); sh.getRange(me._row, 5).setValue(false);
  return { ok: true };
}
function saveUser_(me, u) {
  if (me.Role !== "admin") return deny_();
  const name = String(u.name || "").trim();
  if (name.length < 3) return { ok: false, error: "Enter the full name." };
  if (!ROLES.includes(u.role)) return { ok: false, error: "Pick a role." };
  if (u.pin && !/^\d{4,6}$/.test(u.pin)) return { ok: false, error: "Temporary PIN must be 4–6 digits." };
  const sh = sh_("Users"), ex = users_().find(x => x.Name.toLowerCase() === name.toLowerCase());
  if (ex) {
    sh.getRange(ex._row, 3).setValue(u.role);
    if (u.pin) { sh.getRange(ex._row, 2).setValue(hash_(ex.Name, u.pin)); sh.getRange(ex._row, 5).setValue(true); }
    history_("-", me.Name, "User updated", "", ex.Name, u.role + (u.pin ? ", PIN reset" : ""));
    return { ok: true, updated: true };
  }
  if (!u.pin) return { ok: false, error: "Give them a temporary PIN." };
  sh.appendRow([name, hash_(name, u.pin), u.role, true, true]);
  history_("-", me.Name, "User added", "", name, u.role);
  return { ok: true };
}
function toggleUser_(me, name) {
  if (me.Role !== "admin") return deny_();
  if (name === me.Name) return { ok: false, error: "You can't switch off your own account." };
  const u = users_().find(x => x.Name === name);
  if (!u) return { ok: false, error: "Not found." };
  sh_("Users").getRange(u._row, 4).setValue(!(u.Active === true));
  history_("-", me.Name, u.Active === true ? "User switched off" : "User switched on", "", name, "");
  return { ok: true };
}
