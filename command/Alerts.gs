/* ZCL Command Centre: alerts by email (and SMS, parked). Same Apps Script project as Code.gs: the files share one scope. */
/* ---------- Alerts by SMS and email (30 Dec 2026) ----------
They go out from Google, not from the office, so a dead office line still gets a message out.
The phone number, email and the Africa's Talking key live in Script Properties: never in the Sheet or in this file, which is public. */
const ALERT_KINDS = ["down", "ticket", "flap", "silent", "threat", "newapp"]; // a device not replying, a new ticket, an unstable connection, the office server gone quiet, a security threat, an app new on a computer
const SMS_HOUR_MAX = 20, FLAP_N = 3, FLAP_MS = 3600000, FLAP_QUIET_MS = 2 * 3600000, SILENT_MS = 15 * 60000, SMS_MAX = 459;
let OUT_ = []; // lines waiting to go out at the end of this request, sent as one message
function hm_(t) { return Utilities.formatDate(new Date(Number(t)), "Africa/Dar_es_Salaam", "HH:mm"); }
function prio_(imp, urg) { const n = Number(imp) + Number(urg); return n >= 6 ? "Critical" : n === 5 ? "High" : n >= 3 ? "Medium" : "Low"; }
function alertCfg_() {
const p = PropertiesService.getScriptProperties(); let on; try { on = JSON.parse(p.getProperty("alertOn") || "{}"); } catch (x) { on = {}; }
ALERT_KINDS.forEach(k => { if (typeof on[k] !== "boolean") on[k] = true; });
return { phone: p.getProperty("alertPhone") || "", email: p.getProperty("alertEmail") || "", user: p.getProperty("smsUser") || "", key: p.getProperty("smsKey") || "", from: p.getProperty("smsFrom") || "", on };
}
function alertOut_(c) { let last = null; try { last = JSON.parse(PropertiesService.getScriptProperties().getProperty("alertLast") || "null"); } catch (x) {}
return { phone: c.phone, email: c.email, user: c.user, from: c.from, key: !!c.key, on: c.on, last }; } // the key itself never leaves the script
function alerts_(me, b) {
if (me.Role !== "admin") return deny_();
// SMS is parked for now (30 Dec): the page sends keepSms, so the saved SMS settings (none yet) stay as they are and only email is used
if (b.keepSms === true) { const c = alertCfg_(); b = { ...b, phone: c.phone, user: c.user, from: c.from, key: "" }; }
const phone = String(b.phone || "").replace(/[\s()-]/g, ""), mails = [...new Map(String(b.email || "").split(/[,;\s]+/).filter(Boolean).map(x => [x.toLowerCase(), x])).values()], email = mails.join(","), user = clean_(b.user, 60), from = clean_(b.from, 11), key = String(b.key || "").trim();
if (phone && !/^\+\d{9,15}$/.test(phone)) return { ok: false, error: "Write the phone number with its country code, like +255 7…" };
const odd = mails.find(x => x.length > 120 || !/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(x)); if (odd) return { ok: false, error: odd.slice(0, 60) + " doesn't look like an email address." };
if (mails.length > 10) return { ok: false, error: "Use 10 email addresses at most." }; // kept as one line with commas, which is how Gmail takes several
if (!/^[\w.-]*$/.test(user) || !/^[\w .-]*$/.test(from) || key.length > 200) return { ok: false, error: "Check the Africa's Talking details." };
const p = PropertiesService.getScriptProperties(), on = {}; ALERT_KINDS.forEach(k => on[k] = !(b.on && b.on[k] === false));
p.setProperties({ alertPhone: phone, alertEmail: email, smsUser: user, smsFrom: from, alertOn: JSON.stringify(on) });
if (key) p.setProperty("smsKey", key); if (b.clearKey === true) p.deleteProperty("smsKey");
watchOn_(); return { ok: true, alerts: alertOut_(alertCfg_()) };
}
function alertTest_(me) {
if (me.Role !== "admin") return deny_();
const c = alertCfg_(); if (!c.phone && !c.email) return { ok: false, error: "Add an email address first, then save." };
const r = send_(["Test from the ZCL Command Centre. Alerts will arrive like this."], true);
return { ok: r.ok, error: r.ok ? "" : r.error, how: r.how, alerts: alertOut_(alertCfg_()) };
}
function note_(kind, text) { if (alertCfg_().on[kind]) OUT_.push(String(text)); }
function flush_() { if (!OUT_.length) return; const l = OUT_; OUT_ = []; try { send_(l, false); } catch (x) { console.error(x); } }
function send_(lines, test) {
const c = alertCfg_(), p = PropertiesService.getScriptProperties(), how = [], errs = [];
const body = lines.length === 1 ? lines[0] : lines.length + " alerts:\n" + lines.map(l => "- " + l).join("\n");
if (c.phone && c.user && c.key) {
// At most SMS_HOUR_MAX texts an hour, so a bad night can't empty the account. Email still gets everything.
const hr = Math.floor(Date.now() / 3600000); let q; try { q = JSON.parse(p.getProperty("smsHour") || "{}"); } catch (x) { q = {}; } if (q.h !== hr) q = { h: hr, n: 0 };
if (test || q.n < SMS_HOUR_MAX) {
let txt = "ZCL IT: " + body; if (!test && q.n === SMS_HOUR_MAX - 1) txt = "ZCL IT: texts paused for this hour, more alerts go to email. " + body;
if (txt.length > SMS_MAX) txt = txt.slice(0, SMS_MAX - 30).replace(/\s+\S*$/, "") + " ... more in Command Centre";
try {
const sb = c.user === "sandbox", pay = { username: c.user, to: c.phone, message: txt }; if (c.from && !sb) pay.from = c.from;
const res = UrlFetchApp.fetch(sb ? "https://api.sandbox.africastalking.com/version1/messaging" : "https://api.africastalking.com/version1/messaging",
{ method: "post", headers: { apiKey: c.key, Accept: "application/json" }, payload: pay, muteHttpExceptions: true });
let j = null; try { j = JSON.parse(res.getContentText()); } catch (x) {}
const r = j && j.SMSMessageData && (j.SMSMessageData.Recipients || [])[0];
if (r && [100, 101, 102].includes(Number(r.statusCode))) { how.push(sb ? "SMS (sandbox only)" : "SMS"); if (!test) q.n++; }
else errs.push("SMS: " + ((r && r.status) || (j && j.SMSMessageData && j.SMSMessageData.Message) || res.getContentText().slice(0, 80) || ("error " + res.getResponseCode())));
} catch (x) { errs.push("SMS: couldn't reach Africa's Talking"); }
if (!test) p.setProperty("smsHour", JSON.stringify(q));
}
}
if (c.email) { try { mail_(c.email, "ZCL IT alert: " + lines[0].slice(0, 90), body + "\n\nZCL IT Command Centre"); how.push("email"); } catch (x) { errs.push("Email: " + String(x.message || x).slice(0, 80)); } }
const ok = how.length > 0, error = errs.join(". ") || (ok ? "" : "No way to send yet. Add an email address and save.");
p.setProperty("alertLast", JSON.stringify({ at: Date.now(), how: how.join(" and "), error, test: test === true }));
return { ok, how: how.join(" and "), error };
}
// A device that drops FLAP_N times in an hour gets one "unstable" message, then nothing more about it for two hours
function flaps_(drops, by, now) {
const p = PropertiesService.getScriptProperties(); let f; try { f = JSON.parse(p.getProperty("flaps") || "{}"); } catch (x) { f = {}; }
const d = f.d || {}, q = f.q || {};
drops.forEach(a => { d[a.Device] = (d[a.Device] || []).concat(now); });
Object.keys(d).forEach(k => { d[k] = d[k].filter(t => now - t < FLAP_MS); if (!d[k].length) delete d[k]; });
Object.keys(q).forEach(k => { if (now - q[k] > FLAP_QUIET_MS) delete q[k]; });
drops.forEach(a => { const n = (d[a.Device] || []).length; if (n >= FLAP_N && !q[a.Device]) { q[a.Device] = now;
note_("flap", a.Name + (by[a.Device] && by[a.Device].IP ? " (" + by[a.Device].IP + ")" : "") + " dropped " + n + " times in the last hour. The connection to it is unstable."); } });
p.setProperty("flaps", JSON.stringify({ d, q }));
}
// Every 5 minutes from Google: has the office server gone quiet? Started by saving the alert settings, or by running setupAlerts once.
function alertWatch() {
const p = PropertiesService.getScriptProperties(), at = Number(p.getProperty("pushAt")) || 0, now = Date.now();
if (!at || now - at < SILENT_MS || p.getProperty("silentFrom")) return;
p.setProperty("silentFrom", String(at));
if (alertCfg_().on.silent) send_(["No news from the office server since " + hm_(at) + ". The office internet, the power or the server may be down."], false);
}
function watchOn_() { if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === "alertWatch")) ScriptApp.newTrigger("alertWatch").timeBased().everyMinutes(5).create(); }
function setupAlerts() { watchOn_(); console.log("Alert watch is on. Set the phone number and the rest in the Command Centre, under People."); }
// Same sender as ZCL Finance: the company mailbox (a "Send mail as" alias on this Gmail), so zamcargo doesn't put alerts in Junk. Falls back to plain Gmail.
const ALERT_FROM = "system@zamcargo.co.tz";
function mail_(to, subject, body, html) {
const more = html ? { htmlBody: html } : {};
try { if (GmailApp.getAliases().indexOf(ALERT_FROM) >= 0) return GmailApp.sendEmail(to, subject, body, { from: ALERT_FROM, name: "ZCL IT Command Centre", ...more }); }
catch (e) { console.error("send as " + ALERT_FROM + " failed, using Gmail: " + e); }
return MailApp.sendEmail(to, subject, body, { name: "ZCL IT Command Centre", ...more });
}
