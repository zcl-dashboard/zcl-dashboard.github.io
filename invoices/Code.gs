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
const TRANSPORTERS_SHEET_ID = "1H840ySw8WNp_zSJ4q8AZTvCoLChGUN6_uMeuo0yEleU";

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
  "Document link", "Notes", "Paid date", "Payment ref", "Removed", "Removed reason", "Created", "Created by", "Updated", "Updated by",
  "File ID", "File name", "Source"];
// Step 2: private upload links for transporters (no account, one link each)
const LINK_COLS = ["Token", "Transporter", "Transporter ID", "Active", "Created", "Created by", "Last used"];
const MAX_FILE_MB = 8;
const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
// Attachments: every uploaded file is a row in the Files tab (invoice, POD, delivery note, proof of payment…)
const FILE_COLS = ["File ID", "Invoice ID", "Name", "Type", "Size (KB)", "Uploaded", "Uploaded by", "Source", "Removed", "Removed by"];
// Staff may also attach Word and Excel files
const STAFF_FILE_TYPES = FILE_TYPES.concat(["application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
const MAX_FILES_PER_INVOICE = 15;
const EXT = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx" };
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
  mk("Invoices", INV_COLS); mk("History", HIST_COLS); mk("Links", LINK_COLS); mk("Files", FILE_COLS);
  ensureHeaders_(); folder_();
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
    ensureHeaders_();
    // Transporter side: a private link token instead of a name and PIN
    if (b.action === "portal") return out_(portal_(b.token));
    if (b.action === "submit") return out_(submit_(b.token, b.inv || {}, b.file));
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
      auditLog: () => auditLog_(me, b.limit),
      saveUser: () => saveUser_(me, b.user),
      toggleUser: () => toggleUser_(me, b.target),
      listLinks: () => EDIT_ROLES.includes(me.Role) ? { ok: true, links: rows_("Links").map(l => ({ token: l.Token, transporter: l.Transporter,
        active: l.Active === true, created: ms_(l.Created), createdBy: l["Created by"], lastUsed: ms_(l["Last used"]) })) } : deny_(),
      createLink: () => createLink_(me, b.transporter, b.transporterId),
      toggleLink: () => toggleLink_(me, b.token),
      file: () => file_(b.id, b.fileId),
      attach: () => attach_(me, b.id, b.file),
      removeAttachment: () => removeAttachment_(me, b.id, b.fileId)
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

/* ---------- Audit log (admin + management): the History sheet, newest first, with each invoice's label ---------- */
function auditLog_(me, limit) {
  if (!["admin", "management"].includes(me.Role)) return deny_();
  const sh = sh_("History"), last = sh.getLastRow();
  if (last < 2) return { ok: true, rows: [] };
  const n = Math.min(Number(limit) || 2000, 5000), from = Math.max(2, last - n + 1);
  const v = sh.getRange(from, 1, last - from + 1, 7).getValues().reverse();
  const label = {};   // removed invoices too, so old entries still say which invoice
  rows_("Invoices").forEach(r => { if (r.ID) label[r.ID] = [r.Transporter, r["Invoice number"] ? "#" + r["Invoice number"] : ""].filter(Boolean).join(" ") + (r.Removed === true ? " (removed)" : ""); });
  return { ok: true, rows: v.map(r => ({ when: ms_(r[0]), record: "Invoice " + r[1] + (label[r[1]] ? " · " + label[r[1]] : ""), by: r[2], action: r[3],
    details: [r[4] || r[5] ? (r[4] || "—") + " → " + (r[5] || "—") : "", r[6] ? String(r[6]) : ""].filter(Boolean).join(" · ") })) };
}

/* ---------- Data ---------- */
function data_(me) {
  const inv = rows_("Invoices").filter(r => r.ID && r.Removed !== true).map(r => {
    const o = {}; INV_COLS.forEach(k => o[k] = DATE_COLS.includes(k) ? ms_(r[k]) : r[k]); delete o.Removed; return o;
  });
  const hist = rows_("History").map(h => ({ When: ms_(h.When), ID: h["Invoice ID"], Who: h.Who, Action: h.Action, From: h.From, To: h.To, Note: h.Note }));
  const files = {};
  inv.forEach(i => files[i.ID] = attachments_(i.ID).map(f => ({ id: f["File ID"], name: f.Name, type: f.Type, kb: f["Size (KB)"],
    at: ms_(f.Uploaded), by: f["Uploaded by"], source: f.Source })));
  return { ok: true, role: me.Role, invoices: inv, history: hist, files, transporters: transporters_() };
}
// Transporter names: from the Transporters register if linked, else names already used here
function transporters_() {
  if (TRANSPORTERS_SHEET_ID) {
    try {
      const sh = SpreadsheetApp.openById(TRANSPORTERS_SHEET_ID).getSheetByName("Transporters");
      const v = sh.getDataRange().getValues(), h = v.shift();
      const iId = h.indexOf("ID"), iCo = h.indexOf("Company"), iSt = h.indexOf("Status"), iRm = h.indexOf("Removed");
      // The register marks a removed transporter with text ("Removed … by …"), so any value there means removed
      return v.filter(r => r[iCo] && (iRm < 0 || r[iRm] === "" || r[iRm] === false)).map(r => ({ id: iId < 0 ? "" : r[iId], name: r[iCo], status: iSt < 0 ? "" : r[iSt] }));
    } catch (e) { /* fall through to local names */ }
  }
  const seen = {};
  rows_("Invoices").forEach(r => { if (r.Transporter) seen[r.Transporter] = true; });
  return Object.keys(seen).sort().map(n => ({ id: "", name: n, status: "" }));
}

// When the register is linked, a transporter must exist there (matched by name, ignoring case)
function fromRegister_(name) {
  if (!TRANSPORTERS_SHEET_ID) return { ok: true, id: "", name: String(name).trim() };
  const list = transporters_().filter(x => x.id);
  if (!list.length) return { ok: false, error: "Couldn't read the Transporters register — tell IT." };
  const t = list.find(x => String(x.name).trim().toLowerCase() === String(name).trim().toLowerCase());
  if (!t) return { ok: false, error: `“${name}” isn't in the Transporters register. Add them there first, then try again.` };
  return { ok: true, id: t.id, name: t.name, status: t.status };
}

/* ---------- Invoices ---------- */
function saveInvoice_(me, x) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  if (!x || String(x.Transporter || "").trim().length < 2) return { ok: false, error: "Pick the transporter." };
  const reg = fromRegister_(x.Transporter);
  if (!reg.ok) return reg;
  x.Transporter = reg.name; x["Transporter ID"] = reg.id || x["Transporter ID"] || "";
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

/* ---------- Transporter links & uploads ---------- */
// Adds any new columns to a Sheet made by an older version of this script
function ensureHeaders_() {
  [["Invoices", INV_COLS], ["Links", LINK_COLS], ["Files", FILE_COLS]].forEach(([n, cols]) => {
    const sh = sh_(n) || ss_().insertSheet(n);
    const have = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0] : [];
    if (have.length < cols.length) { sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight("bold"); sh.setFrozenRows(1); }
  });
}
// Private Drive folder for uploaded invoices (only the script owner can open it directly)
function folder_() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty("FOLDER_ID");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder("ZCL Transporter Invoices — uploads");
  props.setProperty("FOLDER_ID", f.getId());
  return f;
}
function link_(token) {
  if (!/^[a-f0-9]{32}$/.test(String(token || ""))) return null;
  const l = rows_("Links").find(x => x.Token === token);
  return l && l.Active === true ? l : null;
}
function createLink_(me, name, tid) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  name = String(name || "").trim();
  if (name.length < 2) return { ok: false, error: "Pick the transporter." };
  const reg = fromRegister_(name);
  if (!reg.ok) return reg;
  if (TRANSPORTERS_SHEET_ID && reg.status !== "Approved") return { ok: false, error: `${reg.name} is “${reg.status || "not approved"}” in the register — only Approved transporters get upload links.` };
  name = reg.name; tid = reg.id || tid;
  const ex = rows_("Links").find(l => l.Active === true && String(l.Transporter).toLowerCase() === name.toLowerCase());
  if (ex) return { ok: true, token: ex.Token, existing: true };
  const token = Utilities.getUuid().replace(/-/g, "");
  sh_("Links").appendRow([token, name, tid || "", true, new Date(), me.Name, ""]);
  return { ok: true, token };
}
function toggleLink_(me, token) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const l = rows_("Links").find(x => x.Token === token);
  if (!l) return { ok: false, error: "Link not found." };
  sh_("Links").getRange(l._row, 4).setValue(!(l.Active === true));
  return { ok: true };
}
// What a transporter sees: only their own invoices, and only what they need
function portal_(token) {
  const l = link_(token);
  if (!l) return { ok: false, error: "This link isn't valid any more. Please ask ZCL for a new one." };
  const mine = rows_("Invoices").filter(r => r.ID && r.Removed !== true && String(r.Transporter).toLowerCase() === String(l.Transporter).toLowerCase());
  return { ok: true, transporter: l.Transporter, invoices: mine.map(r => ({
    ID: r.ID, "Invoice number": r["Invoice number"], "Invoice date": ms_(r["Invoice date"]), "Trip / container ref": r["Trip / container ref"],
    Route: r.Route, Currency: r.Currency, Amount: r.Amount, Status: r.Status, Query: r.Status === "Query raised" ? r.Query : "",
    "Due date": ms_(r["Due date"]), "Paid date": ms_(r["Paid date"]), "Has file": attachments_(r.ID).length > 0 })) };
}
function submit_(token, x, file) {
  const l = link_(token);
  if (!l) return { ok: false, error: "This link isn't valid any more. Please ask ZCL for a new one." };
  const invNo = String(x["Invoice number"] || "").trim().slice(0, 60);
  const amount = num_(x.Amount), invDate = toDate_(x["Invoice date"]);
  if (!invNo) return { ok: false, error: "Enter the invoice number." };
  if (amount === "" || amount <= 0) return { ok: false, error: "Enter the invoice amount." };
  if (!(invDate instanceof Date)) return { ok: false, error: "Enter the invoice date." };
  if (!file || !file.data) return { ok: false, error: "Attach the invoice (PDF or photo)." };
  if (!FILE_TYPES.includes(file.type)) return { ok: false, error: "The file must be a PDF or a photo (JPG/PNG)." };
  const bytes = Utilities.base64Decode(file.data);
  if (bytes.length > MAX_FILE_MB * 1024 * 1024) return { ok: false, error: `The file is too big (max ${MAX_FILE_MB} MB).` };

  const sh = sh_("Invoices"), all = rows_("Invoices").filter(r => r.ID && r.Removed !== true);
  const same = r => String(r.Transporter).toLowerCase() === String(l.Transporter).toLowerCase();
  const ref = String(x["Trip / container ref"] || "").trim().slice(0, 80);
  // Which row: the one they chose (an expected invoice or a query), else an expected invoice for the same trip, else a new one
  let r = x.ID ? all.find(i => i.ID === x.ID && same(i)) : null;
  if (x.ID && (!r || !["Awaiting invoice", "Query raised", "Received"].includes(r.Status))) return { ok: false, error: "That invoice can't be updated from here any more — please contact ZCL." };
  const dup = all.find(i => same(i) && i !== r && String(i["Invoice number"]).trim().toLowerCase() === invNo.toLowerCase());
  if (dup) return { ok: false, error: `Invoice ${invNo} has already been sent to ZCL.` };
  if (!r && ref) r = all.find(i => same(i) && i.Status === "Awaiting invoice" && String(i["Trip / container ref"]).trim().toLowerCase() === ref.toLowerCase());

  const now = new Date(), who = l.Transporter + " (link)";
  const targetId = r ? r.ID : newInvId_();
  const sv = saveFile_(targetId, l.Transporter + " " + invNo, file, who, "Transporter link", FILE_TYPES);
  if (!sv.ok) return sv;
  const fields = { "Invoice number": invNo, "Invoice date": invDate, Amount: amount, Currency: ["USD", "TZS", "ZMW", "NAD"].includes(x.Currency) ? x.Currency : "USD",
    "File ID": sv.fileId, "File name": sv.name, "Received date": now, Updated: now, "Updated by": who };
  if (ref) fields["Trip / container ref"] = ref;
  const note = String(x.Note || "").trim().slice(0, 500);

  if (r) {
    const merged = Object.assign({}, r, fields, { Status: "Received" });
    merged["Due date"] = dueFrom_(invDate, r["Payment terms (days)"] === "" ? 30 : r["Payment terms (days)"]);
    if (note) merged.Notes = [r.Notes, "Transporter: " + note].filter(Boolean).join("\n");
    writeRow_(sh, r._row, merged);
    history_(r.ID, who, r.Status === "Query raised" ? "Transporter replied" : "Transporter sent invoice", r.Status, "Received", note || "File: " + fields["File name"]);
  } else {
    const id = targetId;
    writeRow_(sh, sh.getLastRow() + 1, Object.assign({ ID: id, Transporter: l.Transporter, "Transporter ID": l["Transporter ID"], Status: "Received",
      "Payment terms (days)": 30, "Due date": dueFrom_(invDate, 30), Notes: note ? "Transporter: " + note : "", Source: "Transporter link",
      Created: now, "Created by": who }, fields));
    history_(id, who, "Transporter sent invoice", "", "Received", "File: " + fields["File name"]);
  }
  sh_("Links").getRange(l._row, 7).setValue(now);
  return { ok: true };
}
/* ---------- Attachments ---------- */
function newInvId_() {
  return "INV-" + Utilities.formatDate(new Date(), "Africa/Dar_es_Salaam", "yyMMdd") + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
}
// Checks and saves one file to the private Drive folder, and records it in the Files tab
function saveFile_(invId, label, file, who, source, types) {
  if (!file || !file.data) return { ok: false, error: "No file." };
  if (!types.includes(file.type)) return { ok: false, error: types === FILE_TYPES ? "The file must be a PDF or a photo (JPG/PNG)." : "Files must be PDF, a photo, Word or Excel." };
  const bytes = Utilities.base64Decode(file.data);
  if (bytes.length > MAX_FILE_MB * 1024 * 1024) return { ok: false, error: `${file.name || "The file"} is too big (max ${MAX_FILE_MB} MB).` };
  if (attachments_(invId).length >= MAX_FILES_PER_INVOICE) return { ok: false, error: `This invoice already has ${MAX_FILES_PER_INVOICE} files.` };
  const original = String(file.name || "").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 120);
  const driveName = (invId + " " + label + " " + (original || "file")).replace(/[^\w\-. ]+/g, "_").slice(0, 150);
  const f = folder_().createFile(Utilities.newBlob(bytes, file.type, /\.\w{2,5}$/.test(driveName) ? driveName : driveName + "." + EXT[file.type]));
  const name = original || f.getName();
  sh_("Files").appendRow([f.getId(), invId, name, file.type, Math.max(1, Math.round(bytes.length / 1024)), new Date(), who, source, "", ""]);
  return { ok: true, fileId: f.getId(), name };
}
// Live attachments of one invoice (includes a file stored the old way, on the invoice row itself)
function attachments_(invId) {
  const rows = rows_("Files").filter(f => f["Invoice ID"] === invId);
  const live = rows.filter(f => f.Removed !== true);
  const inv = rows_("Invoices").find(r => r.ID === invId);
  if (inv && inv["File ID"] && !rows.some(f => f["File ID"] === inv["File ID"]))
    live.unshift({ "File ID": inv["File ID"], "Invoice ID": invId, Name: inv["File name"] || "Invoice file", Type: "", "Size (KB)": "",
      Uploaded: inv["Received date"], "Uploaded by": inv.Source || "", Source: inv.Source || "" });
  return live;
}
function attach_(me, id, file) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const r = rows_("Invoices").find(i => i.ID === id && i.Removed !== true);
  if (!r) return { ok: false, error: "Invoice not found." };
  const sv = saveFile_(id, r.Transporter + (r["Invoice number"] ? " " + r["Invoice number"] : ""), file, me.Name, "Staff", STAFF_FILE_TYPES);
  if (!sv.ok) return sv;
  history_(id, me.Name, "Attached file", "", "", sv.name);
  return { ok: true, fileId: sv.fileId };
}
// Hides an attachment; the file itself stays in the Drive folder for the audit trail
function removeAttachment_(me, id, fileId) {
  if (!EDIT_ROLES.includes(me.Role)) return deny_();
  const a = attachments_(id).find(f => f["File ID"] === fileId);
  if (!a) return { ok: false, error: "File not found." };
  const row = rows_("Files").find(f => f["File ID"] === fileId);
  if (row) { const sh = sh_("Files"); sh.getRange(row._row, 9, 1, 2).setValues([[true, me.Name + " · " + Utilities.formatDate(new Date(), "Africa/Dar_es_Salaam", "d MMM yyyy HH:mm")]]); }
  else sh_("Files").appendRow([fileId, id, a.Name, "", "", a.Uploaded, a["Uploaded by"], a.Source, true, me.Name]);
  history_(id, me.Name, "Removed file", "", "", a.Name);
  return { ok: true };
}
// Staff open an uploaded file through the script, so the Drive folder stays private
function file_(id, fileId) {
  const list = attachments_(id);
  const a = fileId ? list.find(f => f["File ID"] === fileId) : list[0];
  if (!a) return { ok: false, error: "File not found." };
  const blob = DriveApp.getFileById(a["File ID"]).getBlob();
  return { ok: true, name: a.Name || blob.getName(), type: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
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

/* ---------- Check (run from the editor) ---------- */
// Logs how many transporters the script can read from the register
function checkRegister() {
  const t = transporters_().filter(x => x.id);
  Logger.log(`Register: ${t.length} transporters (${t.filter(x => x.status === "Approved").length} Approved)`);
}

/* ---------- End-to-end self-test (run from the editor, in this order) ----------
 * e2eStart   → staff logs an expected invoice + makes an upload link (logs the token)
 * (the transporter then sends the invoice through the live link)
 * e2eFinish  → staff verifies, approves, sends to finance, marks paid; checks file + portal
 * e2eCleanup → deletes every row and file the test made
 * Test data is marked with trip ref E2E-TEST-001 and user "E2E test".
 */
const E2E_REF = "E2E-TEST-001", E2E_ME = { Name: "E2E test", Role: "admin" };
function e2eStart() {
  if (PropertiesService.getScriptProperties().getProperty("E2E_TOKEN")) throw new Error("A test is already running — run e2eFinish / e2eCleanup first.");
  const t = transporters_().find(x => x.id && x.status === "Approved");
  if (!t) throw new Error("No Approved transporter in the register to test with.");
  const inv = saveInvoice_(E2E_ME, { Transporter: t.name, "Trip / container ref": E2E_REF, Route: "Dar → Lusaka (test)",
    Corridor: "Dar es Salaam ⇄ Zambia", Currency: "USD", "Agreed amount": 100, "Payment terms (days)": 30 });
  if (!inv.ok) throw new Error(inv.error);
  const link = createLink_(E2E_ME, t.name, t.id);
  if (!link.ok) throw new Error(link.error);
  const props = PropertiesService.getScriptProperties();
  props.setProperty("E2E_TOKEN", link.token); props.setProperty("E2E_NEW_LINK", link.existing ? "no" : "yes");
  const st = rows_("Invoices").find(r => r.ID === inv.id).Status;
  Logger.log(`OK start · transporter ${t.name} · invoice ${inv.id} is "${st}" · link token ${link.token}${link.existing ? " (existing link)" : ""}`);
}
function e2eFinish() {
  const r = rows_("Invoices").find(x => x["Trip / container ref"] === E2E_REF && x.Removed !== true);
  if (!r) throw new Error("Test invoice not found — run e2eStart first.");
  const out = [`after upload: "${r.Status}", invoice no ${r["Invoice number"] || "—"}, file ${r["File ID"] ? "attached" : "MISSING"}, due ${r["Due date"]}`];
  ["Under verification", "Approved", "Sent to finance", "Paid"].forEach(s => {
    const res = setStatus_(E2E_ME, r.ID, s, "", s === "Paid" ? { paymentRef: "E2E-TT-1" } : {});
    out.push(`→ ${s}: ${res.ok ? "ok" : "FAILED " + res.error}`);
  });
  const f = file_(r.ID);
  out.push(`file opens for staff: ${f.ok ? f.name + " (" + f.type + ")" : "FAILED " + f.error}`);
  // Staff attach a second file (e.g. POD), then it must open and be listed
  const pod = Utilities.base64Encode(Utilities.newBlob("%PDF-1.4 E2E POD").getBytes());
  const at = attach_(E2E_ME, r.ID, { name: "e2e-test-pod.pdf", type: "application/pdf", data: pod });
  const list = attachments_(r.ID), f2 = at.ok ? file_(r.ID, at.fileId) : at;
  out.push(`staff attach POD: ${at.ok ? "ok" : "FAILED " + at.error} · invoice now has ${list.length} file(s): ${list.map(x => x.Name).join(", ")} · POD opens: ${f2.ok ? "yes" : "NO"}`);
  const bad = attach_(E2E_ME, r.ID, { name: "virus.exe", type: "application/x-msdownload", data: pod });
  out.push(`wrong file type refused: ${bad.ok ? "NO — accepted!" : "yes (" + bad.error + ")"}`);
  const p = portal_(PropertiesService.getScriptProperties().getProperty("E2E_TOKEN"));
  const mine = p.ok && p.invoices.find(i => i.ID === r.ID);
  out.push(`transporter sees: ${mine ? '"' + mine.Status + '"' : "NOT VISIBLE"}`);
  out.push(`history: ${rows_("History").filter(h => h["Invoice ID"] === r.ID).map(h => h.Action + (h.To ? ":" + h.To : "")).join(" | ")}`);
  Logger.log(out.join("\n"));
}
function e2eCleanup() {
  const props = PropertiesService.getScriptProperties(), token = props.getProperty("E2E_TOKEN");
  const del = (name, test) => { const sh = sh_(name); let n = 0;
    rows_(name).filter(test).map(r => r._row).sort((a, b) => b - a).forEach(row => { sh.deleteRow(row); n++; }); return n; };
  const ids = rows_("Invoices").filter(r => r["Trip / container ref"] === E2E_REF).map(r => r.ID);
  let files = 0;
  const fids = {};
  rows_("Invoices").filter(r => ids.includes(r.ID) && r["File ID"]).forEach(r => fids[r["File ID"]] = 1);
  rows_("Files").filter(f => ids.includes(f["Invoice ID"])).forEach(f => fids[f["File ID"]] = 1);
  Object.keys(fids).forEach(fid => { try { DriveApp.getFileById(fid).setTrashed(true); files++; } catch (e) {} });
  del("Files", f => ids.includes(f["Invoice ID"]));
  const inv = del("Invoices", r => ids.includes(r.ID)), hist = del("History", h => ids.includes(h["Invoice ID"]));
  // Links the test user made (never a real staff member's link)
  const links = del("Links", l => l["Created by"] === E2E_ME.Name);
  props.deleteProperty("E2E_TOKEN"); props.deleteProperty("E2E_NEW_LINK");
  Logger.log(`Cleaned: ${inv} invoice row(s), ${hist} history row(s), ${links} link(s), ${files} file(s) moved to Drive trash`);
}
