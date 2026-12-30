/* ZCL Command Centre: Security (30 Dec 2026). Same Apps Script project as Code.gs: the files share one scope.
The Wazuh server sends a short summary every 5 minutes (zcl-security.py), with a key of its own: which computers have the agent,
the serious alerts of the last 7 days, and known weaknesses counted per computer and per program. The full detail stays in Wazuh. */
const SP_COLS = ["Agent", "Computer ID", "Status", "Last seen", "Critical", "High", "Medium", "Low"];
const SA_COLS = ["Key", "Level", "Title", "Computer", "Times", "First", "Last"];
const SW_COLS = ["Program", "Critical", "High", "Computers"]; // Computers: names, separated by commas
const SH_COLS = ["Computer", "Program", "Version", "Critical", "High", "Worst"]; // Worst: up to 3 hole numbers
const SN_COLS = ["Key", "Level", "Text"]; // what each of those holes is
const SC_COLS = ["Key", "By", "When"]; // alerts someone looked at. The same alert opens again when it happens again
const SEC_LEVELS = ["critical", "high"], SEC_MAIL_MS = 86400000;

// Windows cuts a computer's short name at 15 letters, so a longer name is also found by its first 15 when only one computer fits
function pcFinder_() {
  const C = sh_("Computers") ? rows_("Computers").filter(c => c.ID) : [], by = {}, cut = {};
  C.forEach(c => { const k = String(c.Name).toUpperCase(); if (!by[k] || Number(c["Last seen"]) > Number(by[k]["Last seen"])) by[k] = c; });
  Object.keys(by).filter(k => k.length > 15).forEach(k => { const s = k.slice(0, 15); cut[s] = cut[s] ? "two" : by[k]; });
  return n => { const k = String(n).toUpperCase(); return by[k] || (cut[k] && cut[k] !== "two" ? cut[k] : undefined); };
}
function secKey_(me) {
  if (me.Role !== "admin") return deny_();
  const key = "zcw-" + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ""), salt = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperties({ secSalt: salt, secHash: hash_(salt, key) }); return { ok: true, key };
}
function secRows_(n) { return sh_(n) ? rows_(n).filter(r => r[{ "Security computers": "Agent", "Security weaknesses": "Program", "Security holes": "Program" }[n] || "Key"] !== "") : []; }
function secPush_(b) {
  const p = PropertiesService.getScriptProperties(), h = p.getProperty("secHash");
  if (!h || typeof b.key !== "string" || h !== hash_(p.getProperty("secSalt"), b.key)) return { ok: false, error: "Wrong security key." };
  if (b.test === true) return { ok: true };
  if (!Array.isArray(b.pcs) || !Array.isArray(b.alerts) || !Array.isArray(b.weak)) return { ok: false, error: "Bad request." };
  const now = Date.now(), n = v => Math.max(0, Math.round(Number(v) || 0)), find = pcFinder_();
  const pcs = b.pcs.slice(0, 500).filter(r => r && r.name).map(r => { const c = find(r.name); return { Agent: clean_(r.name, 60), "Computer ID": c ? Number(c.ID) : "", Status: r.status === "active" ? "active" : r.status === "joined" ? "joined" : "off", "Last seen": n(r.seen), Critical: n(r.c), High: n(r.h), Medium: n(r.m), Low: n(r.l) }; });
  const al = b.alerts.slice(0, 300).filter(a => a && SEC_LEVELS.includes(a.level) && a.title).map(a => { const t = clean_(a.title, 160), pc = clean_(a.pc, 60); return { Key: a.level + "|" + pc.toUpperCase() + "|" + t, Level: a.level, Title: t, Computer: pc, Times: n(a.n), First: n(a.first), Last: n(a.last) }; });
  const weak = b.weak.slice(0, 200).filter(w => w && w.name).map(w => ({ Program: clean_(w.name, 120), Critical: n(w.c), High: n(w.h), Computers: (Array.isArray(w.pcs) ? w.pcs : []).slice(0, 300).map(x => clean_(x, 60).replace(/,/g, " ")).join(",") }));
  const notes = b.notes && typeof b.notes === "object" ? b.notes : {}, cve = /^CVE-\d{4}-\d{4,8}$/, holes = Array.isArray(b.holes) ? b.holes.slice(0, 2000).filter(h => h && h.pc && h.name).map(h => { const c = find(h.pc); return { Computer: c ? String(c.Name) : clean_(h.pc, 60), Program: clean_(h.name, 120), Version: clean_(h.ver, 40), Critical: n(h.c), High: n(h.h), Worst: (Array.isArray(h.top) ? h.top : []).filter(x => cve.test(x)).slice(0, 3).join(",") }; }) : null;
  const nl = Object.keys(notes).filter(k => cve.test(k) && Array.isArray(notes[k])).slice(0, 1500).map(k => ({ Key: k, Level: notes[k][0] === "c" ? "critical" : "high", Text: clean_(notes[k][1], 260) }));
  // Nothing is written when nothing changed since last time
  [["Security computers", SP_COLS, pcs, "secP"], ["Security alerts", SA_COLS, al, "secA"], ["Security weaknesses", SW_COLS, weak, "secW"], ...(holes ? [["Security holes", SH_COLS, holes, "secH"], ["Security notes", SN_COLS, nl, "secN"]] : [])].forEach(([s, cols, l, k]) => {
    const sum = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(l), Utilities.Charset.UTF_8)); if (sum !== p.getProperty(k)) { fill_(s, cols, l); p.setProperty(k, sum); } });
  // Email: each alert on each computer at most once a day. The first summary only sets the starting point, so old news isn't emailed
  let sent; try { sent = JSON.parse(p.getProperty("secSent") || "null"); } catch (x) { sent = null; }
  const id = a => Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, a.Key, Utilities.Charset.UTF_8)).slice(0, 10), start = !sent; sent = sent || {};
  Object.keys(sent).forEach(k => { if (now - sent[k] > SEC_MAIL_MS) delete sent[k]; });
  const fresh = al.filter(a => now - a.Last < 3600000 && !sent[id(a)]).sort((x, y) => (y.Level === "critical") - (x.Level === "critical"));
  fresh.forEach(a => { sent[id(a)] = now; });
  if (!start && fresh.length) { fresh.slice(0, 8).forEach(a => note_("threat", (a.Level === "critical" ? "Critical" : "High") + " security alert on " + (a.Computer || "an unknown computer") + ": " + a.Title + ".")); if (fresh.length > 8) note_("threat", (fresh.length - 8) + " more security alerts are in the Command Centre, under Security."); }
  const keep = Object.keys(sent).sort((x, y) => sent[y] - sent[x]).slice(0, 250), o = {}; keep.forEach(k => { o[k] = sent[k]; });
  p.setProperty("secSent", JSON.stringify(o)); p.setProperty("secAt", String(now)); try { workPush_(p, now); } catch (x) { console.error(x); } flush_(); // tickets for computers that need work: Fixes.gs
  return { ok: true };
}

