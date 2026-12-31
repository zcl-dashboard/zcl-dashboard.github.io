// ICD and CFS officers: containers in and out, papers and release, and each day's work sent for approval.
// db = { log, papers, sheets, orders }; env saves the changes. The same rules run in training mode and in the Sheet's script.
const PAPERS = { bl: "Bill of lading", customs: "Customs release", order: "Delivery order", charges: "Charges paid" };
function officerCore(db, me, q, env) {
  const no = m => ({ ok: false, error: m }), txt = (v, n) => String(v || "").trim().replace(/\s+/g, " ").slice(0, n), DAY = 86400000, now = env.now;
  const isOff = me.role === "officer", isJudge = ["manager", "supervisor", "admin"].indexOf(me.role) >= 0;
  if (!isOff && !isJudge) return no("ICD and CFS officers only.");
  const sides = isOff ? (me.kind === "ICD" || me.kind === "CFS" ? [me.kind] : me.kind === "Both" ? ["ICD", "CFS"] : []) : ["ICD", "CFS"];
  if (!sides.length) return no("Your account has no side yet. Ask an admin to set ICD, CFS or both in Team.");
  const live = db.log.filter(x => !x.removed), sheetOf = x => db.sheets.find(s => s.id === x.sheet), locked = x => { const s = sheetOf(x); return !!s && s.status !== "Declined"; };
  const last = {};                                              // side + container → its latest move
  live.filter(x => x.type === "In" || x.type === "Out").sort((a, b) => a.at - b.at).forEach(x => { last[x.side + "|" + x.no] = x; });
  const inYard = (side, n) => { const x = last[side + "|" + n]; return x && x.type === "In" ? x : null; };
  const side = sides.indexOf(q.side) >= 0 ? q.side : sides.length === 1 ? sides[0] : "";
  const nos = l => { const out = []; (Array.isArray(l) ? l : []).forEach(n => { n = txt(n, 40).toUpperCase().replace(/[^A-Z0-9 \/-]/g, ""); if (n && out.indexOf(n) < 0) out.push(n); }); return out; };
  const list = l => l.length > 4 ? l.slice(0, 4).join(", ") + " and " + (l.length - 4) + " more" : l.join(", ");

  if (q.do === "data") {
    const seen = x => sides.indexOf(x.side) >= 0, ids = db.sheets.filter(s => seen(s) && (s.status === "Pending" || s.sent > now - 30 * DAY)).map(s => s.id);
    return { ok: true, sides, me: me.name,
      yard: Object.keys(last).map(k => last[k]).filter(x => x.type === "In" && seen(x)),
      log: live.filter(x => seen(x) && (x.at > now - 14 * DAY || ids.indexOf(x.sheet) >= 0 || (x.by === me.name && !locked(x)))),
      papers: db.papers.filter(x => seen(x) && (x.status !== "Released" || x.relAt > now - 14 * DAY)),
      sheets: db.sheets.filter(s => ids.indexOf(s.id) >= 0),
      orders: db.orders.filter(o => sides.indexOf(o.side) >= 0 && (o.open || o.assigned > now - 7 * DAY)) };
  }
  if (q.do === "decide") {
    if (!isJudge) return no("Only the Operations Manager or a supervisor approves the day's work.");
    const s = db.sheets.find(x => x.id === q.id), ok = q.decision === "Approved", note = txt(q.note, 300);
    if (!s) return no("That day's work was not found. Refresh the list.");
    if (s.status !== "Pending") return no("This was already " + s.status.toLowerCase() + " by " + s.decBy + ".");
    if (!ok && note.length < 3) return no("Write why you are declining.");
    Object.assign(s, { status: ok ? "Approved" : "Declined", decBy: me.name, decAt: now, decNote: note }); env.put("sheets", s);
    env.audit(ok ? "Approve day's work" : "Decline day's work", s.by + " " + s.side + " " + s.day, "status", "Pending", s.status, note);
    env.notify([s.by], me.name + (ok ? " approved" : " declined") + " your " + s.side + " work of " + s.day + (note ? ": " + note : "."));
    return { ok: true };
  }
  if (!isOff) return no("Only an ICD or CFS officer records this.");

  if (q.do === "move") {
    const type = q.type === "Out" ? "Out" : "In", l = nos(q.containers), at = Number(q.at) || now, o = q.order ? db.orders.find(x => x.id === q.order) : null;
    if (!side) return no("Pick ICD or CFS.");
    if (!l.length) return no("Enter at least one container number.");
    if (l.length > 100) return no("Record up to 100 containers at a time.");
    if (at > now + 5 * 60000) return no("The time can't be in the future.");
    if (at < now - 3 * DAY) return no("You can record work from the last 3 days only.");
    if (q.order && (!o || o.side !== side)) return no("That order is not on the " + side + " list.");
    if (type === "In" && !txt(q.customer, 80) && !o) return no("Enter the customer.");
    const twice = type === "In" ? l.filter(n => inYard(side, n)) : [];
    if (twice.length) return no("Already in the " + side + ": " + list(twice) + ". Record them out first.");
    const early = type === "Out" ? l.filter(n => inYard(side, n) && inYard(side, n).at > at) : [];
    if (early.length) return no("They came in after that time: " + list(early) + ".");
    const strange = type === "Out" ? l.filter(n => !inYard(side, n)) : [], unreleased = type === "Out" ? l.filter(n => db.papers.some(p => p.side === side && p.status !== "Released" && p.nos.indexOf(n) >= 0)) : [];
    l.forEach(n => { const was = inYard(side, n); env.add("log", { id: env.id("OF"), at, day: env.day(at), by: me.name, side, type, no: n, size: type === "Out" && was ? was.size : txt(q.size, 12),
      customer: o ? o.customer : txt(q.customer, 80) || (was ? was.customer : ""), truck: txt(q.truck, 40).toUpperCase(), order: o ? o.id : "", note: txt(q.note, 200), sheet: "", removed: "" }); });
    return { ok: true, saved: l.length, warn: [strange.length ? "No entry was recorded for " + list(strange) + "." : "", unreleased.length ? "Papers not released yet: " + list(unreleased) + "." : ""].filter(Boolean).join(" ") };
  }
  if (q.do === "drop") {
    const x = live.find(y => y.id === q.id);
    if (!x || x.by !== me.name || (x.type !== "In" && x.type !== "Out")) return no("You can only remove your own containers in and out.");
    if (locked(x)) return no("That day's work was already sent. Ask for it to be declined, then change it.");
    if (last[x.side + "|" + x.no] !== x) return no("Remove the later record of " + x.no + " first.");
    x.removed = "Removed by " + me.name; env.put("log", x);
    env.audit("Remove officer record", x.no, x.type, x.side, "removed", "");
    return { ok: true };
  }
  if (q.do === "papers") {
    let p = q.id ? db.papers.find(x => x.id === q.id) : null;
    if (q.id && (!p || sides.indexOf(p.side) < 0)) return no("Those papers were not found. Refresh the list.");
    if (p && p.status === "Released") return no("Already released by " + p.relBy + ". It can't be changed.");
    const have = {}; Object.keys(PAPERS).forEach(k => { have[k] = !!(q.have && q.have[k]); });
    if (!p) {
      const l = nos(q.containers), customer = txt(q.customer, 80);
      if (!side) return no("Pick ICD or CFS.");
      if (!customer) return no("Enter the customer.");
      if (!l.length) return no("Enter at least one container number.");
      const dup = l.filter(n => db.papers.some(x => x.side === side && x.status !== "Released" && x.nos.indexOf(n) >= 0));
      if (dup.length) return no("Papers are already open for " + list(dup) + ".");
      p = { id: env.id("PP"), side, customer, nos: l, ref: txt(q.ref, 60), have, status: "Open", by: me.name, at: now, updBy: me.name, updAt: now, relBy: "", relAt: 0, to: "" };
      env.add("papers", p);
    } else { Object.assign(p, { have, updBy: me.name, updAt: now }); env.put("papers", p); }
    const says = Object.keys(PAPERS).filter(k => have[k]).map(k => PAPERS[k]).join(", ") || "none yet", today = env.day(now);
    // Ticking several papers one after the other stays one line in the day's work
    const same = live.find(x => x.type === "Papers" && x.order === p.id && x.by === me.name && x.day === today && !locked(x));
    if (same) { same.note = says; same.at = now; env.put("log", same); }
    else env.add("log", { id: env.id("OF"), at: now, day: today, by: me.name, side: p.side, type: "Papers", no: list(p.nos), size: "", customer: p.customer, truck: "", order: p.id, note: says, sheet: "", removed: "" });
    return { ok: true };
  }
  if (q.do === "release") {
    const p = db.papers.find(x => x.id === q.id), to = txt(q.to, 80);
    if (!p || sides.indexOf(p.side) < 0) return no("Those papers were not found. Refresh the list.");
    if (p.status === "Released") return no("Already released by " + p.relBy + ".");
    const miss = Object.keys(PAPERS).filter(k => !p.have[k]).map(k => PAPERS[k]);
    if (miss.length) return no("Still missing: " + miss.join(", ") + ".");
    if (to.length < 3) return no("Enter who it is released to.");
    Object.assign(p, { status: "Released", relBy: me.name, relAt: now, to }); env.put("papers", p);
    env.add("log", { id: env.id("OF"), at: now, day: env.day(now), by: me.name, side: p.side, type: "Release", no: list(p.nos), size: "", customer: p.customer, truck: "", order: p.id, note: "Released to " + to, sheet: "", removed: "" });
    env.audit("Release papers", p.id + " " + p.customer, "status", "Open", "Released", "to " + to);
    return { ok: true };
  }
  if (q.do === "send") {
    const day = String(q.day || ""), mine = live.filter(x => x.by === me.name && x.day === day && !locked(x)), orders = db.orders.filter(o => o.by === me.name && env.day(o.assigned) === day);
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) return no("Pick the day.");
    if (day > env.day(now)) return no("That day hasn't come yet.");
    if (!mine.length && (!orders.length || db.sheets.some(s => s.by === me.name && s.day === day && s.status !== "Declined"))) return no("There is nothing new to send for that day.");
    const s = { id: env.id("DW"), day, by: me.name, side: sides.join(" and "), note: txt(q.note, 300), count: mine.length, sent: now, status: "Pending", decBy: "", decAt: 0, decNote: "" };
    env.add("sheets", s); mine.forEach(x => { x.sheet = s.id; env.put("log", x); });
    env.notify(env.judges, me.name + " sent the " + s.side + " work of " + day + " for approval (" + mine.length + " record" + (mine.length === 1 ? "" : "s") + ").");
    return { ok: true };
  }
  return no("Unknown action");
}
