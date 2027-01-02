/* ZCL Command Centre: Windows password reminders (2 Jan 2027). Same Apps Script project as Code.gs: the files share one scope.
   The office server sends who is in the 45-day group and when each password ends, never a password. Emails go out from here, 5 days before and the day before. */
const PW_COLS = ["Username", "Name", "Email", "Expires", "Reminded"]; // Reminded: "<expiry>|1" after the first email, "|2" after the second
const PW_DOMAIN = "@zamcargo.co.tz", PW_DAY = 86400000, PW_MAX = 60; // Gmail allows about 100 emails a day in all: the rest wait for the next round
function pwKey_(k) { const p = PropertiesService.getScriptProperties(), h = p.getProperty("adHash"); return !!h && typeof k === "string" && h === hash_(p.getProperty("adSalt"), k); }
function pwMail_(e) { e = clean_(e, 120); return /^[^@\s<>",;]+@[^@\s<>",;]+$/.test(e) && e.toLowerCase().endsWith(PW_DOMAIN) ? e : ""; }
function pwPush_(b) {
  if (!pwKey_(b.key)) return { ok: false, error: "Wrong sign-in key." };
  if (!Array.isArray(b.people)) return { ok: false, error: "Bad request." };
  const now = Date.now(), was = {}; if (sh_("Passwords")) rows_("Passwords").forEach(r => was[String(r.Username).toLowerCase()] = String(r.Reminded));
  let sent = 0, bad = "";
  const L = b.people.slice(0, 1000).map(x => ({ Username: clean_(x.user, 64), Name: clean_(x.name, 80), Email: pwMail_(x.email), Expires: (Number(x.exp) || 0) * 1000, Reminded: was[clean_(x.user, 64).toLowerCase()] || "" })).filter(x => x.Username);
  L.sort((a, c) => a.Expires - c.Expires).forEach(x => {
    const left = (x.Expires - now) / PW_DAY, [e, s] = x.Reminded.split("|"), had = Number(e) === x.Expires ? Number(s) : 0, stage = left <= 1 ? 2 : left <= 5 ? 1 : 0;
    if (!x.Email || !x.Expires || left < -1 || stage <= had || sent >= PW_MAX || bad) return;
    try { pwSend_(x.Email, x.Name, x.Expires, now); x.Reminded = x.Expires + "|" + stage; sent++; } catch (err) { bad = String(err.message || err).slice(0, 120); console.error("password reminder: " + bad); }
  });
  fill_("Passwords", PW_COLS, L);
  PropertiesService.getScriptProperties().setProperties({ pwAt: String(now), pwBad: bad });
  return bad && !sent ? { ok: false, error: bad } : { ok: true, people: L.length, sent };
}
// Only from the company mailbox: a password email from an outside address would look like a trick
function pwSend_(to, name, exp, now) {
  if (GmailApp.getAliases().indexOf(ALERT_FROM) < 0) throw new Error("The company mailbox " + ALERT_FROM + " isn't connected, so no password emails were sent.");
  const url = PropertiesService.getScriptProperties().getProperty("adUrl") + "password", day = Utilities.formatDate(new Date(exp), "Africa/Dar_es_Salaam", "EEEE d MMMM 'at' HH:mm"), n = Math.ceil((exp - now) / PW_DAY);
  const head = "Your Windows password ends " + (n <= 0 ? "now" : n === 1 ? "within a day" : "in " + n + " days"), hi = "Hello " + (name.split(" ")[0] || name) + ",", a = "Your ZCL Windows password stops working on " + day + ". Please choose a new one before then, so you can keep signing in to your computer.";
  const how = ["Be in the office, or connect the VPN.", "Open " + url, "Type your current password, then your new one twice. Use at least 10 characters."], z = "ZCL IT will never ask you to send your password by email or phone. If anything looks wrong, call IT before you type it.";
  const h = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  GmailApp.sendEmail(to, head, [hi, "", a, "", ...how.map((x, i) => (i + 1) + ". " + x), "", z, "", "ZCL IT"].join("\n"), { from: ALERT_FROM, name: "ZCL IT",
    htmlBody: '<div style="font:16px/1.5 Segoe UI,Arial,sans-serif;color:#13233a;max-width:560px"><p>' + h(hi) + "</p><p>" + h(a) + '</p><p><a href="' + h(url) + '" style="display:inline-block;background:#0d1f3c;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:600">Change my password</a></p><ol>' + how.map(x => "<li>" + h(x) + "</li>").join("") + '</ol><p style="color:#55657a">' + h(z) + "</p><p>ZCL IT</p></div>" });
}
function pw_(me) {
  if (me.Role !== "admin") return deny_();
  const p = PropertiesService.getScriptProperties();
  return { ok: true, at: Number(p.getProperty("pwAt")) || 0, bad: p.getProperty("pwBad") || "", list: sh_("Passwords") ? rows_("Passwords").filter(r => r.Username !== "").map(r => ({ user: String(r.Username), name: String(r.Name), email: String(r.Email), exp: Number(r.Expires) || 0, sent: Number(String(r.Reminded).split("|")[0]) === Number(r.Expires) ? Number(String(r.Reminded).split("|")[1]) || 0 : 0 })) : [] };
}
function pwTest_(me, b) {
  if (me.Role !== "admin") return deny_();
  const x = pw_(me).list.find(r => same_(r.user, clean_(b.user, 64))); if (!x || !x.email) return { ok: false, error: "That person has no company email address." };
  const c = CacheService.getScriptCache(); if (c.get("pwTest")) return { ok: false, error: "Wait a minute before sending another." }; c.put("pwTest", "1", 60);
  try { pwSend_(x.email, x.name, x.exp || Date.now() + 5 * PW_DAY, Date.now()); return { ok: true }; } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 150) }; }
}
