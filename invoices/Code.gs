/**
 * ZCL Transporter Invoices — Google Apps Script backend
 * -----------------------------------------------------
 * A new, separate dashboard (its own Google Sheet), modelled on the KPMG Clara
 * "Prepared by client" tracker: every transporter invoice is a row with a due
 * date, moving through a status pipeline until it is paid.
 *
 * SET UP (once):
 *  1. Create a new Google Sheet called "ZCL Transporter Invoices" and put its ID in SHEET_ID.
 *  2. Paste this whole file into an Apps Script project (bound to the Sheet, or standalone), Save.
 *  3. (Optional) put the Transporters Sheet ID in TRANSPORTERS_SHEET_ID below so
 *     the transporter list comes from the register. Leave it blank to type names.
 *  4. Run the function "setup" once (Run ▶) and allow access.
 *     It creates the tabs and an admin account: ADMIN_NAME with PIN 1234
 *     (you'll be asked to choose your own PIN at first sign-in).
 *  5. Deploy → New deployment → Web app. Execute as: Me. Who has access: Anyone.
 *     Copy the URL ending in /exec and put it in invoices/index.html (const API).
 *  After any change to this file: Deploy → Manage deployments → Edit → New version.
 */

const ADMIN_NAME = "Kenny Rodgers";
// The invoices Google Sheet (the script can also be bound to it, then this is not needed)
const SHEET_ID = "1RUdfNP243EH72PCk8nWRC_AG1rcgUX5iifDbt-Q_vTQ";
// The ID is the long part of the Transporters Sheet URL: /spreadsheets/d/<THIS PART>/edit
const TRANSPORTERS_SHEET_ID = "";

const ROLES = ["dispatch", "procurement", "finance", "management", "admin"];
const STATUSES = ["Awaiting invoice", "Received", "Under verification", "Query raised", "Approved", "Sent to finance", "Paid", "Cancelled"];
// Who may move an invoice INTO each status (admin may do anything)
const STATUS_ROLES = {
  "Awaiting invoice": ["dispatch", "procurement"],
  "Received": ["dispatch", "procurement", "finance"],
  "Under verification": ["dispatch", "procurement", "finance"],
  "Query raised": ["dispatch", "procurement", "finance"],
  "Approved": ["finance"],
  "Sent to finance": ["finance"],
  "Paid": ["finance"],
  "Cancelled": ["finance"]
};
const EDIT_ROLES = ["dispatch", "procurement", "finance", "admin"];

const INV_COLS = ["ID", "Transporter", "Transporter ID", "Invoice number", "Invoice date", "Received date", "Trip / container ref",
  "Corridor", "Route", "Currency", "Amount", "Agreed amount", "Payment terms (days)", "Due date", "Status", "Query",
  "Document link", "Notes", "Paid date", "Payment ref", "Removed", "Removed reason", "Created", "Created by", "Updated", "Updated by"];
const USER_COLS = ["Name", "PIN hash", "Role", "Active", "Must change PIN"];
const HIST_COLS = ["When", "Invoice ID", "Who", "Action", "From", "To", "Note"];
const DATE_COLS = ["Invoice date", "Received date", "Due date", "Paid date", "Created", "Updated"];

/* ---------- Setup ---------- */
function setup() {
  const ss = ss_();
  const mk = (name, cols) => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) { sh.appendRow(cols); sh.setFrozenRows(1); sh.getRange(1, 1, 1, cols.length).setFontWeight("bold"); }
    return sh;
  };
  mk("Invoices", INV_COLS); mk("History", HIST_COLS);
  const u = mk("Users", USER_COLS);
  if (u.getLastRow() < 2) u.appendRow([ADMIN_NAME, hash_(ADMIN_NAME, "1234"), "admin", true, true]);
  const s1 = ss.getSheetByName("Sheet1"); if (s1 && s1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s1);
}

