/* ZCL Command Centre: the weekly report by email (30 Dec 2026). Same Apps Script project as Code.gs: the files share one scope.
Every Monday about 07:00 it sums up the seven days before (Monday to Sunday) and goes to the address the alerts go to.
It only reads what the Command Centre already keeps: the audit report's records, tickets, computers and Windows updates. */
const DAY_MS = 86400000;
function weeklyOut_() { const p = PropertiesService.getScriptProperties(); let last = null; try { last = JSON.parse(p.getProperty("weeklyLast") || "null"); } catch (x) {} return { on: p.getProperty("weekly") !== "0", last }; }
function weekly_(me, b) {
  if (me.Role !== "admin") return deny_();
  if (b.send === true) { const r = weeklySend_(true); return { ok: r.ok, error: r.error, weekly: weeklyOut_() }; }
  PropertiesService.getScriptProperties().setProperty("weekly", b.on === false ? "0" : "1"); weeklyOn_(); return { ok: true, weekly: weeklyOut_() };
}
function weeklyOn_() {
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === "weeklyRun")) ScriptApp.newTrigger("weeklyRun").timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7).inTimezone("Africa/Dar_es_Salaam").create();
  PropertiesService.getScriptProperties().setProperty("weeklySet", "1");
}
function weeklyRun() { if (weeklyOut_().on) weeklySend_(false); }
function weeklySend_(now) {
  const c = alertCfg_(); if (!c.email) return { ok: false, error: "Add an email address under Alerts by email first, then save." };
  let ok = true, error = ""; try { const r = weeklyMake_(now); mail_(c.email, r.subject, weeklyText_(r), weeklyHtml_(r)); } catch (x) { ok = false; error = "It couldn't be sent: " + String(x.message || x).slice(0, 100); console.error(x); }
  PropertiesService.getScriptProperties().setProperty("weeklyLast", JSON.stringify({ at: Date.now(), error })); return { ok, error };
}