function sec_(me) {
  if (!isIT_(me)) return deny_();
  const p = PropertiesService.getScriptProperties(), done = {}; secRows_("Security checked").forEach(c => { done[c.Key] = c; });
  return { ok: true, at: Number(p.getProperty("secAt")) || 0, key: !!p.getProperty("secHash"),
    pcs: secRows_("Security computers").map(r => ({ name: String(r.Agent), id: Number(r["Computer ID"]) || 0, st: r.Status, seen: Number(r["Last seen"]) || 0, c: Number(r.Critical) || 0, h: Number(r.High) || 0, m: Number(r.Medium) || 0, l: Number(r.Low) || 0 })),
    alerts: secRows_("Security alerts").map(r => { const d = done[r.Key]; return { key: String(r.Key), level: r.Level, title: String(r.Title), pc: String(r.Computer), n: Number(r.Times), first: Number(r.First), last: Number(r.Last), ...(d && Number(d.When) >= Number(r.Last) && { by: String(d.By), when: Number(d.When) }) }; }),
    weak: secRows_("Security weaknesses").map(r => ({ name: String(r.Program), c: Number(r.Critical), h: Number(r.High), pcs: String(r.Computers).split(",").filter(Boolean), up: canUp_(String(r.Program)), rm: canRm_(String(r.Program)) })), ...secMore_() };
}
function secCheck_(me, b) {
  if (!isIT_(me)) return deny_();
  const a = secRows_("Security alerts").find(r => r.Key === b.alert); if (!a) return { ok: false, error: "That alert is no longer on the list." };
  const l = secRows_("Security checked").filter(c => c.Key !== b.alert).slice(-999); if (b.on !== false) l.push({ Key: a.Key, By: me.Name, When: Date.now() });
  fill_("Security checked", SC_COLS, l); return sec_(me);
}
