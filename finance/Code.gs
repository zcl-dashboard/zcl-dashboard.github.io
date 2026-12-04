/**
 * ZCL Finance Management System — Google Apps Script backend
 * ----------------------------------------------------------
 * One tab per department (IT, HR, Admin, Technical, Procurement). Inside each department:
 *   Invoices      — supplier invoices to be paid (with the invoice file)
 *   Suppliers     — the department's suppliers and the contract with each (with the contract file)
 *   Requisitions  — requests to buy something (with any quote / supporting file)
 *
 * WHO SEES WHAT
 *   staff       → head of department: only their own department; adds invoices, suppliers and requisitions there
 *   finance     → Finance team: every department; reviews, raises queries, marks APPROVED invoices as Paid
 *   finmanager  → Finance Manager: every department; the only one (with admin) who approves or rejects
 *   admin       → everything, plus user accounts
 * Invoice flow: head of department uploads → Finance Manager approves → Finance team pays.
 * Also (ideas taken from Tanzania's NeST e-procurement system):
 *   Budgets      — each department's budget per financial year (July–June); requisitions show what's left
 *   Quotes       — quotations attached to a requisition; the cheapest is highlighted, one is chosen
 *   Supplier documents (TIN, business licence, tax clearance) with expiry; Finance can block a supplier
 *   Email alerts — Finance Manager when something needs approval; Finance team when approved; creator on query/reject
 * Every change is written to the Audit tab (also shown in the Ops app's ZCL audit log).
 *
 * SET UP (once, signed in as zclsystems@gmail.com):
 *  1. Paste this file into a new Apps Script project, Save.
 *  2. Run "setup" once and allow access. It creates the Sheet "ZCL Finance" (in Drive),
 *     the tabs, an uploads folder, and the admin account ADMIN_NAME with PIN 1234.
 *  3. Deploy → New deployment → Web app. Execute as: Me. Who has access: Anyone.
 *     Put the /exec URL in finance/index.html (const API).
 *  After any change: Deploy → Manage deployments → Edit → New version → Deploy.
 */

const ADMIN_NAME = "Kenny Rodgers";
const DEPARTMENTS = ["IT", "HR", "Admin", "Technical", "Procurement"];
const ROLES = ["staff", "finance", "finmanager", "admin"];
const ALL_DEPTS = ["finance", "finmanager", "admin"];   // roles that see every department
const APPROVERS = ["finmanager", "admin"];               // only these approve or reject

const INV_STATUSES = ["Submitted", "Under review", "Query raised", "Approved", "Paid", "Rejected"];
const REQ_STATUSES = ["Submitted", "Approved", "Rejected", "Ordered", "Closed"];
const CURRENCIES = ["TZS", "USD", "ZMW", "EUR"];

const COLS = {
  Users:        ["Name", "PIN hash", "Role", "Department", "Active", "Must change PIN", "Created", "Created by", "Email"],
  Suppliers:    ["ID", "Department", "Supplier", "TIN / Reg no", "Contact person", "Phone", "Email", "Services",
                 "Contract number", "Contract start", "Contract end", "Contract value", "Currency", "Payment terms (days)",
                 "Notes", "Created", "Created by", "Updated", "Updated by", "Removed", "Removed reason", "Blocked", "Blocked reason"],
  Invoices:     ["ID", "Department", "Supplier ID", "Supplier", "Invoice number", "Invoice date", "Due date", "Currency",
                 "Amount", "Description", "Status", "Finance note", "Approved by", "Approved", "Paid date", "Payment ref",
                 "Created", "Created by", "Updated", "Updated by", "Removed", "Removed reason"],
  Requisitions: ["ID", "Department", "Title", "Details", "Supplier", "Currency", "Estimated amount", "Needed by", "Status",
                 "Finance note", "Decided by", "Decided", "Created", "Created by", "Updated", "Updated by", "Removed", "Removed reason"],
  Files:        ["File ID", "Kind", "Record ID", "Department", "Name", "Type", "Size (KB)", "Uploaded", "Uploaded by", "Removed", "Removed by",
                 "Doc type", "Doc number", "Expiry"],
  Budgets:      ["Department", "Financial year", "Currency", "Amount", "Updated", "Updated by"],
  Quotes:       ["ID", "Requisition ID", "Department", "Supplier", "Supplier ID", "Currency", "Amount", "Valid until", "Notes",
                 "Selected", "Created", "Created by", "Removed", "Removed reason"],
  Audit:        ["When", "By", "Action", "Record", "Details"]
};
const DATE_COLS = ["Contract start", "Contract end", "Invoice date", "Due date", "Paid date", "Needed by", "Approved", "Decided",
                   "Created", "Updated", "Uploaded"];