function wDate_(t, f) { return Utilities.formatDate(new Date(t), "Africa/Dar_es_Salaam", f); }
function wSpan_(ms) { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? m + " min" : m < 1440 ? Math.floor(m / 60) + " h " + m % 60 + " min" : Math.floor(m / 1440) + " d " + Math.floor(m % 1440 / 60) + " h"; }
function wN_(n, one, many) { return n + " " + (n === 1 ? one : many || one + "s"); }
function wList_(l, max) { return l.slice(0, max).join(", ") + (l.length > max ? " and " + (l.length - max) + " more" : ""); }
// On Monday: the week that just ended. "Send it now": the last seven days up to this moment
function weeklyMake_(now) {
  const t = Date.now(), today = Math.floor((t + EAT_MS) / DAY_MS) * DAY_MS - EAT_MS, wd = new Date(today + EAT_MS).getUTCDay(), end = now ? t : today - ((wd + 6) % 7) * DAY_MS, from = now ? today - 6 * DAY_MS : end - 7 * DAY_MS;
  const a = audit_({ Role: "admin", Name: "Weekly report" }, { from: wDate_(from, "yyyy-MM-dd"), to: wDate_(end - 1, "yyyy-MM-dd") }); if (!a.ok) throw new Error(a.error);
  const S = [], add = (h, lines) => S.push({ h, lines: lines.filter(Boolean) });

  // Network
  const cut = o => Math.min(o.to || t, a.end) - Math.max(o.from, a.from), D = a.devs.filter(d => d.added && !d.gone && d.added < a.end), nm = {}; a.devs.forEach(d => nm[d.id] = d.name);
  const up = D.map(d => { const w0 = Math.max(a.from, d.added), down = a.out.filter(o => o.dev === d.id).reduce((s, o) => s + Math.max(0, Math.min(o.to || t, a.end) - Math.max(o.from, w0)), 0); return Math.max(0, 100 - 100 * down / (a.end - w0)); });
  const avg = up.length ? up.reduce((s, x) => s + x, 0) / up.length : null, mean = i => { const l = a.H.filter(x => x[i] >= 0); return l.length ? l.reduce((s, x) => s + x[i], 0) / l.length : null; }, peak = i => { const l = a.H.map(x => x[i]).filter(x => x >= 0); return l.length ? Math.max.apply(null, l) : null; };
  const long = a.out.slice().sort((x, y) => cut(y) - cut(x)), dn = mean(4), cpu = mean(6);
  add("Network", [avg === null ? "No uptime recorded for this week." : "Devices were up " + (Math.floor(avg * 100) / 100) + "% of the time.",
    a.out.length ? wN_(a.out.length, "outage") + ". Longest: " + wList_(long.slice(0, 3).map(o => nm[o.dev] + ", " + wDate_(Math.max(o.from, a.from), "EEE HH:mm") + ", " + wSpan_(cut(o)) + (o.to ? "" : " and still down")), 3) + "." : "No outages.",
    a.boot.length ? wN_(a.boot.length, "device restart") + "." : "",
    dn === null ? "" : "Internet download averaged " + (dn / 10).toFixed(1) + " Mbps, highest " + (peak(8) / 10).toFixed(1) + " Mbps.", cpu === null ? "" : "Firewall CPU averaged " + Math.round(cpu) + "%, highest " + peak(10) + "%."]);

  // Helpdesk: every ticket, not only the network ones
  const T = rows_("Tickets").filter(x => x.ID), open = T.filter(x => !["Resolved", "Closed"].includes(x.Status)), pr = x => prio_(x.Impact, x.Urgency), hot = open.filter(x => ["Critical", "High"].includes(pr(x))), none = open.filter(x => !x.Owner);
  const inW = v => Number(v) >= a.from && Number(v) < a.end;
  add("Helpdesk", [wN_(T.filter(x => inW(x.Created)).length, "new ticket") + ", " + T.filter(x => inW(x.Done)).length + " resolved, " + open.length + " open now.",
    hot.length ? "Open and critical or high: " + wList_(hot.map(x => x.ID + " " + x.Summary), 5) + "." : "", none.length ? wN_(none.length, "open ticket has", "open tickets have") + " nobody on " + (none.length === 1 ? "it." : "them.") : ""]);

  // Computers in the ZCL domain that GLPI still lists
  const C = sh_("Computers") ? rows_("Computers").filter(c => c.ID && zcl_(c) && !c["Gone from GLPI"]) : [], seen = c => Math.max(Number(c["On network"]) || 0, Number(c["Last seen"]) || 0);
  const full = C.filter(c => Number(c["Disk used %"]) >= 90).sort((x, y) => y["Disk used %"] - x["Disk used %"]), away = C.filter(c => t - seen(c) > 7 * DAY_MS);
  add("Computers", [wN_(C.length, "computer") + " on file.", full.length ? "Disk nearly full: " + wList_(full.map(c => c.Name + " (" + c["Disk used %"] + "%)"), 8) + "." : "No disk is nearly full.", away.length ? "Not seen for over a week: " + wList_(away.map(c => String(c.Name)), 8) + "." : ""]);

  // Windows updates
  const ids = {}; C.forEach(c => ids[c.ID] = 1); const W = patchRows_("Updates").filter(r => ids[r["Computer ID"]]).map(r => ({ n: String(r.Computer), miss: patchMiss_(r.Missing).filter(m => !m[3]), boot: r["Restart due"] === true || patchMiss_(r.Missing).some(m => m[3]) }));
  const sec = W.filter(r => r.miss.some(m => m[1] !== "other")), wait = W.filter(r => r.boot), done = patchRows_("Update approvals").filter(x => x.State === "done" && x.Result !== "none" && inW(x.When)).length;
  add("Windows updates", !W.length ? ["No computer has reported its updates yet."] : [sec.length ? wN_(sec.length, "computer is", "computers are") + " missing security updates, out of " + W.length + " that reported: " + wList_(sec.map(r => r.n), 8) + "." : "All " + W.length + " computers that reported have their security updates.",
    wait.length ? "Waiting for a restart: " + wList_(wait.map(r => r.n), 8) + "." : "", done ? wN_(done, "approved update") + " installed this week." : ""]);

  const span = wDate_(a.from, "d MMM") + " to " + wDate_(a.end - 1, "d MMM yyyy");
  return { subject: "ZCL IT weekly report, " + span, title: "ZCL IT weekly report", span, S };
}
function weeklyText_(r) { return r.title + "\n" + r.span + "\n\n" + r.S.map(s => s.h + "\n" + s.lines.map(l => "- " + l).join("\n")).join("\n\n") + "\n\nThe full figures: https://zcl-dashboard.github.io/command/#network"; }
function wEsc_(s) { return String(s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt() + ";"); }
function weeklyHtml_(r) {
  return '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1b2438;max-width:620px"><div style="background:#0f1d3a;color:#ffffff;padding:18px 20px"><div style="font-size:20px;font-weight:bold">' + wEsc_(r.title) + '</div><div style="color:#e8b04a">' + wEsc_(r.span) + '</div></div>'
    + r.S.map(s => '<h2 style="font-size:17px;margin:20px 0 6px">' + wEsc_(s.h) + '</h2>' + s.lines.map(l => '<p style="margin:0 0 6px">' + wEsc_(l) + '</p>').join("")).join("")
    + '<p style="margin:22px 0 0"><a href="https://zcl-dashboard.github.io/command/#network" style="color:#0f1d3a">Open the Command Centre for the full figures</a></p></div>';
}
