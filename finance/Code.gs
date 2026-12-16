/**
 * ZCL Finance Management System — Google Apps Script backend
 * ----------------------------------------------------------
 * One tab per department (IT, HR, Admin, Technical, Procurement, Operations, Commercial). Inside each department:
 *   Invoices      — supplier invoices to be paid (with the invoice file)
 *   Suppliers     — the department's suppliers and the contract with each (with the contract file)
 *   Requisitions  — requests to buy something (with any quote / supporting file)
 *
 * WHO SEES WHAT
 *   user        → department user: adds invoices / requisitions / catalogue orders; the HEAD endorses them before Finance sees them
 *   staff       → head of department: only their own department; adds invoices, suppliers and requisitions there
 *   finance     → Finance team: every department; reviews, raises queries, marks APPROVED invoices as Paid
 *   finmanager  → Finance Manager: every department; the only one (with admin) who approves or rejects
 *   admin       → everything, plus user accounts (the Finance team can also create accounts, but not admins)
 * COUNTRIES: every user and record belongs to Tanzania, Zambia or Namibia. Department staff see only their
 *   own country; Finance, the CFO and admin see every country (with a country filter on the page).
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
const DEPARTMENTS = ["IT", "HR", "Admin", "Technical", "Procurement", "Operations", "Commercial"];
const ROLES = ["staff", "user", "finance", "finmanager", "cfo", "admin"];   // staff = head of department; user = department staff
const ALL_DEPTS = ["finance", "finmanager", "cfo", "admin"];   // roles that see every department
const APPROVERS = ["finmanager", "admin"];               // only these approve or reject

const INV_STATUSES = ["Awaiting head", "Submitted", "Under review", "Query raised", "Approved", "Paid", "Rejected"];
const REQ_STATUSES = ["Awaiting head", "Returned", "Submitted", "Approved", "Rejected", "Ordered", "Closed"];
const CURRENCIES = ["TZS", "USD", "ZMW", "NAD", "EUR"];
// Countries ZCL works in. Department staff see only their own country; Finance, the CFO and admin see all.
const COUNTRIES = ["Tanzania", "Zambia", "Namibia"];
const COUNTRY_CURRENCY = { Tanzania: "TZS", Zambia: "ZMW", Namibia: "NAD" };
const USER_ADMINS = ["admin", "finance", "finmanager"];   // admin and the Finance team create user accounts

const COLS = {
  Users:        ["Name", "PIN hash", "Role", "Department", "Active", "Must change PIN", "Created", "Created by", "Email", "Country"],
  Suppliers:    ["ID", "Department", "Supplier", "TIN / Reg no", "Contact person", "Phone", "Email", "Services",
                 "Contract number", "Contract start", "Contract end", "Contract value", "Currency", "Payment terms (days)",
                 "Notes", "Created", "Created by", "Updated", "Updated by", "Removed", "Removed reason", "Blocked", "Blocked reason",
                 "Guarantee type", "Guarantee number", "Guarantee issuer", "Guarantee amount", "Guarantee expiry", "Country"],
  Invoices:     ["ID", "Department", "Supplier ID", "Supplier", "Invoice number", "Invoice date", "Due date", "Currency",
                 "Amount", "Description", "Status", "Finance note", "Approved by", "Approved", "Paid date", "Payment ref",
                 "Created", "Created by", "Updated", "Updated by", "Removed", "Removed reason", "Milestone ID", "Country"],
  Requisitions: ["ID", "Department", "Title", "Details", "Supplier", "Currency", "Estimated amount", "Needed by", "Status",
                 "Finance note", "Decided by", "Decided", "Created", "Created by", "Updated", "Updated by", "Removed", "Removed reason", "Plan item", "Catalogue ID", "Country"],
  Files:        ["File ID", "Kind", "Record ID", "Department", "Name", "Type", "Size (KB)", "Uploaded", "Uploaded by", "Removed", "Removed by",
                 "Doc type", "Doc number", "Expiry", "Country"],
  Budgets:      ["Department", "Financial year", "Currency", "Amount", "Updated", "Updated by", "Country"],
  Quotes:       ["ID", "Requisition ID", "Department", "Supplier", "Supplier ID", "Currency", "Amount", "Valid until", "Notes",
                 "Selected", "Created", "Created by", "Removed", "Removed reason", "Country"],
  // Tenders (NeST e-tendering): invite suppliers by private link, sealed bids open at closing time, committee scores, award
  Tenders:      ["ID", "Requisition ID", "Department", "Title", "Description", "Currency", "Closing", "Status", "Committee",
                 "Pass mark", "Opened", "Awarded bid", "Awarded to", "Award amount", "Award note", "Awarded by", "Awarded",
                 "Created", "Created by", "Removed", "Removed reason", "Country"],
  Invites:      ["Token", "Tender ID", "Department", "Supplier", "Supplier ID", "Email", "Active", "Created", "Created by", "Last seen", "Country"],
  Bids:         ["ID", "Tender ID", "Token", "Department", "Supplier", "Currency", "Amount", "Delivery (days)", "Valid (days)",
                 "Notes", "Submitted", "Withdrawn", "Country"],
  Scores:       ["Bid ID", "Tender ID", "Evaluator", "Score", "Comment", "When"],
  Clarifications: ["ID", "Tender ID", "Question", "Asked", "Answer", "Answered", "Answered by"],
  // Annual procurement plan (NeST APP): what each department plans to buy in the financial year; Finance Manager approves
  Plan:         ["ID", "Department", "Financial year", "Item", "Category", "Quantity", "Currency", "Estimated cost", "Quarter",
                 "Method", "Status", "Approved by", "Approved", "Created", "Created by", "Removed", "Removed reason", "Country"],
  // Contract milestones (NeST e-Contract): deliverables with due dates; delivered → accepted; invoices link to them
  Milestones:   ["ID", "Supplier ID", "Department", "Title", "Due date", "Currency", "Amount", "Status", "Delivered", "Delivered by",
                 "Accepted", "Accepted by", "Notes", "Created", "Created by", "Removed", "Removed reason", "Country"],
  // e-Catalogue: common items at agreed prices; ordering one creates a requisition (no quotations needed)
  Catalogue:    ["ID", "Item", "Category", "Unit", "Supplier", "Supplier ID", "Currency", "Price", "Valid until", "Active",
                 "Created", "Created by", "Updated", "Updated by"],
  // Supplier performance: departments rate delivery after each job
  Ratings:      ["ID", "Supplier ID", "Department", "Stars", "On time", "Comment", "Ref", "Created", "Created by", "Country"],
  // Complaints from bidders (raised on their private tender link); Finance responds
  Complaints:   ["ID", "Tender ID", "Department", "Supplier", "Token", "Subject", "Details", "Status", "Response", "Responded by", "Responded", "Created", "Country"],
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
const SCHEMA = "7";   // bump when columns are added, so existing Sheets get the new headers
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
    // Supplier side: a private tender link instead of a name and PIN
    if (b.action === "tenderPortal") return out_(tenderPortal_(b.token));
    if (b.action === "submitBid") return out_(submitBid_(b.token, b.bid || {}, b.files || []));
    if (b.action === "withdrawBid") return out_(withdrawBid_(b.token));
    if (b.action === "askQuestion") return out_(askQuestion_(b.token, b.question));
    if (b.action === "raiseComplaint") return out_(raiseComplaint_(b.token, b.subject, b.details));
    const me = auth_(b.name, b.pin);
    if (!me) return out_({ ok: false, error: "Wrong name or PIN." });
    // Demo records (IDs with "-DEMO") never send emails to real people
    QUIET_ = /-DEMO/.test([b.id, b.bidId, b.item && (b.item.id || b.item["Supplier ID"] || b.item["Requisition ID"])].join(" "));
    const A = {
      login:          () => ({ ok: true, role: me.Role, department: me.Department, country: ctry_(me), mustChange: me["Must change PIN"] === true }),
      changePin:      () => changePin_(me, b.newPin),
      data:           () => data_(me),
      saveSupplier:   () => saveSupplier_(me, b.item || {}),
      saveInvoice:    () => saveInvoice_(me, b.item || {}),
      saveRequisition:() => saveRequisition_(me, b.item || {}),
      setStatus:      () => setStatus_(me, b.kind, b.id, b.status, b.note, b.extra || {}),
      endorse:        () => endorse_(me, b.kind, b.id, b.ok === true, b.note),
      remove:         () => remove_(me, b.kind, b.id, b.reason),
      attach:         () => attach_(me, b.kind, b.id, b.file, b.meta || {}),
      file:           () => file_(me, b.fileId),
      removeFile:     () => removeFile_(me, b.fileId),
      listUsers:      () => USER_ADMINS.includes(me.Role) ? { ok: true, users: rows_("Users").map(u => ({ name: u.Name, role: u.Role, department: u.Department, country: ctry_(u), active: u.Active === true, email: u.Email || "" })) } : deny_(),
      saveBudget:     () => saveBudget_(me, b.budget || {}),
      saveQuote:      () => saveQuote_(me, b.item || {}),
      selectQuote:    () => selectQuote_(me, b.id),
      setBlocked:     () => setBlocked_(me, b.id, b.blocked === true, b.reason),
      savePlanLine:   () => savePlanLine_(me, b.item || {}),
      saveMilestone:  () => saveMilestone_(me, b.item || {}),
      saveCatalogItem:() => saveCatalogItem_(me, b.item || {}),
      toggleCatalogItem: () => toggleCatalogItem_(me, b.id),
      orderCatalog:   () => orderCatalog_(me, b.id, b.quantity, b.department, b.planItem, b.note, b.country),
      rateSupplier:   () => rateSupplier_(me, b.item || {}),
      respondComplaint: () => respondComplaint_(me, b.id, b.response, b.close === true),
      setMilestone:   () => setMilestone_(me, b.id, b.status, b.note),
      approvePlan:    () => approvePlan_(me, b.department, b.fy, b.country),
      createTender:   () => createTender_(me, b.item || {}),
      inviteSupplier: () => inviteSupplier_(me, b.id, b.invite || {}),
      toggleInvite:   () => toggleInvite_(me, b.token),
      answerQuestion: () => answerQuestion_(me, b.id, b.answer),
      scoreBid:       () => scoreBid_(me, b.bidId, b.score, b.comment),
      awardTender:    () => awardTender_(me, b.id, b.bidId, b.note),
      cancelTender:   () => cancelTender_(me, b.id, b.reason),
      auditLog:       () => auditLog_(me, b.limit),
      clearDemo:      () => clearDemo_(me),
      saveUser:       () => saveUser_(me, b.user || {}),
      toggleUser:     () => toggleUser_(me, b.target)
    };
    if (!A[b.action]) return out_({ ok: false, error: "Unknown action." });
    if (me.Role === "cfo" && !CFO_CAN_.includes(b.action)) return out_({ ok: false, error: "The CFO account is view-only." });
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
// Country of a user or record; blank (made before countries were added) counts as Tanzania
function ctry_(r) { return COUNTRIES.includes(r && r.Country) ? r.Country : COUNTRIES[0]; }
// A record is visible if its department is, and — for department staff — it is in their own country
function canRec_(me, r) { return canDept_(me, r.Department) && (seesAll_(me) || ctry_(r) === ctry_(me)); }
// Country for a new record: department staff always use their own; Finance can pick (defaults to their own)
function newCountry_(me, c) { return seesAll_(me) && COUNTRIES.includes(c) ? c : ctry_(me); }
function isFinance_(me) { return seesAll_(me) && me.Role !== "cfo"; }
// The CFO sees every department, the overview and the audit log, and gets approval emails, but changes nothing
// ...except budgets: the Finance Manager and the CFO both set each department's budget
const CFO_CAN_ = ["login", "changePin", "data", "file", "auditLog", "saveBudget"];
const BUDGET_SETTERS = ["finmanager", "cfo", "admin"];
const isUser_ = me => me.Role === "user";
const isHeadOf_ = (me, dept) => me.Role === "staff" && me.Department === dept;
// Department users' submissions wait for their head; everyone else's go straight to the Finance Manager
const firstStatus_ = me => isUser_(me) ? "Awaiting head" : "Submitted";
const HEAD_ONLY_ = "Only the head of department (or Finance) can do that.";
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
// The Finance audit trail, newest first — Finance Manager and admin only
function auditLog_(me, limit) {
  if (![...APPROVERS, "cfo"].includes(me.Role)) return deny_();
  const sh = sh_("Audit"); if (!sh || sh.getLastRow() < 2) return { ok: true, rows: [] };
  const n = Math.min(Number(limit) || 2000, 5000), last = sh.getLastRow(), from = Math.max(2, last - n + 1);
  const v = sh.getRange(from, 1, last - from + 1, 5).getValues().reverse();
  return { ok: true, rows: v.map(r => ({ when: r[0] instanceof Date ? r[0].getTime() : r[0], by: r[1], action: r[2], record: r[3], details: r[4] })) };
}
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
const SHEET_OF = { supplier: "Suppliers", invoice: "Invoices", requisition: "Requisitions", quote: "Quotes", tender: "Tenders", plan: "Plan", milestone: "Milestones" };
// Financial year July–June, e.g. "2026/27"
function fyOf_(d) { d = d instanceof Date ? d : new Date(d || Date.now()); const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; return y + "/" + String(y + 1).slice(2); }

/* ---------- Data for the page ---------- */
function data_(me) {
  const vis = r => r.Removed !== true && canRec_(me, r);
  return {
    ok: true, me: { name: me.Name, role: me.Role, department: me.Department, country: ctry_(me) },
    countries: seesAll_(me) ? COUNTRIES : [ctry_(me)], countryCurrency: COUNTRY_CURRENCY,
    departments: seesAll_(me) ? DEPARTMENTS : DEPARTMENTS.filter(d => d === me.Department),
    invStatuses: INV_STATUSES, reqStatuses: REQ_STATUSES, currencies: CURRENCIES,
    suppliers: rows_("Suppliers").filter(vis).map(clean_),
    invoices: rows_("Invoices").filter(vis).map(clean_),
    requisitions: rows_("Requisitions").filter(vis).map(clean_),
    // Bid files stay sealed until the tender's closing time, like the bids themselves
    files: rows_("Files").filter(f => f.Removed !== true && canRec_(me, f) && (f.Kind !== "bid" || sealedOpen_(f["Record ID"]))).map(clean_),
    budgets: rows_("Budgets").filter(x => canRec_(me, x)).map(clean_),
    quotes: rows_("Quotes").filter(vis).map(clean_),
    plan: rows_("Plan").filter(vis).map(clean_),
    milestones: rows_("Milestones").filter(vis).map(clean_),
    catalogue: rows_("Catalogue").map(clean_),
    ratings: rows_("Ratings").map(clean_),
    complaints: rows_("Complaints").filter(c => canRec_(me, c)).map(c => clean_(Object.assign({}, c, { Token: "" }))),
    fy: fyOf_(new Date()), docTypes: DOC_TYPES, methods: METHODS,
    ...tenderData_(me),
    people: rows_("Users").filter(u => u.Active === true).map(u => ({ name: u.Name, role: u.Role, department: u.Department, country: ctry_(u) }))
  };
}

