/* ZCL Finance — demo mode.
 * Loaded only when a signed-in user taps "🧪 Demo". They see it as their own role, department and country;
 * Finance, the CFO and admin can also switch to the sample people below. Everything here lives in the browser:
 * nothing is sent to the real Finance Sheet, and a page reload starts the demo fresh.
 * All companies and people below are made up. */
(function () {
  const DAY = 86400000, now = Date.now(), t0 = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); })();
  const ago = n => t0 - n * DAY, ahead = n => t0 + n * DAY;
  const fyOf = ms => { const d = new Date(ms), y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; return y + "/" + String(y + 1).slice(2); };
  const FY = fyOf(now);
  const DEPTS = ["IT", "HR", "Admin", "Technical", "Procurement", "Operations", "Commercial"];

  // ---- Who you can be in the demo ----
  const PEOPLE = [
    { name: "Grace Mwakyusa", role: "finmanager", department: "", country: "Tanzania" },
    { name: "Peter Banda", role: "finance", department: "", country: "Tanzania" },
    { name: "Joseph Chanda", role: "cfo", department: "", country: "Tanzania" },
    { name: "Neema Massawe", role: "staff", department: "IT", country: "Tanzania" },
    { name: "Baraka Mollel", role: "user", department: "IT", country: "Tanzania" },
    { name: "Selemani Kweka", role: "staff", department: "Operations", country: "Tanzania" },
    { name: "Mary Phiri", role: "staff", department: "Operations", country: "Zambia" },
    { name: "Johannes Shikongo", role: "staff", department: "Operations", country: "Namibia" },
    { name: "Daniel Mushi", role: "staff", department: "Technical", country: "Tanzania" },
    { name: "Ruth Mwale", role: "staff", department: "HR", country: "Tanzania" },
    { name: "Admin Demo", role: "admin", department: "", country: "Tanzania" }
  ];

  // ---- Suppliers (fictional) ----
  let n = 0; const id = p => p + "-DEMO" + String(++n).padStart(3, "0");
  const sup = (dept, name, o) => Object.assign({ ID: id("SUP"), Department: dept, Supplier: name, Currency: "TZS", "Payment terms (days)": 30,
    Created: ago(200), "Created by": "Admin Demo", Blocked: false }, o);
  const S = [
    sup("IT", "Msasani Network Solutions Ltd", { "TIN / Reg no": "123-456-789", "Contact person": "Hassan Juma", Phone: "+255 754 100 200", Email: "sales@msasaninet.example",
      Services: "Network cabling, switches, Wi-Fi", "Contract number": "ZCL/IT/2026/04", "Contract start": ago(160), "Contract end": ahead(205), "Contract value": 85000000,
      "Guarantee type": "Performance guarantee", "Guarantee number": "PG-7781", "Guarantee issuer": "Demo Bank Tanzania", "Guarantee amount": 8500000, "Guarantee expiry": ahead(20) }),
    sup("IT", "Kariakoo Computer Centre", { Services: "Laptops, printers, toner", "Contract value": 40000000, "Contract start": ago(90), "Contract end": ahead(275), "Contract number": "ZCL/IT/2026/07" }),
    sup("IT", "Cloudline Software Africa", { Currency: "USD", Services: "Email & office licences", "Contract value": 18000, "Contract start": ago(330), "Contract end": ahead(12), "Contract number": "ZCL/IT/2025/11" }),
    sup("Operations", "Copperbelt Tyres & Spares", { Country: "Zambia", Currency: "USD", Services: "Reach-stacker tyres, spares", "Contract value": 120000, "Contract start": ago(60), "Contract end": ahead(300), "Contract number": "ZCL/OPS/2026/02" }),
    sup("Operations", "Kurasini Fuel Services", { Services: "Diesel for yard equipment", "Contract value": 600000000, "Contract start": ago(120), "Contract end": ahead(245), "Contract number": "ZCL/OPS/2026/01" }),
    sup("Technical", "Pwani Hydraulics Ltd", { Services: "Hydraulic repairs, forklift servicing", "Contract value": 95000000, "Contract start": ago(45), "Contract end": ahead(320) }),
    sup("HR", "Uhuru Medical Insurance", { Services: "Staff medical cover", "Contract value": 210000000, "Contract start": ago(250), "Contract end": ahead(115) }),
    sup("HR", "Bahari Training Institute", { Services: "Forklift & safety training" }),
    sup("Admin", "Dar Office Clean Services", { Services: "Office cleaning, pest control", "Contract value": 36000000, "Contract start": ago(300), "Contract end": ahead(65) }),
    sup("Admin", "Mlimani Stationers", { Services: "Stationery, printing" }),
    sup("Commercial", "Safari Print & Branding", { Services: "Brochures, banners, branded items", "Contract value": 15000000, "Contract start": ago(30), "Contract end": ahead(335) }),
    sup("Operations", "Lusaka Diesel Depot", { Country: "Zambia", Currency: "ZMW", Services: "Diesel for the Lusaka yard", "Contract value": 2400000, "Contract start": ago(80), "Contract end": ahead(285), "Contract number": "ZCL/ZM/OPS/2026/01" }),
    sup("Operations", "Walvis Bay Port Handling (Pty) Ltd", { Country: "Namibia", Currency: "NAD", Services: "Stevedoring, container handling at Walvis Bay", "Contract value": 1800000, "Contract start": ago(140), "Contract end": ahead(40), "Contract number": "ZCL/NA/OPS/2026/03" }),
    sup("Admin", "Erongo Office Supplies", { Country: "Namibia", Currency: "NAD", Services: "Stationery, office furniture" }),
    sup("Procurement", "Tanzam Logistics Consultants", { Currency: "USD", Services: "Tender evaluation support", Blocked: true, "Blocked reason": "Failed to deliver last two assignments — under review" })
  ];
  const sid = name => S.find(s => s.Supplier === name).ID;

  // Supplier documents (only the info, no real files)
  const FILES = [];
  const doc = (sname, type, exp) => FILES.push({ "File ID": id("FILE"), Kind: "supplier", "Record ID": sid(sname), Department: S.find(s => s.Supplier === sname).Department,
    Name: type.replace(/ /g, "_") + ".pdf", Type: "application/pdf", "Size (KB)": 240, Uploaded: ago(100), "Uploaded by": "Admin Demo", "Doc type": type, "Doc number": "DOC-" + (FILES.length + 101), Expiry: exp });
  ["Msasani Network Solutions Ltd", "Kurasini Fuel Services", "Copperbelt Tyres & Spares", "Uhuru Medical Insurance"].forEach(s => {
    doc(s, "TIN certificate", ""); doc(s, "Business licence", ahead(180)); doc(s, "Tax clearance", ahead(90));
  });
  doc("Kariakoo Computer Centre", "TIN certificate", ""); doc("Kariakoo Computer Centre", "Tax clearance", ago(10));   // expired, no licence
  doc("Pwani Hydraulics Ltd", "TIN certificate", ""); doc("Pwani Hydraulics Ltd", "Business licence", ahead(18)); doc("Pwani Hydraulics Ltd", "Tax clearance", ahead(150));

  // ---- Invoices ----
  const inv = (dept, sname, no, amount, status, o) => {
    const s = S.find(x => x.Supplier === sname);
    const created = o && o.created != null ? o.created : 20, country = s.Country || "Tanzania";
    return Object.assign({ ID: id("INV"), Department: dept, Country: country, "Supplier ID": s.ID, Supplier: sname, "Invoice number": no, "Invoice date": ago(created + 2),
      "Due date": ago(created + 2) + 30 * DAY, Currency: s.Currency, Amount: amount, Description: "", Status: status, "Finance note": "",
      Created: ago(created), "Created by": (PEOPLE.find(p => p.role === "staff" && p.department === dept && p.country === country) || { name: "Admin Demo" }).name }, o && o.extra);
  };
  const I = [
    inv("IT", "Msasani Network Solutions Ltd", "MNS-2041", 12400000, "Paid", { created: 75, extra: { Description: "Warehouse Wi-Fi phase 1", "Approved by": "Grace Mwakyusa", Approved: ago(70), "Paid date": ago(60), "Payment ref": "TT-55012" } }),
    inv("IT", "Msasani Network Solutions Ltd", "MNS-2077", 18750000, "Approved", { created: 12, extra: { Description: "Warehouse Wi-Fi phase 2", "Approved by": "Grace Mwakyusa", Approved: ago(3) } }),
    inv("IT", "Kariakoo Computer Centre", "KCC/0931", 7850000, "Submitted", { created: 4, extra: { Description: "5 laptops for Operations clerks" } }),
    inv("IT", "Kariakoo Computer Centre", "KCC/0931", 7850000, "Awaiting head", { created: 1, extra: { Description: "5 laptops (sent again by supplier)", "Created by": "Baraka Mollel" } }),
    inv("IT", "Cloudline Software Africa", "CSA-INV-559", 4200, "Under review", { created: 6, extra: { Description: "Annual email licences" } }),
    inv("Operations", "Kurasini Fuel Services", "KFS-11820", 48600000, "Paid", { created: 40, extra: { Description: "Diesel — October", "Approved by": "Grace Mwakyusa", Approved: ago(36), "Paid date": ago(30), "Payment ref": "TT-55188" } }),
    inv("Operations", "Kurasini Fuel Services", "KFS-12011", 52300000, "Approved", { created: 9, extra: { Description: "Diesel — November", "Approved by": "Grace Mwakyusa", Approved: ago(2) } }),
    inv("Operations", "Copperbelt Tyres & Spares", "CTS-0388", 23800, "Submitted", { created: 3, extra: { Description: "8 reach-stacker tyres" } }),
    inv("Operations", "Copperbelt Tyres & Spares", "CTS-0341", 9100, "Approved", { created: 50, extra: { Description: "Brake pads & filters", "Approved by": "Grace Mwakyusa", Approved: ago(44) } }),   // overdue
    inv("Technical", "Pwani Hydraulics Ltd", "PH-7720", 14300000, "Query raised", { created: 8, extra: { Description: "Forklift FL-03 hydraulic overhaul", "Finance note": "Job card not attached — please add the signed job card." } }),
    inv("Technical", "Pwani Hydraulics Ltd", "PH-7698", 6200000, "Paid", { created: 35, extra: { Description: "Quarterly servicing", "Approved by": "Grace Mwakyusa", Approved: ago(30), "Paid date": ago(24), "Payment ref": "TT-55230" } }),
    inv("HR", "Uhuru Medical Insurance", "UMI-Q4-2026", 52500000, "Submitted", { created: 2, extra: { Description: "Staff medical cover Q4" } }),
    inv("HR", "Bahari Training Institute", "BTI-118", 3600000, "Rejected", { created: 15, extra: { Description: "Safety training (not delivered)", "Finance note": "Training was cancelled — supplier to issue a credit note." } }),
    inv("Admin", "Dar Office Clean Services", "DOC-2211", 3000000, "Paid", { created: 28, extra: { Description: "Cleaning — October", "Approved by": "Grace Mwakyusa", Approved: ago(25), "Paid date": ago(20), "Payment ref": "TT-55201" } }),
    inv("Admin", "Dar Office Clean Services", "DOC-2240", 3000000, "Submitted", { created: 5, extra: { Description: "Cleaning — November" } }),
    inv("Commercial", "Safari Print & Branding", "SPB-045", 4750000, "Under review", { created: 7, extra: { Description: "Customer brochures & banners" } }),
    inv("Operations", "Lusaka Diesel Depot", "LDD-5521", 412000, "Submitted", { created: 2, extra: { Description: "Diesel — November (Lusaka yard)" } }),
    inv("Operations", "Lusaka Diesel Depot", "LDD-5490", 389500, "Paid", { created: 33, extra: { Description: "Diesel — October (Lusaka yard)", "Approved by": "Grace Mwakyusa", Approved: ago(30), "Paid date": ago(26), "Payment ref": "ZM-TT-0412" } }),
    inv("Operations", "Walvis Bay Port Handling (Pty) Ltd", "WBPH-1102", 184000, "Submitted", { created: 3, extra: { Description: "Handling — 46 TEU, November" } }),
    inv("Operations", "Walvis Bay Port Handling (Pty) Ltd", "WBPH-1087", 151500, "Approved", { created: 38, extra: { Description: "Handling — 38 TEU, October", "Approved by": "Grace Mwakyusa", Approved: ago(34) } }),   // overdue
    inv("Admin", "Erongo Office Supplies", "EOS-077", 6400, "Under review", { created: 5, extra: { Description: "Office chairs for the Walvis Bay office" } })
  ];
  const iid = no => I.find(x => x["Invoice number"] === no).ID;

  // ---- Budgets ----
  const BUD = { IT: 450000000, HR: 320000000, Admin: 150000000, Technical: 380000000, Procurement: 60000000, Operations: 1500000000, Commercial: 120000000 };
  const B = DEPTS.map(d => ({ Department: d, Country: "Tanzania", "Financial year": FY, Currency: "TZS", Amount: BUD[d], Updated: ago(150), "Updated by": "Grace Mwakyusa" }));
  B.push({ Department: "Operations", Country: "Zambia", "Financial year": FY, Currency: "ZMW", Amount: 9500000, Updated: ago(150), "Updated by": "Grace Mwakyusa" },
    { Department: "Operations", Country: "Namibia", "Financial year": FY, Currency: "NAD", Amount: 4200000, Updated: ago(150), "Updated by": "Grace Mwakyusa" },
    { Department: "Admin", Country: "Namibia", "Financial year": FY, Currency: "NAD", Amount: 600000, Updated: ago(150), "Updated by": "Grace Mwakyusa" });

  // ---- Procurement plan ----
  const pl = (dept, item, cat, qty, cost, q, method, status) => ({ ID: id("APP"), Department: dept, "Financial year": FY, Item: item, Category: cat, Quantity: qty,
    Currency: "TZS", "Estimated cost": cost, Quarter: q, Method: method, Status: status, "Approved by": status === "Approved" ? "Grace Mwakyusa" : "",
    Approved: status === "Approved" ? ago(140) : "", Created: ago(160), "Created by": "Neema Massawe" });
  const P = [
    pl("IT", "Laptops for yard clerks", "Goods", 12, 30000000, "Q2 (Oct–Dec)", "Quotations (3 quotes)", "Approved"),
    pl("IT", "Warehouse Wi-Fi upgrade", "Works", 1, 60000000, "Q2 (Oct–Dec)", "Tender", "Approved"),
    pl("IT", "CCTV for Gate 2", "Works", 1, 45000000, "Q3 (Jan–Mar)", "Tender", "Draft"),
    Object.assign(pl("Operations", "Reach-stacker tyres", "Goods", 16, 140000000, "Q2 (Oct–Dec)", "Framework / catalogue", "Approved"), { Country: "Zambia" }),
    pl("Technical", "Forklift overhauls", "Services", 4, 60000000, "Q2 (Oct–Dec)", "Quotations (3 quotes)", "Approved")
  ];
  P.forEach(l => { if (["Laptops for yard clerks", "CCTV for Gate 2", "Warehouse Wi-Fi upgrade"].includes(l.Item)) l["Created by"] = "Neema Massawe"; else l["Created by"] = l.Department === "Operations" ? "Mary Phiri" : "Daniel Mushi"; });
  const pid = item => P.find(l => l.Item === item).ID;

  // ---- Requisitions ----
  const rq = (dept, title, amt, status, o) => Object.assign({ ID: id("REQ"), Department: dept, Title: title, Details: "", Supplier: "", Currency: "TZS",
    "Estimated amount": amt, "Needed by": ahead(21), Status: status, "Finance note": "", Created: ago(10),
    "Created by": (PEOPLE.find(p => p.role === "staff" && p.department === dept) || { name: "Admin Demo" }).name }, o);
  const R = [
    rq("IT", "CCTV cameras for Gate 2", 45000000, "Approved", { "Plan item": pid("CCTV for Gate 2"), "Decided by": "Grace Mwakyusa", Decided: ago(20), Created: ago(25), Details: "8 cameras + NVR, Gate 2 and the empty-container stack" }),
    rq("IT", "7 laptops for yard clerks", 17500000, "Submitted", { "Plan item": pid("Laptops for yard clerks"), Created: ago(3), Details: "Core i5, 16 GB, 3-year warranty" }),
    rq("IT", "Replacement UPS for server room", 6800000, "Awaiting head", { Created: ago(1), "Created by": "Baraka Mollel", Details: "Current UPS fails self-test" }),
    rq("IT", "USB headsets for the call desk", 1200000, "Returned", { Created: ago(6), "Created by": "Baraka Mollel", "Finance note": "Head of department: get 3 quotes first" }),
    rq("Operations", "Hire of 2 extra reach-stackers (peak season)", 1350000, "Submitted", { Country: "Namibia", Currency: "NAD", Created: ago(2), "Created by": "Johannes Shikongo", Details: "Dec–Jan peak, Walvis Bay corridor volumes" }),
    rq("Operations", "8 reach-stacker tyres", 61000000, "Ordered", { Country: "Zambia", "Plan item": pid("Reach-stacker tyres"), Supplier: "Copperbelt Tyres & Spares", "Decided by": "Grace Mwakyusa", Decided: ago(14), Created: ago(18), "Created by": "Mary Phiri" }),
    rq("Technical", "Forklift FL-03 hydraulic overhaul", 15000000, "Approved", { "Plan item": pid("Forklift overhauls"), "Decided by": "Grace Mwakyusa", Decided: ago(12), Created: ago(15), "Created by": "Daniel Mushi" }),
    rq("HR", "Forklift operator refresher training", 8400000, "Rejected", { Created: ago(9), "Created by": "Ruth Mwale", "Finance note": "Not budgeted this quarter — plan it for Q3.", "Decided by": "Grace Mwakyusa", Decided: ago(7) }),
    rq("Commercial", "Exhibition stand — Zambia trade fair", 22000000, "Submitted", { Country: "Zambia", Created: ago(4), "Created by": "Admin Demo", Details: "3x3 m stand, branding and travel" })
  ];
  const rid = t => R.find(r => r.Title === t).ID;

  // ---- Quotations on the laptops requisition ----
  const Q = [
    { ID: id("QUO"), "Requisition ID": rid("7 laptops for yard clerks"), Department: "IT", Supplier: "Kariakoo Computer Centre", "Supplier ID": sid("Kariakoo Computer Centre"), Currency: "TZS", Amount: 16450000, "Valid until": ahead(25), Notes: "Includes delivery", Selected: false, Created: ago(3), "Created by": "Neema Massawe" },
    { ID: id("QUO"), "Requisition ID": rid("7 laptops for yard clerks"), Department: "IT", Supplier: "City Tech Traders", "Supplier ID": "", Currency: "TZS", Amount: 17900000, "Valid until": ahead(20), Notes: "", Selected: false, Created: ago(3), "Created by": "Neema Massawe" },
    { ID: id("QUO"), "Requisition ID": rid("7 laptops for yard clerks"), Department: "IT", Supplier: "Mzizima Digital Ltd", "Supplier ID": "", Currency: "TZS", Amount: 18300000, "Valid until": ahead(15), Notes: "2-year warranty only", Selected: false, Created: ago(2), "Created by": "Neema Massawe" }
  ];

  // ---- Contract milestones ----
  const M = [
    { ID: id("MS"), "Supplier ID": sid("Msasani Network Solutions Ltd"), Department: "IT", Title: "Phase 1 — main warehouse", "Due date": ago(80), Currency: "TZS", Amount: 12400000, Status: "Accepted", Delivered: ago(78), "Delivered by": "Neema Massawe", Accepted: ago(76), "Accepted by": "Neema Massawe", Created: ago(160), "Created by": "Neema Massawe" },
    { ID: id("MS"), "Supplier ID": sid("Msasani Network Solutions Ltd"), Department: "IT", Title: "Phase 2 — yard & gate", "Due date": ago(15), Currency: "TZS", Amount: 18750000, Status: "Delivered", Delivered: ago(13), "Delivered by": "Neema Massawe", Created: ago(160), "Created by": "Neema Massawe" },
    { ID: id("MS"), "Supplier ID": sid("Msasani Network Solutions Ltd"), Department: "IT", Title: "Phase 3 — offices & handover", "Due date": ago(4), Currency: "TZS", Amount: 20000000, Status: "Pending", Created: ago(160), "Created by": "Neema Massawe" }
  ];
  I.find(x => x["Invoice number"] === "MNS-2041")["Milestone ID"] = M[0].ID;
  I.find(x => x["Invoice number"] === "MNS-2077")["Milestone ID"] = M[1].ID;

  // ---- E-catalogue & ratings ----
  const CAT = [
    { ID: id("CAT"), Item: "A4 paper (box of 5 reams)", Category: "Stationery", Unit: "box", Supplier: "Mlimani Stationers", "Supplier ID": sid("Mlimani Stationers"), Currency: "TZS", Price: 62000, "Valid until": ahead(200), Active: true },
    { ID: id("CAT"), Item: "Toner HP 26A", Category: "IT consumables", Unit: "piece", Supplier: "Kariakoo Computer Centre", "Supplier ID": sid("Kariakoo Computer Centre"), Currency: "TZS", Price: 185000, "Valid until": ahead(150), Active: true },
    { ID: id("CAT"), Item: "Reach-stacker tyre 18.00-25", Category: "Spares", Unit: "piece", Supplier: "Copperbelt Tyres & Spares", "Supplier ID": sid("Copperbelt Tyres & Spares"), Currency: "USD", Price: 2950, "Valid until": ahead(240), Active: true },
    { ID: id("CAT"), Item: "Safety boots (pair)", Category: "PPE", Unit: "pair", Supplier: "Mlimani Stationers", "Supplier ID": sid("Mlimani Stationers"), Currency: "TZS", Price: 75000, "Valid until": ago(5), Active: true },
    { ID: id("CAT"), Item: "Hi-vis vest", Category: "PPE", Unit: "piece", Supplier: "Mlimani Stationers", "Supplier ID": sid("Mlimani Stationers"), Currency: "TZS", Price: 15000, "Valid until": ahead(200), Active: true }
  ];
  const RAT = [
    { ID: id("RAT"), "Supplier ID": sid("Msasani Network Solutions Ltd"), Department: "IT", Stars: 4, "On time": true, Comment: "Good work, tidy cabling", Ref: "MNS-2041", Created: ago(60), "Created by": "Neema Massawe" },
    { ID: id("RAT"), "Supplier ID": sid("Kurasini Fuel Services"), Department: "Operations", Stars: 5, "On time": true, Comment: "Always delivers on the agreed day", Ref: "KFS-11820", Created: ago(30), "Created by": "Selemani Kweka" },
    { ID: id("RAT"), "Supplier ID": sid("Pwani Hydraulics Ltd"), Department: "Technical", Stars: 3, "On time": false, Comment: "Job finished 4 days late", Ref: "PH-7698", Created: ago(24), "Created by": "Daniel Mushi" },
    { ID: id("RAT"), "Supplier ID": sid("Tanzam Logistics Consultants"), Department: "Procurement", Stars: 1, "On time": false, Comment: "Report never delivered", Ref: "", Created: ago(70), "Created by": "Admin Demo" }
  ];

  // ---- Tenders: one in evaluation (bids opened), one still open (sealed) ----
  const T1 = { ID: id("TND"), "Requisition ID": rid("CCTV cameras for Gate 2"), Department: "IT", Title: "Supply & installation of CCTV — Gate 2", Description: "8 IP cameras, NVR with 30 days storage, installation and training.",
    Currency: "TZS", Closing: ago(2) + 10 * 3600000, Status: "Evaluation", Committee: "Neema Massawe, Peter Banda, Grace Mwakyusa", "Pass mark": 70, Opened: ago(2) + 10 * 3600000, Created: ago(16), "Created by": "Peter Banda", bidCount: 3 };
  const T2 = { ID: id("TND"), "Requisition ID": rid("Forklift FL-03 hydraulic overhaul"), Department: "Technical", Title: "Hydraulic overhaul — forklift FL-03", Description: "Strip, repair and test the hydraulic system; 6-month warranty.",
    Currency: "TZS", Closing: ahead(5) + 10 * 3600000, Status: "Open", Committee: "Daniel Mushi, Peter Banda", "Pass mark": 70, Created: ago(6), "Created by": "Peter Banda", bidCount: 2 };
  const inviteOf = (t, s, email) => ({ Token: "demo-" + Math.random().toString(36).slice(2, 10), "Tender ID": t.ID, Department: t.Department, Supplier: s, "Supplier ID": "", Email: email, Active: true, Created: t.Created, "Created by": "Peter Banda", "Last seen": ago(3) });
  const INV_T = [inviteOf(T1, "Msasani Network Solutions Ltd", "tenders@msasaninet.example"), inviteOf(T1, "SecureVision East Africa", "bids@securevision.example"),
    inviteOf(T1, "Gate & Guard Systems", "info@gateguard.example"), inviteOf(T2, "Pwani Hydraulics Ltd", "jobs@pwanihyd.example"), inviteOf(T2, "Mbezi Heavy Equipment", "sales@mbeziheavy.example")];
  const BIDS = [
    { ID: id("BID"), "Tender ID": T1.ID, Supplier: "Msasani Network Solutions Ltd", Currency: "TZS", Amount: 43800000, "Delivery (days)": 21, "Valid (days)": 90, Notes: "Includes 1-year maintenance", Submitted: ago(4) },
    { ID: id("BID"), "Tender ID": T1.ID, Supplier: "SecureVision East Africa", Currency: "TZS", Amount: 39950000, "Delivery (days)": 30, "Valid (days)": 90, Notes: "", Submitted: ago(3) },
    { ID: id("BID"), "Tender ID": T1.ID, Supplier: "Gate & Guard Systems", Currency: "TZS", Amount: 47200000, "Delivery (days)": 14, "Valid (days)": 60, Notes: "Premium cameras", Submitted: ago(3) },
    { ID: id("BID"), "Tender ID": T2.ID, Supplier: "Pwani Hydraulics Ltd", Currency: "TZS", Amount: 14100000, "Delivery (days)": 10, "Valid (days)": 60, Notes: "", Submitted: ago(1), sealed: true },
    { ID: id("BID"), "Tender ID": T2.ID, Supplier: "Mbezi Heavy Equipment", Currency: "TZS", Amount: 15600000, "Delivery (days)": 7, "Valid (days)": 90, Notes: "", Submitted: ago(1), sealed: true }
  ];
  BIDS.forEach(b => { const inv = INV_T.find(i => i["Tender ID"] === b["Tender ID"] && i.Supplier === b.Supplier); if (inv) b.Token = inv.Token; });
  const SCORES = [
    { "Bid ID": BIDS[0].ID, "Tender ID": T1.ID, Evaluator: "Neema Massawe", Score: 82, Comment: "Strong local support", When: ago(1) },
    { "Bid ID": BIDS[1].ID, "Tender ID": T1.ID, Evaluator: "Neema Massawe", Score: 76, Comment: "Cheapest; longer delivery", When: ago(1) },
    { "Bid ID": BIDS[2].ID, "Tender ID": T1.ID, Evaluator: "Neema Massawe", Score: 64, Comment: "Over budget", When: ago(1) },
    { "Bid ID": BIDS[0].ID, "Tender ID": T1.ID, Evaluator: "Peter Banda", Score: 78, Comment: "", When: ago(1) },
    { "Bid ID": BIDS[1].ID, "Tender ID": T1.ID, Evaluator: "Peter Banda", Score: 80, Comment: "Good value", When: ago(1) }
  ];
  const CLAR = [
    { ID: id("CLR"), "Tender ID": T1.ID, Question: "Should the NVR be rack-mounted?", Asked: ago(10), Answer: "Yes — there is space in the server-room rack.", Answered: ago(9), "Answered by": "Peter Banda" },
    { ID: id("CLR"), "Tender ID": T2.ID, Question: "Can we inspect the forklift before bidding?", Asked: ago(2), Answer: "", Answered: "", "Answered by": "" }
  ];
  const COMPL = [{ ID: id("CMP"), "Tender ID": T1.ID, Department: "IT", Supplier: "Gate & Guard Systems", Subject: "Closing time", Details: "Our courier arrived at 10:05 — we ask that late hard copies be accepted.",
    Status: "Open", Response: "", Created: ago(1) }];

  // ---- Audit log ----
  const AUD = [];
  const log = (when, by, action, record, details) => AUD.push({ when, by, action, record, details });
  log(ago(70) + 9e6, "Grace Mwakyusa", "Status", "Invoice " + iid("MNS-2041"), "Submitted → Approved");
  log(ago(60) + 9e6, "Peter Banda", "Status", "Invoice " + iid("MNS-2041"), "Approved → Paid · ref TT-55012");
  log(ago(36) + 9e6, "Grace Mwakyusa", "Status", "Invoice " + iid("KFS-11820"), "Submitted → Approved");
  log(ago(20) + 9e6, "Grace Mwakyusa", "Status", "Requisition " + rid("CCTV cameras for Gate 2"), "Submitted → Approved");
  log(ago(16) + 9e6, "Peter Banda", "Create tender", "Tender " + T1.ID + " (" + T1.Title + ")", "Closing " + new Date(T1.Closing).toLocaleString("en-GB"));
  log(ago(15) + 9e6, "Admin Demo", "Block supplier", "Supplier Tanzam Logistics Consultants", "Failed to deliver last two assignments — under review");
  log(ago(8) + 9e6, "Peter Banda", "Status", "Invoice " + iid("PH-7720"), "Submitted → Query raised · Job card not attached");
  log(ago(7) + 9e6, "Grace Mwakyusa", "Status", "Requisition " + rid("Forklift operator refresher training"), "Submitted → Rejected · Not budgeted this quarter");
  log(ago(6) + 9e6, "Neema Massawe", "Return to user", "Requisition " + rid("USB headsets for the call desk"), "IT · get 3 quotes first");
  log(ago(3) + 9e6, "Grace Mwakyusa", "Status", "Invoice " + iid("MNS-2077"), "Submitted → Approved");
  log(ago(2) + 10 * 3600000, "System", "Open bids", "Tender " + T1.ID + " (" + T1.Title + ")", "3 bid(s) opened at closing time");
  log(ago(1) + 9e6, "Admin Demo", "Add account", "User Baraka Mollel", "user · IT");
  AUD.sort((a, b) => b.when - a.when);

  // Countries: anything not set above is Tanzania; files, milestones, ratings follow the supplier; quotes and tenders the requisition
  const byId = (l, x) => l.find(r => r.ID === x) || {};
  [S, I, R, B, P].forEach(l => l.forEach(x => { x.Country = x.Country || "Tanzania"; }));
  FILES.forEach(f => f.Country = byId(S, f["Record ID"]).Country || "Tanzania");
  M.forEach(m => m.Country = byId(S, m["Supplier ID"]).Country || "Tanzania");
  RAT.forEach(r => r.Country = byId(S, r["Supplier ID"]).Country || "Tanzania");
  Q.forEach(q => q.Country = byId(R, q["Requisition ID"]).Country || "Tanzania");
  [T1, T2].forEach(t => t.Country = byId(R, t["Requisition ID"]).Country || "Tanzania");
  INV_T.forEach(x => x.Country = byId([T1, T2], x["Tender ID"]).Country);
  BIDS.forEach(x => x.Country = byId([T1, T2], x["Tender ID"]).Country);
  COMPL.forEach(x => x.Country = byId([T1, T2], x["Tender ID"]).Country);

  const DB = { suppliers: S, invoices: I, requisitions: R, files: FILES, budgets: B, quotes: Q, plan: P, milestones: M, catalogue: CAT, ratings: RAT,
    complaints: COMPL, tenders: [T1, T2], bids: BIDS, invites: INV_T, scores: SCORES, clarifications: CLAR };

  // ---- The pretend server ----
  const seesAll = p => ["finance", "finmanager", "cfo", "admin"].includes(p.role);
  const canDept = (p, d) => seesAll(p) || p.department === d;
  const COUNTRIES = ["Tanzania", "Zambia", "Namibia"], CUR = { Tanzania: "TZS", Zambia: "ZMW", Namibia: "NAD" };
  const cOf = r => (r && r.Country) || "Tanzania";
  // Sample people see only their own country. A real user trying the demo as themselves sees their department's
  // sample records shown in their own country, so the demo isn't empty for them.
  const inCountry = (p, r) => seesAll(p) || p.self || cOf(r) === p.country;
  let ME = null;
  const stamp = () => Date.now();
  const find = (kind, rid_) => ({ invoice: DB.invoices, requisition: DB.requisitions }[kind] || []).find(x => x.ID === rid_);
  const audit = (action, record, details) => AUD.unshift({ when: Date.now(), by: ME.name, action, record, details: details || "" });
  const WRITE_TOAST = "Demo — changes stay on this screen only and are not saved.";

  window.ZCL_DEMO = {
    people: PEOPLE,
    // Sign in as a sample person, or as the real user (added as "self" with their own role, department and country)
    signInAs(p) {
      ME = PEOPLE.find(x => x.name === p.name);
      if (!ME) { ME = { name: p.name, role: p.role, department: p.department || "", country: COUNTRIES.includes(p.country) ? p.country : "Tanzania", self: true }; PEOPLE.push(ME); }
      return ME;
    },
    async api(action, d) {
      if (!ME) return { ok: false, error: "Pick who you want to be." };
      const vis = r => r.Removed !== true && canDept(ME, r.Department) && inCountry(ME, r);
      const own = l => ME.self && !seesAll(ME) ? l.map(x => Object.assign({}, x, { Country: ME.country })) : l;
      if (ME.role === "cfo" && !["login", "changePin", "data", "file", "auditLog", "saveBudget"].includes(action)) return { ok: false, error: "The CFO account is view-only." };
      switch (action) {
        case "login": return { ok: true, role: ME.role, department: ME.department, country: ME.country, mustChange: false };
        case "data": {
          const tIds = DB.tenders.filter(vis).map(t => t.ID);
          return { ok: true, me: { name: ME.name, role: ME.role, department: ME.department, country: ME.country },
            countries: seesAll(ME) ? COUNTRIES : [ME.country], countryCurrency: CUR,
            departments: seesAll(ME) ? DEPTS : DEPTS.filter(x => x === ME.department),
            invStatuses: ["Awaiting head", "Submitted", "Under review", "Query raised", "Approved", "Paid", "Rejected"],
            reqStatuses: ["Awaiting head", "Returned", "Submitted", "Approved", "Rejected", "Ordered", "Closed"],
            currencies: ["TZS", "USD", "ZMW", "NAD", "EUR"], fy: FY, methods: ["Quotations (3 quotes)", "Tender", "Single source", "Framework / catalogue"],
            docTypes: ["TIN certificate", "Business licence", "Tax clearance", "VAT certificate", "Certificate of incorporation", "Other"],
            suppliers: own(DB.suppliers.filter(vis)), invoices: own(DB.invoices.filter(vis)), requisitions: own(DB.requisitions.filter(vis)), files: own(DB.files.filter(vis)),
            budgets: own(DB.budgets.filter(b => canDept(ME, b.Department) && inCountry(ME, b))), quotes: own(DB.quotes.filter(vis)), plan: own(DB.plan.filter(vis)), milestones: own(DB.milestones.filter(vis)),
            catalogue: DB.catalogue, ratings: own(DB.ratings.filter(r => inCountry(ME, r))), complaints: own(DB.complaints.filter(c => canDept(ME, c.Department) && inCountry(ME, c))),
            tenders: own(DB.tenders.filter(vis)), bids: DB.bids.filter(b => tIds.includes(b["Tender ID"])), invites: DB.invites.filter(i => tIds.includes(i["Tender ID"])),
            scores: DB.scores.filter(s => tIds.includes(s["Tender ID"])), clarifications: DB.clarifications.filter(c => tIds.includes(c["Tender ID"])),
            canTender: ["finance", "finmanager", "admin"].includes(ME.role) || (ME.role === "staff" && ME.department === "Procurement"),
            people: PEOPLE.map(p => ({ name: p.name, role: p.role, department: p.department, country: p.country })) };
        }
        case "auditLog": return ["finmanager", "admin", "cfo"].includes(ME.role) ? { ok: true, rows: AUD.slice() } : { ok: false, error: "You don't have permission for that." };
        case "listUsers": return { ok: true, users: PEOPLE.map(p => ({ name: p.name, role: p.role, department: p.department, country: p.country, active: true, email: p.name.split(" ")[0].toLowerCase() + "@zcl-demo.example" })) };
        case "setStatus": {
          const r = find(d.kind, d.id); if (!r) return { ok: false, error: "Not found." };
          if (["Approved", "Rejected"].includes(d.status) && !["finmanager", "admin"].includes(ME.role)) return { ok: false, error: "Only the Finance Manager can approve or reject." };
          if (["Query raised", "Rejected"].includes(d.status) && String(d.note || "").trim().length < 3) return { ok: false, error: "Add a note saying why." };
          const old = r.Status; r.Status = d.status; if (d.note) r["Finance note"] = d.note; r.Updated = stamp(); r["Updated by"] = ME.name;
          if (d.status === "Approved") { r["Approved by"] = r["Decided by"] = ME.name; r.Approved = r.Decided = stamp(); }
          if (d.status === "Paid") { r["Paid date"] = d.extra && d.extra.paidDate ? new Date(d.extra.paidDate).getTime() : stamp(); r["Payment ref"] = (d.extra && d.extra.paymentRef) || ""; }
          audit("Status", (d.kind === "invoice" ? "Invoice " : "Requisition ") + r.ID, old + " → " + d.status + (d.note ? " · " + d.note : ""));
          return { ok: true };
        }
        case "endorse": {
          const r = find(d.kind, d.id); if (!r) return { ok: false, error: "Not found." };
          if (!d.ok && String(d.note || "").trim().length < 3) return { ok: false, error: "Say why it's being returned." };
          r.Status = d.ok ? "Submitted" : (d.kind === "invoice" ? "Query raised" : "Returned"); if (!d.ok) r["Finance note"] = "Head of department: " + d.note;
          audit(d.ok ? "Endorse" : "Return to user", (d.kind === "invoice" ? "Invoice " : "Requisition ") + r.ID, r.Department + (d.note ? " · " + d.note : ""));
          return { ok: true };
        }
        case "saveInvoice": case "saveRequisition": case "saveSupplier": {
          const list = { saveInvoice: DB.invoices, saveRequisition: DB.requisitions, saveSupplier: DB.suppliers }[action];
          const x = Object.assign({}, d.item || {}), prev = x.id && list.find(r => r.ID === x.id);
          Object.keys(x).forEach(k => { if (/^\d{4}-\d{2}-\d{2}$/.test(String(x[k]))) x[k] = new Date(x[k] + "T00:00:00").getTime(); });
          if (prev) { Object.assign(prev, x, { ID: prev.ID, Updated: stamp(), "Updated by": ME.name });
            if (action !== "saveSupplier" && ["Query raised", "Returned"].includes(prev.Status)) prev.Status = ME.role === "user" ? "Awaiting head" : "Submitted"; }
          else {
            const o = Object.assign({}, x, { ID: id(action === "saveInvoice" ? "INV" : action === "saveRequisition" ? "REQ" : "SUP"), Department: x.Department || x.department || ME.department || DEPTS[0],
              Country: seesAll(ME) && COUNTRIES.includes(x.Country) ? x.Country : ME.country,
              Created: stamp(), "Created by": ME.name });
            if (action !== "saveSupplier") o.Status = ME.role === "user" ? "Awaiting head" : "Submitted";
            if (action === "saveInvoice") { const s = DB.suppliers.find(s => s.ID === x["Supplier ID"]); if (s) o.Supplier = s.Supplier; o.Amount = Number(String(x.Amount || 0).replace(/[, ]/g, "")); }
            if (action === "saveRequisition") o["Estimated amount"] = Number(String(x["Estimated amount"] || 0).replace(/[, ]/g, ""));
            list.unshift(o);
          }
          audit(prev ? "Edit" : "Add", action.replace("save", "") + " " + (prev ? prev.ID : list[0].ID), "demo");
          return { ok: true, id: prev ? prev.ID : list[0].ID };
        }
        case "file": return { ok: false, error: "Demo documents are placeholders — there's no real file to open." };
        default:
          window.toast && toast(WRITE_TOAST);
          return { ok: true, id: "DEMO" };
      }
    }
  };
})();
