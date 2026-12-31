// ICD and CFS officers. They stand on their own inside Work Orders: they write their plan for the day and send it, the
// Operations Manager or a supervisor approves it, and they tick each task off as it is done. They also record containers
// in and out, and papers and release. Nothing here depends on the yard's work orders.
// db = { plans, log, papers }; env saves the changes. The same rules run in training mode and in the Sheet's script.
const PAPERS = { bl: "Bill of lading", customs: "Customs release", order: "Delivery order", charges: "Charges paid" };
function officerCore(db, me, q, env) {
  const no = m => ({ ok: false, error: m }), txt = (v, n) => String(v || "").trim().replace(/\s+/g, " ").slice(0, n), DAY = 86400000, now = env.now;
  const isOff = me.role === "officer", isJudge = ["manager", "supervisor", "admin"].indexOf(me.role) >= 0;
  if (!isOff && !isJudge) return no("ICD and CFS officers only.");
  const sides = isOff ? (me.kind === "ICD" || me.kind === "CFS" ? [me.kind] : me.kind === "Both" ? ["ICD", "CFS"] : []) : ["ICD", "CFS"];
  if (!sides.length) return no("Your account has no side yet. Ask an admin to set ICD, CFS or both in Team.");
  const live = db.log.filter(x => !x.removed), today = env.day(now);
  const last = {};                                              // side + container → its latest move
  live.filter(x => x.type === "In" || x.type === "Out").sort((a, b) => a.at - b.at).forEach(x => { last[x.side + "|" + x.no] = x; });
  const inYard = (side, n) => { const x = last[side + "|" + n]; return x && x.type === "In" ? x : null; };
  const side = sides.indexOf(q.side) >= 0 ? q.side : sides.length === 1 ? sides[0] : "";
  const nos = l => { const out = []; (Array.isArray(l) ? l : []).forEach(n => { n = txt(n, 40).toUpperCase().replace(/[^A-Z0-9 \/-]/g, ""); if (n && out.indexOf(n) < 0) out.push(n); }); return out; };
  const list = l => l.length > 4 ? l.slice(0, 4).join(", ") + " and " + (l.length - 4) + " more" : l.join(", ");

  if (q.do === "data") {
    const seen = x => sides.indexOf(x.side) >= 0;
    return { ok: true, sides, me: me.name, today,
      plans: db.plans.filter(x => seen(x) && (x.status === "Pending" || x.sent > now - 30 * DAY)),
      yard: Object.keys(last).map(k => last[k]).filter(x => x.type === "In" && seen(x)),
      log: live.filter(x => seen(x) && x.at > now - 14 * DAY),
      papers: db.papers.filter(x => seen(x) && (x.status !== "Released" || x.relAt > now - 14 * DAY)) };
  }
  if (q.do === "decide") {
    if (!isJudge) return no("Only the Operations Manager or a supervisor approves the plan.");
    const s = db.plans.find(x => x.id === q.id), ok = q.decision === "Approved", note = txt(q.note, 300);
    if (!s) return no("That plan was not found. Refresh the list.");
    if (s.status !== "Pending") return no("This plan was already " + s.status.toLowerCase() + " by " + s.decBy + ".");
    if (Number(q.sent) && Number(q.sent) !== s.sent) return no("The officer changed this plan after you opened it. Refresh and read it again.");
    if (!ok && note.length < 3) return no("Write why you are declining.");
    Object.assign(s, { status: ok ? "Approved" : "Declined", decBy: me.name, decAt: now, decNote: note }); env.put("plans", s);
    env.audit(ok ? "Approve day plan" : "Decline day plan", s.by + " " + s.side + " " + s.day, "status", "Pending", s.status, note);
    env.notify([s.by], me.name + (ok ? " approved" : " declined") + " your " + s.side + " plan for " + s.day + (note ? ": " + note : "."));
    return { ok: true };
  }
  if (!isOff) return no("Only an ICD or CFS officer records this.");

  if (q.do === "plan") {      // a new plan, or a change to one that is waiting or was declined
    const items = (Array.isArray(q.items) ? q.items : []).map(x => txt(x, 200)).filter(Boolean), s = q.id ? db.plans.find(x => x.id === q.id && x.by === me.name) : null, day = String(s ? s.day : q.day || "");
    if (q.id && !s) return no("That plan was not found. Refresh the list.");
    if (s && s.status === "Approved") return no("This plan is already approved. Send the extra work as a new plan.");
    if (!side) return no("Pick ICD or CFS.");
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) return no("Pick the day.");
    if (day < today) return no("That day has passed. Plan for today or a coming day.");
    if (day > env.day(now + 7 * DAY)) return no("You can plan up to 7 days ahead.");
    if (!items.length) return no("Write at least one task, one per line.");
    if (items.length > 40) return no("A plan can have up to 40 tasks.");
    if (!s && db.plans.some(x => x.by === me.name && x.day === day && x.side === side && x.status === "Pending")) return no("You already sent a plan for that day. Change that one instead.");
    const p = s || { id: env.id("PL"), day, by: me.name };
    Object.assign(p, { side, items: items.map(x => ({ t: x, done: 0 })), note: txt(q.note, 300), sent: now, status: "Pending", decBy: "", decAt: 0, decNote: "" });
    if (s) env.put("plans", p); else env.add("plans", p);
    env.notify(env.people(["manager", "supervisor"]), me.name + (s ? " changed the " : " sent the ") + side + " plan for " + day + " (" + items.length + " task" + (items.length === 1 ? "" : "s") + "). It is waiting for approval.");
    return { ok: true };
  }
  if (q.do === "done") {
    const s = db.plans.find(x => x.id === q.id && x.by === me.name), i = s ? s.items[Number(q.item)] : null;
    if (!i) return no("That task was not found. Refresh the list.");
    if (s.status !== "Approved") return no("The plan must be approved first.");
    i.done = q.done ? now : 0; env.put("plans", s);
    return { ok: true };
  }
  if (q.do === "move") {
    const type = q.type === "Out" ? "Out" : "In", l = nos(q.containers), at = Number(q.at) || now;
    if (!side) return no("Pick ICD or CFS.");
    if (!l.length) return no("Enter at least one container number.");
    if (l.length > 100) return no("Record up to 100 containers at a time.");
    if (at > now + 5 * 60000) return no("The time can't be in the future.");
    if (at < now - 3 * DAY) return no("You can record work from the last 3 days only.");
    if (type === "In" && !txt(q.customer, 80)) return no("Enter the customer.");
    const twice = type === "In" ? l.filter(n => inYard(side, n)) : [];
    if (twice.length) return no("Already in the " + side + ": " + list(twice) + ". Record them out first.");
    const early = type === "Out" ? l.filter(n => inYard(side, n) && inYard(side, n).at > at) : [];
    if (early.length) return no("They came in after that time: " + list(early) + ".");
    const strange = type === "Out" ? l.filter(n => !inYard(side, n)) : [], unreleased = type === "Out" ? l.filter(n => db.papers.some(p => p.side === side && p.status !== "Released" && p.nos.indexOf(n) >= 0)) : [];
    l.forEach(n => { const was = inYard(side, n); env.add("log", { id: env.id("OF"), at, day: env.day(at), by: me.name, side, type, no: n, size: type === "Out" && was ? was.size : txt(q.size, 12),
      customer: txt(q.customer, 80) || (was ? was.customer : ""), truck: txt(q.truck, 40).toUpperCase(), ref: "", note: txt(q.note, 200), removed: "" }); });
    return { ok: true, saved: l.length, warn: [strange.length ? "No entry was recorded for " + list(strange) + "." : "", unreleased.length ? "Papers not released yet: " + list(unreleased) + "." : ""].filter(Boolean).join(" ") };
  }
  if (q.do === "drop") {
    const x = live.find(y => y.id === q.id);
    if (!x || x.by !== me.name || (x.type !== "In" && x.type !== "Out")) return no("You can only remove your own containers in and out.");
    if (x.day !== today) return no("You can only remove a record on the day it was made.");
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
    const says = Object.keys(PAPERS).filter(k => have[k]).map(k => PAPERS[k]).join(", ") || "none yet";
    // Ticking several papers one after the other stays one line in the day's records
    const same = live.find(x => x.type === "Papers" && x.ref === p.id && x.by === me.name && x.day === today);
    if (same) { same.note = says; same.at = now; env.put("log", same); }
    else env.add("log", { id: env.id("OF"), at: now, day: today, by: me.name, side: p.side, type: "Papers", no: list(p.nos), size: "", customer: p.customer, truck: "", ref: p.id, note: says, removed: "" });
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
    env.add("log", { id: env.id("OF"), at: now, day: env.day(now), by: me.name, side: p.side, type: "Release", no: list(p.nos), size: "", customer: p.customer, truck: "", ref: p.id, note: "Released to " + to, removed: "" });
    env.audit("Release papers", p.id + " " + p.customer, "status", "Open", "Released", "to " + to);
    return { ok: true };
  }
  return no("Unknown action");
}