const MAX_FILE_MB = 8;
const FILE_TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "application/msword": "doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx" };
const TZ = "Africa/Dar_es_Salaam";
const DOC_TYPES = ["TIN certificate", "Business licence", "Tax clearance", "VAT certificate", "Certificate of incorporation", "Other"];
const SCHEMA = "2";   // bump when columns are added, so existing Sheets get the new headers
const APP_URL = "https://zcl-dashboard.github.io/finance/";

/* ---------- Setup ---------- */
function setup() {
  const ss = ss_();
  Object.keys(COLS).forEach(name => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) { sh.appendRow(COLS[name]); sh.setFrozenRows(1); }
    sh.getRange(1, 1, 1, COLS[name].length).setValues([COLS[name]]).setFontWeight("bold");   // new columns only ever go at the end
  });
  PropertiesService.getScriptProperties().setProperty("SCHEMA", SCHEMA);
  const s1 = ss.getSheetByName("Sheet1"); if (s1 && s1.getLastRow() === 0) ss.deleteSheet(s1);
  folder_();
  if (!rows_("Users").length) sh_("Users").appendRow([ADMIN_NAME, hash_(ADMIN_NAME, "1234"), "admin", "", true, true, new Date(), "setup"]);
  Logger.log("Sheet: " + ss.getUrl());
}

/* ---------- Web entry points ---------- */
function doGet() { return out_({ ok: true, app: "ZCL Finance" }); }

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: "Bad request." }); }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (PropertiesService.getScriptProperties().getProperty("SCHEMA") !== SCHEMA) setup();
    const me = auth_(b.name, b.pin);
    if (!me) return out_({ ok: false, error: "Wrong name or PIN." });
    const A = {
      login:          () => ({ ok: true, role: me.Role, department: me.Department, mustChange: me["Must change PIN"] === true }),
      changePin:      () => changePin_(me, b.newPin),
      data:           () => data_(me),
      saveSupplier:   () => saveSupplier_(me, b.item || {}),
      saveInvoice:    () => saveInvoice_(me, b.item || {}),
      saveRequisition:() => saveRequisition_(me, b.item || {}),
      setStatus:      () => setStatus_(me, b.kind, b.id, b.status, b.note, b.extra || {}),
      remove:         () => remove_(me, b.kind, b.id, b.reason),
      attach:         () => attach_(me, b.kind, b.id, b.file, b.meta || {}),
      file:           () => file_(me, b.fileId),
      removeFile:     () => removeFile_(me, b.fileId),
      listUsers:      () => me.Role === "admin" ? { ok: true, users: rows_("Users").map(u => ({ name: u.Name, role: u.Role, department: u.Department, active: u.Active === true, email: u.Email || "" })) } : deny_(),
      saveBudget:     () => saveBudget_(me, b.budget || {}),
      saveQuote:      () => saveQuote_(me, b.item || {}),
      selectQuote:    () => selectQuote_(me, b.id),
      setBlocked:     () => setBlocked_(me, b.id, b.blocked === true, b.reason),
      saveUser:       () => saveUser_(me, b.user || {}),
      toggleUser:     () => toggleUser_(me, b.target)
    };
    if (!A[b.action]) return out_({ ok: false, error: "Unknown action." });
    if (me["Must change PIN"] === true && !["login", "changePin"].includes(b.action)) return out_({ ok: false, error: "Choose your own PIN first." });
    return out_(A[b.action]());
  } catch (err) {
    return out_({ ok: false, error: String(err.message || err) });
  } finally { try { lock.releaseLock(); } catch (e2) {} }
}