/* ---------- Web entry points ---------- */
function doGet(e) {
  if (e.parameter.action === "names") return out_({ ok: true, names: users_().filter(u => u.Active).map(u => u.Name).sort() });
  return out_({ ok: true, app: "ZCL Transporter Invoices" });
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
      saveInvoice: () => saveInvoice_(me, b.inv),
      setStatus: () => setStatus_(me, b.id, b.status, b.note, b.extra || {}),
      removeInvoice: () => removeInvoice_(me, b.id, b.reason),
      listUsers: () => me.Role === "admin" ? { ok: true, users: users_().map(u => ({ name: u.Name, role: u.Role, active: u.Active })) } : deny_(),
      saveUser: () => saveUser_(me, b.user),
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
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "zcl-inv|" + String(name).trim().toLowerCase() + "|" + pin);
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
function history_(id, who, action, from, to, note) {
  sh_("History").appendRow([new Date(), id, who, action, from || "", to || "", note || ""]);
}
function writeRow_(sh, row, obj) {
  sh.getRange(row, 1, 1, INV_COLS.length).setValues([INV_COLS.map(k => obj[k] === undefined ? "" : obj[k])]);
}
function dueFrom_(invDate, days) {
  if (!(invDate instanceof Date) || days === "") return "";
  const d = new Date(invDate); d.setDate(d.getDate() + Number(days)); return d;
}

/* ---------- Data ---------- */
function data_(me) {
  const inv = rows_("Invoices").filter(r => r.ID && r.Removed !== true).map(r => {
    const o = {}; INV_COLS.forEach(k => o[k] = DATE_COLS.includes(k) ? ms_(r[k]) : r[k]); delete o.Removed; return o;
  });
  const hist = rows_("History").map(h => ({ When: ms_(h.When), ID: h["Invoice ID"], Who: h.Who, Action: h.Action, From: h.From, To: h.To, Note: h.Note }));
  return { ok: true, role: me.Role, invoices: inv, history: hist, transporters: transporters_() };
}
// Transporter names: from the Transporters register if linked, else names already used here
function transporters_() {
  if (TRANSPORTERS_SHEET_ID) {
    try {
      const sh = SpreadsheetApp.openById(TRANSPORTERS_SHEET_ID).getSheetByName("Transporters");
      const v = sh.getDataRange().getValues(), h = v.shift();
      const iId = h.indexOf("ID"), iCo = h.indexOf("Company"), iSt = h.indexOf("Status"), iRm = h.indexOf("Removed");
      return v.filter(r => r[iCo] && (iRm < 0 || r[iRm] !== true)).map(r => ({ id: iId < 0 ? "" : r[iId], name: r[iCo], status: iSt < 0 ? "" : r[iSt] }));
    } catch (e) { /* fall through to local names */ }
  }
  const seen = {};
  rows_("Invoices").forEach(r => { if (r.Transporter) seen[r.Transporter] = true; });
  return Object.keys(seen).sort().map(n => ({ id: "", name: n, status: "" }));
}

/* ---------- Invoices ---------- */
function saveInvoice_(me, x) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  if (!x || String(x.Transporter || "").trim().length < 2) return { ok: false, error: "Pick the transporter." };
  const sh = sh_("Invoices"), all = rows_("Invoices");
  const invNo = String(x["Invoice number"] || "").trim();
  if (invNo) {
    const dup = all.find(r => r.Removed !== true && r.ID !== x.ID && String(r["Invoice number"]).trim().toLowerCase() === invNo.toLowerCase()
      && String(r.Transporter).trim().toLowerCase() === String(x.Transporter).trim().toLowerCase());
    if (dup) return { ok: false, error: `Invoice ${invNo} from ${x.Transporter} is already logged.` };
  }
  const now = new Date();
  const fields = {
    Transporter: String(x.Transporter).trim(), "Transporter ID": x["Transporter ID"] || "", "Invoice number": invNo,
    "Invoice date": toDate_(x["Invoice date"]), "Received date": toDate_(x["Received date"]),
    "Trip / container ref": x["Trip / container ref"] || "", Corridor: x.Corridor || "", Route: x.Route || "",
    Currency: x.Currency || "USD", Amount: num_(x.Amount), "Agreed amount": num_(x["Agreed amount"]),
    "Payment terms (days)": num_(x["Payment terms (days)"]), "Document link": x["Document link"] || "", Notes: x.Notes || ""
  };
  fields["Due date"] = dueFrom_(fields["Invoice date"], fields["Payment terms (days)"]);
  if (x.ID) {
    const r = all.find(r => r.ID === x.ID && r.Removed !== true);
    if (!r) return { ok: false, error: "Invoice not found." };
    if (["Paid", "Cancelled"].includes(r.Status) && me.Role !== "admin") return { ok: false, error: `It's ${r.Status.toLowerCase()} — only admin can change it now.` };
    const merged = Object.assign({}, r, fields, { Updated: now, "Updated by": me.Name });
    const changed = Object.keys(fields).filter(k => String(ms_(r[k])) !== String(ms_(fields[k])));
    // Adding the invoice number to an expected invoice means it has arrived
    if (r.Status === "Awaiting invoice" && invNo) { merged.Status = "Received"; if (!merged["Received date"]) merged["Received date"] = now; }
    writeRow_(sh, r._row, merged);
    if (changed.length) history_(x.ID, me.Name, "Edited", "", "", changed.join(", "));
    if (merged.Status !== r.Status) history_(x.ID, me.Name, "Status", r.Status, merged.Status, "Invoice details added");
    return { ok: true, id: x.ID };
  }
  const id = "INV-" + Utilities.formatDate(now, "Africa/Dar_es_Salaam", "yyMMdd") + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const status = invNo || fields.Amount !== "" ? "Received" : "Awaiting invoice";
  if (status === "Received" && !fields["Received date"]) fields["Received date"] = now;
  writeRow_(sh, sh.getLastRow() + 1, Object.assign({ ID: id, Status: status, Created: now, "Created by": me.Name, Updated: now, "Updated by": me.Name }, fields));
  history_(id, me.Name, "Logged", "", status, "");
  return { ok: true, id };
}

