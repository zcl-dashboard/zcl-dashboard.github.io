/* ZCL Ops Work Orders — training mode.
 * Active only when the page is opened with ?training (e.g. zcl-dashboard.github.io/ops/?training).
 * It stands in for the Google Sheet: every sign-in, order, timer and report stays in this browser only,
 * under its own storage keys, so nothing reaches the real system and the real app on the same phone is untouched.
 * All people, customers and containers below are made up. Every training PIN is 1234 (operators choose their own at first sign-in). */
(function () {
  if (!/[?&]training\b/.test(location.search)) return;

  const KEY = "train:db", MIN = 60000, DAY = 86400000;
  // Devices that practised before the trainees got plain labels: rename them everywhere in the saved practice data
  const RENAMED = {"Rashidi (trainee)": "FL Ops 1", "Baraka (trainee)": "FL Ops 2", "Hamisi (trainee)": "RS Ops 1", "Selemani (trainee)": "RS Ops 2", "Asha Mrisho (practice)": "Casual 1", "Daudi Komba (practice)": "Casual 2", "Juma Salehe (practice)": "Casual 3", "Neema Paulo (practice)": "Casual 4", "Rajabu Omari (practice)": "Casual 5"};
  try {
    Object.keys(localStorage).filter(k => k.startsWith("train:")).forEach(k => {
      const old = localStorage.getItem(k), v = Object.entries(RENAMED).reduce((t, [a, b]) => t.split(a).join(b), old);
      if (v !== old) localStorage.setItem(k, v);
    });
  } catch {}
  const now = () => Date.now();
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {} };

  // ---- Starting data for a fresh training session ----
  function seed() {
    const t = now(), sod = new Date(); sod.setHours(7, 0, 0, 0);
    const start = Math.min(sod.getTime(), t - 2 * MIN);
    const u = (name, role, o) => Object.assign({ name, role, pin: "1234", active: true, mustChange: false, clerk: "", kind: "" }, o);
    const m = (name, type) => ({ name, type, status: "Available", note: "", updated: start, by: "Supervisor Trainer",
      log: [{ t: start, status: "Available", note: "Training start", by: "Supervisor Trainer" }] });
    const ctr = (no, size, task, commodity = "") => ({ no, size, task, commodity, done: false });
    return {
      seq: 2,
      users: [
        u("Admin Trainer", "admin"), u("Supervisor Trainer", "supervisor"), u("Manager Trainer", "manager"), u("Transport Trainer", "transport manager"),
        u("ICD Officer 1", "officer", { kind: "ICD" }), u("CFS Officer 1", "officer", { kind: "CFS" }), u("Customs Officer 1", "customs officer"),
        u("Clerk Amina", "clerk", { kind: "Machine" }), u("Clerk Juma", "clerk", { kind: "Ground" }), u("Office TV", "viewer"),
        u("RS Ops 1", "operator", { pin: "", clerk: "Clerk Amina", kind: "Reach stacker" }),
        u("FL Ops 1", "operator", { pin: "", clerk: "Clerk Juma", kind: "Forklift" }),
        u("FL Ops 2", "operator", { pin: "", clerk: "Clerk Juma", kind: "Forklift" }),
        u("RS Ops 2", "operator", { pin: "", clerk: "Clerk Amina", kind: "Reach stacker" })
      ],
      customers: ["Practice Copper Ltd", "Sample Mining Co", "Training Freight Ltd"],
      machines: [m("Forklift T1", "Forklift"), m("Forklift T2", "Forklift"), m("RS T1", "Reach stacker"), m("RS T2", "Reach stacker"), m("Empty handler T1", "Empty handler")],
      orders: [
        { id: "TRN-001", customer: "Practice Copper Ltd", clerk: "Clerk Amina", operator: "", equipment: "Reach stacker", machine: "RS T1", truck: "T 123 ABC",
          containers: [ctr("TRNU1000011", "20ft", "Stripping", "Fertiliser"), ctr("TRNU1000022", "20ft", "Stripping", "Fertiliser"), ctr("TRNU1000033", "40ft", "Stripping", "Machinery")],
          status: "Assigned", assigned: t - 25 * MIN, assignedBy: "Supervisor Trainer", started: null, comment: "", commentBy: "" },
        { id: "TRN-002", customer: "Sample Mining Co", clerk: "Clerk Juma", operator: "", equipment: "Forklift", machine: "Forklift T2", truck: "",
          containers: [ctr("PRCU2000044", "40ft", "Stuffing", "Copper cathodes"), ctr("PRCU2000055", "40ft", "Stuffing", "Copper cathodes")],
          status: "Assigned", assigned: t - 10 * MIN, assignedBy: "Supervisor Trainer", started: null, comment: "", commentBy: "" }
      ],
      jobs: [], shifts: [], live: {},
      audit: [[start, "Supervisor Trainer", "Training", "Practice data", "", "", "", "Training session started"]]
    };
  }
  // ---- Practice orders for the approval steps ----
  // A ready-made set: new orders to approve, one already declined, and finished ones to check.
  // Every time the Operations Manager signs in, this set goes back to how it started, so approving can be practised again and again.
  // It is not refreshed for the other accounts: a clerk signing in after him must still see what he approved.
  // Orders people create themselves in training are left alone, and so is an order with a timer running.
  function practiceOrders() {
    const t = now(), F = "Forklift", R = "Reach stacker", A = ["Clerk Amina", "RS Ops 1", "RS T1", "FL Ops 1", "Forklift T1"], J = ["Clerk Juma", "RS Ops 2", "RS T2", "FL Ops 2", "Forklift T2"];
    const o = (n, customer, terminal, team, kind, mins, list, extra) => Object.assign({ id: "PRACTICE-" + String(n).padStart(2, "0"), practice: true, customer, terminal,
      clerk: kind === R ? "Clerk Amina" : "Clerk Juma", operator: kind === R ? team[1] : team[3], equipment: kind, machine: kind === R ? team[2] : team[4], truck: "",
      containers: list.map(([no, size, task, commodity]) => ({ no, size, task, commodity, done: false })),
      status: "Assigned", assigned: t - mins * MIN, assignedBy: "Supervisor Trainer", started: null, comment: "", commentBy: "",
      approval: "Pending", approvalBy: "", approvalAt: 0, approvalNote: "", check: "", checkBy: "", checkAt: 0, checkNote: "" }, extra);
    const done = (x, mins) => { x.containers.forEach(c => c.done = true);
      return Object.assign(x, { status: "Done", approval: "Approved", approvalBy: "Manager Trainer", approvalAt: x.assigned + 5 * MIN, started: x.assigned + 10 * MIN, finished: x.assigned + (10 + mins) * MIN }); };
    return [
      o(1, "Practice Copper Ltd", "CFS", A, R, 95, [["PRCU3000011", "20ft", "Stripping", "Fertiliser"], ["PRCU3000022", "20ft", "Stripping", "Fertiliser"]]),
      o(2, "Practice Copper Ltd", "CFS", A, F, 80, [["PRCU3000033", "20ft", "Stuffing", "Copper cathodes"]]),
      o(3, "Sample Mining Co", "ICD", J, R, 65, [["SMCU4000044", "40ft", "Loading", "Machinery"], ["SMCU4000055", "40ft", "Loading", "Machinery"], ["SMCU4000066", "40ft", "Loading", "Spare parts"]]),
      o(4, "Sample Mining Co", "ICD", J, F, 50, [["SMCU4000077", "20ft", "Stripping", "Bagged cement"]]),
      o(5, "Training Freight Ltd", "CFS", A, F, 40, [["TRFU5000088", "20ft", "Stripping", "Tyres"]]),
      o(6, "Training Freight Ltd", "ICD", J, R, 30, [["TRFU5000099", "40ft", "Offloading", "Steel coils"], ["TRFU5000101", "40ft", "Offloading", "Steel coils"]]),
      o(7, "Practice Copper Ltd", "ICD", A, R, 20, [["PRCU3000112", "40ft", "Loading", "Copper cathodes"]]),
      o(8, "Training Freight Ltd", "CFS", J, F, 10, [["TRFU5000123", "20ft", "Stuffing", "Maize flour"]]),
      o(9, "Sample Mining Co", "CFS", A, F, 120, [["SMCU4000134", "20ft", "Stripping", "Chemicals"]],
        { approval: "Declined", approvalBy: "Manager Trainer", approvalAt: t - 100 * MIN, approvalNote: "Wrong terminal. This customer is ICD." }),
      done(o(10, "Practice Copper Ltd", "CFS", A, R, 240, [["PRCU3000145", "20ft", "Stripping", "Fertiliser"], ["PRCU3000156", "20ft", "Stripping", "Fertiliser"]]), 55),
      done(o(11, "Sample Mining Co", "ICD", J, F, 300, [["SMCU4000167", "40ft", "Stuffing", "Copper cathodes"]]), 160)
    ];
  }
  // ---- An order ready for each operator ----
  // When an operator signs in with nothing to do, he gets an approved order of his own, so he can always practise
  // Begin, Start, Stop, Resume, Done and Finish.
  function orderFor(u) {
    if (db.orders.some(o => !o.removed && ops(o.operator).includes(u.name) && (o.approval || "Approved") === "Approved" && !["Done", "Cancelled"].includes(o.status))) return;
    const t = now(), n = String(++db.seq).padStart(3, "0"), rs = u.kind === "Reach stacker", m = db.machines.find(x => x.type === u.kind && x.status === "Available") || db.machines.find(x => x.type === u.kind);
    db.orders.push({ id: "TRN-" + n, customer: rs ? "Training Freight Ltd" : "Practice Copper Ltd", terminal: rs ? "ICD" : "CFS", clerk: u.clerk || "Clerk Amina", operator: u.name, equipment: u.kind, machine: m ? m.name : "", truck: "",
      containers: [1, 2, 3].map(i => ({ no: (rs ? "TRFU" : "PRCU") + "7" + n + "00" + i, size: rs ? "40ft" : "20ft", task: rs ? "Loading" : "Stripping", commodity: rs ? "Machinery" : "Fertiliser", done: false })),
      status: "Assigned", assigned: t - 10 * MIN, assignedBy: "Supervisor Trainer", started: null, comment: "", commentBy: "",
      approval: "Approved", approvalBy: "Manager Trainer", approvalAt: t - 5 * MIN, approvalNote: "", check: "", checkBy: "", checkAt: 0, checkNote: "" });
  }
  // ---- Work already finished today ----
  // Gives the Dashboard, Ranking, targets, stoppages and casual labour something to show. Renewed each new day.
  function sampleToday() {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    const day = d0.getTime();
    if (db.sampleDay === day) return;
    db.sampleDay = day; db.jobs = db.jobs.filter(j => !j.sample);
    [["FL Ops 1", "Forklift", "Forklift T1", "Practice Copper Ltd", "Stripping", 5, "Waiting for truck", [0, 1]],
     ["FL Ops 2", "Forklift", "Forklift T2", "Sample Mining Co", "Stuffing", 3, "Weather", [2, 3]],
     ["RS Ops 1", "Reach stacker", "RS T1", "Practice Copper Ltd", "Offloading", 4, "", []],
     ["RS Ops 2", "Reach stacker", "RS T2", "Training Freight Ltd", "Loading", 2, "Break / meal", []]
    ].forEach(([operator, equipment, machine, customer, task, n, why, cas], k) => {
      const len = Math.min(25 * MIN, (now() - day) / 9), off = why ? len / 2 : 0;     // fits even just after midnight
      const start = now() - len * (n + 1) - off, containers = [];
      for (let i = 0; i < n; i++) {
        const s = start + i * len + (i ? off : 0), e = s + len * .9 + (i ? 0 : off);    // the stop is in the first container
        containers.push({ no: "SMPU" + (k + 1) + "00000" + i, size: k % 2 ? "40ft" : "20ft", task, commodity: "", start: s, end: e, minutes: +(len * .9 / MIN).toFixed(1), stopped: i ? 0 : +(off / MIN).toFixed(2), gapBefore: i ? +(len * .1 / MIN).toFixed(1) : 0 });
      }
      const end = containers[n - 1].end;
      db.jobs.push({ id: "WO-SAMPLE" + (k + 1), sample: true, operator, equipment, machine, customer, task, terminal: k % 2 ? "ICD" : "CFS", truck: "", orderId: "", by: equipment === "Forklift" ? "Clerk Juma" : "Clerk Amina", start, end,
        minutes: +((end - start - off) / MIN).toFixed(1), stopped: +(off / MIN).toFixed(2), delay: "", idleBefore: 0, containers, synced: true,
        stops: why ? [{ start: start + len / 4, end: start + len / 4 + off, reason: why, no: containers[0].no }] : [], casuals: cas.map(i => db.casuals[i]).filter(Boolean) });
    });
  }
  function refreshPractice() {
    const busy = new Set(Object.values(db.live).filter(Boolean).map(a => a.orderId));
    const old = db.orders.filter(o => o.practice && !busy.has(o.id)).map(o => o.id);
    db.jobs = db.jobs.filter(j => !old.includes(j.orderId));
    db.orders = db.orders.filter(o => !o.practice || busy.has(o.id)).concat(practiceOrders().filter(o => !busy.has(o.id)));
  }
  let db = load() || seed();
  // Practice data saved before an update keeps working; any training account added since is topped up
  seed().users.forEach(u => { if (!db.users.some(x => x.name === u.name)) db.users.push(u); });
  if (!db.clerkTypes) { db.clerkTypes = true; [["Clerk Amina", "Machine"], ["Clerk Juma", "Ground"]].forEach(([n, k]) => { const u = db.users.find(x => x.name === n); if (u && !u.kind) u.kind = k; }); }
  // Crews follow the clerk types: forklift operators under the ground clerk, reach stackers under the machine clerk
  if (!db.crewByType) { db.crewByType = true; [["FL Ops 1", "Clerk Juma"], ["RS Ops 2", "Clerk Amina"]].forEach(([n, c]) => { const u = db.users.find(x => x.name === n); if (u) u.clerk = c; });
    db.orders = db.orders.filter(o => !o.practice || o.status !== "Assigned"); }
  [["ICD Officer 1", "ICD"], ["CFS Officer 1", "CFS"]].forEach(([name, kind]) => { if (!db.users.some(u => u.name === name)) db.users.push({ name, role: "officer", pin: "1234", active: true, mustChange: false, clerk: "", kind }); });
  if (!db.officer) {   // practice records for the officers' screen
    const T0 = now(), k = new Date(T0 - 3 * 3600000).toLocaleDateString("en-CA"), mv = (i, side, no, customer) => ({ id: "OF-T" + i, at: T0 - (3 * 60 - i * 5) * MIN, day: k, by: side + " Officer 1", side, type: "In", no, size: i % 2 ? "40ft" : "20ft", customer, truck: "T12" + i + " ABC", ref: "", note: "", removed: "" });
    db.officer = { log: [mv(1, "ICD", "PRCU8000011", "Practice Copper Ltd"), mv(2, "ICD", "PRCU8000022", "Practice Copper Ltd"), mv(3, "ICD", "SMCU8000033", "Sample Mining Co"), mv(4, "CFS", "TRFU8000044", "Training Freight Ltd"), mv(5, "CFS", "TRFU8000055", "Training Freight Ltd")],
      papers: [{ id: "PP-T1", side: "ICD", customer: "Practice Copper Ltd", nos: ["PRCU8000011", "PRCU8000022"], ref: "BL-10025", have: { bl: true, customs: true, order: false, charges: false }, status: "Open", by: "ICD Officer 1", at: T0 - 2 * 3600000, updBy: "ICD Officer 1", updAt: T0 - 2 * 3600000, relBy: "", relAt: 0, to: "" },
        { id: "PP-T2", side: "CFS", customer: "Training Freight Ltd", nos: ["TRFU8000044"], ref: "BL-10031", have: { bl: true, customs: true, order: true, charges: true }, status: "Open", by: "CFS Officer 1", at: T0 - 2 * 3600000, updBy: "CFS Officer 1", updAt: T0 - 2 * 3600000, relBy: "", relAt: 0, to: "" }] };
  }
  if (!db.users.some(u => u.name === "Customs Officer 1")) db.users.push({ name: "Customs Officer 1", role: "customs officer", pin: "1234", active: true, mustChange: false, clerk: "", kind: "" });
  if (!db.officer.jobs) { const j = (id, task, customer, nos, status) => ({ id, officer: "Customs Officer 1", customer, nos, task, ref: "", due: new Date().toLocaleDateString("en-CA"), note: "", by: "Supervisor Trainer", at: now() - 50 * MIN, sent: now() - 50 * MIN, status, decBy: status === "Approved" ? "Manager Trainer" : "", decAt: status === "Approved" ? now() - 30 * MIN : 0, decNote: "", startAt: 0, endAt: 0, result: "" });
    db.officer.jobs = [j("CJ-T1", "Declaration", "Practice Copper Ltd", ["PRCU8000011", "PRCU8000022"], "Pending"), j("CJ-T2", "Inspection", "Sample Mining Co", ["SMCU8000033"], "Approved")]; }
  if (!db.officer.plans) db.officer.plans = [{ id: "PL-T1", day: new Date().toLocaleDateString("en-CA"), by: "CFS Officer 1", side: "CFS", items: ["Receive 2 containers for Training Freight Ltd", "Release TRFU8000044", "Stock count in the CFS"].map(t => ({ t, done: 0 })), note: "", sent: now() - 40 * MIN, status: "Pending", decBy: "", decAt: 0, decNote: "" }];
  if (!db.machines.some(x => x.type === "Empty handler")) db.machines.push({ ...db.machines[0], name: "Empty handler T1", type: "Empty handler", status: "Available", note: "" });   // practice data saved before 31 Dec
  db.targets = Object.assign({ "Forklift": [0, 8, 8, 8, 8, 8, 4], "Reach stacker": [0, 40, 40, 40, 40, 40, 20], "Empty handler": [0, 64, 64, 64, 64, 64, 32], "Sulphur bagging": [0, 208, 208, 208, 208, 208, 104], "Ground": [0, 20, 20, 20, 20, 20, 10], "Machine": [0, 40, 40, 40, 40, 40, 20], "Both": [0, 40, 40, 40, 40, 40, 20] }, db.targets);
  const COUNT_ALL = ["Forklift", "Reach stacker", "Empty handler", "Sulphur bagging", "Ground", "Machine", "Both", "Supervisor"];                     // every logged container counts, even under a minute   // containers per day, Sunday first
  db.casuals = db.casuals || ["Casual 1", "Casual 2", "Casual 3", "Casual 4", "Casual 5"];
  db.drivers = db.drivers || [{ name: "Truck Driver 1", truck: "T 111 AAA", phone: "" }, { name: "Truck Driver 2", truck: "T 222 BBB", phone: "" }, { name: "Truck Driver 3", truck: "T 333 CCC", phone: "" }];
  db.trips = db.trips || [
    { id: "TRP-T1", driver: "Truck Driver 1", truck: "T 111 AAA", order: "", customer: "Sample Mining Co", containers: ["TRKU7000011"], from: "ZCL yard", to: "Port", note: "", status: "Assigned", assigned: now() - 30 * MIN, by: "Transport Trainer", left: 0, delivered: 0, closedBy: "", reason: "" },
    { id: "TRP-T2", driver: "Truck Driver 2", truck: "T 222 BBB", order: "", customer: "Practice Copper Ltd", containers: ["TRKU7000022"], from: "Port", to: "ZCL yard", note: "", status: "On the way", assigned: now() - 90 * MIN, by: "Transport Trainer", left: now() - 60 * MIN, delivered: 0, closedBy: "", reason: "" }];
  if (!db.orders.some(o => o.practice)) refreshPractice();   // first time on this device
  sampleToday();
  save();

  const find = n => db.users.find(u => u.name === n);
  // Phone notifications, as the real Sheet does them: one note per person per change, read with a device key
  db.notes = db.notes || []; db.devices = db.devices || {};
  function notify(to, orderId, msg, from) {
    const names = [];
    to.forEach(v => ops(v).forEach(n => { if (n !== from && !names.includes(n)) names.push(n); }));
    names.forEach(n => db.notes.push({ at: now(), to: n, order: orderId || "", msg, from: from || "" }));
    db.notes = db.notes.slice(-300);
  }
  const managers = () => db.users.filter(u => u.active && u.role === "manager").map(u => u.name);
  // Everyone on an order: Operations Managers, the supervisor who gave it, the clerk and the operators
  const involved = o => managers().concat([o.assignedBy, o.clerk, o.operator]);
  const notIn = (list, skip) => list.flatMap(ops).filter(n => !skip.includes(n));
  const audit = (by, action, record, field, oldV, newV, reason) => db.audit.push([now(), by, action, record, field || "", oldV ?? "", newV ?? "", reason || ""]);
  const isBoss = r => r === "supervisor" || r === "admin";
  const err = e => ({ ok: false, error: e });
  const ops = v => String(v || "").split(/\s*(?:,|\+)\s*/).filter(Boolean);
  function setMachine(name, status, note, by) {
    const m = db.machines.find(x => x.name === name); if (!m || m.status === status) return;
    m.status = status; m.note = note || ""; m.updated = now(); m.by = by;
    m.log.push({ t: now(), status, note: note || "", by });
  }
  // Order status from its containers and from teams still running
  function restatus(o) {
    const running = Object.values(db.live).some(a => a && a.orderId === o.id);
    if (o.status === "Cancelled" || o.check === "Closed") return;
    o.status = running ? "In progress" : o.containers.every(c => c.done) ? "Done" : o.containers.some(c => c.done) ? "Part done" : o.started ? "In progress" : "Assigned";
  }

  delete db.targets.Supervisor;
  const allTargets = () => ({ ...db.targets, Supervisor: db.targets.Ground.map((n, i) => n + db.targets.Machine[i]) });   // supervisor = ground + machine
  const targetOf = u => u.role === "supervisor" ? "Supervisor" : ["operator", "clerk"].includes(u.role) ? u.kind : "";
  const supOf = j => (db.users.find(u => u.name === j.by) || {}).role !== "clerk" ? "" : j.sample ? "Supervisor Trainer" : (db.orders.find(o => o.id === j.orderId) || {}).assignedBy || "";   // who gave the order
  // Truck assignments, with the same rules as the real Sheet
  function transport(action, p, me, by) {
    const open = t => t.status === "Assigned" || t.status === "On the way", week = now() - 7 * DAY;
    if (!["transport manager", "admin"].concat(action === "transport" ? ["manager", "supervisor"] : []).includes(me.role)) return err("Only the Transport Manager does this.");
    const list = () => db.drivers.slice().sort((a, b) => a.name.localeCompare(b.name));
    if (action === "transport") return { ok: true, drivers: list(), trips: db.trips.filter(t => open(t) || Math.max(t.assigned, t.delivered || 0) > week),
      orders: db.orders.filter(o => o.status !== "Cancelled").map(o => ({ id: o.id, customer: o.customer, status: o.status, assigned: o.assigned, containers: o.containers.map(c => c.no) })) };
    if (action === "saveDriver") {
      const x = p.driver, d = db.drivers.find(y => y.name.toLowerCase() === x.name.toLowerCase()), n = { truck: x.truck.toUpperCase(), phone: x.phone };
      if (d) Object.assign(d, n); else db.drivers.push({ name: x.name, ...n });
      audit(by, d ? "Edit driver" : "Add driver", x.name); save(); return { ok: true, updated: !!d, drivers: list() };
    }
    if (action === "removeDriver") {
      if (db.trips.some(t => t.driver === p.driver && open(t))) return err(p.driver + " still has an open assignment. Close it first.");
      db.drivers = db.drivers.filter(d => d.name !== p.driver); audit(by, "Remove driver", p.driver); save(); return { ok: true, drivers: list() };
    }
    if (action === "assignTrip") {
      const x = p.trip, o = db.orders.find(y => y.id === x.order), nos = x.containers.map(n => n.toUpperCase());
      const hit = db.trips.filter(open).find(t => t.containers.some(n => nos.includes(n)));
      if (hit) return err(hit.containers.find(n => nos.includes(n)) + " is already with " + hit.driver + ".");
      const id = "TRP-" + Math.random().toString(36).slice(2, 6).toUpperCase();
      db.trips.push({ id, driver: x.driver, truck: x.truck.toUpperCase(), order: x.order, customer: o ? o.customer : x.customer, containers: nos, from: x.from, to: x.to, note: x.note,
        status: "Assigned", assigned: now(), by, left: 0, delivered: 0, closedBy: "", reason: "" });
      save(); return { ok: true, id };
    }
    const t = db.trips.find(x => x.id === p.id); if (!t || !open(t)) return err("This assignment is already closed. Refresh the list.");
    audit(by, "Truck assignment", t.id, "status", t.status, p.status, p.reason);
    t.status = p.status; if (p.status === "On the way") t.left = now(); else { t.closedBy = by; t.reason = p.reason || ""; if (p.status === "Delivered") t.delivered = now(); }
    save(); return { ok: true };
  }
  function api(action, p) {
    const me = find(p.name);
    if (action !== "names") {
      if (!me || !me.active) return err("Unknown or inactive account.");
      // Operators sign in too. One who never chose a PIN starts with 1234 and must change it.
      // 1234 always works in training, so one trainee's new PIN never locks out the next one on a shared device.
      if (String(p.pin) !== "1234" && String(p.pin) !== String(me.pin)) return err("Wrong PIN.");
      if (me.role === "operator" && ["login", "changePin", "myOrders", "startOrder", "cancelStart", "stopNote", "handOver", "myTarget", "live", "submit", "notifyKey"].indexOf(action) < 0) return err("Operators can only work their own orders.");
    }
    const by = me ? me.name : "";
    switch (action) {
      case "login":
        if (me.role === "manager") refreshPractice();
        if (me.role === "operator") orderFor(me);
        sampleToday();
        return { ok: true, role: me.role, mustChange: !!me.mustChange || (me.role === "operator" && !me.pin) };
      case "changePin": me.pin = String(p.newPin); me.mustChange = false; audit(by, "Change PIN", by); return { ok: true };
      case "notifyKey": {
        if (p.old) delete db.devices[p.old];
        const key = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
        db.devices[key] = by; save(); return { ok: true, key, now: now() };
      }

      case "listUsers": return { ok: true, users: db.users.map(u => ({ name: u.name, role: u.role, active: u.active, clerk: u.clerk || "", kind: u.kind || "" })) };
      case "saveUser": {
        const x = p.user || {}, ex = db.users.find(u => u.name.toLowerCase() === String(x.name).toLowerCase());
        if (!isBoss(me.role)) return err("Only supervisors and admins can manage accounts.");
        if (me.role !== "admin" && !["operator", "clerk"].includes(x.role)) return err("Supervisors can only add clerks and operators.");
        if (ex) {
          if (me.role !== "admin" && !["operator", "clerk"].includes(ex.role)) return err("Only an admin can change that account.");
          ex.kind = x.kind || (x.role === "clerk" && ex.role === "clerk" ? ex.kind : "") || ""; ex.role = x.role; ex.clerk = x.clerk || "";
          if (x.pin) { ex.pin = x.pin; ex.mustChange = true; }   // operators too: a PIN set here is temporary
          audit(by, "Edit account", ex.name, "role", "", x.role); save(); return { ok: true, updated: true };
        }
        db.users.push({ name: x.name, role: x.role, pin: x.pin || "1234", active: true,
          mustChange: true, clerk: x.clerk || "", kind: x.kind || "" });
        audit(by, "Add account", x.name, "role", "", x.role); save(); return { ok: true, updated: false };
      }
      case "toggleUser": {
        const u = find(p.target); if (!u) return err("Account not found.");
        if (!isBoss(me.role) || (me.role !== "admin" && !["operator", "clerk"].includes(u.role))) return err("You can't change that account.");
        u.active = !u.active; audit(by, u.active ? "Activate" : "Deactivate", u.name); save(); return { ok: true };
      }
      case "setClerkType": {
        const u = find(p.clerk); if (!isBoss(me.role)) return err("Supervisors only");
        if (!u || u.role !== "clerk") return err("Clerk not found.");
        audit(by, "Set clerk type", u.name, "tally clerk", u.kind, p.kind); u.kind = p.kind; save(); return { ok: true, kind: p.kind };
      }
      case "setCrew": {
        (p.operators || []).forEach(n => { const u = find(n); if (u) u.clerk = p.clerk; });
        (p.removed || []).forEach(n => { const u = find(n); if (u && u.clerk === p.clerk) u.clerk = ""; });
        audit(by, "Set crew", p.clerk, "operators", "", (p.operators || []).join(", ")); save(); return { ok: true };
      }

      case "customers": return { ok: true, customers: db.customers.slice() };
      case "addCustomer": {
        const n = String(p.customer || "").trim(); if (!n) return err("Enter the customer name.");
        if (db.customers.some(c => c.toLowerCase() === n.toLowerCase())) return err("That customer is already listed.");
        db.customers.push(n); audit(by, "Add customer", n); save(); return { ok: true };
      }
      case "removeCustomers": {
        if (me.role !== "admin") return err("Only an admin can remove customers.");
        const names = p.names || []; db.customers = db.customers.filter(c => !names.includes(c));
        names.forEach(n => audit(by, "Remove", n, "customer", n, "", p.reason)); save(); return { ok: true, removed: names.length };
      }

      case "machines": return { ok: true, machines: db.machines.map(({ log, ...m }) => m) };
      case "saveMachine": {
        const x = p.machine || {}, m = db.machines.find(y => y.name === x.name);
        if (m) { setMachine(m.name, x.status, x.note, by); save(); return { ok: true }; }
        if (!isBoss(me.role)) return err("Only supervisors can add machines.");
        db.machines.push({ name: x.name, type: x.type || "Forklift", status: "Available", note: "", updated: now(), by,
          log: [{ t: now(), status: "Available", note: "Added", by }] });
        audit(by, "Add machine", x.name); save(); return { ok: true };
      }
      case "machineReport": {
        const from = +p.from, to = Math.min(+p.to, now());
        return { ok: true, machines: db.machines.map(m => {
          const ms = {}, log = m.log.slice().sort((a, b) => a.t - b.t);
          log.forEach((e, i) => {
            const a = Math.max(e.t, from), b = Math.min(i + 1 < log.length ? log[i + 1].t : now(), to);
            if (b > a) ms[e.status] = (ms[e.status] || 0) + (b - a);
          });
          return { name: m.name, type: m.type, status: m.status, ms, log: log.filter(e => e.t >= from && e.t < +p.to) };
        }) };
      }

      case "desk": {   // the orders screen's single request: orders + team + machines (+ customers)
        const o = api("orders", p); if (!o.ok) return o;
        return { ok: true, orders: o.orders, users: api("listUsers", p).users, machines: api("machines", p).machines, casuals: db.casuals.slice(),
          customers: p.withCustomers ? api("customers", p).customers : undefined };
      }
      case "approvals":   // calendar in the Approved part
        return { ok: true, orders: db.orders.filter(o => !o.removed && o.approval === "Approved" && o.approvalBy && o.status !== "Cancelled" && o.approvalAt >= p.from && o.approvalAt < p.to) };
      case "orders": {
        const week = now() - 7 * DAY;
        let list = db.orders.filter(o => !o.removed && (["Assigned", "In progress", "Part done"].includes(o.status) || o.assigned > week));
        if (me.role === "clerk") list = list.filter(o => o.clerk === me.name);
        return { ok: true, orders: JSON.parse(JSON.stringify(list)) };
      }
      case "myOrders": return { ok: true, orders: db.orders.filter(o => !o.removed && ops(o.operator).includes(me.name) && (o.approval || "Approved") === "Approved" && !["Done", "Cancelled"].includes(o.status)) };
      case "approve": {
        if (me.role !== "manager" && me.role !== "admin") return err("Only the Operations Manager approves orders.");
        const o = db.orders.find(x => x.id === p.id); if (!o) return err("Order not found.");
        const stage = p.stage === "done" ? "done" : "start", ok = p.decision === "Approved", note = String(p.note || "").trim();
        if (!ok && note.length < 3) return err("Write why you are declining.");
        if (stage === "start" && o.status !== "Assigned") return err("This order has already started.");
        if (stage === "done" && o.status !== "Done") return err("This order isn't finished yet.");
        const value = ok ? (stage === "start" ? "Approved" : "Verified") : "Declined";
        if ((stage === "start" ? o.approval : o.check) === value) return { ok: true, value, already: true };   // a repeat tap changes nothing
        if (stage === "start") Object.assign(o, { approval: value, approvalBy: by, approvalAt: now(), approvalNote: note });
        else Object.assign(o, { check: value, checkBy: by, checkAt: now(), checkNote: note });
        audit(by, stage === "start" ? "Approve order" : "Check finished order", o.id, stage, "", value, note);
        const what = "order " + o.id + " (" + o.customer + ")";
        if (stage === "start" && ok) notify(involved(o), o.id, by + " approved " + what + ". Work can start.", by);
        else if (stage === "start") notify(involved(o), o.id, by + " declined " + what + ": " + note, by);
        else if (ok) notify(involved(o), o.id, by + " verified the times on " + what + ".", by);
        else notify(involved(o), o.id, by + " declined the times on " + what + ": " + note, by);
        save(); return { ok: true, value };
      }
      case "resubmit": {
        if (!isBoss(me.role)) return err("Supervisors only");
        const o = db.orders.find(x => x.id === p.id);
        if (!o || o.approval !== "Declined" || o.status !== "Assigned") return err("Only a declined order that hasn't started can be sent back.");
        o.approval = "Pending"; audit(by, "Resubmit order", o.id);
        notify(managers(), o.id, by + " sent order " + o.id + " (" + o.customer + ") back for your approval.", by);
        notify(notIn([o.assignedBy, o.clerk, o.operator], managers()), o.id, by + " sent order " + o.id + " (" + o.customer + ") back to the Operations Manager for approval.", by); save(); return { ok: true };
      }
      case "assign": {
        const x = p.order || {}; if (me.role === "viewer" || me.role === "operator") return err("You can't create orders.");
        if (["CFS", "ICD"].indexOf(x.terminal) < 0) return err("Pick CFS or ICD for this order.");
        if (!ops(x.operator).length) return err("Tick at least one operator.");
        const ck = find(x.clerk), only = ck && { Ground: "Forklift", Machine: "Reach stacker" }[ck.kind], other = only && ops(x.equipment).find(e => ["Forklift", "Reach stacker"].includes(e) && e !== only);
        if (other) return err(ck.name + " is a " + ck.kind.toLowerCase() + " tally clerk and handles " + only.toLowerCase() + "s only. Pick another clerk for the " + other.toLowerCase() + ", or make two orders.");
        const id = "TRN-" + String(++db.seq).padStart(3, "0");
        db.orders.push({ id, customer: x.customer, clerk: x.clerk || "", operator: x.operator || "", equipment: x.equipment || "", machine: x.machine || "",
          truck: x.truck || "", terminal: x.terminal || "",
          containers: (x.containers || []).map(c => ({ no: c.no, size: c.size, commodity: c.commodity || "", ...(c.bags ? { bags: c.bags } : {}), task: c.task, done: false })),
          status: "Assigned", assigned: now(), assignedBy: by, started: null, comment: "", commentBy: "",
          approval: "Pending", approvalBy: "", approvalAt: 0, approvalNote: "", check: "", checkBy: "", checkAt: 0, checkNote: "" });
        audit(by, "Assign order", id, "customer", "", x.customer);
        notify(managers(), id, "New order " + id + " for " + x.customer + " is waiting for your approval (from " + by + ").", by);
        notify(notIn([x.clerk, x.operator], managers()), id, "New order " + id + " for " + x.customer + " from " + by + ". Wait for the Operations Manager's approval before starting.", by);
        save(); return { ok: true, id };
      }
      case "startOrder": {
        const o = db.orders.find(x => x.id === p.id); if (!o) return err("Order not found.");
        if ((o.approval || "Approved") !== "Approved") return err("This order is waiting for the Operations Manager's approval.");
        if (!o.started) { o.started = now(); notify(involved(o), o.id, by + " began order " + o.id + " (" + o.customer + ").", by); }
        o.status = "In progress";
        (p.machines || []).forEach(n => setMachine(n, "In use", "", by)); save(); return { ok: true };
      }
      case "stopNote": {   // tells everyone on the order that work stopped or resumed
        const o = db.orders.find(x => x.id === p.id); if (!o) return err("Order not found.");
        const what = "order " + o.id + " (" + o.customer + ")";
        notify(involved(o), o.id, p.resumed ? by + " resumed work on " + what + " after " + Math.round(p.minutes || 0) + " min stopped." : by + " stopped work on " + what + ": " + p.reason, by);
        save(); return { ok: true };
      }
      case "myTarget": {
        const who = targetOf(me), days = allTargets()[who]; if (!days) return { ok: true, days: null };
        const seen = new Set(), once = c => { const k = c.no + "|" + c.start; return me.role === "operator" || !seen.has(k) && !!seen.add(k); };   // clerks and supervisors get a shared container once
        const cs0 = db.jobs.filter(j => (me.role === "clerk" ? j.by : me.role === "supervisor" ? supOf(j) : j.operator) === me.name).flatMap(j => (j.containers || []).map(c => ({ ...c, rs: /Reach stacker/.test(j.equipment), eh: j.equipment === "Empty handler" }))).filter(once).filter(c => c.start >= Math.min(p.week, p.month || p.week));
        // Empty handler work and sulphur bags are measured against their own targets (same rules as the real Sheet)
        const side = c => me.kind === "Forklift" && c.size === "Sulphur bags" && +c.bags > 0 ? "bag" : c.eh ? "eh" : "", cs = me.role === "operator" ? cs0.filter(c => !side(c)) : cs0;
        const x = { eh: undefined, bag: undefined, off: undefined };
        if (me.role === "operator") {
          const T = allTargets(), key = c => new Date(c.start).toDateString(), sum = (l, d) => [...new Set(l)].reduce((s, k) => s + d[new Date(k).getDay()], 0), spans = [["today", p.day], ["week", p.week], ["month", p.month || p.week]];
          x.off = {}; x.eh = { days: T["Empty handler"], goal: {} }; if (me.kind === "Forklift") x.bag = { days: T["Sulphur bagging"], goal: {} };
          spans.forEach(([k, at]) => { const l = cs0.filter(c => c.start >= at), own = new Set(l.filter(c => !side(c)).map(key));
            ["eh", "bag"].forEach(s => { if (!x[s]) return; const e = l.filter(c => side(c) === s); x[s][k] = s === "bag" ? Math.round(e.reduce((n, c) => n + c.bags / (new Set(db.jobs.filter(j => (j.containers || []).some(z => z.no === c.no && z.start === c.start)).map(j => j.operator)).size || 1), 0)) : e.length; x[s].goal[k] = sum(e.map(key), x[s].days); });
            x.off[k] = sum(l.filter(side).map(key).filter(d => !own.has(d)), days); });
        }
        const good = cs.filter(c => c.end - c.start - (c.stopped || 0) * MIN >= MIN), today = l => l.filter(c => c.start >= p.day).length;
        const all = COUNT_ALL.includes(who), n = all ? cs : good;
        return { ok: true, days, ...x, today: today(n), week: n.filter(c => c.start >= p.week).length, month: p.month ? n.filter(c => c.start >= p.month).length : undefined, quick: today(cs) - today(good), all,
          parts: me.role === "supervisor" ? Object.fromEntries([["today", p.day], ["week", p.week], ["month", p.month || p.week]].map(([k, t]) => { const l = n.filter(c => c.start >= t), m = l.filter(c => c.rs).length; return [k, [l.length - m, m]]; })) : undefined };
      }
      case "saveTarget": {
        if (me.role !== "manager" && me.role !== "admin") return err("Only the Operations Manager or an admin sets targets.");
        audit(by, "Set target", ({ Forklift: "forklift operator", "Reach stacker": "RS operator", "Empty handler": "empty handler", "Sulphur bagging": "sulphur bagging" })[p.kind] || p.kind.toLowerCase() + " tally clerk", "containers per day, Sun to Sat", (db.targets[p.kind] || []).join(" / "), p.days.join(" / "));
        db.targets[p.kind] = p.days; save(); return { ok: true, targets: db.targets };
      }
      case "officer": case "customs": {   // the rules themselves are in officers.js, the same ones the Sheet uses
        const r = (action === "customs" ? customsCore : officerCore)(db.officer, me, p, { now: now(), day: t => new Date(t).toLocaleDateString("en-CA"), id: x => x + "-" + Math.random().toString(36).slice(2, 7).toUpperCase(), add: (k, x) => db.officer[k].push(x), put: () => {},
          audit: (...a) => audit(by, ...a), notify: (to, m) => notify(to, "", m, by), people: roles => db.users.filter(u => u.active && roles.includes(u.role)).map(u => u.name) });
        save(); return JSON.parse(JSON.stringify(r));
      }
      case "transport": case "saveDriver": case "removeDriver": case "assignTrip": case "setTrip": return transport(action, p, me, by);
      case "casuals": return { ok: true, casuals: db.casuals.slice() };
      case "addCasuals": {
        if (!isBoss(me.role)) return err("Supervisors only");
        const add = (p.names || []).filter((n, i, l) => !db.casuals.some(x => x.toLowerCase() === n.toLowerCase()) && l.findIndex(x => x.toLowerCase() === n.toLowerCase()) === i);
        if (!add.length) return err("Those names are already on the list, or nothing was typed.");
        db.casuals = db.casuals.concat(add).sort(); add.forEach(n => audit(by, "Add casual", n)); save(); return { ok: true, added: add.length, casuals: db.casuals.slice() };
      }
      case "removeCasual": {
        if (!isBoss(me.role)) return err("Supervisors only");
        db.casuals = db.casuals.filter(n => n !== p.casual); audit(by, "Remove casual", p.casual); save(); return { ok: true, casuals: db.casuals.slice() };
      }
      case "cancelStart": {   // started by mistake: free the machines no other running team is using
        const o = db.orders.find(x => x.id === p.id); if (!o) return err("Order not found.");
        (p.machines || []).forEach(n => { const m = db.machines.find(x => x.name === n);
          if (m && m.status === "In use" && !Object.values(db.live).some(a => a && a.id !== p.wo && ops(a.machine).includes(n))) setMachine(n, "Available", "Start cancelled on " + o.id, by); });
        save(); return { ok: true };
      }
      case "setOperator": {
        const o = db.orders.find(x => x.id === p.id);
        if (o) {
          const had = o.operator, added = ops(p.operator).filter(n => !ops(o.operator).includes(n));
          o.operator = p.operator;
          notify(added, o.id, "You have a new order: " + o.id + " (" + o.customer + "). " + ((o.approval || "Approved") === "Approved"
            ? "Open the app and press Begin when you start." : "Wait for the Operations Manager's approval before starting."), by);
          if (ops(had).join() !== ops(o.operator).join()) notify(notIn(involved(o), added), o.id, by + " set the operator on order " + o.id + " (" + o.customer + ") to " + o.operator + ".", by);
          save();
        }
        return { ok: true };
      }
      case "closeOrders": {   // the Operations Manager ends orders that stayed open for hours
        if (me.role !== "manager" && me.role !== "admin") return err("Only the Operations Manager ends orders.");
        const closed = [];
        (p.ids || []).forEach(id => { const o = db.orders.find(x => x.id === id);
          if (!o || o.removed || !["Assigned", "In progress", "Part done"].includes(o.status) || now() - (o.started || o.approvalAt || o.assigned) < 4 * 60 * MIN) return;
          audit(by, "Close order", id, "status", o.status, "Done", p.note || "ended by the manager"); Object.keys(db.live).forEach(k => { if (db.live[k] && db.live[k].orderId === id) delete db.live[k]; });
          Object.assign(o, { status: "Done", check: "Closed", checkBy: by, checkAt: now(), checkNote: p.note || "" }); closed.push(id);
          notify(notIn(involved(o), [me.name]), id, by + " closed order " + id + " (" + o.customer + ") as done.", by); });
        save(); return { ok: true, closed };
      }
      case "handOver": {   // an operator gives his stopped container, or the rest of the order, to another operator
        const o = db.orders.find(x => x.id === p.id); if (!o || !ops(o.operator).includes(me.name)) return err("Not your order.");
        const eq = ops(o.equipment), l = db.users.filter(u => u.role === "operator" && u.active && u.name !== me.name && (!u.kind || eq.includes(u.kind))).map(u => u.name);
        if (!p.to) return { ok: true, operators: l };
        if (!l.includes(p.to)) return err("Pick another operator.");
        const had = o.operator, nos = (p.containers || []).map(c => c.no);
        o.operator = [...new Set([...ops(had).filter(n => p.stay || n !== me.name), p.to])].join(", ");
        o.containers.forEach(c => { if (!c.done && (nos.includes(c.no) || (!p.stay && c.op === me.name))) c.op = ops(o.operator).length > 1 || c.op ? p.to : ""; });
        if (!p.stay && !Object.values(db.live).some(a => a && a.orderId === o.id && a.operator !== me.name)) o.status = o.containers.some(c => c.done) ? "Part done" : "Assigned";
        audit(by, "Change operator", o.id, "operator", had, o.operator, (p.containers || []).map(c => c.no + ": " + c.minutes + " min by " + by).join(", ") + " · " + (p.reason || ""));
        notify([p.to], o.id, by + " handed order " + o.id + " (" + o.customer + ") to you. Open the app and press Begin when you start.", by);
        notify(notIn(involved(o), [p.to]), o.id, by + " handed order " + o.id + " (" + o.customer + ") over to " + p.to + ".", by);
        save(); return { ok: true };
      }
      case "orderComment": {
        const o = db.orders.find(x => x.id === p.id); if (!o) return err("Order not found.");
        audit(by, "Comment", o.id, "comment", o.comment, p.comment);
        o.comment = p.comment || ""; o.commentBy = o.comment ? by + " · " + new Date().toLocaleString("en-GB") : "";
        if (o.comment) notify(involved(o), o.id, by + " commented on order " + o.id + " (" + o.customer + "): " + o.comment, by);
        save(); return { ok: true };
      }
      case "cancelOrder": {
        const o = db.orders.find(x => x.id === p.id); if (!o) return err("Order not found.");
        if (o.status !== "Cancelled") notify(involved(o), o.id, by + " cancelled order " + o.id + " (" + o.customer + ").", by);
        o.status = "Cancelled"; audit(by, "Cancel order", o.id); save(); return { ok: true };
      }
      case "removeOrders": {
        if (me.role !== "admin") return err("Only an admin can remove orders.");
        (p.ids || []).forEach(id => { const o = db.orders.find(x => x.id === id); if (o) { if (!["Done", "Cancelled"].includes(o.status)) notify(involved(o), o.id, by + " removed order " + o.id + " (" + o.customer + "): " + (p.reason || ""), by); o.removed = true; audit(by, "Removed", id, "order", "", "", p.reason); } });
        save(); return { ok: true };
      }

      // Finished work from the clerk's phone: store it, tick containers off, free the machines
      case "submit": {
        const saved = { jobs: [], shifts: [] };
        (p.jobs || []).forEach(j => {
          if (!db.jobs.some(x => x.id === j.id)) db.jobs.push({ ...j, synced: true });
          saved.jobs.push(j.id);
          const o = db.orders.find(x => x.id === j.orderId);
          const before = o ? o.containers.filter(c => c.done).length : 0;
          if (o) { (j.containers || []).forEach(c => { const k = o.containers.find(x => x.no === c.no); if (k) k.done = true; }); }
          const broke = /breakdown/i.test(j.delay || "");
          ops(j.machine).forEach(n => { if (!Object.values(db.live).some(a => a && a.id !== j.id && ops(a.machine).includes(n))) setMachine(n, broke ? "Breakdown" : "Available", broke ? "Reported at finish" : "", j.by || by); });
          if (o) { const was = o.status; restatus(o);
            if (o.status === "Done" && was !== "Done") notify(involved(o), o.id, "Order " + o.id + " for " + o.customer + " is finished. The Operations Manager checks the times.", by);
            else if (o.containers.some(c => !c.done) && o.containers.filter(c => c.done).length > before)
              notify(involved(o), o.id, "Order " + o.id + " for " + o.customer + ": " + o.containers.filter(c => c.done).length + " of " + o.containers.length + " done.", by); }
        });
        (p.shifts || []).forEach(s => { if (!db.shifts.some(x => x.id === s.id)) db.shifts.push(s); saved.shifts.push(s.id); });
        save(); return { ok: true, saved };
      }
      case "live": {
        if (p.active) db.live[p.operator] = { ...p.active, operator: p.operator, updated: now() }; else delete db.live[p.operator];
        db.orders.forEach(restatus); save(); return { ok: true };
      }
      case "report": {
        const inR = t => t >= +p.from && t < +p.to, comments = {};
        db.orders.forEach(o => { if (o.comment) comments[o.id] = o.comment; });
        return { ok: true, jobs: JSON.parse(JSON.stringify(db.jobs.filter(j => inR(j.start)))).map(j => ({ ...j, sup: supOf(j) })), shifts: db.shifts.filter(s => inR(s.loginAt)),
          live: Object.values(db.live).filter(Boolean), comments, targets: allTargets(), countAll: COUNT_ALL,
          drivers: db.users.filter(u => u.active && targetOf(u)).map(u => ({ name: u.name, kind: targetOf(u) })) };
      }
      case "auditLog": return isBoss(me.role) ? { ok: true, rows: db.audit.slice().reverse().map(a => [...a, "Ops"]) } : err("You don't have permission for that.");

      case "importSetup": case "adminEdit": case "clearAll":
        return err("Not available in training mode — use ↺ Reset training in the yellow bar to start over.");
      default: return err("Not available in training mode.");
    }
  }

  window.ZCL_TRAIN = {
    api: async (action, payload) => { const r = api(action, payload || {}); save(); return JSON.parse(JSON.stringify(r)); },
    // Sign-in list, grouped so a trainee can see which names are the operators
    groups: () => [["Operators", "operator"], ["Data clerks", "clerk"], ["Supervisor", "supervisor"], ["Operations Manager", "manager"], ["ICD and CFS officers", "officer"], ["Customs officers", "customs officer"], ["Transport Manager", "transport manager"], ["Admin", "admin"], ["Office TV", "viewer"]]
      .map(([label, role]) => [label, db.users.filter(u => u.active && u.role === role).sort((a, b) => role === "operator" ? a.name.localeCompare(b.name) : 0).map(u => [u.name, u.name + (u.kind ? " · " + u.kind.toLowerCase() : "")])]).filter(g => g[1].length),
    names: () => db.users.filter(u => u.active).map(u => u.name),
    updates(key, since) {   // what the phone's 30-second check gets
      const name = db.devices[key], u = name && find(name);
      if (!u || !u.active) return { ok: false, error: "Turn notifications on again." };
      return { ok: true, items: db.notes.filter(n => n.to === name && n.at > since).slice(-10) };
    },
    people: () => db.users.filter(u => u.active && u.role !== "operator").map(u => ({ name: u.name, role: u.role })),
    reset() {   // wipe practice data and the training copies of sign-ins, timers and saved work
      Object.keys(localStorage).filter(k => k.startsWith("train:")).forEach(k => localStorage.removeItem(k));
      location.reload();
    }
  };
})();
