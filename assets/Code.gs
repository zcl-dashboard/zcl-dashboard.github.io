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
// Step 3: licences, accessories & consumables, maintenance (History "Tag" column also holds LIC-/ITM-/MNT- ids)
const LIC_COLS = ["ID", "Software", "Edition", "Seats", "Product key", "Supplier", "Purchase date", "Cost", "Currency", "Expiry", "Notes",
  "Created", "Created by", "Updated", "Removed", "Removed by", "Removed reason"];
const LIC_EDIT = ["Software", "Edition", "Seats", "Product key", "Supplier", "Purchase date", "Cost", "Currency", "Expiry", "Notes"];
const SEAT_COLS = ["Seat ID", "License ID", "Assigned to", "Asset tag", "Since", "Released", "Released by"];
const ITEM_COLS = ["ID", "Kind", "Name", "Category", "In stock", "Min stock", "Location", "Supplier", "Unit cost", "Currency", "Notes",
  "Created", "Created by", "Updated", "Removed", "Removed by", "Removed reason"];
const ITEM_EDIT = ["Kind", "Name", "Category", "Min stock", "Location", "Supplier", "Unit cost", "Currency", "Notes"];
const ISSUE_COLS = ["Issue ID", "Item ID", "Issued to", "Qty", "When", "By", "Returned", "Returned when", "Returned by"];
const KINDS = ["Accessory", "Consumable"];   // accessories come back (mouse, headset); consumables don't (toner, cables)
const MNT_COLS = ["ID", "Tag", "Type", "Title", "Done by", "Start", "End", "Cost", "Currency", "Status", "Notes", "Created", "Created by", "Updated"];
const MNT_TYPES = ["Repair", "Service", "Upgrade", "Inspection", "Software", "Other"];

/* ---------- Setup (run once from the editor) ---------- */
function setup() {
  const ss = ss_();
  ensureSheets_();
  const u = sh_("Users");
  if (u.getLastRow() < 2) u.appendRow([ADMIN_NAME, hash_(ADMIN_NAME, "1234"), "admin", true, true]);
  const s1 = ss.getSheetByName("Sheet1"); if (s1 && s1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s1);
}
// Creates any missing tab with its headers, so new features work on the live sheet without re-running setup
function ensureSheets_() {
  const ss = ss_();
  [["Assets", ASSET_COLS], ["History", HIST_COLS], ["Users", USER_COLS], ["Licenses", LIC_COLS], ["Seats", SEAT_COLS],
   ["Items", ITEM_COLS], ["Issues", ISSUE_COLS], ["Maintenance", MNT_COLS]].forEach(([name, cols]) => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) { sh.appendRow(cols); sh.setFrozenRows(1); sh.getRange(1, 1, 1, cols.length).setFontWeight("bold"); }
  });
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
    ensureSheets_();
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
      saveLicense: () => saveLicense_(me, b.lic || {}),
      removeLicense: () => removeRec_(me, "Licenses", LIC_COLS, b.id, b.reason),
      assignSeat: () => assignSeat_(me, b.id, b.person, b.tag),
      releaseSeat: () => releaseSeat_(me, b.seatId),
      saveItem: () => saveItem_(me, b.item || {}),
      removeItem: () => removeRec_(me, "Items", ITEM_COLS, b.id, b.reason),
      restock: () => restock_(me, b.id, b.qty, b.note),
      issueItem: () => issueItem_(me, b.id, b.person, b.qty, b.note),
      returnItem: () => returnItem_(me, b.issueId),
      saveMaint: () => saveMaint_(me, b.m || {}),
      completeMaint: () => completeMaint_(me, b.id, b.end, b.cost, b.note, b.assetStatus),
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
  const edit = EDIT_ROLES.includes(me.Role);
  const plain = (name, cols, dates) => rows_(name).filter(r => r[cols[0]] && r.Removed !== true).map(r => {
    const o = {}; cols.forEach(k => { if (!/^Removed/.test(k)) o[k] = dates.includes(k) ? ms_(r[k]) : r[k]; }); return o; });
  const licenses = plain("Licenses", LIC_COLS, ["Purchase date", "Expiry", "Created", "Updated"]);
  if (!edit) licenses.forEach(l => { if (l["Product key"]) l["Product key"] = "•••• hidden"; });   // keys are for IT only
  const seats = rows_("Seats").filter(r => r["Seat ID"] && r.Released !== true).map(r => ({ "Seat ID": r["Seat ID"], "License ID": r["License ID"],
    "Assigned to": r["Assigned to"], "Asset tag": r["Asset tag"], Since: ms_(r.Since) }));
  const items = plain("Items", ITEM_COLS, ["Created", "Updated"]);
  const issues = rows_("Issues").filter(r => r["Issue ID"]).map(r => ({ "Issue ID": r["Issue ID"], "Item ID": r["Item ID"], "Issued to": r["Issued to"],
    Qty: r.Qty, When: ms_(r.When), By: r.By, Returned: r.Returned === true ? true : r.Returned === false ? false : "", "Returned when": ms_(r["Returned when"]) }));
  const maint = rows_("Maintenance").filter(r => r.ID).map(r => { const o = {}; MNT_COLS.forEach(k => o[k] = ["Start", "End", "Created", "Updated"].includes(k) ? ms_(r[k]) : r[k]); return o; });
  return { ok: true, role: me.Role, assets, history, licenses, seats, items, issues, maint };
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
  rows_("Licenses").forEach(l => { if (l.ID) label[l.ID] = [l.Software, l.Edition].filter(Boolean).join(" ") + (l.Removed === true ? " (removed)" : ""); });
  rows_("Items").forEach(i => { if (i.ID) label[i.ID] = i.Name + (i.Removed === true ? " (removed)" : ""); });
  rows_("Maintenance").forEach(m => { if (m.ID) label[m.ID] = m.Title + " · " + m.Tag; });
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