// Customs: a supervisor assigns a job to a customs officer, the Operations Manager approves it, then the officer starts and finishes it.
// db = { jobs }
function customsCore(db, me, q, env) {
  const no = m => ({ ok: false, error: m }), txt = (v, n) => String(v || "").trim().replace(/\s+/g, " ").slice(0, n), DAY = 86400000, now = env.now, today = env.day(now);
  const isOff = me.role === "customs officer", isSup = me.role === "supervisor" || me.role === "admin", isMan = me.role === "manager" || me.role === "admin";
  if (!isOff && !isSup && !isMan) return no("Customs officers only.");
  const open = x => ["Pending", "Declined", "Approved", "Started"].indexOf(x.status) >= 0, officers = env.people(["customs officer"]);
  if (q.do === "data") return { ok: true, me: me.name, today, officers: isOff ? [] : officers,
    jobs: db.jobs.filter(x => (open(x) || Math.max(x.endAt, x.decAt, x.sent) > now - 14 * DAY) && (!isOff || (x.officer === me.name && ["Approved", "Started", "Done"].indexOf(x.status) >= 0))) };

  if (q.do === "assign") {     // a new job, or a change to one that isn't approved yet
    if (!isSup) return no("Only a supervisor assigns customs work.");
    const s = q.id ? db.jobs.find(x => x.id === q.id) : null, customer = txt(q.customer, 80), task = txt(q.task, 120), due = String(q.due || today), nos = [];
    (Array.isArray(q.containers) ? q.containers : []).forEach(n => { n = txt(n, 40).toUpperCase().replace(/[^A-Z0-9 \/-]/g, ""); if (n && nos.indexOf(n) < 0) nos.push(n); });
    if (q.id && !s) return no("That job was not found. Refresh the list.");
    if (s && s.status !== "Pending" && s.status !== "Declined") return no("This job is already " + s.status.toLowerCase() + ". It can't be changed.");
    if (officers.indexOf(q.officer) < 0) return no("Pick the customs officer.");
    if (!customer) return no("Enter the customer.");
    if (task.length < 3) return no("Say what must be done.");
    if (nos.length > 100) return no("Up to 100 containers for one job.");
    if (!/^\d{4}-\d\d-\d\d$/.test(due) || due < today) return no("The day it is needed can't be in the past.");
    const j = s || { id: env.id("CJ"), at: now };
    Object.assign(j, { officer: q.officer, customer, nos, task, ref: txt(q.ref, 60), due, note: txt(q.note, 300), by: me.name, sent: now, status: "Pending", decBy: "", decAt: 0, decNote: "", startAt: 0, endAt: 0, result: "" });
    if (s) env.put("jobs", j); else env.add("jobs", j);
    env.notify(env.people(["manager"]), me.name + (s ? " changed" : " assigned") + " a customs job for " + j.officer + ": " + task + " (" + customer + "). It is waiting for your approval.");
    return { ok: true };
  }
  const j = db.jobs.find(x => x.id === q.id), what = j ? j.task + " (" + j.customer + ")" : "";
  if (!j) return no("That job was not found. Refresh the list.");
  if (q.do === "decide") {
    const ok = q.decision === "Approved", note = txt(q.note, 300);
    if (!isMan) return no("Only the Operations Manager approves customs jobs.");
    if (j.status !== "Pending") return no("This job is already " + j.status.toLowerCase() + ".");
    if (Number(q.sent) && Number(q.sent) !== j.sent) return no("The supervisor changed this job after you opened it. Refresh and read it again.");
    if (!ok && note.length < 3) return no("Write why you are declining.");
    Object.assign(j, { status: ok ? "Approved" : "Declined", decBy: me.name, decAt: now, decNote: note }); env.put("jobs", j);
    env.audit(ok ? "Approve customs job" : "Decline customs job", j.id + " " + j.customer, "status", "Pending", j.status, note);
    env.notify([j.by], me.name + (ok ? " approved" : " declined") + " the customs job " + what + (note ? ": " + note : "."));
    if (ok) env.notify([j.officer], "You have a new customs job: " + what + ". Open the app and press Start when you begin.");
    return { ok: true };
  }
  if (q.do === "cancel") {
    const why = txt(q.note, 300);
    if (!isSup) return no("Only a supervisor cancels customs work.");
    if (["Pending", "Declined", "Approved"].indexOf(j.status) < 0) return no("This job is already " + j.status.toLowerCase() + ". It can't be cancelled.");
    if (why.length < 3) return no("Write why it is cancelled.");
    const was = j.status; Object.assign(j, { status: "Cancelled", endAt: now, result: why }); env.put("jobs", j);
    env.audit("Cancel customs job", j.id + " " + j.customer, "status", was, "Cancelled", why);
    if (was === "Approved") env.notify([j.officer], me.name + " cancelled the customs job " + what + ": " + why);
    return { ok: true };
  }
  if (!isOff || j.officer !== me.name) return no("Only the officer who was given this job starts and finishes it.");
  if (q.do === "start") {
    if (j.status !== "Approved") return no(j.status === "Pending" ? "The Operations Manager hasn't approved this job yet." : "This job is already " + j.status.toLowerCase() + ".");
    j.status = "Started"; j.startAt = now; env.put("jobs", j); env.notify([j.by], me.name + " started the customs job " + what + ".");
    return { ok: true };
  }
  if (q.do === "finish") {
    if (j.status !== "Started") return no("Start the job first.");
    Object.assign(j, { status: "Done", endAt: now, result: txt(q.result, 300) }); env.put("jobs", j);
    env.notify([j.by].concat(env.people(["manager"])), me.name + " finished the customs job " + what + (j.result ? ": " + j.result : "."));
    return { ok: true };
  }
  return no("Unknown action");
}