/* ---------- Suppliers & contracts ---------- */
function saveSupplier_(me, x) {
  const dept = x.id ? null : txt_(x.Department, 40);
  let r = null;
  if (x.id) { r = rows_("Suppliers").find(s => s.ID === x.id && s.Removed !== true); if (!r) return { ok: false, error: "Supplier not found." }; }
  const department = r ? r.Department : dept;
  if (!DEPARTMENTS.includes(department)) return { ok: false, error: "Pick a department." };
  if (r ? !canRec_(me, r) : !canDept_(me, department)) return deny_();
  if (isUser_(me)) return { ok: false, error: HEAD_ONLY_ };
  const country = r ? ctry_(r) : newCountry_(me, x.Country);
  const name = txt_(x.Supplier, 120);
  if (!name) return { ok: false, error: "Supplier name is required." };
  const dup = rows_("Suppliers").find(s => s.Removed !== true && s.Department === department && ctry_(s) === country && String(s.Supplier).toLowerCase() === name.toLowerCase() && (!r || s.ID !== r.ID));
  if (dup) return { ok: false, error: name + " is already in " + department + " (" + country + ")'s supplier list." };
  const o = r ? Object.assign({}, r) : { ID: newId_("SUP"), Department: department, Country: country, Created: new Date(), "Created by": me.Name };
  ["TIN / Reg no", "Contact person", "Phone", "Email", "Services", "Contract number", "Currency", "Notes"].forEach(k => o[k] = txt_(x[k], k === "Notes" || k === "Services" ? 1000 : 120));
  o.Supplier = name;
  o["Contract start"] = toDate_(x["Contract start"]); o["Contract end"] = toDate_(x["Contract end"]);
  o["Contract value"] = num_(x["Contract value"]); o["Payment terms (days)"] = num_(x["Payment terms (days)"]);
  ["Guarantee type", "Guarantee number", "Guarantee issuer"].forEach(k => o[k] = txt_(x[k], 120));
  o["Guarantee amount"] = num_(x["Guarantee amount"]); o["Guarantee expiry"] = toDate_(x["Guarantee expiry"]);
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
  if (r ? !canRec_(me, r) : !canDept_(me, department)) return deny_();
  const country = r ? ctry_(r) : newCountry_(me, x.Country);
  // Staff may only change an invoice while finance hasn't approved it yet
  if (r && !isFinance_(me) && !["Awaiting head", "Submitted", "Query raised"].includes(r.Status)) return { ok: false, error: "Finance is already handling this invoice — it can't be edited now." };
  const sup = rows_("Suppliers").find(s => s.ID === x["Supplier ID"] && s.Removed !== true && s.Department === department && ctry_(s) === country);
  const supplier = sup ? sup.Supplier : txt_(x.Supplier, 120);
  if (!supplier) return { ok: false, error: "Pick or type the supplier." };
  const amount = num_(x.Amount);
  if (amount === "" || amount <= 0) return { ok: false, error: "Enter the invoice amount." };
  const o = r ? Object.assign({}, r) : { ID: newId_("INV"), Department: department, Country: country, Status: firstStatus_(me), Created: new Date(), "Created by": me.Name };
  o["Supplier ID"] = sup ? sup.ID : ""; o.Supplier = supplier;
  o["Invoice number"] = txt_(x["Invoice number"], 60); o.Description = txt_(x.Description, 1000);
  o["Invoice date"] = toDate_(x["Invoice date"]); o.Currency = CURRENCIES.includes(x.Currency) ? x.Currency : "TZS"; o.Amount = amount;
  o["Due date"] = toDate_(x["Due date"]);
  const ms = sup && rows_("Milestones").find(m => m.ID === x["Milestone ID"] && m.Removed !== true && m["Supplier ID"] === sup.ID);
  o["Milestone ID"] = ms ? ms.ID : "";
  if (!o["Due date"] && o["Invoice date"] && sup && sup["Payment terms (days)"] !== "") {
    const d = new Date(o["Invoice date"]); d.setDate(d.getDate() + Number(sup["Payment terms (days)"])); o["Due date"] = d;
  }
  if (r && r.Status === "Query raised" && !isFinance_(me)) o.Status = firstStatus_(me);   // answered the query → back to the head / finance
  o.Updated = new Date(); o["Updated by"] = me.Name;
  if (r) writeRow_("Invoices", r._row, o); else sh_("Invoices").appendRow(COLS.Invoices.map(k => o[k] === undefined ? "" : o[k]));
  if (o.Status === "Awaiting head" && (!r || r.Status !== "Awaiting head")) notifyHead_(department, "Invoice to endorse — " + supplier + " " + o.Currency + " " + amount.toLocaleString(),
    me.Name + " added invoice " + (o["Invoice number"] || o.ID) + " from " + supplier + " for " + o.Currency + " " + amount.toLocaleString() + ". Endorse it so it goes to the Finance Manager.", undefined, country);
  else if (!r || (r.Status === "Query raised" && o.Status === "Submitted"))
    notify_(APPROVERS_ROLE_(), "", (r ? "Invoice corrected" : "New invoice") + " to approve — " + department + " (" + country + "): " + supplier + " " + o.Currency + " " + amount.toLocaleString(),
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
  if (r ? !canRec_(me, r) : !canDept_(me, department)) return deny_();
  const country = r ? ctry_(r) : newCountry_(me, x.Country);
  if (r && !isFinance_(me) && !["Awaiting head", "Returned", "Submitted"].includes(r.Status)) return { ok: false, error: "Finance has already decided on this requisition — it can't be edited now." };
  const title = txt_(x.Title, 150);
  if (!title) return { ok: false, error: "Say what is being requested." };
  const o = r ? Object.assign({}, r) : { ID: newId_("REQ"), Department: department, Country: country, Status: firstStatus_(me), Created: new Date(), "Created by": me.Name };
  if (r && r.Status === "Returned" && !isFinance_(me)) o.Status = firstStatus_(me);   // corrected after being returned
  o.Title = title; o.Details = txt_(x.Details, 2000); o.Supplier = txt_(x.Supplier, 120);
  o.Currency = CURRENCIES.includes(x.Currency) ? x.Currency : "TZS"; o["Estimated amount"] = num_(x["Estimated amount"]);
  o["Needed by"] = toDate_(x["Needed by"]);
  const line = rows_("Plan").find(l => l.ID === x["Plan item"] && l.Removed !== true && l.Department === department && ctry_(l) === country);
  o["Plan item"] = line ? line.ID : "";
  o.Updated = new Date(); o["Updated by"] = me.Name;
  if (r) writeRow_("Requisitions", r._row, o); else sh_("Requisitions").appendRow(COLS.Requisitions.map(k => o[k] === undefined ? "" : o[k]));
  if (o.Status === "Awaiting head" && (!r || r.Status !== "Awaiting head")) notifyHead_(department, "Requisition to endorse — " + title, me.Name + " asked for: " + title + ". Endorse it so it goes to the Finance Manager.", undefined, country);
  else if (!r || (r.Status === "Returned" && o.Status === "Submitted")) notify_(APPROVERS_ROLE_(), "", "New requisition to approve — " + department + " (" + country + "): " + title,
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
  // Emails: approvals go to the Finance Manager, CFO and the head of the department; approved invoices go to the
  // Finance team to pay; and whoever raised it hears about every stage
  const what = (kind === "invoice" ? "Invoice " + (r["Invoice number"] || id) + " from " + r.Supplier : "Requisition: " + r.Title) + " (" + r.Department + ", " + ctry_(r) + ")";
  const amt = kind === "invoice" ? r.Currency + " " + Number(r.Amount).toLocaleString() : r["Estimated amount"] ? r.Currency + " " + Number(r["Estimated amount"]).toLocaleString() : "";
  if (status === "Approved") {
    const body = me.Name + " approved " + what + (amt ? " for " + amt : "") + " on " + stamp_() + (note ? ".\n\nNote: " + note : ".") + "\n\nRaised by " + (r["Created by"] || "—") + ".";
    notify_(["finmanager", "cfo"], "", "Approved: " + what, body);
    notifyHead_(r.Department, "Approved: " + what, body, r["Created by"], ctry_(r));
  }
  if (kind === "invoice" && status === "Approved") notify_(["finance"], "", "Approved — ready to pay: " + what, me.Name + " approved " + what + " for " + amt + ".");
  tellRaiser_(me, r, kind, status, what, note, o);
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
  if (!canRec_(me, r)) return deny_();
  // Staff may withdraw their department's items only before finance has acted on them
  if (kind === "milestone" && !isFinance_(me) && r.Status !== "Pending") return { ok: false, error: "Only Finance can remove a delivered milestone." };
  const _st = kind === "milestone" ? "Submitted" : null;
  if (kind === "plan" && !isFinance_(me) && r.Status !== "Draft") return { ok: false, error: "This plan line is approved — ask the Finance Manager to remove it." };
  const st = _st || (kind === "plan" ? "Submitted" : kind === "quote" ? ((rows_("Requisitions").find(x => x.ID === r["Requisition ID"]) || {}).Status) : r.Status);
  if (isUser_(me) && ["supplier", "plan", "milestone"].includes(kind)) return { ok: false, error: HEAD_ONLY_ };
  if (!isFinance_(me) && kind !== "supplier" && !["Submitted", "Awaiting head", "Returned"].includes(st)) return { ok: false, error: "Finance is already handling this — ask finance to remove it." };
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
  if (!canRec_(me, r)) return deny_();
  if (!file || !file.data) return { ok: false, error: "No file." };
  if (!FILE_TYPES[file.type]) return { ok: false, error: "Use PDF, a photo (JPG/PNG), Word or Excel." };
  const bytes = Utilities.base64Decode(file.data);
  if (bytes.length > MAX_FILE_MB * 1024 * 1024) return { ok: false, error: "File is too big (max " + MAX_FILE_MB + " MB)." };
  const base = txt_(file.name, 120).replace(/[\\/:*?"<>|]+/g, " ") || (kind + "." + FILE_TYPES[file.type]);
  const f = folder_().createFile(Utilities.newBlob(bytes, file.type, r.Department + " · " + id + " · " + base));
  const docType = kind === "supplier" && DOC_TYPES.includes(meta.docType) ? meta.docType : "";
  sh_("Files").appendRow([f.getId(), kind, id, r.Department, base, file.type, Math.round(bytes.length / 1024), new Date(), me.Name, "", "",
    docType, docType ? txt_(meta.docNumber, 60) : "", docType ? toDate_(meta.expiry) : "", ctry_(r)]);
  audit_(me, "Attach file", kind.charAt(0).toUpperCase() + kind.slice(1) + " " + id, base + (docType ? " · " + docType + (meta.expiry ? " to " + meta.expiry : "") : ""));
  return { ok: true, fileId: f.getId() };
}
// Files are opened through the script, so the Drive folder stays private
function file_(me, fileId) {
  const a = rows_("Files").find(f => f["File ID"] === fileId && f.Removed !== true);
  if (!a || !canRec_(me, a)) return { ok: false, error: "File not found." };
  if (a.Kind === "bid" && !sealedOpen_(a["Record ID"])) return { ok: false, error: "Bids are sealed until the closing time." };
  const blob = DriveApp.getFileById(fileId).getBlob();
  return { ok: true, name: a.Name, type: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}
function removeFile_(me, fileId) {
  const a = rows_("Files").find(f => f["File ID"] === fileId && f.Removed !== true);
  if (!a || !canRec_(me, a)) return { ok: false, error: "File not found." };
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
  if (!USER_ADMINS.includes(me.Role)) return deny_();
  const name = txt_(u.name, 60).replace(/\s+/g, " ");
  if (name.split(" ").length < 2) return { ok: false, error: "Enter first and last name." };
  if (!ROLES.includes(u.role)) return { ok: false, error: "Pick a role." };
  if (u.role === "admin" && me.Role !== "admin") return { ok: false, error: "Only an admin can create admin accounts." };
  const country = txt_(u.country, 20);
  if (!COUNTRIES.includes(country)) return { ok: false, error: "Pick which country they work in." };
  const dept = ["staff", "user"].includes(u.role) ? txt_(u.department, 40) : "";
  if (["staff", "user"].includes(u.role) && !DEPARTMENTS.includes(dept)) return { ok: false, error: "Pick their department." };
  const all = rows_("Users"), r = all.find(x => String(x.Name).toLowerCase() === name.toLowerCase());
  if (r && r.Role === "admin" && me.Role !== "admin") return { ok: false, error: "Only an admin can change an admin account." };
  if (r && r.Name === me.Name && u.role !== me.Role) return { ok: false, error: "You can't change your own role." };
  const sh = sh_("Users"), C = COLS.Users;
  const what = u.role + (dept ? " · " + dept : "") + " · " + country;
  if (r) {
    sh.getRange(r._row, 3, 1, 2).setValues([[u.role, dept]]);
    sh.getRange(r._row, C.indexOf("Email") + 1).setValue(txt_(u.email, 120));
    sh.getRange(r._row, C.indexOf("Country") + 1).setValue(country);
    if (u.resetPin) sh.getRange(r._row, 2).setValue(hash_(r.Name, "1234")), sh.getRange(r._row, 6).setValue(true);
    audit_(me, "Edit account", "User " + r.Name, what + (u.resetPin ? " · PIN reset" : ""));
    // First time this account gets an email address → send them the welcome email
    if (!String(r.Email || "").trim() && txt_(u.email, 120)) welcome_(name, txt_(u.email, 120), u.role, dept, country, true, me);
  } else {
    sh.appendRow([name, hash_(name, "1234"), u.role, dept, true, true, new Date(), me.Name, txt_(u.email, 120), country]);
    audit_(me, "Add account", "User " + name, what);
    if (txt_(u.email, 120)) welcome_(name, txt_(u.email, 120), u.role, dept, country, true, me);
  }
  return { ok: true };
}
function toggleUser_(me, name) {
  if (!USER_ADMINS.includes(me.Role)) return deny_();
  if (name === me.Name) return { ok: false, error: "You can't switch off your own account." };
  const r = rows_("Users").find(x => x.Name === name);
  if (!r) return { ok: false, error: "User not found." };
  if (r.Role === "admin" && me.Role !== "admin") return { ok: false, error: "Only an admin can switch an admin account on or off." };
  sh_("Users").getRange(r._row, 5).setValue(r.Active !== true);
  audit_(me, r.Active === true ? "Disable account" : "Enable account", "User " + name, "");
  return { ok: true };
}

/* ---------- Welcome email: the link, how to sign in and what this person does in ZCL Finance ---------- */
const ROLE_TEXT_ = {
  user:       ["Department user", [
    "Add your department's supplier invoices (attach a photo or PDF) and requisitions (requests to buy something).",
    "Your head of department checks them first, then they go to the Finance Manager.",
    "You get an email at every stage. If Finance raises a query, open the item, correct it and save."]],
  staff:      ["Head of department", [
    "Add your department's invoices, suppliers (with contracts) and requisitions, and your procurement plan.",
    "Endorse the invoices and requisitions your department users send, so they go to the Finance Manager.",
    "Mark contract milestones delivered and accepted, and rate suppliers after each job."]],
  finance:    ["Finance team", [
    "See every department in every country; pick a country at the top or stay on 'All countries'.",
    "Review new invoices, raise queries, and pay approved invoices (record the payment date and reference).",
    "Create accounts for staff in the Users tab."]],
  finmanager: ["Finance Manager", [
    "See every department in every country; pick a country at the top or stay on 'All countries'.",
    "Approve or reject invoices and requisitions (the Overview shows what is waiting for you).",
    "Set each department's budget per country in Overview → Budgets, approve procurement plans and award tenders.",
    "Create accounts for staff in the Users tab."]],
  cfo:        ["CFO", [
    "See every department in every country, the overview and the audit log.",
    "Set each department's budget per country in Overview → Budgets.",
    "You get an email whenever something is approved. Everything else is view-only for you."]],
  admin:      ["Admin", ["You can see and do everything, including creating accounts and admins."]]
};
function welcomeText_(name, role, dept, country, isNew) {
  const rt = ROLE_TEXT_[role] || ["User", []];
  const who = rt[0] + (dept ? " — " + dept : "") + " · " + country;
  return "Hello " + String(name).split(" ")[0] + ",\n\n" +
    "You have an account on ZCL Finance, Zambia Cargo & Logistics' system for invoices, requisitions, suppliers and budgets. " +
    "It works on your phone and your computer.\n\n" +
    "OPEN IT: " + APP_URL + "\n\n" +
    "SIGN IN\n" +
    "  Name: " + name + "  (exactly like this)\n" +
    (isNew ? "  PIN: 1234 the first time. You will then choose your own 4–6 digit PIN.\n"
           : "  PIN: the PIN you chose. If you haven't signed in yet, it is 1234 and you will then choose your own.\n") +
    "\nYOUR ACCOUNT: " + who + "\n\n" +
    "WHAT YOU DO\n" + rt[1].map(l => "  • " + l).join("\n") + "\n\n" +
    "GOOD TO KNOW\n" +
    "  • Want to practise first? Tap 🧪 Demo at the top after signing in. It uses sample data and nothing is saved.\n" +
    "  • Forgot your PIN? Ask the Finance team to reset it to 1234.\n" +
    "  • Keep your PIN to yourself: everything you do is recorded under your name.\n\n" +
    "— ZCL Finance (sent automatically, please don't reply)";
}
function welcome_(name, email, role, dept, country, isNew, me) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email).trim())) return false;
  try {
    if (MailApp.getRemainingDailyQuota() < 1) return false;
    sendMail_({ to: String(email).trim(), name: "ZCL Finance", subject: "Welcome to ZCL Finance — how to sign in",
      body: welcomeText_(name, role, dept, country, isNew) });
    if (me) audit_(me, "Welcome email", "User " + name, String(email).trim());
    return true;
  } catch (e) { Logger.log("welcome mail failed: " + e); return false; }
}
// Run from the editor. sendWelcomeEmailsDryRun only LISTS who would get it (and shows one sample); sendWelcomeEmails sends.
function welcomeList_() { return rows_("Users").filter(u => u.Active === true && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(u.Email || "").trim())); }
function sendWelcomeEmailsDryRun() {
  const all = rows_("Users"), list = welcomeList_();
  Logger.log("WILL GET IT (" + list.length + "): " + list.map(u => u.Name + " <" + String(u.Email).trim() + "> " + u.Role + (u.Department ? "/" + u.Department : "") + "/" + ctry_(u) + (u["Must change PIN"] === true ? " [not signed in yet]" : "")).join(" | "));
  Logger.log("NO EMAIL / SWITCHED OFF: " + all.filter(u => !list.includes(u)).map(u => u.Name + (u.Active === true ? " (no email)" : " (switched off)")).join(" | "));
}
function sendWelcomeEmails() {
  const me = { Name: "System (welcome emails)" }, sent = [];
  welcomeList_().forEach(u => { if (welcome_(u.Name, u.Email, u.Role, u.Department, ctry_(u), u["Must change PIN"] === true, me)) sent.push(u.Name); });
  Logger.log("Sent to " + sent.length + ": " + sent.join(", "));
}