/* ---------- Shared helpers for step 3 ---------- */
function writeGen_(name, cols, row, obj) {
  sh_(name).getRange(row, 1, 1, cols.length).setValues([cols.map(k => obj[k] === undefined || obj[k] === null ? "" : obj[k])]);
}
function appendGen_(name, cols, obj) { sh_(name).appendRow(cols.map(k => obj[k] === undefined || obj[k] === null ? "" : obj[k])); }
function nextId_(name, key, prefix) {
  const n = rows_(name).reduce((m, r) => Math.max(m, Number(String(r[key]).replace(prefix, "")) || 0), 0) + 1;
  return prefix + String(n).padStart(4, "0");
}
function findRec_(name, key, id) { return rows_(name).find(r => r[key] === id && r.Removed !== true); }
function int_(v) { const n = num_(v); return n === "" ? "" : Math.floor(n); }

// Admin only, for mistakes; the row stays (flagged Removed) so the audit log still reads right
function removeRec_(me, name, cols, id, reason) {
  if (me.Role !== "admin") return deny_();
  const r = findRec_(name, "ID", id);
  if (!r) return { ok: false, error: "Not found." };
  if (clean_(reason).length < 3) return { ok: false, error: "Give a reason." };
  if (name === "Licenses" && rows_("Seats").some(x => x["License ID"] === id && x.Released !== true)) return { ok: false, error: "Release its seats first." };
  if (name === "Items" && rows_("Issues").some(x => x["Item ID"] === id && x.Returned !== true && r.Kind === "Accessory")) return { ok: false, error: "Some are still out with people. Return them first." };
  writeGen_(name, cols, r._row, Object.assign({}, r, { Removed: true, "Removed by": me.Name, "Removed reason": clean_(reason), Updated: new Date() }));
  history_(id, me.Name, "Removed", "", "", clean_(reason));
  return { ok: true };
}