function setStatus_(me, id, status, note, extra) {
  if (!STATUSES.includes(status)) return { ok: false, error: "Unknown status." };
  if (me.Role !== "admin" && !(STATUS_ROLES[status] || []).includes(me.Role)) return { ok: false, error: `Your role can't mark invoices “${status}”.` };
  const r = rows_("Invoices").find(r => r.ID === id && r.Removed !== true);
  if (!r) return { ok: false, error: "Invoice not found." };
  if (r.Status === status) return { ok: true };
  if (["Paid", "Cancelled"].includes(r.Status) && me.Role !== "admin") return { ok: false, error: `It's already ${r.Status.toLowerCase()}.` };
  if (status === "Query raised" && String(note || "").trim().length < 3) return { ok: false, error: "Say what the query is." };
  if (status === "Approved" && (r.Amount === "" || !r["Invoice number"])) return { ok: false, error: "Add the invoice number and amount before approving." };
  if (status === "Cancelled" && String(note || "").trim().length < 3) return { ok: false, error: "Give a reason for cancelling." };
  const sh = sh_("Invoices"), now = new Date();
  const upd = { Status: status, Updated: now, "Updated by": me.Name };
  if (status === "Query raised") upd.Query = String(note).trim();
  if (status === "Received" && !r["Received date"]) upd["Received date"] = now;
  if (status === "Paid") { upd["Paid date"] = toDate_(extra.paidDate) || now; upd["Payment ref"] = extra.paymentRef || ""; }
  writeRow_(sh, r._row, Object.assign({}, r, upd));
  history_(id, me.Name, "Status", r.Status, status, note || (status === "Paid" && extra.paymentRef ? "Ref " + extra.paymentRef : ""));
  return { ok: true };
}

function removeInvoice_(me, id, reason) {
  if (me.Role !== "admin") return deny_();
  if (String(reason || "").trim().length < 3) return { ok: false, error: "Give a reason." };
  const r = rows_("Invoices").find(r => r.ID === id && r.Removed !== true);
  if (!r) return { ok: false, error: "Invoice not found." };
  writeRow_(sh_("Invoices"), r._row, Object.assign({}, r, { Removed: true, "Removed reason": reason, Updated: new Date(), "Updated by": me.Name }));
  history_(id, me.Name, "Removed", r.Status, "", reason);
  return { ok: true };
}

/* ---------- Accounts ---------- */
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
  const sh = sh_("Users"), ex = users_().find(x => x.Name.toLowerCase() === name.toLowerCase());
  if (u.pin && !/^\d{4,6}$/.test(u.pin)) return { ok: false, error: "Temporary PIN must be 4–6 digits." };
  if (ex) {
    sh.getRange(ex._row, 3).setValue(u.role);
    if (u.pin) { sh.getRange(ex._row, 2).setValue(hash_(ex.Name, u.pin)); sh.getRange(ex._row, 5).setValue(true); }
    return { ok: true, updated: true };
  } else {
    if (!u.pin) return { ok: false, error: "Give them a temporary PIN." };
    sh.appendRow([name, hash_(name, u.pin), u.role, true, true]);
  }
  return { ok: true };
}
function toggleUser_(me, name) {
  if (me.Role !== "admin") return deny_();
  if (name === me.Name) return { ok: false, error: "You can't switch off your own account." };
  const u = users_().find(x => x.Name === name);
  if (!u) return { ok: false, error: "Not found." };
  sh_("Users").getRange(u._row, 4).setValue(!(u.Active === true));
  return { ok: true };
}