/* ---------- Helpers ---------- */
function ss_() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty("SHEET_ID");
  if (id) return SpreadsheetApp.openById(id);
  const ss = SpreadsheetApp.create("ZCL Finance");
  props.setProperty("SHEET_ID", ss.getId());
  return ss;
}
function sh_(n) { return ss_().getSheetByName(n); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function deny_() { return { ok: false, error: "You don't have permission for that." }; }
function hash_(name, pin) {
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "zcl-fin|" + String(name).trim().toLowerCase() + "|" + pin);
  return raw.map(x => ("0" + (x & 255).toString(16)).slice(-2)).join("");
}
function rows_(name) {
  const sh = sh_(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getDataRange().getValues(), h = v.shift();
  return v.map((r, i) => { const o = { _row: i + 2 }; h.forEach((k, j) => o[k] = r[j]); return o; });
}
function auth_(name, pin) {
  if (!name || !pin) return null;
  const u = rows_("Users").find(x => x.Name === name && x.Active === true);
  return u && u["PIN hash"] === hash_(name, pin) ? u : null;
}
function seesAll_(me) { return ALL_DEPTS.includes(me.Role); }
function canDept_(me, dept) { return seesAll_(me) || me.Department === dept; }
function isFinance_(me) { return seesAll_(me); }
function toDate_(v) {
  if (!v) return "";
  if (v instanceof Date) return v;
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : "";
}
function num_(v) { const n = Number(String(v ?? "").replace(/[, ]/g, "")); return v === "" || v == null || isNaN(n) ? "" : n; }
function txt_(v, max) { return String(v ?? "").trim().slice(0, max || 500); }
function stamp_() { return Utilities.formatDate(new Date(), TZ, "d MMM yyyy HH:mm"); }
function newId_(prefix) { return prefix + "-" + Utilities.formatDate(new Date(), TZ, "yyMMdd") + "-" + Math.random().toString(36).slice(2, 6).toUpperCase(); }
function audit_(me, action, record, details) { sh_("Audit").appendRow([new Date(), me.Name, action, record, details || ""]); }
function writeRow_(sheet, row, obj) {
  const cols = COLS[sheet];
  sh_(sheet).getRange(row, 1, 1, cols.length).setValues([cols.map(k => obj[k] === undefined ? "" : obj[k])]);
}
// Rows ready for the page: dates as milliseconds, internal fields dropped
function clean_(r) {
  const o = {};
  Object.keys(r).forEach(k => { if (k === "_row" || k === "PIN hash") return; o[k] = r[k] instanceof Date ? r[k].getTime() : r[k]; });
  return o;
}
const SHEET_OF = { supplier: "Suppliers", invoice: "Invoices", requisition: "Requisitions", quote: "Quotes" };
// Financial year July–June, e.g. "2026/27"
function fyOf_(d) { d = d instanceof Date ? d : new Date(d || Date.now()); const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; return y + "/" + String(y + 1).slice(2); }

/* ---------- Data for the page ---------- */
function data_(me) {
  const vis = r => r.Removed !== true && canDept_(me, r.Department);
  return {
    ok: true, me: { name: me.Name, role: me.Role, department: me.Department },
    departments: seesAll_(me) ? DEPARTMENTS : DEPARTMENTS.filter(d => d === me.Department),
    invStatuses: INV_STATUSES, reqStatuses: REQ_STATUSES, currencies: CURRENCIES,
    suppliers: rows_("Suppliers").filter(vis).map(clean_),
    invoices: rows_("Invoices").filter(vis).map(clean_),
    requisitions: rows_("Requisitions").filter(vis).map(clean_),
    files: rows_("Files").filter(f => f.Removed !== true && canDept_(me, f.Department)).map(clean_),
    budgets: rows_("Budgets").filter(x => canDept_(me, x.Department)).map(clean_),
    quotes: rows_("Quotes").filter(vis).map(clean_),
    fy: fyOf_(new Date()), docTypes: DOC_TYPES
  };
}

/* ---------- Suppliers & contracts ---------- */
function saveSupplier_(me, x) {
  const dept = x.id ? null : txt_(x.Department, 40);
  let r = null;
  if (x.id) { r = rows_("Suppliers").find(s => s.ID === x.id && s.Removed !== true); if (!r) return { ok: false, error: "Supplier not found." }; }
  const department = r ? r.Department : dept;
  if (!DEPARTMENTS.includes(department)) return { ok: false, error: "Pick a department." };
  if (!canDept_(me, department)) return deny_();
  const name = txt_(x.Supplier, 120);
  if (!name) return { ok: false, error: "Supplier name is required." };
  const dup = rows_("Suppliers").find(s => s.Removed !== true && s.Department === department && String(s.Supplier).toLowerCase() === name.toLowerCase() && (!r || s.ID !== r.ID));
  if (dup) return { ok: false, error: name + " is already in " + department + "'s supplier list." };
  const o = r ? Object.assign({}, r) : { ID: newId_("SUP"), Department: department, Created: new Date(), "Created by": me.Name };
  ["TIN / Reg no", "Contact person", "Phone", "Email", "Services", "Contract number", "Currency", "Notes"].forEach(k => o[k] = txt_(x[k], k === "Notes" || k === "Services" ? 1000 : 120));
  o.Supplier = name;
  o["Contract start"] = toDate_(x["Contract start"]); o["Contract end"] = toDate_(x["Contract end"]);
  o["Contract value"] = num_(x["Contract value"]); o["Payment terms (days)"] = num_(x["Payment terms (days)"]);
  o.Updated = new Date(); o["Updated by"] = me.Name;
  if (r) writeRow_("Suppliers", r._row, o); else sh_("Suppliers").appendRow(COLS.Suppliers.map(k => o[k] === undefined ? "" : o[k]));
  audit_(me, r ? "Edit supplier" : "Add supplier", "Supplier " + o.ID + " (" + name + ")", department);
  return { ok: true, id: o.ID };
}

/* ---------- Invoices ---------- */
function saveInvoice_(me, x) {
  let r = null;
  if (x.id) { r = rows_("Invoices").find(i => i.ID === x.id && i.Removed !== true); if (!r) return { ok: false, error: "Invoice not found." }; }
  const department = r ? r.Department : txt_(x.Department, 40);
  if (!DEPARTMENTS.includes(department)) return { ok: false, error: "Pick a department." };
  if (!canDept_(me, department)) return deny_();
  // Staff may only change an invoice while finance hasn't approved it yet
  if (r && !isFinance_(me) && !["Submitted", "Query raised"].includes(r.Status)) return { ok: false, error: "Finance is already handling this invoice — it can't be edited now." };
  const sup = rows_("Suppliers").find(s => s.ID === x["Supplier ID"] && s.Removed !== true && s.Department === department);
  const supplier = sup ? sup.Supplier : txt_(x.Supplier, 120);
  if (!supplier) return { ok: false, error: "Pick or type the supplier." };
  const amount = num_(x.Amount);
  if (amount === "" || amount <= 0) return { ok: false, error: "Enter the invoice amount." };
  const o = r ? Object.assign({}, r) : { ID: newId_("INV"), Department: department, Status: "Submitted", Created: new Date(), "Created by": me.Name };
  o["Supplier ID"] = sup ? sup.ID : ""; o.Supplier = supplier;
  o["Invoice number"] = txt_(x["Invoice number"], 60); o.Description = txt_(x.Description, 1000);
  o["Invoice date"] = toDate_(x["Invoice date"]); o.Currency = CURRENCIES.includes(x.Currency) ? x.Currency : "TZS"; o.Amount = amount;
  o["Due date"] = toDate_(x["Due date"]);
  if (!o["Due date"] && o["Invoice date"] && sup && sup["Payment terms (days)"] !== "") {
    const d = new Date(o["Invoice date"]); d.setDate(d.getDate() + Number(sup["Payment terms (days)"])); o["Due date"] = d;
  }
  if (r && r.Status === "Query raised" && !isFinance_(me)) o.Status = "Submitted";   // answered the query → back to finance
  o.Updated = new Date(); o["Updated by"] = me.Name;
  if (r) writeRow_("Invoices", r._row, o); else sh_("Invoices").appendRow(COLS.Invoices.map(k => o[k] === undefined ? "" : o[k]));
  if (!r || (r.Status === "Query raised" && o.Status === "Submitted"))
    notify_(APPROVERS_ROLE_(), "", (r ? "Invoice corrected" : "New invoice") + " to approve — " + department + ": " + supplier + " " + o.Currency + " " + amount.toLocaleString(),
      me.Name + " (" + department + ") " + (r ? "answered your query on" : "added") + " invoice " + (o["Invoice number"] || o.ID) + " from " + supplier + " for " + o.Currency + " " + amount.toLocaleString() + ".");
  audit_(me, r ? "Edit invoice" : "Add invoice", "Invoice " + o.ID + " (" + supplier + (o["Invoice number"] ? " #" + o["Invoice number"] : "") + ")",
    department + " · " + o.Currency + " " + amount);
  return { ok: true, id: o.ID };
}

/* ---------- Requisitions ---------- */
function saveRequisition_(me, x) {
  let r = null;
  if (x.id) { r = rows_("Requisitions").find(i => i.ID === x.id && i.Removed !== true); if (!r) return { ok: false, error: "Requisition not found." }; }
  const department = r ? r.Department : txt_(x.Department, 40);
  if (!DEPARTMENTS.includes(department)) return { ok: false, error: "Pick a department." };
  if (!canDept_(me, department)) return deny_();
  if (r && !isFinance_(me) && r.Status !== "Submitted") return { ok: false, error: "Finance has already decided on this requisition — it can't be edited now." };
  const title = txt_(x.Title, 150);
  if (!title) return { ok: false, error: "Say what is being requested." };
  const o = r ? Object.assign({}, r) : { ID: newId_("REQ"), Department: department, Status: "Submitted", Created: new Date(), "Created by": me.Name };
  o.Title = title; o.Details = txt_(x.Details, 2000); o.Supplier = txt_(x.Supplier, 120);
  o.Currency = CURRENCIES.includes(x.Currency) ? x.Currency : "TZS"; o["Estimated amount"] = num_(x["Estimated amount"]);
  o["Needed by"] = toDate_(x["Needed by"]);
  o.Updated = new Date(); o["Updated by"] = me.Name;
  if (r) writeRow_("Requisitions", r._row, o); else sh_("Requisitions").appendRow(COLS.Requisitions.map(k => o[k] === undefined ? "" : o[k]));
  if (!r) notify_(APPROVERS_ROLE_(), "", "New requisition to approve — " + department + ": " + title,
    me.Name + " (" + department + ") asked for: " + title + (o["Estimated amount"] !== "" ? " — about " + o.Currency + " " + Number(o["Estimated amount"]).toLocaleString() : "") + ".");
  audit_(me, r ? "Edit requisition" : "Add requisition", "Requisition " + o.ID + " (" + title + ")", department);
  return { ok: true, id: o.ID };
}

/* ---------- Finance: move invoices and requisitions along ---------- */
function setStatus_(me, kind, id, status, note, extra) {
  if (!isFinance_(me)) return deny_();
  const sheet = SHEET_OF[kind];
  if (kind !== "invoice" && kind !== "requisition") return { ok: false, error: "Unknown record." };
  const list = kind === "invoice" ? INV_STATUSES : REQ_STATUSES;
  if (!list.includes(status)) return { ok: false, error: "Unknown status." };
  const r = rows_(sheet).find(x => x.ID === id && x.Removed !== true);
  if (!r) return { ok: false, error: "Not found." };
  if (["Approved", "Rejected"].includes(status) && !APPROVERS.includes(me.Role)) return { ok: false, error: "Only the Finance Manager can approve or reject." };
  if (kind === "invoice" && status === "Paid" && r.Status !== "Approved") return { ok: false, error: "The Finance Manager must approve this invoice before it is paid." };
  note = txt_(note, 1000);
  if ((status === "Query raised" || status === "Rejected") && note.length < 3) return { ok: false, error: "Add a note saying why." };
  const o = Object.assign({}, r, { Status: status, "Finance note": note || r["Finance note"], Updated: new Date(), "Updated by": me.Name });
  if (kind === "invoice") {
    if (status === "Approved") { o["Approved by"] = me.Name; o.Approved = new Date(); }
    if (status === "Paid") {
      o["Paid date"] = toDate_(extra.paidDate) || new Date(); o["Payment ref"] = txt_(extra.paymentRef, 80);
    }
  } else if (["Approved", "Rejected"].includes(status)) { o["Decided by"] = me.Name; o.Decided = new Date(); }
  writeRow_(sheet, r._row, o);
  // Email: approved invoices go to the Finance team to pay; queries and rejections go back to whoever submitted it
  const what = (kind === "invoice" ? "Invoice " + (r["Invoice number"] || id) + " from " + r.Supplier : "Requisition: " + r.Title) + " (" + r.Department + ")";
  if (kind === "invoice" && status === "Approved") notify_(["finance"], "", "Approved — ready to pay: " + what, me.Name + " approved " + what + " for " + r.Currency + " " + Number(r.Amount).toLocaleString() + ".");
  if (["Query raised", "Rejected"].includes(status) || (kind === "requisition" && status === "Approved"))
    notify_(null, r["Created by"], status + ": " + what, me.Name + " marked " + what + " as " + status + (note ? ".\n\nNote: " + note : "."));
  audit_(me, "Status", (kind === "invoice" ? "Invoice " : "Requisition ") + id, r.Status + " → " + status + (note ? " · " + note : "") +
    (o["Payment ref"] && status === "Paid" ? " · ref " + o["Payment ref"] : ""));
  return { ok: true };
}

/* ---------- Remove (soft: hidden from the app, kept in the Sheet) ---------- */
function remove_(me, kind, id, reason) {
  const sheet = SHEET_OF[kind];
  if (!sheet) return { ok: false, error: "Unknown record." };
  const r = rows_(sheet).find(x => x.ID === id && x.Removed !== true);
  if (!r) return { ok: false, error: "Not found." };
  if (!canDept_(me, r.Department)) return deny_();
  // Staff may withdraw their department's items only before finance has acted on them
  const st = kind === "quote" ? ((rows_("Requisitions").find(x => x.ID === r["Requisition ID"]) || {}).Status) : r.Status;
  if (!isFinance_(me) && kind !== "supplier" && st !== "Submitted") return { ok: false, error: "Finance is already handling this — ask finance to remove it." };
  reason = txt_(reason, 300);
  if (reason.length < 3) return { ok: false, error: "Give a reason for removing." };
  const cols = COLS[sheet], sh = sh_(sheet);
  sh.getRange(r._row, cols.indexOf("Removed") + 1, 1, 2).setValues([[true, reason + " — " + me.Name + ", " + stamp_()]]);
  audit_(me, "Remove", kind.charAt(0).toUpperCase() + kind.slice(1) + " " + id + " (" + (r.Supplier || r.Title || "") + ")", reason);
  return { ok: true };
}

/* ---------- Files (invoice copies, contracts, quotes) ---------- */
function folder_() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty("FOLDER_ID");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder("ZCL Finance — uploads");
  props.setProperty("FOLDER_ID", f.getId());
  return f;
}
function attach_(me, kind, id, file, meta) {
  const sheet = SHEET_OF[kind];
  if (!sheet) return { ok: false, error: "Unknown record." };
  const r = rows_(sheet).find(x => x.ID === id && x.Removed !== true);
  if (!r) return { ok: false, error: "Not found." };
  if (!canDept_(me, r.Department)) return deny_();
  if (!file || !file.data) return { ok: false, error: "No file." };
  if (!FILE_TYPES[file.type]) return { ok: false, error: "Use PDF, a photo (JPG/PNG), Word or Excel." };
  const bytes = Utilities.base64Decode(file.data);
  if (bytes.length > MAX_FILE_MB * 1024 * 1024) return { ok: false, error: "File is too big (max " + MAX_FILE_MB + " MB)." };
  const base = txt_(file.name, 120).replace(/[\\/:*?"<>|]+/g, " ") || (kind + "." + FILE_TYPES[file.type]);
  const f = folder_().createFile(Utilities.newBlob(bytes, file.type, r.Department + " · " + id + " · " + base));
  const docType = kind === "supplier" && DOC_TYPES.includes(meta.docType) ? meta.docType : "";
  sh_("Files").appendRow([f.getId(), kind, id, r.Department, base, file.type, Math.round(bytes.length / 1024), new Date(), me.Name, "", "",
    docType, docType ? txt_(meta.docNumber, 60) : "", docType ? toDate_(meta.expiry) : ""]);
  audit_(me, "Attach file", kind.charAt(0).toUpperCase() + kind.slice(1) + " " + id, base + (docType ? " · " + docType + (meta.expiry ? " to " + meta.expiry : "") : ""));
  return { ok: true, fileId: f.getId() };
}
// Files are opened through the script, so the Drive folder stays private
function file_(me, fileId) {
  const a = rows_("Files").find(f => f["File ID"] === fileId && f.Removed !== true);
  if (!a || !canDept_(me, a.Department)) return { ok: false, error: "File not found." };
  const blob = DriveApp.getFileById(fileId).getBlob();
  return { ok: true, name: a.Name, type: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}
function removeFile_(me, fileId) {
  const a = rows_("Files").find(f => f["File ID"] === fileId && f.Removed !== true);
  if (!a || !canDept_(me, a.Department)) return { ok: false, error: "File not found." };
  sh_("Files").getRange(a._row, 10, 1, 2).setValues([[true, me.Name + " · " + stamp_()]]);
  audit_(me, "Remove file", a.Kind + " " + a["Record ID"], a.Name);
  return { ok: true };
}

/* ---------- Accounts ---------- */
function changePin_(me, p) {
  if (!/^\d{4,6}$/.test(String(p || ""))) return { ok: false, error: "PIN must be 4–6 digits." };
  if (String(p) === "1234") return { ok: false, error: "Choose a PIN other than 1234." };
  sh_("Users").getRange(me._row, 2).setValue(hash_(me.Name, p));
  sh_("Users").getRange(me._row, 6).setValue(false);
  audit_(me, "Change PIN", "User " + me.Name, "");
  return { ok: true };
}
function saveUser_(me, u) {
  if (me.Role !== "admin") return deny_();
  const name = txt_(u.name, 60).replace(/\s+/g, " ");
  if (name.split(" ").length < 2) return { ok: false, error: "Enter first and last name." };
  if (!ROLES.includes(u.role)) return { ok: false, error: "Pick a role." };
  const dept = u.role === "staff" ? txt_(u.department, 40) : "";
  if (u.role === "staff" && !DEPARTMENTS.includes(dept)) return { ok: false, error: "Staff need a department." };
  const all = rows_("Users"), r = all.find(x => String(x.Name).toLowerCase() === name.toLowerCase());
  const sh = sh_("Users");
  if (r) {
    sh.getRange(r._row, 3, 1, 2).setValues([[u.role, dept]]);
    sh.getRange(r._row, COLS.Users.indexOf("Email") + 1).setValue(txt_(u.email, 120));
    if (u.resetPin) sh.getRange(r._row, 2).setValue(hash_(r.Name, "1234")), sh.getRange(r._row, 6).setValue(true);
    audit_(me, "Edit account", "User " + r.Name, u.role + (dept ? " · " + dept : "") + (u.resetPin ? " · PIN reset" : ""));
  } else {
    sh.appendRow([name, hash_(name, "1234"), u.role, dept, true, true, new Date(), me.Name, txt_(u.email, 120)]);
    audit_(me, "Add account", "User " + name, u.role + (dept ? " · " + dept : ""));
  }
  return { ok: true };
}
function toggleUser_(me, name) {
  if (me.Role !== "admin") return deny_();
  if (name === me.Name) return { ok: false, error: "You can't switch off your own account." };
  const r = rows_("Users").find(x => x.Name === name);
  if (!r) return { ok: false, error: "User not found." };
  sh_("Users").getRange(r._row, 5).setValue(r.Active !== true);
  audit_(me, r.Active === true ? "Disable account" : "Enable account", "User " + name, "");
  return { ok: true };
}

/* ---------- Budgets (Finance Manager sets each department's budget for a financial year) ---------- */
function saveBudget_(me, x) {
  if (!APPROVERS.includes(me.Role)) return { ok: false, error: "Only the Finance Manager sets budgets." };
  const dept = txt_(x.department, 40), fy = txt_(x.fy, 10), cur = CURRENCIES.includes(x.currency) ? x.currency : "TZS", amt = num_(x.amount);
  if (!DEPARTMENTS.includes(dept)) return { ok: false, error: "Pick a department." };
  if (!/^\d{4}\/\d{2}$/.test(fy)) return { ok: false, error: "Financial year like 2026/27." };
  if (amt === "" || amt < 0) return { ok: false, error: "Enter the budget amount." };
  const r = rows_("Budgets").find(b => b.Department === dept && b["Financial year"] === fy);
  const row = [dept, fy, cur, amt, new Date(), me.Name];
  if (r) sh_("Budgets").getRange(r._row, 1, 1, row.length).setValues([row]); else sh_("Budgets").appendRow(row);
  audit_(me, r ? "Change budget" : "Set budget", "Budget " + dept + " " + fy, (r ? r.Currency + " " + r.Amount + " → " : "") + cur + " " + amt);
  return { ok: true };
}

/* ---------- Quotations on a requisition ---------- */
function saveQuote_(me, x) {
  const req = rows_("Requisitions").find(r => r.ID === x["Requisition ID"] && r.Removed !== true);
  if (!req) return { ok: false, error: "Requisition not found." };
  if (!canDept_(me, req.Department)) return deny_();
  if (!isFinance_(me) && req.Status !== "Submitted") return { ok: false, error: "Finance has already decided on this requisition." };
  const sup = rows_("Suppliers").find(s => s.ID === x["Supplier ID"] && s.Removed !== true && s.Department === req.Department);
  const supplier = sup ? sup.Supplier : txt_(x.Supplier, 120);
  if (!supplier) return { ok: false, error: "Pick or type the supplier." };
  if (sup && sup.Blocked === true) return { ok: false, error: supplier + " is blocked by Finance: " + (sup["Blocked reason"] || "") };
  const amount = num_(x.Amount);
  if (amount === "" || amount <= 0) return { ok: false, error: "Enter the quoted amount." };
  const o = { ID: newId_("QT"), "Requisition ID": req.ID, Department: req.Department, Supplier: supplier, "Supplier ID": sup ? sup.ID : "",
    Currency: CURRENCIES.includes(x.Currency) ? x.Currency : "TZS", Amount: amount, "Valid until": toDate_(x["Valid until"]), Notes: txt_(x.Notes, 500),
    Selected: false, Created: new Date(), "Created by": me.Name };
  sh_("Quotes").appendRow(COLS.Quotes.map(k => o[k] === undefined ? "" : o[k]));
  audit_(me, "Add quote", "Requisition " + req.ID + " (" + req.Title + ")", supplier + " · " + o.Currency + " " + amount);
  return { ok: true, id: o.ID };
}
function selectQuote_(me, id) {
  const all = rows_("Quotes"), q = all.find(x => x.ID === id && x.Removed !== true);
  if (!q) return { ok: false, error: "Quote not found." };
  const req = rows_("Requisitions").find(r => r.ID === q["Requisition ID"]);
  if (!req || !canDept_(me, req.Department)) return deny_();
  if (!isFinance_(me) && req.Status !== "Submitted") return { ok: false, error: "Finance has already decided on this requisition." };
  const sh = sh_("Quotes"), col = COLS.Quotes.indexOf("Selected") + 1;
  all.filter(x => x["Requisition ID"] === req.ID).forEach(x => sh.getRange(x._row, col).setValue(x.ID === id));
  // The chosen quote becomes the requisition's supplier and amount
  const rq = Object.assign({}, req, { Supplier: q.Supplier, Currency: q.Currency, "Estimated amount": q.Amount, Updated: new Date(), "Updated by": me.Name });
  writeRow_("Requisitions", req._row, rq);
  audit_(me, "Choose quote", "Requisition " + req.ID + " (" + req.Title + ")", q.Supplier + " · " + q.Currency + " " + q.Amount);
  return { ok: true };
}

/* ---------- Block / unblock a supplier (Finance only) ---------- */
function setBlocked_(me, id, blocked, reason) {
  if (!isFinance_(me)) return deny_();
  const r = rows_("Suppliers").find(s => s.ID === id && s.Removed !== true);
  if (!r) return { ok: false, error: "Supplier not found." };
  reason = txt_(reason, 300);
  if (blocked && reason.length < 3) return { ok: false, error: "Say why the supplier is blocked." };
  const c = COLS.Suppliers.indexOf("Blocked") + 1;
  sh_("Suppliers").getRange(r._row, c, 1, 2).setValues([[blocked, blocked ? reason + " — " + me.Name + ", " + stamp_() : ""]]);
  audit_(me, blocked ? "Block supplier" : "Unblock supplier", "Supplier " + id + " (" + r.Supplier + ")", reason);
  return { ok: true };
}

/* ---------- Email alerts ---------- */
function APPROVERS_ROLE_() { return ["finmanager"]; }
// roles: send to every active user with one of these roles (and an email); name: send to that one person
function notify_(roles, name, subject, body) {
  try {
    let to = rows_("Users").filter(u => u.Active === true && u.Email && (roles ? roles.includes(u.Role) : u.Name === name)).map(u => String(u.Email).trim());
    // No Finance Manager email set yet → tell the admins instead, so nothing is missed
    if (!to.length && roles && roles.includes("finmanager")) to = rows_("Users").filter(u => u.Active === true && u.Email && u.Role === "admin").map(u => String(u.Email).trim());
    to = to.filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    if (!to.length || MailApp.getRemainingDailyQuota() < to.length) return;
    MailApp.sendEmail({ to: to.join(","), subject: "[ZCL Finance] " + subject, name: "ZCL Finance",
      body: body + "\n\nOpen ZCL Finance: " + APP_URL + "\n\n— Sent automatically by ZCL Finance. Please don't reply." });
  } catch (e) { Logger.log("notify failed: " + e); }
}