/* ---------- Budgets (Finance Manager sets each department's budget for a financial year) ---------- */
function saveBudget_(me, x) {
  if (!BUDGET_SETTERS.includes(me.Role)) return { ok: false, error: "Only the Finance Manager or the CFO sets budgets." };
  const dept = txt_(x.department, 40), fy = txt_(x.fy, 10), cur = CURRENCIES.includes(x.currency) ? x.currency : "TZS", amt = num_(x.amount);
  const country = newCountry_(me, x.country);
  if (!DEPARTMENTS.includes(dept)) return { ok: false, error: "Pick a department." };
  if (!/^\d{4}\/\d{2}$/.test(fy)) return { ok: false, error: "Financial year like 2026/27." };
  if (amt === "" || amt < 0) return { ok: false, error: "Enter the budget amount." };
  const r = rows_("Budgets").find(b => b.Department === dept && b["Financial year"] === fy && ctry_(b) === country);
  const row = [dept, fy, cur, amt, new Date(), me.Name, country];
  if (r) sh_("Budgets").getRange(r._row, 1, 1, row.length).setValues([row]); else sh_("Budgets").appendRow(row);
  audit_(me, r ? "Change budget" : "Set budget", "Budget " + dept + " " + fy + " · " + country, (r ? r.Currency + " " + r.Amount + " → " : "") + cur + " " + amt);
  return { ok: true };
}

