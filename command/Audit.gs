/* ZCL Command Centre: network audit report (30 Dec 2026). Same Apps Script project as Code.gs: the files share one scope.
Two things are kept here for it, so a report can be pulled for any past day:
1. History tab: one row of readings every 15 minutes (the same readings as the Overview's 24-hour graphs), kept for about 400 days.
The firewall's traffic and CPU before the Command Centre kept them come once from LibreNMS's own files (the last 7 days).
2. Outages tab: LibreNMS's own record of each time a device stopped replying and came back, and each restart, sent by the office server every 5 minutes. */
const H_COLS = ["When", "Devices up", "Devices", "Domain computers on the network", "Down Mbps x10", "Up Mbps x10", "Firewall CPU %", "Other machines"];
const OUT_COLS = ["Device", "Name", "Kind", "From", "To", "Note"]; // Kind: outage or restart. To is empty while it is still down
const HIST_DAYS = 400, AUDIT_MAX_DAYS = 93, EAT_MS = 3 * 3600000; // Tanzania is UTC+3 all year

/* Called by push_ after hist_, on every push from the office server */
function auditPush_(p, now, b) {
try { histKeep_(p, b); } catch (x) { console.error(x); }
try { outKeep_(p, b); } catch (x) { console.error(x); }
}
function histKeep_(p, b) {
let h = []; try { h = JSON.parse(p.getProperty("hist") || "[]"); } catch (x) {}
const sh = tab_("History", H_COLS), last = Number(p.getProperty("histLast")) || 0;
// Each new 15-minute reading of the 24-hour graphs is added once
const add = h.filter(x => x[0] > last + 7);
if (add.length) { sh.getRange(sh.getLastRow() + 1, 1, add.length, 8).setValues(add.map(x => [x[0] * 60000].concat([1, 2, 3, 4, 5, 6, 7].map(i => typeof x[i] === "number" ? x[i] : -1)))); p.setProperty("histLast", String(add[add.length - 1][0])); if (!p.getProperty("histFirst")) p.setProperty("histFirst", String(add[0][0])); }
// Firewall traffic and CPU from before the first kept reading, from LibreNMS's files: put in front, once per step
const bk = b.stats && Array.isArray(b.stats.back) ? b.stats.back : [], first = Number(p.getProperty("histFirst")) || 0;
if (!first || !bk.length) return;
const ok = x => typeof x === "number" && isFinite(x) && x >= 0 ? Math.round(x) : -1;
const old = bk.filter(r => Array.isArray(r) && r.length >= 4 && Number(r[0]) > 0 && Number(r[0]) < first - 7).map(r => [Number(r[0]) * 60000, -1, -1, -1, ok(r[1]), ok(r[2]), ok(r[3]), -1]).sort((x, y) => x[0] - y[0]);
if (!old.length) return;
sh.insertRowsBefore(2, old.length); sh.getRange(2, 1, old.length, 8).setValues(old);
p.setProperty("histFirst", String(Math.round(old[0][0] / 60000)));
const extra = sh.getLastRow() - 1 - HIST_DAYS * 96; if (extra > 0) sh.deleteRows(2, extra);
}
function outKeep_(p, b) {
const g = b.log; if (!g || typeof g !== "object" || !Array.isArray(g.outages)) return;
const t = v => Number(v) > 0 ? Math.round(Number(v)) * 1000 : "";
const l = g.outages.slice(0, 3000).filter(r => Array.isArray(r) && Number(r[0]) && Number(r[2]) > 0).map(r => ({ Device: Number(r[0]), Name: clean_(r[1], 60), Kind: "outage", From: t(r[2]), To: t(r[3]), Note: "" }))
.concat((Array.isArray(g.reboots) ? g.reboots : []).slice(0, 500).filter(r => Array.isArray(r) && Number(r[0]) && Number(r[2]) > 0).map(r => ({ Device: Number(r[0]), Name: clean_(r[1], 60), Kind: "restart", From: t(r[2]), To: "", Note: clean_(r[3], 80) })));
const added = {}; Object.keys(g.added || {}).slice(0, 300).forEach(k => { if (Number(k) && Number(g.added[k]) > 0) added[Number(k)] = Number(g.added[k]) * 1000; });
// Nothing is written when nothing changed since last time
const sum = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify([l, added]), Utilities.Charset.UTF_8));
if (sum === p.getProperty("outSum")) return;
fill_("Outages", OUT_COLS, l); p.setProperties({ outSum: sum, outAdded: JSON.stringify(added), outFrom: g.from === "events" ? "events" : "outages" });
}