/* ---------- Licences ---------- */
function saveLicense_(me, x) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const f = {};
  LIC_EDIT.forEach(k => { if (x[k] !== undefined) f[k] = clean_(x[k]); });
  if (!f.Software) return { ok: false, error: "Enter the software name." };
  f.Seats = int_(f.Seats);
  if (!(f.Seats >= 1)) return { ok: false, error: "Seats must be 1 or more." };
  f["Purchase date"] = toDate_(f["Purchase date"]); f.Expiry = toDate_(f.Expiry); f.Cost = num_(f.Cost); f.Currency = f.Currency || "TZS";
  const now = new Date();
  if (x.ID) {
    const l = findRec_("Licenses", "ID", x.ID);
    if (!l) return { ok: false, error: "Licence not found." };
    const used = rows_("Seats").filter(r => r["License ID"] === x.ID && r.Released !== true).length;
    if (f.Seats < used) return { ok: false, error: used + " seats are in use. Release some before lowering the count." };
    const changed = LIC_EDIT.filter(k => k !== "Product key" && String(ms_(l[k])) !== String(ms_(f[k])));
    if (String(l["Product key"]) !== String(f["Product key"])) changed.push("Product key");
    writeGen_("Licenses", LIC_COLS, l._row, Object.assign({}, l, f, { Updated: now }));
    if (changed.length) history_(x.ID, me.Name, "Edited", "", "", changed.join(", "));
    return { ok: true, id: x.ID };
  }
  const id = nextId_("Licenses", "ID", "LIC-");
  appendGen_("Licenses", LIC_COLS, Object.assign({}, f, { ID: id, Created: now, "Created by": me.Name, Updated: now, Removed: false }));
  history_(id, me.Name, "Added", "", f.Seats + " seats", f.Software);
  return { ok: true, id };
}
function assignSeat_(me, id, person, tag) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const l = findRec_("Licenses", "ID", id);
  if (!l) return { ok: false, error: "Licence not found." };
  person = clean_(person); tag = clean_(tag).toUpperCase();
  if (!person && !tag) return { ok: false, error: "Give it to a person or a device (asset tag)." };
  if (tag && !find_(tag)) return { ok: false, error: "No asset with tag " + tag + "." };
  const used = rows_("Seats").filter(r => r["License ID"] === id && r.Released !== true);
  if (used.length >= Number(l.Seats)) return { ok: false, error: "All " + l.Seats + " seats are in use." };
  const seat = nextId_("Seats", "Seat ID", "SEAT-");
  appendGen_("Seats", SEAT_COLS, { "Seat ID": seat, "License ID": id, "Assigned to": person, "Asset tag": tag, Since: new Date(), Released: false });
  history_(id, me.Name, "Seat assigned", "", [person, tag].filter(Boolean).join(" · "), "");
  return { ok: true };
}
function releaseSeat_(me, seatId) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const s = rows_("Seats").find(r => r["Seat ID"] === seatId && r.Released !== true);
  if (!s) return { ok: false, error: "Seat not found." };
  writeGen_("Seats", SEAT_COLS, s._row, Object.assign({}, s, { Released: true, "Released by": me.Name }));
  history_(s["License ID"], me.Name, "Seat released", [s["Assigned to"], s["Asset tag"]].filter(Boolean).join(" · "), "", "");
  return { ok: true };
}

/* ---------- Accessories & consumables ---------- */
function saveItem_(me, x) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const f = {};
  ITEM_EDIT.forEach(k => { if (x[k] !== undefined) f[k] = clean_(x[k]); });
  if (!KINDS.includes(f.Kind)) return { ok: false, error: "Pick Accessory or Consumable." };
  if (!f.Name) return { ok: false, error: "Enter the item name." };
  f["Min stock"] = int_(f["Min stock"]); f["Unit cost"] = num_(f["Unit cost"]); f.Currency = f.Currency || "TZS";
  const now = new Date();
  if (x.ID) {
    const it = findRec_("Items", "ID", x.ID);
    if (!it) return { ok: false, error: "Item not found." };
    const changed = ITEM_EDIT.filter(k => String(it[k]) !== String(f[k]));
    writeGen_("Items", ITEM_COLS, it._row, Object.assign({}, it, f, { Updated: now }));
    if (changed.length) history_(x.ID, me.Name, "Edited", "", "", changed.join(", "));
    return { ok: true, id: x.ID };
  }
  const start = int_(x["In stock"]) || 0;
  if (start < 0) return { ok: false, error: "Stock can't be negative." };
  const id = nextId_("Items", "ID", "ITM-");
  appendGen_("Items", ITEM_COLS, Object.assign({}, f, { ID: id, "In stock": start, Created: now, "Created by": me.Name, Updated: now, Removed: false }));
  history_(id, me.Name, "Added", "", start + " in stock", f.Name);
  return { ok: true, id };
}
function restock_(me, id, qty, note) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const it = findRec_("Items", "ID", id); qty = int_(qty);
  if (!it) return { ok: false, error: "Item not found." };
  if (!(qty >= 1)) return { ok: false, error: "Enter how many came in." };
  const now = Number(it["In stock"]) + qty;
  writeGen_("Items", ITEM_COLS, it._row, Object.assign({}, it, { "In stock": now, Updated: new Date() }));
  history_(id, me.Name, "Restocked", it["In stock"], now, "+" + qty + (clean_(note) ? " · " + clean_(note) : ""));
  return { ok: true };
}
function issueItem_(me, id, person, qty, note) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const it = findRec_("Items", "ID", id); qty = int_(qty) || 1; person = clean_(person);
  if (!it) return { ok: false, error: "Item not found." };
  if (person.length < 3) return { ok: false, error: "Enter who is receiving it." };
  if (qty < 1) return { ok: false, error: "Quantity must be 1 or more." };
  if (qty > Number(it["In stock"])) return { ok: false, error: "Only " + it["In stock"] + " in stock." };
  const left = Number(it["In stock"]) - qty;
  writeGen_("Items", ITEM_COLS, it._row, Object.assign({}, it, { "In stock": left, Updated: new Date() }));
  appendGen_("Issues", ISSUE_COLS, { "Issue ID": nextId_("Issues", "Issue ID", "ISS-"), "Item ID": id, "Issued to": person, Qty: qty, When: new Date(), By: me.Name,
    Returned: it.Kind === "Accessory" ? false : "" });
  history_(id, me.Name, "Issued", "", person, qty + " × " + it.Name + (clean_(note) ? " · " + clean_(note) : ""));
  return { ok: true, left };
}
function returnItem_(me, issueId) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const is = rows_("Issues").find(r => r["Issue ID"] === issueId);
  if (!is || is.Returned !== false) return { ok: false, error: "Nothing to return on that line." };
  const it = rows_("Items").find(r => r.ID === is["Item ID"]);
  writeGen_("Issues", ISSUE_COLS, is._row, Object.assign({}, is, { Returned: true, "Returned when": new Date(), "Returned by": me.Name }));
  writeGen_("Items", ITEM_COLS, it._row, Object.assign({}, it, { "In stock": Number(it["In stock"]) + Number(is.Qty), Updated: new Date() }));
  history_(it.ID, me.Name, "Returned", is["Issued to"], "Stock", is.Qty + " × " + it.Name);
  return { ok: true };
}