/* ---------- Quotations on a requisition ---------- */
function saveQuote_(me, x) {
  const req = rows_("Requisitions").find(r => r.ID === x["Requisition ID"] && r.Removed !== true);
  if (!req) return { ok: false, error: "Requisition not found." };
  if (!canRec_(me, req)) return deny_();
  if (!isFinance_(me) && req.Status !== "Submitted") return { ok: false, error: "Finance has already decided on this requisition." };
  const sup = rows_("Suppliers").find(s => s.ID === x["Supplier ID"] && s.Removed !== true && s.Department === req.Department && ctry_(s) === ctry_(req));
  const supplier = sup ? sup.Supplier : txt_(x.Supplier, 120);
  if (!supplier) return { ok: false, error: "Pick or type the supplier." };
  if (sup && sup.Blocked === true) return { ok: false, error: supplier + " is blocked by Finance: " + (sup["Blocked reason"] || "") };
  const amount = num_(x.Amount);
  if (amount === "" || amount <= 0) return { ok: false, error: "Enter the quoted amount." };
  const o = { ID: newId_("QT"), "Requisition ID": req.ID, Department: req.Department, Supplier: supplier, "Supplier ID": sup ? sup.ID : "",
    Currency: CURRENCIES.includes(x.Currency) ? x.Currency : "TZS", Amount: amount, "Valid until": toDate_(x["Valid until"]), Notes: txt_(x.Notes, 500),
    Selected: false, Created: new Date(), "Created by": me.Name, Country: ctry_(req) };
  sh_("Quotes").appendRow(COLS.Quotes.map(k => o[k] === undefined ? "" : o[k]));
  audit_(me, "Add quote", "Requisition " + req.ID + " (" + req.Title + ")", supplier + " · " + o.Currency + " " + amount);
  return { ok: true, id: o.ID };
}
function selectQuote_(me, id) {
  const all = rows_("Quotes"), q = all.find(x => x.ID === id && x.Removed !== true);
  if (!q) return { ok: false, error: "Quote not found." };
  const req = rows_("Requisitions").find(r => r.ID === q["Requisition ID"]);
  if (!req || !canRec_(me, req)) return deny_();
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

/* ---------- Old demo data: removes any sample records tagged DEMO from the real Sheet ----------
 * Demo mode now runs in the browser only (demo.js) and never touches the Sheet.
 * Going live: run clearDemoData once from the editor — real records and budgets are untouched. */
function clearDemoData() { Logger.log(JSON.stringify(clearDemo_({ Name: "System (go-live clean-up)", Role: "admin" }))); }
const DEMO_SHEETS_ = { suppliers: "Suppliers", invoices: "Invoices", requisitions: "Requisitions", files: "Files", budgets: "Budgets", quotes: "Quotes",
  plan: "Plan", milestones: "Milestones", catalogue: "Catalogue", ratings: "Ratings", complaints: "Complaints", tenders: "Tenders", bids: "Bids",
  invites: "Invites", scores: "Scores", clarifications: "Clarifications" };
const isDemoRow_ = (sheet, r) => sheet === "Budgets" ? r["Updated by"] === "Demo data"
  : /-DEMO/.test(String(r[COLS[sheet][0]])) || /^demo-/.test(String(r.Token || "")) || /-DEMO/.test(String(r["Bid ID"] || ""));
function clearDemo_(me) {
  if (me.Role !== "admin") return deny_();
  const removed = {};
  Object.keys(DEMO_SHEETS_).map(k => DEMO_SHEETS_[k]).concat(["Audit"]).forEach(sheet => {
    const sh = sh_(sheet); if (!sh || sh.getLastRow() < 2) return;
    const v = sh.getDataRange().getValues(), h = v[0];
    const keep = [h], drop = v.slice(1).filter(row => {
      const r = {}; h.forEach((k, j) => r[k] = row[j]);
      const demo = sheet === "Audit" ? /\[DEMO\]|-DEMO/.test(String(r.Record)) && r.Action !== "Load demo data" && r.Action !== "Clear demo data" : isDemoRow_(sheet, r);
      if (!demo) keep.push(row);
      return demo;
    }).length;
    if (!drop) return;
    sh.getRange(2, 1, sh.getLastRow() - 1, h.length).clearContent();
    if (keep.length > 1) sh.getRange(1, 1, keep.length, h.length).setValues(keep);
    removed[sheet] = drop;
  });
  audit_(me, "Clear demo data", "Demo records [DEMO]", Object.keys(removed).map(k => k + " " + removed[k]).join(", ") || "nothing to remove");
  return { ok: true, removed };
}

/* ---------- Email alerts ---------- */
// Every email goes out from the company mailbox system@zamcargo.co.tz (added to this Gmail under "Send mail as",
// sent through Microsoft 365), so zamcargo's filters trust it. If that alias is ever missing, it falls back to Gmail.
const MAIL_FROM = "system@zamcargo.co.tz";
function sendMail_(o) {
  const opts = { name: o.name || "ZCL Finance" };
  ["cc", "bcc", "replyTo", "htmlBody", "attachments"].forEach(k => { if (o[k]) opts[k] = o[k]; });
  try {
    if (GmailApp.getAliases().indexOf(MAIL_FROM) >= 0) { opts.from = MAIL_FROM; return GmailApp.sendEmail(o.to, o.subject, o.body || "", opts); }
  } catch (e) { Logger.log("send as " + MAIL_FROM + " failed, using Gmail: " + e); }
  return MailApp.sendEmail(o);
}
// Run from the editor: sends one test email to the admin's address
function testMailFrom() {
  const me = rows_("Users").find(u => u.Name === ADMIN_NAME && u.Email);
  Logger.log("aliases: " + GmailApp.getAliases().join(", "));
  sendMail_({ to: me.Email, subject: "ZCL Finance — test from " + MAIL_FROM, body: "If this arrived in your Inbox (not Junk), Finance emails now come from " + MAIL_FROM + "." });
  Logger.log("test sent to " + me.Email);
}
function APPROVERS_ROLE_() { return ["finmanager"]; }
// roles: send to every active user with one of these roles (and an email); name: send to that one person
let QUIET_ = false;
function notify_(roles, name, subject, body) {
  if (QUIET_) return;
  try {
    let to = rows_("Users").filter(u => u.Active === true && u.Email && (roles ? roles.includes(u.Role) : u.Name === name)).map(u => String(u.Email).trim());
    // No Finance Manager email set yet → tell the admins instead, so nothing is missed
    if (!to.length && roles && roles.includes("finmanager")) to = rows_("Users").filter(u => u.Active === true && u.Email && u.Role === "admin").map(u => String(u.Email).trim());
    to = to.filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    if (!to.length || MailApp.getRemainingDailyQuota() < to.length) return;
    sendMail_({ to: to.join(","), subject: "[ZCL Finance] " + subject, name: "ZCL Finance",
      body: body + "\n\nOpen ZCL Finance: " + APP_URL + "\n\n— Sent automatically by ZCL Finance. Please don't reply." });
  } catch (e) { Logger.log("notify failed: " + e); }
}

/* ================= Tenders (NeST-style e-tendering) =================
 * 1. Finance (or Procurement) turns an APPROVED requisition into a tender with a closing date/time and a committee.
 * 2. Suppliers are invited with a private link (no account). On the link they see the tender, ask questions
 *    (answers are shared with every bidder, the asker stays anonymous) and submit / replace their bid until closing.
 * 3. Bids are SEALED: staff see only how many came in until the closing time; then all open together.
 * 4. The committee gives each bid a technical score; bids at/above the pass mark are ranked by price (lowest first).
 * 5. The Finance Manager awards (a note is required if it isn't the top-ranked bid). Every bidder sees the outcome on their link.
 */
const TENDER_MAKERS_ = me => isFinance_(me) || (me.Role === "staff" && me.Department === "Procurement");
function isOpen_(t) { return t.Closing instanceof Date && Date.now() >= t.Closing.getTime(); }
function sealedOpen_(bidId) {
  const bid = rows_("Bids").find(x => x.ID === bidId); if (!bid) return false;
  const t = rows_("Tenders").find(x => x.ID === bid["Tender ID"]); return !!t && isOpen_(t);
}
function tenderData_(me) {
  const tenders = rows_("Tenders").filter(t => t.Removed !== true && canRec_(me, t));
  // The first time anyone looks after the closing time, record the opening (the "tender opening report")
  tenders.forEach(t => {
    if (isOpen_(t) && !t.Opened && t.Status === "Open") {
      const sh = sh_("Tenders"), c = COLS.Tenders;
      sh.getRange(t._row, c.indexOf("Status") + 1).setValue("Evaluation");
      sh.getRange(t._row, c.indexOf("Opened") + 1).setValue(new Date());
      t.Status = "Evaluation"; t.Opened = new Date();
      const n = rows_("Bids").filter(x => x["Tender ID"] === t.ID && x.Withdrawn !== true).length;
      sh_("Audit").appendRow([new Date(), "System", "Open bids", "Tender " + t.ID + " (" + t.Title + ")", n + " bid(s) opened at closing time"]);
    }
  });
  const ids = tenders.map(t => t.ID), open = {};
  tenders.forEach(t => open[t.ID] = isOpen_(t));
  const bids = rows_("Bids").filter(x => ids.includes(x["Tender ID"]) && x.Withdrawn !== true);
  return {
    tenders: tenders.map(t => Object.assign(clean_(t), { bidCount: bids.filter(x => x["Tender ID"] === t.ID).length })),
    // Sealed: before closing only the bidder's name is known, never the price
    bids: bids.map(x => open[x["Tender ID"]] ? clean_(Object.assign({}, x, { Token: "" }))
      : { ID: x.ID, "Tender ID": x["Tender ID"], Supplier: x.Supplier, Submitted: x.Submitted instanceof Date ? x.Submitted.getTime() : x.Submitted, sealed: true }),
    invites: rows_("Invites").filter(x => ids.includes(x["Tender ID"])).map(clean_),
    scores: rows_("Scores").filter(x => ids.includes(x["Tender ID"]) && open[x["Tender ID"]]).map(clean_),
    clarifications: rows_("Clarifications").filter(x => ids.includes(x["Tender ID"])).map(clean_),
    canTender: TENDER_MAKERS_(me)
  };
}
function tender_(id) { return rows_("Tenders").find(t => t.ID === id && t.Removed !== true); }
function createTender_(me, x) {
  if (!TENDER_MAKERS_(me)) return { ok: false, error: "Only Finance or Procurement can create tenders." };
  const req = rows_("Requisitions").find(r => r.ID === x["Requisition ID"] && r.Removed !== true);
  if (!req) return { ok: false, error: "Pick the requisition this tender is for." };
  if (!canRec_(me, req)) return deny_();
  if (req.Status !== "Approved") return { ok: false, error: "The Finance Manager must approve the requisition first." };
  if (rows_("Tenders").some(t => t["Requisition ID"] === req.ID && t.Removed !== true && t.Status !== "Cancelled")) return { ok: false, error: "This requisition already has a tender." };
  const closing = x.Closing ? new Date(x.Closing) : null;
  if (!closing || isNaN(closing) || closing.getTime() < Date.now() + 3600000) return { ok: false, error: "Closing time must be at least an hour from now." };
  const committee = String(x.Committee || "").split(",").map(n => n.trim()).filter(Boolean);
  if (!committee.length) return { ok: false, error: "Pick at least one evaluator." };
  const o = { ID: newId_("TND"), "Requisition ID": req.ID, Department: req.Department, Title: txt_(x.Title, 150) || req.Title,
    Description: txt_(x.Description, 3000) || req.Details, Currency: CURRENCIES.includes(x.Currency) ? x.Currency : req.Currency || "TZS",
    Closing: closing, Status: "Open", Committee: committee.join(", "), "Pass mark": num_(x["Pass mark"]) === "" ? 70 : num_(x["Pass mark"]),
    Created: new Date(), "Created by": me.Name, Country: ctry_(req) };
  sh_("Tenders").appendRow(COLS.Tenders.map(k => o[k] === undefined ? "" : o[k]));
  audit_(me, "Create tender", "Tender " + o.ID + " (" + o.Title + ")", req.Department + " · closes " + Utilities.formatDate(closing, TZ, "d MMM yyyy HH:mm") + " · committee " + o.Committee);
  return { ok: true, id: o.ID };
}
function inviteSupplier_(me, id, x) {
  if (!TENDER_MAKERS_(me)) return deny_();
  const t = tender_(id);
  if (!t || !canRec_(me, t) || t.Status !== "Open" || isOpen_(t)) return { ok: false, error: "Tender is not open for invitations." };
  const sup = rows_("Suppliers").find(s => s.ID === x["Supplier ID"] && s.Removed !== true);
  if (sup && sup.Blocked === true) return { ok: false, error: sup.Supplier + " is blocked." };
  const name = sup ? sup.Supplier : txt_(x.Supplier, 120);
  if (!name) return { ok: false, error: "Pick or type the supplier." };
  if (rows_("Invites").some(i => i["Tender ID"] === id && String(i.Supplier).toLowerCase() === name.toLowerCase())) return { ok: false, error: name + " is already invited." };
  const email = txt_(x.Email, 120) || (sup ? String(sup.Email || "") : "");
  const token = Utilities.getUuid().replace(/-/g, "");
  sh_("Invites").appendRow([token, id, t.Department, name, sup ? sup.ID : "", email, true, new Date(), me.Name, "", ctry_(t)]);
  audit_(me, "Invite supplier", "Tender " + id + " (" + t.Title + ")", name);
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    try {
      sendMail_({ to: email, name: "ZCL Procurement", subject: "Invitation to tender: " + t.Title + " (Zambia Cargo & Logistics)",
        body: "Dear " + name + ",\n\nZambia Cargo & Logistics invites you to submit a bid for: " + t.Title + ".\n\nClosing: " +
          Utilities.formatDate(t.Closing, TZ, "EEEE d MMMM yyyy, HH:mm") + " (East Africa Time).\n\nSee the details, ask questions and submit your bid here:\n" +
          APP_URL + "bid.html?t=" + token + "\n\nThis link is private to your company — please don't share it.\n\nZCL Procurement" });
    } catch (e) { Logger.log("invite mail failed: " + e); }
  }
  return { ok: true, token };
}
function toggleInvite_(me, token) {
  if (!TENDER_MAKERS_(me)) return deny_();
  const i = rows_("Invites").find(x => x.Token === token);
  if (!i) return { ok: false, error: "Invitation not found." };
  sh_("Invites").getRange(i._row, COLS.Invites.indexOf("Active") + 1).setValue(i.Active !== true);
  audit_(me, i.Active === true ? "Cancel invitation" : "Restore invitation", "Tender " + i["Tender ID"], i.Supplier);
  return { ok: true };
}
function answerQuestion_(me, qid, answer) {
  if (!TENDER_MAKERS_(me)) return deny_();
  const q = rows_("Clarifications").find(x => x.ID === qid);
  if (!q) return { ok: false, error: "Question not found." };
  answer = txt_(answer, 2000);
  if (answer.length < 2) return { ok: false, error: "Type the answer." };
  sh_("Clarifications").getRange(q._row, 5, 1, 3).setValues([[answer, new Date(), me.Name]]);
  audit_(me, "Answer question", "Tender " + q["Tender ID"], q.Question.slice(0, 80));
  return { ok: true };
}
function scoreBid_(me, bidId, score, comment) {
  const bid = rows_("Bids").find(x => x.ID === bidId && x.Withdrawn !== true);
  if (!bid) return { ok: false, error: "Bid not found." };
  const t = tender_(bid["Tender ID"]);
  if (!t || !isOpen_(t)) return { ok: false, error: "Bids are still sealed." };
  if (t.Status !== "Evaluation") return { ok: false, error: "Evaluation is finished." };
  if (!String(t.Committee).split(",").map(n => n.trim()).includes(me.Name)) return { ok: false, error: "Only the evaluation committee scores bids." };
  const n = num_(score);
  if (n === "" || n < 0 || n > 100) return { ok: false, error: "Score from 0 to 100." };
  const old = rows_("Scores").find(x => x["Bid ID"] === bidId && x.Evaluator === me.Name);
  const row = [bidId, t.ID, me.Name, n, txt_(comment, 500), new Date()];
  if (old) sh_("Scores").getRange(old._row, 1, 1, row.length).setValues([row]); else sh_("Scores").appendRow(row);
  audit_(me, "Score bid", "Tender " + t.ID + " · " + bid.Supplier, (old ? old.Score + " → " : "") + n);
  return { ok: true };
}
function awardTender_(me, id, bidId, note) {
  if (!APPROVERS.includes(me.Role)) return { ok: false, error: "Only the Finance Manager awards tenders." };
  const t = tender_(id);
  if (!t || t.Status !== "Evaluation") return { ok: false, error: "Tender is not ready to award." };
  const bid = rows_("Bids").find(x => x.ID === bidId && x["Tender ID"] === id && x.Withdrawn !== true);
  if (!bid) return { ok: false, error: "Bid not found." };
  const c = COLS.Tenders, sh = sh_("Tenders");
  const vals = { Status: "Awarded", "Awarded bid": bid.ID, "Awarded to": bid.Supplier, "Award amount": bid.Amount, "Award note": txt_(note, 1000), "Awarded by": me.Name, Awarded: new Date() };
  Object.keys(vals).forEach(k => sh.getRange(t._row, c.indexOf(k) + 1).setValue(vals[k]));
  // The requisition now carries the winning supplier and price, and moves to Ordered
  const req = rows_("Requisitions").find(r => r.ID === t["Requisition ID"]);
  if (req) writeRow_("Requisitions", req._row, Object.assign({}, req, { Supplier: bid.Supplier, Currency: bid.Currency, "Estimated amount": bid.Amount,
    Status: "Ordered", Updated: new Date(), "Updated by": me.Name }));
  if (req) tellRaiser_(me, req, "requisition", "Ordered", "Requisition: " + req.Title + " (" + req.Department + ")", "", { Supplier: bid.Supplier, Currency: bid.Currency, "Estimated amount": bid.Amount });
  audit_(me, "Award tender", "Tender " + id + " (" + t.Title + ")", bid.Supplier + " · " + bid.Currency + " " + bid.Amount + (note ? " · " + note : ""));
  // Notices to every bidder (award / regret), like NeST's notice of intention to award
  rows_("Invites").filter(i => i["Tender ID"] === id && i.Email).forEach(i => {
    const won = i.Token === bid.Token;
    try {
      sendMail_({ to: i.Email, name: "ZCL Procurement", subject: (won ? "Award: " : "Tender result: ") + t.Title,
        body: "Dear " + i.Supplier + ",\n\n" + (won ? "We are pleased to inform you that your bid for " + t.Title + " has been accepted. ZCL Procurement will contact you about the order / contract."
          : "Thank you for bidding for " + t.Title + ". The tender has been awarded to " + bid.Supplier + ". We hope to work with you on future tenders.") +
          "\n\nDetails: " + APP_URL + "bid.html?t=" + i.Token + "\n\nZCL Procurement" });
    } catch (e) { Logger.log("award mail failed: " + e); }
  });
  return { ok: true };
}
function cancelTender_(me, id, reason) {
  if (!APPROVERS.includes(me.Role) && !TENDER_MAKERS_(me)) return deny_();
  const t = tender_(id);
  if (!t || t.Status === "Awarded") return { ok: false, error: "Can't cancel this tender." };
  reason = txt_(reason, 300);
  if (reason.length < 3) return { ok: false, error: "Give a reason." };
  const c = COLS.Tenders;
  sh_("Tenders").getRange(t._row, c.indexOf("Status") + 1).setValue("Cancelled");
  sh_("Tenders").getRange(t._row, c.indexOf("Award note") + 1).setValue("Cancelled: " + reason);
  audit_(me, "Cancel tender", "Tender " + id + " (" + t.Title + ")", reason);
  return { ok: true };
}