/* ---------- The report: IT only ---------- */
function day_(s) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || "")); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) - EAT_MS : NaN; } // midnight in Tanzania
function audit_(me, b) {
if (!isIT_(me)) return deny_();
const now = Date.now(), from = day_(b.from), to = day_(b.to) + 86400000;
if (!isFinite(from) || !isFinite(to) || to <= from) return { ok: false, error: "Pick a start day and an end day on or after it." };
if (from > now) return { ok: false, error: "That day hasn't come yet." };
if ((to - from) / 86400000 > AUDIT_MAX_DAYS) return { ok: false, error: "Pick " + AUDIT_MAX_DAYS + " days or fewer at a time." };
const end = Math.min(to, now), p = PropertiesService.getScriptProperties();
// Readings, averaged into steps that keep the graphs readable: 15 minutes up to 2 days, an hour up to 2 weeks, then 6 hours
const span = end - from, step = span <= 2 * 86400000 ? 15 : span <= 14 * 86400000 ? 60 : 360, H = [];
let first = 0; const sh = sh_("History");
if (sh && sh.getLastRow() > 1) {
const n = sh.getLastRow() - 1, T = sh.getRange(2, 1, n, 1).getValues().map(r => Number(r[0])); first = T[0] || 0;
let a = T.findIndex(x => x >= from), z = a; if (a >= 0) { while (z < n && T[z] < end) z++; }
if (a >= 0 && z > a) {
const v = sh.getRange(a + 2, 1, z - a, 8).getValues(), B = {};
v.forEach(r => { const k = Math.floor((Number(r[0]) + EAT_MS) / (step * 60000)); (B[k] = B[k] || []).push(r); });
Object.keys(B).map(Number).sort((x, y) => x - y).forEach(k => { const rs = B[k], o = [k * step * 60000 - EAT_MS];
for (let i = 1; i < 8; i++) { const ok = rs.map(r => Number(r[i])).filter(x => isFinite(x) && x >= 0); o.push(ok.length ? Math.round(ok.reduce((s, x) => s + x, 0) / ok.length) : -1); }
const pk = i => { const ok = rs.map(r => Number(r[i])).filter(x => isFinite(x) && x >= 0); return ok.length ? Math.max.apply(null, ok) : -1; };
o.push(pk(4), pk(5), pk(6), rs.length); H.push(o); }); // [when, devices up, devices, domain computers, down, up, cpu, others, peak down, peak up, peak cpu, readings]
}
}
let added = {}; try { added = JSON.parse(p.getProperty("outAdded") || "{}"); } catch (x) {}
const O = sh_("Outages") ? rows_("Outages").filter(r => r.Device) : [], names = {};
O.forEach(r => { names[r.Device] = String(r.Name); });
const devs = rows_("Network").filter(d => d.ID).map(d => ({ id: Number(d.ID), name: String(d.Name), ip: String(d.IP), kind: String(d.Type), make: String(d.Model), added: Number(added[d.ID]) || 0, now: d.Status === "up" }));
Object.keys(names).map(Number).filter(id => !devs.some(d => d.id === id)).forEach(id => devs.push({ id, name: names[id], ip: "", kind: "", make: "", added: Number(added[id]) || 0, gone: true }));
const out = O.filter(r => r.Kind === "outage" && Number(r.From) < end && (!r.To || Number(r.To) > from)).map(r => ({ dev: Number(r.Device), from: Number(r.From), to: Number(r.To) || 0 }));
const boot = O.filter(r => r.Kind === "restart" && Number(r.From) >= from && Number(r.From) < end).map(r => ({ dev: Number(r.Device), at: Number(r.From), note: String(r.Note) }));
// Network tickets: about the internet and Wi-Fi, or opened by the network itself, that were open at any time in the period
const log = rows_("Log"), T = rows_("Tickets").filter(t => t.ID && (t.About === "Internet and Wi-Fi" || t["Raised by"] === ROBOT) && Number(t.Created) < to && (!t.Done || Number(t.Done) >= from || !["Resolved", "Closed"].includes(t.Status)))
.map(t => ({ id: String(t.ID), kind: t.Kind, by: String(t["Raised by"]), dep: String(t.Department), sub: String(t.Summary), det: String(t.Details), imp: Number(t.Impact), urg: Number(t.Urgency), at: Number(t.Created), status: t.Status, owner: String(t.Owner), done: Number(t.Done) || 0, fix: String(t.Fix || ""),
log: log.filter(l => l.Ticket === t.ID && Number(l.When) >= from && Number(l.When) < to).map(l => ({ t: Number(l.When), who: String(l.Who), x: String(l.Text), ...(l.Private === true && { c: 2 }) })) }));
const tk1 = rows_("Tickets").reduce((m, t) => Number(t.Created) > 0 && (!m || Number(t.Created) < m) ? Number(t.Created) : m, 0);
const add0 = Object.values(added).map(Number).filter(x => x > 0);
return { ok: true, from, to, end, step, H, devs, out, boot, T, by: me.Name, made: now,
since: { hist: first, outages: add0.length ? Math.min.apply(null, add0) : 0, how: p.getProperty("outFrom") || "", tickets: tk1, sent: !!p.getProperty("outSum") } };
}