/* ---------- Maintenance ---------- */
// Logging a repair can move a Ready asset to In repair; completing it moves it back to Ready (or whatever IT picks).
function saveMaint_(me, x) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const a = find_(clean_(x.Tag).toUpperCase());
  if (!a) return { ok: false, error: "Pick an asset." };
  const f = { Tag: a.Tag, Type: clean_(x.Type), Title: clean_(x.Title), "Done by": clean_(x["Done by"]), Start: toDate_(x.Start) || new Date(),
    Cost: num_(x.Cost), Currency: clean_(x.Currency) || "TZS", Notes: clean_(x.Notes) };
  if (!MNT_TYPES.includes(f.Type)) return { ok: false, error: "Pick a type." };
  if (!f.Title) return { ok: false, error: "Say what is being done." };
  const now = new Date();
  if (x.ID) {
    const m = rows_("Maintenance").find(r => r.ID === x.ID);
    if (!m) return { ok: false, error: "Record not found." };
    writeGen_("Maintenance", MNT_COLS, m._row, Object.assign({}, m, f, { Updated: now }));
    history_(x.ID, me.Name, "Edited", "", "", f.Title);
    return { ok: true, id: x.ID };
  }
  const id = nextId_("Maintenance", "ID", "MNT-");
  appendGen_("Maintenance", MNT_COLS, Object.assign({}, f, { ID: id, Status: "Open", Created: now, "Created by": me.Name, Updated: now }));
  history_(a.Tag, me.Name, "Maintenance opened", "", f.Type, f.Title + " (" + id + ")");
  if (x.setRepair === true && a.Status === "Ready") {
    writeRow_(a._row, Object.assign({}, a, { Status: "In repair", Updated: now }));
    history_(a.Tag, me.Name, "Status", "Ready", "In repair", id);
  }
  return { ok: true, id };
}
function completeMaint_(me, id, end, cost, note, assetStatus) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const m = rows_("Maintenance").find(r => r.ID === id);
  if (!m) return { ok: false, error: "Record not found." };
  if (m.Status === "Done") return { ok: false, error: "Already completed." };
  const now = new Date(), c = num_(cost);
  writeGen_("Maintenance", MNT_COLS, m._row, Object.assign({}, m, { Status: "Done", End: toDate_(end) || now, Cost: c === "" ? m.Cost : c,
    Notes: [m.Notes, clean_(note)].filter(Boolean).join(" · "), Updated: now }));
  history_(m.Tag, me.Name, "Maintenance done", "", m.Type, m.Title + " (" + id + ")" + (clean_(note) ? " · " + clean_(note) : ""));
  const a = find_(m.Tag);
  if (a && a.Status === "In repair") {
    const to = ["Ready", "Retired"].includes(assetStatus) ? assetStatus : "Ready";
    writeRow_(a._row, Object.assign({}, a, { Status: to, Updated: now }));
    history_(a.Tag, me.Name, "Status", "In repair", to, id);
  }
  return { ok: true };
}