/* ---------- Supplier side (private link, no account) ---------- */
function invite_(token) {
  if (!/^[a-f0-9]{32}$/.test(String(token || ""))) return null;
  const i = rows_("Invites").find(x => x.Token === token);
  return i && i.Active === true ? i : null;
}
function tenderPortal_(token) {
  const i = invite_(token);
  if (!i) return { ok: false, error: "This link is not valid or has been cancelled." };
  const t = tender_(i["Tender ID"]);
  if (!t) return { ok: false, error: "This tender is no longer available." };
  sh_("Invites").getRange(i._row, COLS.Invites.indexOf("Last seen") + 1).setValue(new Date());
  const mine = rows_("Bids").find(b => b.Token === token && b.Withdrawn !== true);
  const myFiles = mine ? rows_("Files").filter(f => f.Kind === "bid" && f["Record ID"] === mine.ID && f.Removed !== true).map(f => f.Name) : [];
  return { ok: true, supplier: i.Supplier,
    tender: { id: t.ID, title: t.Title, description: t.Description, currency: t.Currency, closing: t.Closing instanceof Date ? t.Closing.getTime() : "",
      status: t.Status === "Open" && isOpen_(t) ? "Evaluation" : t.Status,
      result: t.Status === "Awarded" ? { won: mine && mine.ID === t["Awarded bid"], to: t["Awarded to"], amount: t["Award amount"], currency: t.Currency } : null },
    bid: mine ? { amount: mine.Amount, currency: mine.Currency, delivery: mine["Delivery (days)"], valid: mine["Valid (days)"], notes: mine.Notes,
      submitted: mine.Submitted instanceof Date ? mine.Submitted.getTime() : "", files: myFiles } : null,
    // Questions and answers are shared with every bidder; who asked is never shown
    clarifications: rows_("Clarifications").filter(q => q["Tender ID"] === t.ID).map(q => ({ q: q.Question, a: q.Answer || "", asked: q.Asked instanceof Date ? q.Asked.getTime() : "" })),
    currencies: CURRENCIES,
    complaints: rows_("Complaints").filter(c => c.Token === token).map(c => ({ subject: c.Subject, details: c.Details, status: c.Status, response: c.Response || "",
      created: c.Created instanceof Date ? c.Created.getTime() : "" })) };
}
function submitBid_(token, x, files) {
  const i = invite_(token);
  if (!i) return { ok: false, error: "This link is not valid or has been cancelled." };
  const t = tender_(i["Tender ID"]);
  if (!t || t.Status !== "Open" || isOpen_(t)) return { ok: false, error: "This tender has closed — late bids can't be accepted." };
  const amount = num_(x.amount);
  if (amount === "" || amount <= 0) return { ok: false, error: "Enter your total bid price." };
  if (!files.length && !rows_("Bids").some(b => b.Token === token && b.Withdrawn !== true)) return { ok: false, error: "Attach your bid document (PDF)." };
  // A new submission replaces the old one (the old one is kept, marked withdrawn)
  rows_("Bids").filter(b => b.Token === token && b.Withdrawn !== true).forEach(b => sh_("Bids").getRange(b._row, COLS.Bids.indexOf("Withdrawn") + 1).setValue(true));
  const old = rows_("Bids").filter(b => b.Token === token).pop();
  const id = newId_("BID");
  sh_("Bids").appendRow([id, t.ID, token, t.Department, i.Supplier, CURRENCIES.includes(x.currency) ? x.currency : t.Currency, amount,
    num_(x.delivery), num_(x.valid), txt_(x.notes, 1000), new Date(), false, ctry_(t)]);
  // Files from the earlier submission carry over unless new ones are sent
  if (!files.length && old) rows_("Files").filter(f => f.Kind === "bid" && f["Record ID"] === old.ID && f.Removed !== true)
    .forEach(f => sh_("Files").appendRow([f["File ID"], "bid", id, t.Department, f.Name, f.Type, f["Size (KB)"], f.Uploaded, f["Uploaded by"], "", "", "", "", "", ctry_(t)]));
  for (const file of files.slice(0, 5)) {
    if (!file || !file.data || !FILE_TYPES[file.type]) continue;
    const bytes = Utilities.base64Decode(file.data);
    if (bytes.length > MAX_FILE_MB * 1024 * 1024) return { ok: false, error: file.name + " is too big (max " + MAX_FILE_MB + " MB)." };
    const name = txt_(file.name, 120).replace(/[\\/:*?"<>|]+/g, " ");
    const f = folder_().createFile(Utilities.newBlob(bytes, file.type, t.Department + " · " + t.ID + " · " + i.Supplier + " · " + name));
    sh_("Files").appendRow([f.getId(), "bid", id, t.Department, name, file.type, Math.round(bytes.length / 1024), new Date(), i.Supplier + " (supplier)", "", "", "", "", "", ctry_(t)]);
  }
  sh_("Audit").appendRow([new Date(), i.Supplier + " (supplier)", old ? "Replace bid" : "Submit bid", "Tender " + t.ID + " (" + t.Title + ")", "sealed until closing"]);
  return { ok: true };
}
function withdrawBid_(token) {
  const i = invite_(token);
  if (!i) return { ok: false, error: "This link is not valid." };
  const t = tender_(i["Tender ID"]);
  if (!t || t.Status !== "Open" || isOpen_(t)) return { ok: false, error: "The tender has closed." };
  const b = rows_("Bids").find(x => x.Token === token && x.Withdrawn !== true);
  if (!b) return { ok: false, error: "No bid to withdraw." };
  sh_("Bids").getRange(b._row, COLS.Bids.indexOf("Withdrawn") + 1).setValue(true);
  sh_("Audit").appendRow([new Date(), i.Supplier + " (supplier)", "Withdraw bid", "Tender " + t.ID, ""]);
  return { ok: true };
}
function askQuestion_(token, question) {
  const i = invite_(token);
  if (!i) return { ok: false, error: "This link is not valid." };
  const t = tender_(i["Tender ID"]);
  if (!t || t.Status !== "Open" || isOpen_(t)) return { ok: false, error: "The tender has closed." };
  question = txt_(question, 1000);
  if (question.length < 5) return { ok: false, error: "Type your question." };
  sh_("Clarifications").appendRow([newId_("Q"), t.ID, question, new Date(), "", "", ""]);
  sh_("Audit").appendRow([new Date(), i.Supplier + " (supplier)", "Ask question", "Tender " + t.ID, question.slice(0, 80)]);
  notify_(null, t["Created by"], "Question on tender: " + t.Title, "A bidder asked: " + question + "\n\nAnswer it in ZCL Finance → " + t.Department + " → Tenders.");
  return { ok: true };
}

/* ---------- Annual procurement plan ---------- */
const METHODS = ["Quotations (3 quotes)", "Tender", "Single source", "Framework / catalogue"];
function savePlanLine_(me, x) {
  let r = null;
  if (x.id) { r = rows_("Plan").find(l => l.ID === x.id && l.Removed !== true); if (!r) return { ok: false, error: "Plan line not found." }; }
  const department = r ? r.Department : txt_(x.Department, 40);
  if (!DEPARTMENTS.includes(department)) return { ok: false, error: "Pick a department." };
  if (r ? !canRec_(me, r) : !canDept_(me, department)) return deny_();
  if (isUser_(me)) return { ok: false, error: HEAD_ONLY_ };
  const country = r ? ctry_(r) : newCountry_(me, x.Country);
  if (r && r.Status === "Approved" && !APPROVERS.includes(me.Role)) return { ok: false, error: "Approved plan lines can only be changed by the Finance Manager." };
  const item = txt_(x.Item, 150);
  if (!item) return { ok: false, error: "Say what will be bought." };
  const cost = num_(x["Estimated cost"]);
  if (cost === "" || cost <= 0) return { ok: false, error: "Enter the estimated cost." };
  const fy = r ? r["Financial year"] : (/^\d{4}\/\d{2}$/.test(String(x["Financial year"] || "")) ? x["Financial year"] : fyOf_(new Date()));
  const o = r ? Object.assign({}, r) : { ID: newId_("APP"), Department: department, Country: country, "Financial year": fy, Status: "Draft", Created: new Date(), "Created by": me.Name };
  o.Item = item; o.Category = txt_(x.Category, 60); o.Quantity = txt_(x.Quantity, 40);
  o.Currency = CURRENCIES.includes(x.Currency) ? x.Currency : "TZS"; o["Estimated cost"] = cost;
  o.Quarter = ["Q1 (Jul–Sep)", "Q2 (Oct–Dec)", "Q3 (Jan–Mar)", "Q4 (Apr–Jun)"].includes(x.Quarter) ? x.Quarter : "";
  o.Method = METHODS.includes(x.Method) ? x.Method : "";
  if (r) writeRow_("Plan", r._row, o); else sh_("Plan").appendRow(COLS.Plan.map(k => o[k] === undefined ? "" : o[k]));
  audit_(me, r ? "Edit plan line" : "Add plan line", "Plan " + department + " " + fy, item + " · " + o.Currency + " " + cost + (r && r.Status === "Approved" ? " (approved line changed)" : ""));
  return { ok: true, id: o.ID };
}
function approvePlan_(me, dept, fy, country) {
  if (!APPROVERS.includes(me.Role)) return { ok: false, error: "Only the Finance Manager approves the procurement plan." };
  const lines = rows_("Plan").filter(l => l.Department === dept && l["Financial year"] === fy && l.Removed !== true && l.Status === "Draft" &&
    (!COUNTRIES.includes(country) || ctry_(l) === country));
  if (!lines.length) return { ok: false, error: "No new plan lines to approve." };
  const c = COLS.Plan, sh = sh_("Plan");
  lines.forEach(l => sh.getRange(l._row, c.indexOf("Status") + 1, 1, 3).setValues([["Approved", me.Name, new Date()]]));
  const total = {}; lines.forEach(l => total[l.Currency] = (total[l.Currency] || 0) + Number(l["Estimated cost"] || 0));
  audit_(me, "Approve plan", "Plan " + dept + " " + fy, lines.length + " line(s) · " + Object.keys(total).map(k => k + " " + total[k]).join(", "));
  notify_(null, lines[0]["Created by"], "Procurement plan approved — " + dept + " " + fy, me.Name + " approved " + lines.length + " line(s) of the " + dept + " procurement plan for " + fy + ".");
  return { ok: true, count: lines.length };
}

/* ---------- Contract milestones ---------- */
function saveMilestone_(me, x) {
  const sup = rows_("Suppliers").find(s => s.ID === x["Supplier ID"] && s.Removed !== true);
  if (!sup) return { ok: false, error: "Supplier not found." };
  if (!canRec_(me, sup)) return deny_();
  if (isUser_(me)) return { ok: false, error: HEAD_ONLY_ };
  const title = txt_(x.Title, 150);
  if (!title) return { ok: false, error: "Say what has to be delivered." };
  const o = { ID: newId_("MS"), "Supplier ID": sup.ID, Department: sup.Department, Title: title, "Due date": toDate_(x["Due date"]),
    Currency: CURRENCIES.includes(x.Currency) ? x.Currency : (sup.Currency || "TZS"), Amount: num_(x.Amount), Status: "Pending",
    Notes: txt_(x.Notes, 500), Created: new Date(), "Created by": me.Name, Country: ctry_(sup) };
  sh_("Milestones").appendRow(COLS.Milestones.map(k => o[k] === undefined ? "" : o[k]));
  audit_(me, "Add milestone", "Supplier " + sup.ID + " (" + sup.Supplier + ")", title + (o.Amount !== "" ? " · " + o.Currency + " " + o.Amount : ""));
  return { ok: true, id: o.ID };
}
// Pending → Delivered (department says the work/goods arrived) → Accepted (checked and OK); can be sent back to Pending
function setMilestone_(me, id, status, note) {
  const m = rows_("Milestones").find(x => x.ID === id && x.Removed !== true);
  if (!m) return { ok: false, error: "Milestone not found." };
  if (!canRec_(me, m)) return deny_();
  if (!["Pending", "Delivered", "Accepted"].includes(status)) return { ok: false, error: "Unknown status." };
  if (status === "Accepted" && isUser_(me)) return { ok: false, error: "The head of department accepts deliveries." };
  if (status === "Accepted" && m.Status !== "Delivered") return { ok: false, error: "Mark it delivered first." };
  const c = COLS.Milestones, sh = sh_("Milestones"), set = (k, v) => sh.getRange(m._row, c.indexOf(k) + 1).setValue(v);
  set("Status", status);
  if (status === "Delivered") { set("Delivered", new Date()); set("Delivered by", me.Name); }
  if (status === "Accepted") { set("Accepted", new Date()); set("Accepted by", me.Name); }
  if (status === "Pending") { set("Delivered", ""); set("Delivered by", ""); set("Accepted", ""); set("Accepted by", ""); }
  if (note) set("Notes", txt_(note, 500));
  audit_(me, "Milestone " + status.toLowerCase(), "Milestone " + id + " (" + m.Title + ")", m.Status + " → " + status + (note ? " · " + note : ""));
  return { ok: true };
}

/* ---------- e-Catalogue ---------- */
const CATALOG_MAKERS_ = me => isFinance_(me) || (me.Role === "staff" && me.Department === "Procurement");
function saveCatalogItem_(me, x) {
  if (!CATALOG_MAKERS_(me)) return { ok: false, error: "Only Finance or Procurement manage the catalogue." };
  let r = null;
  if (x.id) { r = rows_("Catalogue").find(c => c.ID === x.id); if (!r) return { ok: false, error: "Item not found." }; }
  const item = txt_(x.Item, 150), price = num_(x.Price);
  if (!item) return { ok: false, error: "Name the item." };
  if (price === "" || price <= 0) return { ok: false, error: "Enter the agreed price." };
  const sup = rows_("Suppliers").find(s => s.ID === x["Supplier ID"] && s.Removed !== true);
  const supplier = sup ? sup.Supplier : txt_(x.Supplier, 120);
  if (!supplier) return { ok: false, error: "Pick the supplier." };
  const o = r ? Object.assign({}, r) : { ID: newId_("CAT"), Active: true, Created: new Date(), "Created by": me.Name };
  Object.assign(o, { Item: item, Category: txt_(x.Category, 60), Unit: txt_(x.Unit, 30) || "each", Supplier: supplier, "Supplier ID": sup ? sup.ID : "",
    Currency: CURRENCIES.includes(x.Currency) ? x.Currency : "TZS", Price: price, "Valid until": toDate_(x["Valid until"]), Updated: new Date(), "Updated by": me.Name });
  if (r) writeRow_("Catalogue", r._row, o); else sh_("Catalogue").appendRow(COLS.Catalogue.map(k => o[k] === undefined ? "" : o[k]));
  audit_(me, r ? "Edit catalogue item" : "Add catalogue item", "Catalogue " + o.ID + " (" + item + ")", supplier + " · " + o.Currency + " " + price + " / " + o.Unit + (r ? " (was " + r.Currency + " " + r.Price + ")" : ""));
  return { ok: true, id: o.ID };
}
function toggleCatalogItem_(me, id) {
  if (!CATALOG_MAKERS_(me)) return deny_();
  const r = rows_("Catalogue").find(c => c.ID === id);
  if (!r) return { ok: false, error: "Item not found." };
  sh_("Catalogue").getRange(r._row, COLS.Catalogue.indexOf("Active") + 1).setValue(r.Active !== true);
  audit_(me, r.Active === true ? "Withdraw catalogue item" : "Restore catalogue item", "Catalogue " + id + " (" + r.Item + ")", "");
  return { ok: true };
}
// Ordering from the catalogue makes a requisition at the agreed price — it then goes through the normal approval, budget and plan checks
function orderCatalog_(me, id, qty, dept, planItem, note, ctry) {
  const c = rows_("Catalogue").find(x => x.ID === id && x.Active === true);
  if (!c) return { ok: false, error: "This item is no longer in the catalogue." };
  if (c["Valid until"] instanceof Date && c["Valid until"].getTime() < Date.now() - 86400000) return { ok: false, error: "The agreed price has expired — ask Procurement to update it." };
  const department = seesAll_(me) ? txt_(dept, 40) : me.Department;
  if (!DEPARTMENTS.includes(department) || !canDept_(me, department)) return deny_();
  const country = newCountry_(me, ctry);
  const q = num_(qty);
  if (q === "" || q <= 0) return { ok: false, error: "Enter the quantity." };
  const line = rows_("Plan").find(l => l.ID === planItem && l.Department === department && ctry_(l) === country && l.Removed !== true);
  const o = { ID: newId_("REQ"), Department: department, Country: country, Title: c.Item + " × " + q + " " + c.Unit, Supplier: c.Supplier, Currency: c.Currency,
    "Estimated amount": Math.round(q * Number(c.Price) * 100) / 100, Status: firstStatus_(me),
    Details: "From the catalogue: " + q + " " + c.Unit + " × " + c.Currency + " " + Number(c.Price).toLocaleString() + " (agreed price, " + c.Supplier + ")" + (note ? "\n" + txt_(note, 500) : ""),
    "Plan item": line ? line.ID : "", "Catalogue ID": c.ID, Created: new Date(), "Created by": me.Name, Updated: new Date(), "Updated by": me.Name };
  sh_("Requisitions").appendRow(COLS.Requisitions.map(k => o[k] === undefined ? "" : o[k]));
  audit_(me, "Order from catalogue", "Requisition " + o.ID + " (" + o.Title + ")", department + " · " + c.Currency + " " + o["Estimated amount"]);
  if (o.Status === "Awaiting head") notifyHead_(department, "Catalogue order to endorse — " + o.Title, me.Name + " ordered " + o.Title + " from " + c.Supplier + " (catalogue price). Endorse it so it goes to the Finance Manager.", undefined, country);
  else notify_(APPROVERS_ROLE_(), "", "Catalogue order to approve — " + department + " (" + country + "): " + o.Title, me.Name + " (" + department + ") ordered " + o.Title + " from " + c.Supplier + " for " + c.Currency + " " + o["Estimated amount"].toLocaleString() + " (catalogue price).");
  return { ok: true, id: o.ID };
}

/* ---------- Supplier ratings ---------- */
function rateSupplier_(me, x) {
  const sup = rows_("Suppliers").find(s => s.ID === x["Supplier ID"] && s.Removed !== true);
  if (!sup) return { ok: false, error: "Supplier not found." };
  if (!canRec_(me, sup)) return deny_();
  const stars = num_(x.Stars);
  if (![1, 2, 3, 4, 5].includes(stars)) return { ok: false, error: "Give 1 to 5 stars." };
  if (stars <= 2 && txt_(x.Comment, 10).length < 3) return { ok: false, error: "Say what went wrong (needed for 1–2 stars)." };
  const o = [newId_("RT"), sup.ID, sup.Department, stars, x["On time"] === "No" ? "No" : x["On time"] === "Yes" ? "Yes" : "", txt_(x.Comment, 500), txt_(x.Ref, 60), new Date(), me.Name, ctry_(sup)];
  sh_("Ratings").appendRow(o);
  audit_(me, "Rate supplier", "Supplier " + sup.ID + " (" + sup.Supplier + ")", stars + "★" + (o[4] ? " · on time: " + o[4] : "") + (o[5] ? " · " + o[5] : ""));
  return { ok: true };
}

/* ---------- Complaints from bidders ---------- */
function raiseComplaint_(token, subject, details) {
  const i = invite_(token);
  if (!i) return { ok: false, error: "This link is not valid." };
  const t = tender_(i["Tender ID"]);
  if (!t) return { ok: false, error: "Tender not found." };
  subject = txt_(subject, 150); details = txt_(details, 3000);
  if (subject.length < 3 || details.length < 10) return { ok: false, error: "Give a subject and explain the complaint." };
  if (rows_("Complaints").filter(c => c.Token === token).length >= 5) return { ok: false, error: "Too many complaints on this tender — contact ZCL Procurement directly." };
  sh_("Complaints").appendRow([newId_("CMP"), t.ID, t.Department, i.Supplier, token, subject, details, "Open", "", "", "", new Date(), ctry_(t)]);
  sh_("Audit").appendRow([new Date(), i.Supplier + " (supplier)", "Complaint", "Tender " + t.ID + " (" + t.Title + ")", subject]);
  notify_(APPROVERS_ROLE_(), "", "Complaint on tender " + t.Title + " from " + i.Supplier, subject + "\n\n" + details + "\n\nRespond in ZCL Finance → Overview → Complaints.");
  return { ok: true };
}
function respondComplaint_(me, id, response, close) {
  if (!isFinance_(me)) return { ok: false, error: "Only Finance responds to complaints." };
  const c = rows_("Complaints").find(x => x.ID === id);
  if (!c) return { ok: false, error: "Complaint not found." };
  response = txt_(response, 3000);
  if (response.length < 3) return { ok: false, error: "Write the response." };
  sh_("Complaints").getRange(c._row, COLS.Complaints.indexOf("Status") + 1, 1, 4).setValues([[close ? "Closed" : "Responded", response, me.Name, new Date()]]);
  audit_(me, close ? "Close complaint" : "Respond to complaint", "Complaint " + id + " (" + c.Supplier + ")", response.slice(0, 120));
  const inv = rows_("Invites").find(x => x.Token === c.Token);
  if (inv && inv.Email) try { sendMail_({ to: inv.Email, name: "ZCL Procurement", subject: "Response to your complaint: " + c.Subject,
    body: "Dear " + c.Supplier + ",\n\n" + response + "\n\nSee it on your tender page: " + APP_URL + "bid.html?t=" + c.Token + "\n\nZCL Procurement" }); } catch (e) {}
  return { ok: true };
}

/* ---------- Head of department endorses a department user's invoice / requisition ---------- */
function endorse_(me, kind, id, ok, note) {
  const sheet = { invoice: "Invoices", requisition: "Requisitions" }[kind];
  if (!sheet) return { ok: false, error: "Unknown record." };
  const r = rows_(sheet).find(x => x.ID === id && x.Removed !== true);
  if (!r) return { ok: false, error: "Not found." };
  if (!(isHeadOf_(me, r.Department) && ctry_(me) === ctry_(r)) && !isFinance_(me)) return { ok: false, error: "Only the head of " + r.Department + " endorses this." };
  if (r.Status !== "Awaiting head") return { ok: false, error: "This is no longer waiting for the head." };
  note = txt_(note, 1000);
  if (!ok && note.length < 3) return { ok: false, error: "Say why it's being returned." };
  const status = ok ? "Submitted" : (kind === "invoice" ? "Query raised" : "Returned");
  writeRow_(sheet, r._row, Object.assign({}, r, { Status: status, "Finance note": ok ? (note ? "Head: " + note : r["Finance note"]) : "Head of department: " + note,
    Updated: new Date(), "Updated by": me.Name }));
  const what = kind === "invoice" ? "Invoice " + (r["Invoice number"] || id) + " from " + r.Supplier : "Requisition: " + r.Title;
  audit_(me, ok ? "Endorse" : "Return to user", (kind === "invoice" ? "Invoice " : "Requisition ") + id, r.Department + (note ? " · " + note : ""));
  if (ok) {
    notify_(APPROVERS_ROLE_(), "", "To approve — " + r.Department + ": " + what, me.Name + " (head of " + r.Department + ") endorsed " + what + " — submitted by " + r["Created by"] + ".");
    if (r["Created by"] !== me.Name) notify_(null, r["Created by"], "Endorsed by your head of department: " + what, me.Name + " endorsed " + what + (note ? " (" + note + ")" : "") + ". It is now with the Finance Manager for approval.");
  } else notify_(null, r["Created by"], "Returned by your head of department: " + what, me.Name + " returned " + what + ".\n\nReason: " + note + "\n\nCorrect it and save — it goes back to your head.");
  return { ok: true };
}
// The person who raised an invoice or requisition hears about every stage (not when they made the change themselves)
function tellRaiser_(me, r, kind, status, what, note, o) {
  const who = r["Created by"];
  if (!who || who === me.Name) return;
  const thing = kind === "invoice" ? "invoice" : "requisition";
  const line = {
    "Submitted":    "It is now with the Finance Manager for approval.",
    "Under review": "The finance team is reviewing it.",
    "Query raised": "Finance has a query on it. Open it in ZCL Finance, correct it and save — it goes back for review.",
    "Approved":     kind === "invoice" ? "It was approved by the Finance Manager. The finance team will now pay it." : "It was approved by the Finance Manager. Procurement can now go ahead.",
    "Paid":         "It has been paid" + (o && o["Paid date"] ? " on " + Utilities.formatDate(new Date(o["Paid date"]), TZ, "d MMM yyyy") : "") + (o && o["Payment ref"] ? " (payment ref " + o["Payment ref"] + ")" : "") + ".",
    "Rejected":     "It was rejected by the Finance Manager.",
    "Returned":     "It was returned to you. Correct it and save.",
    "Ordered":      "It has been ordered" + (o && o.Supplier ? " from " + o.Supplier + (o["Estimated amount"] ? " for " + o.Currency + " " + Number(o["Estimated amount"]).toLocaleString() : "") : "") + ".",
    "Closed":       "It has been closed."
  }[status] || "Its status is now " + status + ".";
  notify_(null, who, status + ": your " + thing + " — " + what, me.Name + " updated your " + thing + " " + what + ".\n\n" + line + (note ? "\n\nNote: " + note : ""));
}
function notifyHead_(dept, subject, body, skip, country) {
  try {
    const heads = rows_("Users").filter(u => u.Active === true && u.Role === "staff" && u.Department === dept && u.Email && u.Name !== skip &&
      (!country || ctry_(u) === country)).map(u => u.Name);
    heads.forEach(n => notify_(null, n, subject, body));
  } catch (e) { Logger.log("notifyHead failed: " + e); }
}
