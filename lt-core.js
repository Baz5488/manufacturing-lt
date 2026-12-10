/*
 * Manufacturing LT core: master data defaults, input contract and the
 * lead-time formula, with no DOM access. Shared by the calculator UI and
 * any upstream tool (e.g. a BOM analyzer / harness topology model).
 *
 * Browser: <script src="lt-core.js"></script> → window.LTCore
 * Node:    const LTCore = require("./lt-core.js")
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LTCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  const INPUT_SCHEMA = "manufacturing-lt/input@1";

  const DEFAULT_MASTER = {
    cct: [
      {label:"1–50",min:1,max:50,baseWeeks:4,baseDays:28,drawingDays:3},
      {label:"51–100",min:51,max:100,baseWeeks:6,baseDays:42,drawingDays:5},
      {label:"101–300",min:101,max:300,baseWeeks:8,baseDays:56,drawingDays:7},
      {label:"301–500",min:301,max:500,baseWeeks:10,baseDays:70,drawingDays:10},
      {label:"501–1000",min:501,max:1000,baseWeeks:12,baseDays:84,drawingDays:15},
      {label:">1000",min:1001,max:null,baseWeeks:null,baseDays:null,drawingDays:20}
    ],
    customers: [
      ["HITACHI",2],["KOBELCO",1],["SUMITOMO",2],["YAMATO",3],["CATERPILLAR",1],["TAKEUCHI",2],
      ["KOMATSU",4],["MITSUBISHI THERMAL",3],["SAKAI",2],["TOHATSU",2],["GAC",2],["KYOEISHA",2],
      ["KATO",3],["YAMABIKO",3],["Mitsubishi Logi",2],["GIKEN",3],["HSC",3],["KUBOTA",3]
    ],
    difficulty: [
      {level:1,name:"Easy",buffer:0},{level:2,name:"Medium",buffer:2},{level:3,name:"Hard",buffer:5},
      {level:4,name:"Very Hard",buffer:7},{level:5,name:"Extremely Hard",buffer:null}
    ],
    specials: [["Marker",4],["Ethernet",3],["Braiding",1],["Solder",2],["Rocket",-14],["3D",5]],
    branchLevels: [
      {label:"0–10",min:0,max:10,level:1},
      {label:"11–30",min:11,max:30,level:2},
      {label:"31–60",min:31,max:60,level:3},
      {label:">60",min:61,max:null,level:4}
    ],
    quantityFactors: [
      {label:"1 pc",min:1,max:1,factor:1.00},
      {label:"2–10 pcs",min:2,max:10,factor:1.10},
      {label:"11–50 pcs",min:11,max:50,factor:1.20},
      {label:"51–100 pcs",min:51,max:100,factor:1.30},
      {label:">100 pcs",min:101,max:null,factor:1.50}
    ],
    // Rocket = customer's must-achieve ETD, counted back. productionDays: shortest production for a rushed order
    // (cutting to finished goods, before special treatments), used for the Rocket minimum LT.
    rocket: { productionDays: 7 },
    // Repeat order (drawing already broken down): fixed lead time start -> ETD, whatever the CCT, qty or difficulty.
    repeatLeadDays: 28
  };

  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  // Fill sections that older saved/exported master data may be missing.
  // Special treatments added to the defaults later: put into saved master data once (kept out if renamed or changed later).
  const ADDED_SPECIALS = [["Rocket", -14], ["3D", 5]];

  function normalizeMaster(m) {
    if (!m.quantityFactors) m.quantityFactors = clone(DEFAULT_MASTER.quantityFactors);
    if (!m.branchLevels) m.branchLevels = clone(DEFAULT_MASTER.branchLevels);
    if (!m.rocket || !(Number(m.rocket.productionDays) >= 1)) m.rocket = clone(DEFAULT_MASTER.rocket);
    if (!(Number(m.repeatLeadDays) >= 1)) m.repeatLeadDays = DEFAULT_MASTER.repeatLeadDays;
    if (!Array.isArray(m.addedSpecials)) m.addedSpecials = [];
    for (const [name, days] of ADDED_SPECIALS) {
      if (m.addedSpecials.includes(name)) continue;
      if (!m.specials.some(s => String(s[0]).toLowerCase() === name.toLowerCase())) m.specials.push([name, days]);
      m.addedSpecials.push(name);
    }
    return m;
  }

  function inRange(n, r) { return n >= r.min && (r.max === null || n <= r.max); }
  function findCctRule(m, cct) { return m.cct.find(r => inRange(cct, r)); }
  function findBranchLevel(m, n) { return m.branchLevels.find(r => inRange(n, r)); }
  function findQtyFactor(m, qty) { return m.quantityFactors.find(r => inRange(qty, r)); }
  function findCustomer(m, name) {
    const key = String(name ?? "").trim().toLowerCase();
    return m.customers.find(c => c[0].toLowerCase() === key);
  }
  function findDifficulty(m, level) { return m.difficulty.find(d => d.level === Number(level)); }

  function toInt(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isInteger(n) ? n : NaN;
  }
  /** Saturday / Sunday -> the following Monday (goods are not received at the factory on weekends). */
  function nextWorkday(iso) { const wd = new Date(iso + "T00:00:00Z").getUTCDay(); return wd === 6 ? addDays(iso, 2) : wd === 0 ? addDays(iso, 1) : iso; }
  /** iso + n working days (Mon-Fri). */
  function addWorkdays(iso, n) { let d = nextWorkday(iso); for (let i = 0; i < n; i++) d = nextWorkday(addDays(d, 1)); return d; }
  function addDays(isoDate, days) {
    const [y, mo, d] = isoDate.split("-").map(Number);
    const dt = new Date(Date.UTC(y, mo - 1, d + days));
    return dt.toISOString().slice(0, 10);
  }

  /*
   * Map an upstream payload (schema manufacturing-lt/input@1) to calculator
   * inputs. Unknown customer / special names become warnings, not errors,
   * so a person can correct them in the UI.
   *
   * Payload:
   * {
   *   schema: "manufacturing-lt/input@1",
   *   customer: "KOBELCO",
   *   wireCount: 180,          // = CCT count (alias: cct)
   *   branchCount: 25,         // alias: branch
   *   qty: 20,
   *   startDate: "2026-10-09",
   *   specials: ["Marker", "Braiding"],
   *   source: {                // optional, kept for traceability
   *     drawingNo: "WH-12345", revision: "B", tool: "BOM Analyzer",
   *     detected: ["wireCount", "branchCount", "specials"],
   *     bom: [ { partNo, description, qty, leadTimeDays } ]  // not used in LT yet
   *   }
   * }
   */
  function parseInput(payload, m) {
    const p = payload || {};
    const warnings = [];
    if (p.schema && p.schema !== INPUT_SCHEMA) warnings.push(`Unknown schema "${p.schema}"; expected "${INPUT_SCHEMA}".`);
    const out = {
      customer: null,
      cct: toInt(p.wireCount ?? p.cct),
      branch: toInt(p.branchCount ?? p.branch),
      qty: toInt(p.qty),
      startDate: typeof p.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.startDate) ? p.startDate : null,
      rocketEtd: [p.rocketEtd, p.requiredEtd].find(v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) || null,
      specials: [],
      repeat: p.repeat === undefined || p.repeat === null ? null : p.repeat === true || /^(true|1|yes|y)$/i.test(String(p.repeat).trim()),
      source: p.source && typeof p.source === "object" ? p.source : null
    };
    if (p.customer !== undefined) {
      const c = findCustomer(m, p.customer);
      if (c) out.customer = c[0];
      else warnings.push(`Customer "${p.customer}" is not in Master Data.`);
    }
    const names = Array.isArray(p.specials) ? p.specials : typeof p.specials === "string" ? p.specials.split(",") : [];
    for (const raw of names) {
      const name = String(raw).trim();
      if (!name) continue;
      const s = m.specials.find(x => x[0].toLowerCase() === name.toLowerCase());
      if (s) out.specials.push(s[0]);
      else warnings.push(`Special treatment "${name}" is not in Master Data.`);
    }
    for (const k of ["cct", "branch", "qty"]) if (Number.isNaN(out[k])) { warnings.push(`Ignored non-integer ${k}.`); out[k] = null; }
    return { inputs: out, warnings };
  }

  /*
   * inputs: { cct, branch, qty, customer, specials: [names], startDate, repeat, rocketEtd }
   *   repeat: true = repeat order, the drawing is already broken down -> fixed LT master.repeatLeadDays (default 28)
   *     instead of the formula (result.fixedLT); no drawing breakdown days in the Rocket minimum
   *   rocketEtd: with the Rocket special, the customer's must-achieve ETD (required). Rocket is then planned
   *     backward from that date (see rocketPlan) and Rocket's own days are not used in the standard LT.
   * returns { status: "ok" | "review" | "error", errors: [], ...breakdown }
   */
  function calcLeadTime(inputs, m) {
    const { cct, branch, qty, customer, startDate } = inputs;
    const err = msg => ({ status: "error", errors: [msg] });
    if (!Number.isInteger(cct) || cct < 1) return err("Enter a valid CCT count.");
    if (!Number.isInteger(branch) || branch < 0) return err("Enter a valid branch count (0 or more).");
    if (!Number.isInteger(qty) || qty < 1) return err("Enter a valid manufacturing quantity.");
    if (!customer) return err("Select a customer.");
    if (!startDate) return err("Select a start date.");

    const c = findCustomer(m, customer);
    if (!c) return err(`Customer "${customer}" is not in Master Data.`);
    const rule = findCctRule(m, cct);
    if (!rule) return err("No CCT range matches this CCT count. Check Master Data.");
    const bl = findBranchLevel(m, branch);
    if (!bl) return err("No branch count level matches this branch count. Check Master Data.");
    const customerLevel = Number(c[1]), branchLevel = Number(bl.level);
    const appliedLevel = Math.max(customerLevel, branchLevel);
    const d = findDifficulty(m, appliedLevel);
    if (!d) return err(`Difficulty level ${appliedLevel} is not defined in Master Data.`);
    const levelSource = customerLevel === branchLevel ? "customer & branch" : appliedLevel === customerLevel ? "customer" : "branch count";

    const specials = (inputs.specials || []).map(n => m.specials.find(s => s[0] === n)).filter(Boolean);
    const isRocket = specials.some(s => String(s[0]).toLowerCase() === ROCKET);
    if (isRocket && !/^\d{4}-\d{2}-\d{2}$/.test(inputs.rocketEtd || "")) return err("Rocket: enter the Rocket ETD (the customer's must-achieve date).");
    if (isRocket && inputs.rocketEtd < startDate) return err("Rocket: the Rocket ETD is before the start date.");
    // Rocket is a date, not a number of days: its days are left out of the standard LT.
    const counted = specials.filter(s => String(s[0]).toLowerCase() !== ROCKET);
    // Buffers (positive days) are added before the quantity factor. Shortening treatments (negative days, e.g.
    // Rocket -14) come off after it, scaled by (2 - factor) and never below 0: a bigger lot is harder to rush
    // (factor 1.5 -> -7 days, factor 2.0 or more -> 0).
    const specialDays = counted.reduce((s, x) => s + Math.max(0, Number(x[1])), 0);
    const shortenDays = counted.reduce((s, x) => s + Math.min(0, Number(x[1])), 0);
    const qf = findQtyFactor(m, qty);

    const result = {
      status: "ok", errors: [],
      customer: c[0], cct, branch, qty, startDate,
      cctRule: rule, branchRule: bl, customerLevel, branchLevel, appliedLevel, levelSource, difficulty: d,
      repeat: !!inputs.repeat, drawingDays: inputs.repeat ? 0 : rule.drawingDays,
      specials: specials.map(s => s[0]), specialDays, shortenDays, shortenScale: null, reductionDays: 0, qtyFactor: qf || null,
      preQtyLT: null, totalLT: null, etd: null
    };
    if (isRocket) result.rocket = rocketPlan(m, result, inputs.rocketEtd);
    // Repeat order: the fixed repeat lead time replaces the formula (no review needed).
    result.fixedLT = result.repeat ? Math.max(1, Math.round(Number(m.repeatLeadDays) || DEFAULT_MASTER.repeatLeadDays)) : null;
    if (result.fixedLT === null && (rule.baseDays === null || d.buffer === null || !qf)) {
      result.status = "review";
      return result;
    }
    if (result.fixedLT !== null) {
      result.totalLT = result.fixedLT;
    } else {
      result.preQtyLT = rule.baseDays + result.drawingDays + d.buffer + specialDays;
      result.shortenScale = Math.max(0, 2 - Number(qf.factor));
      result.reductionDays = Math.round(-shortenDays * result.shortenScale);
      result.totalLT = Math.max(1, Math.ceil(result.preQtyLT * Number(qf.factor)) - result.reductionDays);
    }
    result.etd = addDays(startDate, result.totalLT);
    if (result.rocket) {
      const k = result.rocket;
      k.standardLT = result.totalLT;
      k.standardEtd = result.etd;
      k.compression = Math.max(0, result.totalLT - k.availableLT); // days the standard LT must give up
      if (k.status === "ok" && k.availableLT >= result.totalLT) k.status = "standard-ok";
      result.etd = k.etd; // the Rocket ETD is the plan
    }
    return result;
  }

  /*
   * Rocket = must-achieve ETD given by the customer. Count back from it:
   *   available LT = Rocket ETD - start
   *   minimum LT   = drawing breakdown + production (Master Data rocket.productionDays) + special-treatment days
   *                  (queue time, difficulty buffer and quantity factor are what Rocket gives up)
   * Latest dates, counted back from the ETD: production start = ETD - production - specials; drawing breakdown start =
   * production start - drawing days (materials must be at the shop by the production start).
   * status: "standard-ok" (the standard LT already fits; set by calcLeadTime), "ok" (fits only as Rocket),
   *         "impossible" (available < minimum: earliestEtd is the first ETD Rocket can reach; shortDays = gap).
   */
  function rocketPlan(m, r, etd) {
    const productionDays = Math.max(1, Math.round(Number(m.rocket && m.rocket.productionDays) || ROCKET_MIN_PRODUCTION_DAYS));
    const makeDays = productionDays + r.specialDays;
    const minLT = r.drawingDays + makeDays;
    const availableLT = Math.round((isoToUTC(etd) - isoToUTC(r.startDate)) / 86400000);
    const productionStartBy = addDays(etd, -makeDays);
    return {
      etd, deadline: etd, start: r.startDate, availableLT, minLT, productionDays, makeDays,
      standardLT: null, standardEtd: null, compression: null,
      slack: availableLT - minLT, shortDays: Math.max(0, minLT - availableLT),
      status: availableLT >= minLT ? "ok" : "impossible",
      earliestEtd: addDays(r.startDate, minLT),
      productionStartBy, drawingStartBy: addDays(productionStartBy, -r.drawingDays),
      // capacity search window: from the earliest finish (start + minimum LT) to the Rocket ETD
      floor: addDays(r.startDate, minLT)
    };
  }

  /*
   * Capacity check against the PROTO CONTROL Tracker capacity feed (schema assy-finder/capacity@1;
   * the id is kept from the Tracker's former name, ASSY FINDER, so existing links keep working):
   * {
   *   capacity: { P: { value, stat: "median" | "average" }, E: {...}, "-": {...}, "/": {...}, TOTAL: {...} },  // CCT x QTY per week
   *              (feeds from before v2.8 send only { average }; it is used when `value` is missing)
   *   etds: [ { etd: "2026-10-23", overdue: false, byType: { P: 1900, E: 700 } } ],  // CCT x QTY already booked
   *   today: "2026-10-19"   // unfinished items with a past ETD (overdue) are booked in this week
   * }
   * order: { load: CCT x QTY, wpType: "P" | "E" | "/" | "S" | "C" | "-" | "P+E" (types combined; P prototype, E pre-mass production, / regular, S small volume, C Caterpillar line) | "" (= all, TOTAL capacity), earliest: "YYYY-MM-DD" }
   * Finds the first weekly ETD on or after `earliest` whose free capacity (capacity - booked) fits the load.
   * ETDs in the same week (Mon-Sun) share one week's capacity. Load a week cannot finish (overdue backlog, overfull
   * weeks) is carried into the following weeks. Weeks beyond the feed have only carried load.
   */
  const WEEK_MS = 7 * 86400000;
  const ROCKET = "rocket";
  const ROCKET_MIN_PRODUCTION_DAYS = 7;
  function isoToUTC(iso) { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d); }
  function utcToIso(t) { return new Date(t).toISOString().slice(0, 10); }
  function weekStartUTC(t) { const day = new Date(t).getUTCDay(); return t - ((day + 6) % 7) * 86400000; }

  /** "P+E" -> ["P", "E"]; "" -> [] (= all types). */
  function wpTypes(type) {
    return String(type || "").split("+").map(t => t.trim()).filter(Boolean);
  }

  /** Booked CCT x QTY per week (Monday, UTC ms) for a WP type ("" = all, "P+E" = both), and the usual ETD weekday (default Friday). */
  function bookedLoad(feed, type) {
    const types = wpTypes(type);
    // Booked load per week, and the usual ETD weekday (most common among upcoming ETDs; default Friday).
    const bookedByWeek = {};
    const weekdayCount = {};
    (feed.etds || []).forEach(e => {
      if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(e.etd || "")) return;
      const t = isoToUTC(e.etd);
      const by = e.byType || {};
      const booked = (types.length ? types : Object.keys(by)).reduce((s, k) => s + (Number(by[k]) || 0), 0);
      // Overdue (past ETD, unfinished) load still has to be produced: book it in the current week.
      const todayOk = /^\d{4}-\d{2}-\d{2}$/.test(feed.today || "");
      const wk = e.overdue && todayOk ? weekStartUTC(isoToUTC(feed.today)) : weekStartUTC(t);
      bookedByWeek[wk] = (bookedByWeek[wk] || 0) + booked;
      if (!e.overdue) { const wd = new Date(t).getUTCDay(); weekdayCount[wd] = (weekdayCount[wd] || 0) + 1; }
    });
    const etdWeekday = Number(Object.keys(weekdayCount).sort((a, b) => weekdayCount[b] - weekdayCount[a])[0] ?? 5);
    return { bookedByWeek, etdWeekday };
  }

  /**
   * Load per week with overload carried forward: a week's load = its own ETDs + what earlier weeks could not finish
   * (from the current week on). Returns week (UTC ms) -> { booked, carriedIn }.
   */
  function weekQueue(feed, bookedByWeek, capacity) {
    const weeks = Object.keys(bookedByWeek).map(Number);
    const todayOk = /^\d{4}-\d{2}-\d{2}$/.test(feed.today || "");
    const starts = weeks.concat(todayOk ? [weekStartUTC(isoToUTC(feed.today))] : []);
    let wk = starts.length ? Math.min.apply(null, starts) : Infinity; // nothing booked: nothing to carry
    let carry = 0;
    const done = {};
    return function at(week) {
      while (wk <= week) {
        const booked = (bookedByWeek[wk] || 0) + carry;
        done[wk] = { booked, carriedIn: carry };
        carry = Math.max(0, booked - capacity);
        wk += WEEK_MS;
      }
      return done[week] || { booked: bookedByWeek[week] || 0, carriedIn: 0 };
    };
  }

  // Combined types ("P+E") plan with the sum of their weekly capacities.
  function capacityOf(feed, type) {
    const types = wpTypes(type);
    const keys = types.length ? types : ["TOTAL"];
    const caps = keys.map(k => (feed && feed.capacity && feed.capacity[k]) || {});
    const stats = caps.map(c => c.value !== undefined ? (c.stat || "median") : "average");
    return {
      capKey: types.length ? types.join("+") : "TOTAL",
      capacity: caps.reduce((s, c) => s + (Number(c.value ?? c.average) || 0), 0),
      stat: stats.every(x => x === stats[0]) ? stats[0] : stats.map((x, i) => keys[i] + " " + x).join(", ")
    };
  }

  /*
   * Rocket order: order = { load, wpType, floor: "YYYY-MM-DD", deadline: "YYYY-MM-DD" }.
   * Looks at every week from `floor` to `deadline` (the standard Rocket ETD, which must be met) and suggests the
   * earliest ETD whose free capacity fits the load. The last slot is the deadline itself when the usual ETD weekday
   * falls after it. When nothing fits, the deadline is kept (status "short") with the CCT missing in its week.
   */
  function planRocket(feed, order) {
    const type = order.wpType || "";
    const { capKey, capacity, stat } = capacityOf(feed, type);
    const need = Math.max(0, Number(order.load) || 0);
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    if (!iso.test(order.floor || "") || !iso.test(order.deadline || "")) return { status: "error", error: "No Rocket dates." };
    const base = { type: capKey, capacity, stat, need, floor: order.floor, deadline: order.deadline };
    if (capacity <= 0) return Object.assign(base, { status: "no-capacity", candidates: [], suggested: null });

    const { bookedByWeek, etdWeekday } = bookedLoad(feed, type);
    const queue = weekQueue(feed, bookedByWeek, capacity);
    const deadline = isoToUTC(order.deadline);
    let t = Math.min(isoToUTC(order.floor), deadline);
    while (new Date(t).getUTCDay() !== etdWeekday) t += 86400000;
    const candidates = [];
    for (let wk = weekStartUTC(Math.min(t, deadline)); wk <= weekStartUTC(deadline); wk += WEEK_MS) {
      const day = Math.min(Math.max(wk + ((etdWeekday + 6) % 7) * 86400000, t), deadline);
      const { booked, carriedIn } = queue(wk);
      const free = capacity - booked;
      candidates.push({ etd: utcToIso(day), booked, carriedIn, free, fits: free >= need });
    }
    const suggested = candidates.find(c => c.fits) || null;
    // Overloaded: exchange in the week that needs the least CCT moved out (latest such week on a tie).
    let exchange = null;
    if (!suggested) {
      for (const c of candidates) {
        const short = Math.max(0, need - c.free);
        if (!exchange || short <= exchange.shortBy) exchange = { etd: c.etd, shortBy: short, free: c.free, carriedIn: c.carriedIn };
      }
    }
    return Object.assign(base, {
      status: suggested ? "ok" : "short",
      daysEarlier: suggested ? Math.round((deadline - isoToUTC(suggested.etd)) / 86400000) : 0,
      shortBy: exchange ? exchange.shortBy : 0,
      exchange, suggested, candidates
    });
  }

  /*
   * Backward planning: the ETD is fixed (it must meet the customer due date), so count back to the start.
   * order = { load, wpType, deadline: required ETD, lt: total manufacturing LT (days), today: "YYYY-MM-DD" }.
   * Weekly ETD slots from the earliest possible ETD (today + LT) to the required ETD; the suggestion is the LATEST
   * slot with room, so production starts as late as possible. Each slot carries its own start date (ETD - LT).
   * status: "ok" (the required ETD week has room), "earlier" (only an earlier week has room),
   *         "short" (no week has room: shortBy = CCT missing in the required ETD week),
   *         "too-late" (even starting today the ETD is after the required ETD: lateBy days), "no-capacity".
   */
  function planBackward(feed, order) {
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    if (!iso.test(order.deadline || "") || !iso.test(order.today || "") || !(order.lt >= 0)) return { status: "error", error: "No required ETD." };
    const type = order.wpType || "";
    const { capKey, capacity, stat } = capacityOf(feed, type);
    const need = Math.max(0, Number(order.load) || 0);
    const latestStart = addDays(order.deadline, -order.lt);
    const earliestEtd = addDays(order.today, order.lt);
    const base = { type: capKey, capacity, stat, need, deadline: order.deadline, lt: order.lt, latestStart, earliestEtd };
    if (earliestEtd > order.deadline) {
      return Object.assign(base, { status: "too-late", lateBy: Math.round((isoToUTC(earliestEtd) - isoToUTC(order.deadline)) / 86400000), candidates: [], suggested: null });
    }
    if (capacity <= 0) return Object.assign(base, { status: "no-capacity", candidates: [], suggested: null });

    const { bookedByWeek, etdWeekday } = bookedLoad(feed, type);
    const queue = weekQueue(feed, bookedByWeek, capacity);
    const deadline = isoToUTC(order.deadline), first = isoToUTC(earliestEtd);
    const candidates = [];
    for (let wk = weekStartUTC(first); wk <= weekStartUTC(deadline); wk += WEEK_MS) {
      const day = Math.min(Math.max(wk + ((etdWeekday + 6) % 7) * 86400000, first), deadline);
      const { booked, carriedIn } = queue(wk);
      const free = capacity - booked;
      const etd = utcToIso(day);
      candidates.push({ etd, start: addDays(etd, -order.lt), booked, carriedIn, free, fits: free >= need });
    }
    const fitting = candidates.filter(c => c.fits);
    const suggested = fitting.length ? fitting[fitting.length - 1] : null;
    const last = candidates[candidates.length - 1];
    return Object.assign(base, {
      status: !suggested ? "short" : suggested === last ? "ok" : "earlier",
      shortBy: suggested ? 0 : Math.max(0, need - last.free),
      daysEarlier: suggested ? Math.round((deadline - isoToUTC(suggested.etd)) / 86400000) : 0,
      suggested, candidates
    });
  }

  function planCapacity(feed, order, options) {
    const opt = Object.assign({ weeks: 26, show: 6 }, options || {});
    const type = order.wpType || "";
    const { capKey, capacity, stat } = capacityOf(feed, type);
    const need = Math.max(0, Number(order.load) || 0);
    if (!order.earliest || !/^\d{4}-\d{2}-\d{2}$/.test(order.earliest)) return { status: "error", error: "No earliest ETD." };
    if (capacity <= 0) return { status: "no-capacity", type: capKey, capacity: 0, stat, need, candidates: [], suggested: null };

    const { bookedByWeek, etdWeekday } = bookedLoad(feed, type);
    const queue = weekQueue(feed, bookedByWeek, capacity);

    // First ETD weekday on or after `earliest`.
    let t = isoToUTC(order.earliest);
    while (new Date(t).getUTCDay() !== etdWeekday) t += 86400000;

    const candidates = [];
    let suggested = null;
    for (let i = 0; i < opt.weeks; i++, t += WEEK_MS) {
      const { booked, carriedIn } = queue(weekStartUTC(t));
      const free = capacity - booked;
      const row = { etd: utcToIso(t), booked, carriedIn, free, fits: free >= need };
      if (candidates.length < opt.show) candidates.push(row);
      if (!suggested && row.fits) { suggested = row; if (candidates.length >= opt.show) break; }
    }
    return {
      status: need > capacity ? "too-big" : suggested ? "ok" : "full",
      type: capKey, capacity, stat, need, etdWeekday,
      weeksNeeded: Math.ceil(need / capacity),
      suggested, candidates
    };
  }

  // ---------- PROTO CONTROL Analyzer (desktop Harness BOM Analyzer) results ----------
  // Same customer / special-treatment hints as the Analyzer's quick_customers.json.
  const ANALYZER_HINTS = {
    customers: {
      "HITACHI": { keywords: ["HITACHI", "日立建機", "Hitachi Construction Machinery"], prefixes: ["YA", "HF"] },
      "KOBELCO": { keywords: ["KOBELCO", "コベルコ", "神戸製鋼"], prefixes: [] },
      "SUMITOMO": { keywords: ["SUMITOMO", "住友建機"], prefixes: [] },
      "YAMATO": { keywords: ["YAMATO", "ヤマト"], prefixes: [] },
      "CATERPILLAR": { keywords: ["CATERPILLAR", "キャタピラー"], prefixes: [] },
      "TAKEUCHI": { keywords: ["TAKEUCHI", "竹内製作所"], prefixes: ["03742"] },
      "KOMATSU": { keywords: ["KOMATSU", "コマツ", "小松製作所"], prefixes: [] },
      "MITSUBISHI THERMAL": { keywords: ["MITSUBISHI THERMAL", "三菱重工サーマル", "MITSUBISHI HEAVY INDUSTRIES THERMAL"], prefixes: ["TNA", "TNC"] },
      "SAKAI": { keywords: ["SAKAI", "酒井重工"], prefixes: ["B439"] },
      "TOHATSU": { keywords: ["TOHATSU", "トーハツ"], prefixes: [] },
      "GAC": { keywords: ["GAC"], prefixes: [] },
      "KYOEISHA": { keywords: ["KYOEISHA", "共栄社"], prefixes: [] },
      "KATO": { keywords: ["KATO WORKS", "加藤製作所", "KATO"], prefixes: ["81E"] },
      "YAMABIKO": { keywords: ["YAMABIKO", "やまびこ"], prefixes: [] },
      "Mitsubishi Logi": { keywords: ["MITSUBISHI LOGISNEXT", "三菱ロジスネクスト"], prefixes: [] },
      "GIKEN": { keywords: ["GIKEN", "技研製作所"], prefixes: [] },
      "HSC": { keywords: ["HSC CRANES", "HSC", "日立住友重機械建機クレーン"], prefixes: ["YL"] },
      "KUBOTA": { keywords: ["KUBOTA", "クボタ"], prefixes: [] }
    },
    specials: {
      Marker: ["marking tube", "marker tube", "マークチューブ", "マーカーチューブ", "wire marker"],
      Ethernet: ["ethernet", "イーサネット", "cat5", "cat6", "rj45"],
      // braiding = woven braid made in the factory from braiding yarn (Caterpillar BRAID-YL ...); twist tube and
      // other sleeves (Federal-Mogul) are not braiding
      Braiding: ["woven braid", "ウーブン", "yarn", "braid-yl"],
      Solder: ["solder", "はんだ", "半田"],
      // 3D = harness shaped as drawn (arrow / section views, "HARNESS FORMING"); these figure labels are usually
      // outside the notes, so the Analyzer's own lt_specials (from the whole sheet) is used first
      "3D": ["矢視", "direction of harness", "harness forming", "forming around", "フォーミング", "立体形状", "3d forming"]
    },
    branchBasis: "branch_segments" // = calculator_branch_count in quick_customers.json
  };

  const str = v => (v === null || v === undefined ? "" : String(v).trim());
  const intOf = v => { const m = str(v).match(/^\d+$/); return m ? Number(m[0]) : null; };

  /** Customer from the title-block company / title, else the drawing-number prefix (as the Analyzer's quick check). */
  function analyzerCustomer(tb, hints) {
    const text = (str(tb.company) + " " + str(tb.title)).toLowerCase();
    let best = null;
    for (const [name, c] of Object.entries(hints.customers)) {
      for (const k of c.keywords || []) if (k && text.includes(k.toLowerCase()) && (!best || k.length > best[0])) best = [k.length, name, `title-block company "${str(tb.company)}"`];
    }
    if (best) return { name: best[1], how: best[2] };
    const dno = str(tb.drawing_number).toUpperCase();
    for (const [name, c] of Object.entries(hints.customers)) {
      for (const p of c.prefixes || []) if (p && dno.startsWith(p.toUpperCase()) && (!best || p.length > best[0])) best = [p.length, name, `drawing number prefix ${p}…`];
    }
    return best ? { name: best[1], how: best[2] } : null;
  }

  /**
   * Analyzer result (work/<drawing>/result.json, or analyzerWorkbookToResult()) -> input@1 payload.
   * CCT = process CCT (factory QTY CCT), else cut wire pieces, else the count printed on the drawing (flagged).
   */
  function fromAnalyzerResult(result, hintsIn) {
    const hints = hintsIn || ANALYZER_HINTS;
    const r = result || {};
    const tb = r.title_block || {};
    const payload = { schema: INPUT_SCHEMA, source: { tool: "BOM Analyzer (result file)", drawingNo: str(tb.drawing_number), revision: str(tb.revision), detected: [] } };
    const src = payload.source;
    const notes = [];

    let cct = intOf(tb.process_cct), cctSource = str(tb.process_cct_source);
    if (cct === null && intOf(tb.wire_count) !== null) { cct = intOf(tb.wire_count); cctSource = str(tb.wire_count_source) || "wire count"; }
    if (cct === null) {
      const m = str(tb.printed_wire_count).match(/\d+/);
      if (m) { cct = Number(m[0]); cctSource = `printed on the drawing ('${str(tb.printed_wire_count)}') - not the factory process CCT`; }
    }
    if (cct !== null) { payload.wireCount = cct; src.detected.push("wireCount"); src.cctSource = cctSource; }
    else notes.push("The result has no process CCT - enter the CCT count by hand.");

    const other = hints.branchBasis === "branch_points" ? "branch_segments" : "branch_points";
    const branch = intOf(tb[hints.branchBasis]) ?? intOf(tb[other]);
    if (branch !== null) {
      payload.branchCount = branch; src.detected.push("branchCount");
      src.branchSource = (intOf(tb[hints.branchBasis]) !== null ? hints.branchBasis : other).replace("_", " ") + (str(tb.branch_source) ? ": " + str(tb.branch_source) : "");
    } else notes.push("The result has no branch count - enter it by hand.");

    const cust = analyzerCustomer(tb, hints);
    if (cust) { payload.customer = cust.name; src.detected.push("customer"); src.customerSource = cust.how; }

    const texts = (r.notes || []).map(str).concat((r.bom || []).map(b => `${str(b.description)} ${str(b.remarks)} ${str(b.specification)}`));
    const specials = [], evidence = {};
    // the Analyzer decides: result files from Analyzer 2026-10-28+ carry lt_specials [{name, evidence}] (notes, BOM
    // and the text printed anywhere on the sheet) and are used as they are; the keyword hints below are only for
    // older result files without lt_specials
    for (const s of Array.isArray(r.lt_specials) ? r.lt_specials : []) {
      const name = str(s && s.name);
      if (name && !specials.includes(name)) { specials.push(name); evidence[name] = str(s.evidence); }
    }
    for (const [name, words] of Object.entries(Array.isArray(r.lt_specials) ? {} : hints.specials)) {
      if (specials.includes(name)) continue;
      for (const t of texts) {
        const w = words.find(w => t.toLowerCase().includes(w.toLowerCase()));
        if (w) { specials.push(name); const i = t.toLowerCase().indexOf(w.toLowerCase()); evidence[name] = t.slice(Math.max(0, i - 40), i + w.length + 60).trim(); break; }
      }
    }
    payload.specials = specials; src.detected.push("specials"); src.specialsEvidence = evidence;

    src.bom = (r.bom || []).filter(b => str(b.part_number) || str(b.description)).map(b => ({
      partNo: str(b.part_number), companyPn: str(b.company_pn), description: str(b.description) || str(b.specification),
      category: str(b.category), qty: Number.isFinite(Number(b.quantity)) && str(b.quantity) !== "" ? Number(b.quantity) : null,
      unit: str(b.unit), leadTimeDays: Number.isFinite(Number(b.lead_time_days)) && str(b.lead_time_days) !== "" ? Number(b.lead_time_days) : undefined
    }));
    src.notes = notes;
    return payload;
  }

  /** The Analyzer's exported "<drawing>_BOM.xlsx" (sheets as arrays of rows) -> a result-like object for fromAnalyzerResult(). */
  function analyzerWorkbookToResult(sheets) {
    const bomSheet = sheets.BOM || sheets[Object.keys(sheets)[0]] || [];
    const labels = {
      "drawing no.": "drawing_number", "title": "title", "model": "model", "rev.": "revision", "company": "company",
      "wire count": "wire_count", "process cct": "process_cct", "circuits": "circuit_count",
      "wire count printed": "printed_wire_count", "branch points": "branch_points", "branch segments": "branch_segments"
    };
    const sourceOf = { wire_count: "wire_count_source", process_cct: "process_cct_source", branch_points: "branch_source" };
    const tb = {}, bom = [];
    let header = -1;
    bomSheet.forEach((row, i) => {
      const a = str(row && row[0]).toLowerCase();
      if (header < 0) {
        if (a === "category") { header = i; return; }
        const k = labels[a];
        if (!k) return;
        const v = str(row[1]);
        tb[k] = v === "(not printed on drawing)" ? "" : v;
        if (sourceOf[k] && str(row[2])) tb[sourceOf[k]] = str(row[2]);
        return;
      }
      if (!row || !row.some(c => str(c))) return;
      const [category, part_number, company_pn, description, specification, quantity, unit, used_at, remarks] = row.map(str);
      bom.push({ category, part_number, company_pn, description, specification, quantity, unit, used_at, remarks });
    });
    if (header < 0 && !Object.keys(tb).length) throw new Error("This is not a BOM Analyzer workbook (no BOM sheet with Drawing No. / Category).");
    const notes = [];
    let inNotes = false;
    for (const row of sheets.Check || []) {
      const a = str(row && row[0]);
      if (a === "Notes") { inNotes = true; continue; }
      if (inNotes && a) notes.push(a);
    }
    return { title_block: tb, bom, notes };
  }

  // ---------- Material readiness: BOM (Analyzer) vs factory stock and PRONES purchase orders ----------
  // Column names are matched after lower-casing and removing spaces / punctuation; the first alias found wins.
  const MATERIAL_COLUMNS = {
    part: ["companypn", "companypartno", "companypartnumber", "itemid", "itemcode", "itemno", "materialcode", "materialno", "kodebarang", "kodematerial",
      "partno", "partnumber", "nopart", "partcode", "material", "item", "品番", "部品番号", "社内品番"],
    stockQty: ["freestock", "availableqty", "available", "freeqty", "stockqty", "stock", "onhand", "onhandqty", "stok", "qtystok", "在庫数", "在庫", "qty", "quantity", "jumlah"],
    openQty: ["openqty", "remainingqty", "remaining", "balanceqty", "balance", "outstandingqty", "outstanding", "backorder", "sisa", "残数", "未入荷数"],
    orderQty: ["orderqty", "poqty", "orderedqty", "ordered", "qtyorder", "qtypo", "発注数", "qty", "quantity", "jumlah"],
    receivedQty: ["receivedqty", "received", "receiptqty", "qtyreceived", "diterima", "入荷数", "入荷済"],
    eta: ["eta", "etadate", "arrivaldate", "arrival", "deliverydate", "duedate", "promiseddate", "confirmeddate", "requestdate", "tanggaldatang", "tgldatang", "tanggalkirim", "納期", "入荷予定日", "date"],
    poNo: ["prones", "pronesno", "pono", "ponumber", "po", "orderno", "ordernumber", "nopo", "注文番号", "発注番号"],
    status: ["status", "postatus", "状態"],
    unit: ["um", "uom", "unit", "units", "satuan", "単位"],
    location: ["location", "loc", "lokasi", "rack", "棚番", "保管場所"]
  };
  const CLOSED_STATUS = /(closed|complete|completed|cancel|cancelled|canceled|received|done|selesai|batal|完了|取消)/i;
  const colKey = v => str(v).toLowerCase().replace(/[\s_\-.\/#:()]+/g, "");
  /** Part numbers are compared without a leading "+" (factory stock marks some items with it), case, spaces, hyphens, dots and slashes. */
  function partKey(v) { return str(v).toUpperCase().replace(/^\s*\+/, "").replace(/[\s\-_.\/]+/g, ""); }
  /**
   * One BOM cell can list several part numbers ("64322-1039, 64323-1039"): split on , ; 、 or "or" when every piece has a
   * digit (a real part number), else the whole cell is one part. The line is covered by all of them together.
   */
  function partPieces(v) {
    const t = str(v).split(/\s*[,;，、；]\s*|\s+\/\s+|\s+or\s+/i).map(x => x.trim()).filter(Boolean);
    return t.length > 1 && t.every(x => /\d/.test(x)) ? t : [str(v)];
  }
  /** Several PRONES items as one: stock per warehouse, open quantities, order lines and counts added up. */
  function mergeProNES(items) {
    const m = { partNo: items.map(x => x.partNo).join(", "), stock: {}, open: 0, openCount: 0, nextEta: null, unit: "", orders: null, summaryOnly: false };
    for (const x of items) {
      for (const [c, q] of Object.entries(x.stock || {})) m.stock[c] = (m.stock[c] || 0) + (Number(q) || 0);
      m.open += x.open || 0; m.openCount += x.openCount || 0; m.unit = m.unit || x.unit || "";
      if (x.nextEta && (!m.nextEta || x.nextEta < m.nextEta)) m.nextEta = x.nextEta;
      if (Array.isArray(x.orders)) m.orders = (m.orders || []).concat(x.orders);
      m.summaryOnly = m.summaryOnly || !!x.summaryOnly;
    }
    return m;
  }
  /**
   * Multicore cables list the core colours in any order ("MVVS 0.5 7C BBrGLRWY" in the BOM, "MVVS 0.5 7C BGLRWYBr" in the
   * factory stock): the same cable when everything before the last word matches and the last word has the same letters.
   * null when the part number does not look like that (last word not 3+ letters, or fewer than 2 words before it).
   */
  function colourKey(v) {
    const t = str(v).replace(/^\s*\+/, "").trim().split(/\s+/);
    if (t.length < 3 || !/^[A-Za-z]{3,}$/.test(t[t.length - 1])) return null;
    return partKey(t.slice(0, -1).join(" ")) + "~" + t[t.length - 1].toUpperCase().split("").sort().join("");
  }

  function findColumns(header, fields) {
    const keys = header.map(colKey), cols = {}, used = new Set();
    for (const f of fields) {
      for (const a of MATERIAL_COLUMNS[f]) {
        const i = keys.findIndex((k, j) => k === a && !used.has(j));
        if (i >= 0) { cols[f] = i; used.add(i); break; }
      }
    }
    // other part-number-like columns are indexed too (company PN and maker PN are often both present)
    cols.otherParts = keys.map((k, j) => j).filter(j => j !== cols.part && !used.has(j) && MATERIAL_COLUMNS.part.includes(keys[j]));
    return cols;
  }
  /** Header row = first of the first 15 rows with a part-number column and a needed quantity column. */
  function tableHeader(rows, needAny) {
    for (let i = 0; i < Math.min(15, rows.length); i++) {
      const keys = (rows[i] || []).map(colKey);
      if (keys.some(k => MATERIAL_COLUMNS.part.includes(k)) && needAny.some(f => keys.some(k => MATERIAL_COLUMNS[f].includes(k)))) return i;
    }
    return -1;
  }
  function numOf(v) {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    const s = str(v).replace(/,/g, "");
    return s !== "" && Number.isFinite(Number(s)) ? Number(s) : null;
  }
  /** Date cell -> "YYYY-MM-DD": ISO / "2026/12/05" / "05-12-2026" (day first) / "05 Dec 2026" / Excel serial number / Date. */
  function dateOf(v) {
    if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
    if (typeof v === "number" && v > 20000 && v < 80000) return utcToIso(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    const s = str(v);
    let m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/);
    if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    const t = Date.parse(s + " UTC");
    return s && !isNaN(t) ? utcToIso(t) : null;
  }
  function partsOf(row, cols) {
    return [cols.part].concat(cols.otherParts).filter(j => j !== undefined).map(j => partKey(row[j])).filter(Boolean);
  }

  /**
   * Factory stock export (rows as arrays, header row auto-detected) -> { items: { PARTKEY: qty }, info: { PARTKEY: { id, unit,
   * location } }, rows, printed, columns }. Several rows of the same part (e.g. per location) are added up; inactive rows
   * are skipped. E.g. the factory "REPORT STOCK VALUE" (title block with "Printed : 01/12/2026 - 11:11:05", then
   * No | Item ID | Item Name | U/M | Qty | Location | ... | Status). A leading "+" on an Item ID is ignored, so
   * "+03.00699" and "03.00699" are the same part and their quantities are added up.
   */
  function parseStockTable(rows) {
    const h = tableHeader(rows || [], ["stockQty"]);
    if (h < 0) throw new Error("No part-number and stock-quantity columns found (e.g. \"Item ID\" / \"Part No\" and \"Qty\" / \"Stock\").");
    const header = rows[h], cols = findColumns(header, ["part", "stockQty", "unit", "location", "status"]);
    if (cols.stockQty === undefined) throw new Error("No stock quantity column found.");
    let printed = null;
    for (const row of rows.slice(0, h)) for (const c of row || []) {
      const m = str(c).match(/(?:printed|date|tanggal|日付)\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}[-\/]\d{1,2}[-\/]\d{1,2})/i);
      if (m && !printed) printed = dateOf(m[1]);
    }
    const items = {}, info = {};
    let count = 0, skipped = 0;
    for (const row of rows.slice(h + 1)) {
      if (!row) continue;
      const q = numOf(row[cols.stockQty]), keys = partsOf(row, cols);
      if (q === null || !keys.length) continue;
      if (cols.status !== undefined && /(inactive|non.?active|tidak aktif|obsolete|廃番)/i.test(str(row[cols.status]))) { skipped++; continue; }
      count++;
      const unit = cols.unit !== undefined ? str(row[cols.unit]) : "";
      const loc = cols.location !== undefined ? str(row[cols.location]).replace(/&amp;(amp;)*/g, "&") : "";
      // indexed under every part-number column of the row (company PN and maker PN); a BOM line uses the first match
      for (const k of new Set(keys)) {
        items[k] = (items[k] || 0) + q;
        const i = info[k] || (info[k] = { id: str(row[cols.part]), unit, location: "" });
        if (loc && !i.location.split(", ").includes(loc)) i.location = i.location ? i.location + ", " + loc : loc;
      }
    }
    const name = f => cols[f] !== undefined ? str(header[cols[f]]) : "";
    return { items, info, rows: count, skipped, printed, columns: { part: name("part"), qty: name("stockQty"), unit: name("unit"), location: name("location") } };
  }

  // Units: quantities are converted between units of one kind (length, mass, volume); "Pcs" vs "Mtr" cannot be.
  const UNITS = {
    pcs: ["pcs", "pc", "pce", "pces", "ea", "each", "個", "本", "ケ", "buah"], set: ["set", "sets", "組"], roll: ["roll", "rolls", "巻"],
    m: ["m", "mtr", "mtrs", "meter", "metre", "meters", "metres"], mm: ["mm"], cm: ["cm"],
    g: ["g", "gr", "gram", "grams"], kg: ["kg"], ml: ["ml"], l: ["l", "ltr", "liter", "litre"]
  };
  const UNIT_BASE = { m: ["len", 1], mm: ["len", 0.001], cm: ["len", 0.01], g: ["mass", 1], kg: ["mass", 1000], ml: ["vol", 1], l: ["vol", 1000] };
  // "Mtr-R" / "Mtr-" (invoice units for reels / cut lengths) are metres too
  function unitOf(u) { const k = str(u).toLowerCase().replace(/\.$/, "").replace(/-r?$/, ""); if (!k) return null; for (const [n, a] of Object.entries(UNITS)) if (a.includes(k)) return n; return k; }
  /** Factor to turn a quantity in `from` into `to`; 1 when either is unknown or both are the same, null when they cannot be converted. */
  function unitFactor(from, to) {
    const a = unitOf(from), b = unitOf(to);
    if (!a || !b || a === b) return 1;
    const x = UNIT_BASE[a], y = UNIT_BASE[b];
    return x && y && x[0] === y[0] ? x[1] / y[1] : null;
  }

  /**
   * PRONES purchase-order export -> { orders: [ { part, keys, poNo, open, eta } ], rows, columns }.
   * Open qty = the open/remaining column, else ordered − received, else ordered. Closed / cancelled rows are skipped.
   */
  function parseOrdersTable(rows) {
    const h = tableHeader(rows || [], ["openQty", "orderQty"]);
    if (h < 0) throw new Error("No part-number and order-quantity columns found (e.g. \"Part No\" and \"Order Qty\" / \"Remaining\").");
    const header = rows[h], cols = findColumns(header, ["part", "openQty", "receivedQty", "orderQty", "eta", "poNo", "status"]);
    if (cols.openQty === undefined && cols.orderQty === undefined) throw new Error("No order / open quantity column found.");
    const orders = [];
    let skipped = 0;
    for (const row of rows.slice(h + 1)) {
      if (!row) continue;
      const keys = partsOf(row, cols);
      if (!keys.length) continue;
      if (cols.status !== undefined && CLOSED_STATUS.test(str(row[cols.status]))) { skipped++; continue; }
      let open = cols.openQty !== undefined ? numOf(row[cols.openQty]) : null;
      if (open === null && cols.orderQty !== undefined) {
        const ord = numOf(row[cols.orderQty]);
        if (ord !== null) open = ord - (cols.receivedQty !== undefined ? numOf(row[cols.receivedQty]) || 0 : 0);
      }
      if (open === null || open <= 0) { skipped++; continue; }
      orders.push({ part: keys[0], keys, poNo: cols.poNo !== undefined ? str(row[cols.poNo]) : "", open, eta: cols.eta !== undefined ? dateOf(row[cols.eta]) : null });
    }
    const name = f => cols[f] !== undefined ? str(header[cols[f]]) : "";
    return { orders, rows: orders.length, skipped, columns: { part: name("part"), open: name("openQty") || (name("orderQty") + (name("receivedQty") ? " − " + name("receivedQty") : "")), eta: name("eta"), poNo: name("poNo"), status: name("status") } };
  }

  /**
   * PRONES 品目検索 list (one row per item): 品番 | 名称 | 仕入先 | S3000 | S4000 | 他在庫 | 残件数 | 残数 | 次の納期 | 登録日.
   * Warehouse stock columns = "S" + digits (S3000, S4000 ...) and 他在庫 / 在庫; open orders = 残数 (qty) and 残件数 (number of
   * open orders), the earliest of them arrives on 次の納期. The 品番 cell may start with the 材料 / 製品 badge.
   * -> { format: "items", items: { PARTKEY: { partNo, type, name, unit, stock: { S3000: 12, ... }, open, openCount, nextEta } },
   *      stockColumns: ["S3000", "S4000", "他在庫"], rows }
   */
  const PRONES_STOCK_COL = k => /^s\d{3,5}$/.test(k) || ["他在庫", "在庫", "在庫数", "倉庫在庫"].includes(k);
  const PRONES_OPEN = ["残数", "発注残", "注文残", "手配残", "注残", "openqty", "remaining"];
  const PRONES_COUNT = ["残件数", "件数"];
  const PRONES_ETA = ["次の納期", "次回納期", "納期", "nexteta", "eta"];
  function isPronesItemList(rows) { return pronesHeader(rows) >= 0; }
  function pronesHeader(rows) {
    for (let i = 0; i < Math.min(15, (rows || []).length); i++) {
      const keys = (rows[i] || []).map(colKey);
      if (keys.includes("品番") && (keys.some(PRONES_STOCK_COL) || keys.some(k => PRONES_OPEN.includes(k)))) return i;
    }
    return -1;
  }
  function parsePronesItems(rows) {
    const h = pronesHeader(rows);
    if (h < 0) throw new Error("Not a PRONES 品目検索 list (no 品番 with S3000 / S4000 / 他在庫 / 残数 columns).");
    const header = rows[h], keys = header.map(colKey);
    const col = list => { for (const a of list) { const i = keys.indexOf(a); if (i >= 0) return i; } return -1; };
    const iPart = keys.indexOf("品番"), iName = keys.findIndex(k => k.startsWith("名称")), iSup = keys.findIndex(k => k.startsWith("仕入先"));
    const iOpen = col(PRONES_OPEN), iCount = col(PRONES_COUNT), iEta = col(PRONES_ETA), iType = col(["区分", "種別", "type"]);
    const stockCols = keys.map((k, j) => j).filter(j => PRONES_STOCK_COL(keys[j]));
    const items = {};
    let count = 0;
    for (const row of rows.slice(h + 1)) {
      if (!row) continue;
      let raw = str(row[iPart]), type = iType >= 0 ? str(row[iType]) : "";
      const badge = raw.match(/^(材料|製品)\s*/);
      if (badge) { type = badge[1]; raw = raw.slice(badge[0].length); }
      const k = partKey(raw);
      if (!k) continue;
      count++;
      const stock = {};
      for (const j of stockCols) { const q = numOf(row[j]); if (q !== null) stock[str(header[j])] = q; }
      const unit = iSup >= 0 ? (str(row[iSup]).match(/単位\s*([^\s]+)/) || [])[1] || "" : "";
      items[k] = { partNo: raw, type, name: iName >= 0 ? str(row[iName]) : "", unit, stock,
        open: iOpen >= 0 ? numOf(row[iOpen]) || 0 : 0, openCount: iCount >= 0 ? numOf(row[iCount]) || 0 : 0,
        nextEta: iEta >= 0 ? dateOf(row[iEta]) : null };
    }
    return { format: "items", items, rows: count, stockColumns: stockCols.map(j => str(header[j])),
      columns: { part: "品番", open: iOpen >= 0 ? str(header[iOpen]) : "", eta: iEta >= 0 ? str(header[iEta]) : "", count: iCount >= 0 ? str(header[iCount]) : "" } };
  }

  /**
   * PRONES "S3000/S4000 在庫・手配" workbook (sheets: { name: rows }), the extract made by stock_and_orders_for_parts.sql:
   *   在庫・手配            PART NO. | S3000 | S4000 | 手配日 | 手配納期 | 納期回答 | 手配数 | 仕入先 | 手配番号 | 手配残件数 | 備考
   *                         (one row per part; only one of its open orders is shown)
   *   手配履歴(2025年以降)  材料番号 | 手配番号 | 手配日 | 手配納期 | 回答納期 | 手配数 | 受入数 | 最終受入日 | 完納区分 | 手配残 |
   *                         在庫場所 | 仕入先番号 | 仕入先 | 備考   (every order; open = 手配残 "○")
   * Open orders come from the history sheet (open qty = 手配数 − 受入数, date = 回答納期, else 手配納期, with the warehouse
   * the order is delivered to); without it, from the one order on the 在庫・手配 row. The footer "YYYY/MM/DD HH:MM 抽出"
   * is the data date. -> parsePronesItems() format plus items[k].orders = [ { poNo, open, eta, answered, loc, supplier } ].
   * The extract lists only parts with S3000 / S4000 stock ≠ 0: a part not in it has no warehouse stock. The extended SQL
   * (stock_and_orders_for_parts_all.sql) also lists parts with an open S3000 / S4000 order (withOrderParts = true).
   */
  function pronesStockHeader(rows) {
    for (let i = 0; i < Math.min(10, (rows || []).length); i++) {
      const k = (rows[i] || []).map(colKey);
      if ((k.includes("partno") || k.includes("材料番号") || k.includes("品番")) && k.some(x => /^s\d{3,5}$/.test(x)) && !k.includes("手配残")) return i;
    }
    return -1;
  }
  function pronesHistoryHeader(rows) {
    for (let i = 0; i < Math.min(10, (rows || []).length); i++) {
      const k = (rows[i] || []).map(colKey);
      if (k.includes("材料番号") && k.includes("手配数") && (k.includes("手配残") || k.includes("完納区分"))) return i;
    }
    return -1;
  }
  function isPronesStockWorkbook(sheets) { return Object.values(sheets || {}).some(r => pronesStockHeader(r) >= 0); }
  function parsePronesStockWorkbook(sheets) {
    const names = Object.keys(sheets || {});
    const main = names.find(n => pronesStockHeader(sheets[n]) >= 0);
    if (!main) throw new Error("No PRONES stock sheet (PART NO. with S3000 / S4000 columns) found.");
    const rows = sheets[main], h = pronesStockHeader(rows), header = rows[h], keys = header.map(colKey);
    const col = list => { for (const a of list) { const i = keys.indexOf(a); if (i >= 0) return i; } return -1; };
    const iPart = col(["partno", "材料番号", "品番"]), stockCols = keys.map((k, j) => j).filter(j => /^s\d{3,5}$/.test(keys[j]));
    const iDue = col(["手配納期"]), iReply = col(["納期回答", "回答納期"]), iQty = col(["手配数"]), iSup = col(["仕入先"]), iNo = col(["手配番号"]), iCount = col(["手配残件数"]);
    let extracted = null;
    const items = {};
    for (const row of rows.slice(h + 1)) {
      if (!row) continue;
      const raw = str(row[iPart]);
      const m = raw.match(/^(\d{4}\/\d{1,2}\/\d{1,2})(?:\s+\d{1,2}:\d{2})?\s*抽出/);
      if (m) { extracted = extracted || dateOf(m[1]); continue; }
      const k = partKey(raw);
      if (!k || raw.length > 60) continue;
      const stock = {};
      for (const j of stockCols) { const q = numOf(row[j]); stock[str(header[j])] = q || 0; }
      const count = iCount >= 0 ? numOf(row[iCount]) || 0 : 0;
      const it = { partNo: raw, type: "材料", name: "", unit: "", stock, open: 0, openCount: count, nextEta: null, orders: [] };
      const q = iQty >= 0 ? numOf(row[iQty]) : null;
      if (count > 0 && q) {
        const reply = iReply >= 0 ? dateOf(row[iReply]) : null, due = iDue >= 0 ? dateOf(row[iDue]) : null;
        it.orders.push({ poNo: iNo >= 0 ? str(row[iNo]) : "", open: q, eta: reply || due, answered: !!reply, loc: "", supplier: iSup >= 0 ? str(row[iSup]) : "" });
        it.summaryOnly = true; // replaced by the history sheet when it is there
      }
      items[k] = it;
    }
    const hist = names.find(n => pronesHistoryHeader(sheets[n]) >= 0);
    let histOrders = 0;
    if (hist) {
      const hr = sheets[hist], hh = pronesHistoryHeader(hr), hk = hr[hh].map(colKey), c = n => hk.indexOf(n);
      const iP = c("材料番号"), iN = c("手配番号"), iD = c("手配納期"), iR = c("回答納期"), iQ = c("手配数"), iRc = c("受入数"), iDone = c("完納区分"), iOpen = c("手配残"), iLoc = c("在庫場所"), iS = c("仕入先");
      const seen = new Set();
      for (const row of hr.slice(hh + 1)) {
        if (!row) continue;
        const k = partKey(row[iP]);
        if (!k) continue;
        const isOpen = iOpen >= 0 ? str(row[iOpen]) !== "" : str(row[iDone]) === "0";
        if (!isOpen) continue;
        const open = (numOf(row[iQ]) || 0) - (iRc >= 0 ? numOf(row[iRc]) || 0 : 0);
        if (open <= 0) continue;
        const it = items[k] || (items[k] = { partNo: str(row[iP]), type: "材料", name: "", unit: "", stock: {}, open: 0, openCount: 0, nextEta: null, orders: [] });
        if (!seen.has(k)) { seen.add(k); it.orders = []; delete it.summaryOnly; }
        const reply = iR >= 0 ? dateOf(row[iR]) : null, due = iD >= 0 ? dateOf(row[iD]) : null;
        it.orders.push({ poNo: iN >= 0 ? str(row[iN]) : "", open, eta: reply || due, answered: !!reply, loc: iLoc >= 0 ? str(row[iLoc]) : "", supplier: iS >= 0 ? str(row[iS]) : "" });
        histOrders++;
      }
    }
    // the extract's own SQL sheet: does it also take parts with open orders but no stock (stock_and_orders_for_parts_all.sql
    // with the 手配残 condition)? Then a part missing from the file has no open S3000 / S4000 order either.
    const sqlText = names.filter(n => /sql/i.test(n)).map(n => sheets[n].map(r => (r || []).map(str).join(" ")).join("\n")).join("\n");
    const withOrderParts = /TB_材料手配残情報[\s\S]{0,200}F_手配完納区分\s*\)?\s*=\s*'0'/.test(sqlText.split(/SELECT\s+'ORD'/i)[0]);
    const locs = new Set(stockCols.map(j => str(header[j])));
    for (const it of Object.values(items)) {
      it.orders.sort((a, b) => (a.eta || "9999") < (b.eta || "9999") ? -1 : 1);
      it.open = it.orders.reduce((s, o) => s + o.open, 0);
      it.openCount = Math.max(it.openCount, it.orders.length);
      it.nextEta = (it.orders.find(o => o.eta) || {}).eta || null;
      it.orders.forEach(o => o.loc && locs.add(o.loc));
    }
    return { format: "stock-orders", items, rows: Object.keys(items).length, sheet: main, withOrderParts, historySheet: hist || "", historyOrders: histOrders, extracted,
      stockColumns: stockCols.map(j => str(header[j])), locations: [...locs].sort(),
      columns: { part: str(header[iPart]), open: hist ? "手配数 − 受入数 (手配残 ○)" : "手配数", eta: hist ? "回答納期, else 手配納期" : "納期回答, else 手配納期" } };
  }

  /**
   * Export invoice workbook from the company to the factory (輸出03_インボイス(通関), e.g. IV2612A004.xlsx; sheets: { name: rows }):
   *   AS…  attached sheet: INVOICE NO. / DATE / BY (e.g. "C_FDX-NCOO") / VESSEL / AWB NO. above the line table
   *        CONTROL NO. | PACKAGE NO. | CARTON NO. | PART NO. | PART NAME | ORIGIN | QTY | UNIT | … (ends at the TOTAL row)
   *   IV…  invoice: SAILING ON OR ABOUT (ship date), VESSEL OR (e.g. FEDEX EXPRESS)
   * -> { invoiceNo, date, sailing, by, vessel, mode: "air" | "sea", lines: [ { key, partNo, name, qty, unit } ] }.
   * mode = "air" when BY / VESSEL names a courier or air (FedEx, DHL, UPS, AWB, AIR, H/C), else "sea".
   */
  function labelValue(rows, label) {
    const want = colKey(label);
    for (let i = 0; i < rows.length && i < 60; i++) {
      const row = rows[i] || [];
      for (let j = 0; j < row.length; j++) {
        if (colKey(row[j]) !== want) continue;
        for (let c = j + 1; c < row.length; c++) if (str(row[c])) return row[c];
        for (let d = 1; d <= 2; d++) { const nx = rows[i + d] || []; for (let c = j; c < nx.length; c++) if (str(nx[c])) return nx[c]; }
      }
    }
    return "";
  }
  function invoiceLineHeader(rows) {
    for (let i = 0; i < Math.min(30, (rows || []).length); i++) {
      const k = (rows[i] || []).map(colKey);
      if (k.includes("partno") && k.includes("qty") && (k.includes("controlno") || k.includes("cartonno") || k.includes("partname"))) return i;
    }
    return -1;
  }
  /** Invoice number rule: IV + YYMM + A (air) / S (sea) + number, e.g. IV2611A046 = air no. 46 of Nov 2026. */
  function invoiceMode(no) { const m = str(no).toUpperCase().match(/^IV\d{4}([AS])\d+/); return m ? (m[1] === "A" ? "air" : "sea") : null; }
  /** Forwarder with its own transit time, from BY / VESSEL / AWB text: "kwe" (Kintetsu World Express), else null. */
  function invoiceCarrier(text) { return /(^|[^A-Z])KWE([^A-Z]|$)|KINTETSU/i.test(str(text)) ? "kwe" : null; }
  function isInvoiceWorkbook(sheets) { return Object.values(sheets || {}).some(r => invoiceLineHeader(r) >= 0); }
  function parseInvoiceWorkbook(sheets, fileName) {
    const names = Object.keys(sheets || {});
    const attached = names.find(n => invoiceLineHeader(sheets[n]) >= 0);
    if (!attached) throw new Error("No invoice line sheet (PART NO. / QTY) found.");
    const rows = sheets[attached], h = invoiceLineHeader(rows), keys = rows[h].map(colKey);
    const iP = keys.indexOf("partno"), iN = keys.indexOf("partname"), iQ = keys.indexOf("qty"), iU = keys.indexOf("unit");
    const lines = [];
    for (const row of rows.slice(h + 1)) {
      if (!row) continue;
      if (row.some(c => /^total$/i.test(str(c)))) break;
      const partNo = str(row[iP]), q = numOf(row[iQ]), key = partKey(partNo);
      if (!key || !q) continue;
      lines.push({ key, partNo, name: iN >= 0 ? str(row[iN]) : "", qty: q, unit: iU >= 0 ? str(row[iU]) : "" });
    }
    const all = names.map(n => sheets[n]);
    const val = label => { for (const r of [rows].concat(all)) { const v = labelValue(r, label); if (str(v)) return v; } return ""; };
    const invoiceNo = str(val("INVOICE NO.")) || str(fileName).replace(/\.[^.]+$/, "");
    const date = dateOf(val("DATE"));
    const sailing = dateOf(val("SAILING ON OR ABOUT")) || date;
    const by = str(val("BY")), vessel = str(val("VESSEL OR")) || str(val("VESSEL / AWB NO."));
    // air / sea: the invoice number (IV2611A046 = air, IV2612S001 = sea), else a courier / air named in BY / VESSEL
    const awb = str(val("AWB NO."));
    // forwarders with their own transit time (KWE = Kintetsu World Express) come first, then the invoice number
    const mode = invoiceCarrier(by + " " + vessel + " " + awb + " " + str(fileName)) || invoiceMode(invoiceNo) || invoiceMode(fileName) || invoiceMode(fileName) || (/(fdx|fedex|dhl|ups|ems|awb|\bair\b|h\/c|hand ?carry)/i.test(by + " " + vessel + " " + str(val("AWB NO."))) ? "air" : "sea");
    return { invoiceNo, date, sailing, by, vessel, awb, mode, sheet: attached, lines };
  }

  /**
   * Check every BOM line: factory stock, then PRONES warehouse stock, then open purchase orders.
   * bom:   [ { partNo, companyPn, description, category, qty (per harness), unit, leadTimeDays } ]
   * data:  { stock: parseStockTable().items | null,                       factory stock (at the shop: ready today)
   *          prones: parsePronesItems().items | null, pronesUse: ["S3000", ...] stock columns counted,
   *          orders: parseOrdersTable().orders | null,                     PO lines with their own ETA (optional)
   *          transitDays: PRONES warehouse / supplier -> factory days (added to PRONES stock and order dates) }
   * order: { qty (harnesses), needBy: "YYYY-MM-DD" (materials needed at the shop), today: "YYYY-MM-DD" }
   * A line is ready on the date the sources used to cover its need have all arrived. With the 品目検索 list only the
   * next delivery date of the 残数 is known: when several orders are open (残件数 > 1) the date is flagged as uncertain.
   * status per line: "stock" (factory stock) | "prones" (PRONES stock, shipped to the factory, in time) | "ordered" (open
   *   orders, in time) | "late" (ready after needBy) | "short" (all sources not enough) | "no-eta" (needed order has no
   *   date) | "not-found" (not in the loaded PRONES list) | "unknown" (no BOM qty)
   * A line whose BOM unit cannot be converted to the stock unit (e.g. a wire in Pcs vs stock in Mtr) is checked for
   * "in stock or not" only (presenceOnly: the first source with any quantity covers it).
   * "incomplete": part number with "?" (not fully read by the Analyzer) - checked by hand, out of the ready date.
   * data.transit: shipments on their way to the factory (export invoices), used after factory stock, together with PRONES
   *   stock in date order (status "transit").
   * "skipped": part number / description contains a data.skip entry (e.g. "Barcode") - not checked.
   * Summary: readyDate = latest line ready date (null when a line has no date; latestKnown = latest of the dated lines),
   * delayDays = (readyDate or latestKnown) − needBy, ≥ 0. Overall status: "ready" | "check" | "action" | "late" | "blocked"
   * | "no-data" (nothing loaded) | "no-bom".
   */
  function checkMaterials(bom, data, order) {
    const d = data || {};
    // items not checked (e.g. "Barcode": standard factory items made in-house): matched case-insensitively anywhere in the
    // part number or description
    const skip = (Array.isArray(d.skip) ? d.skip : []).map(x => str(x).toLowerCase()).filter(Boolean);
    const stock = d.stock || null, stockInfo = d.stockInfo || {}, prones = d.prones || null, orders = Array.isArray(d.orders) ? d.orders : null;
    const use = Array.isArray(d.pronesUse) ? d.pronesUse : null, transit = Math.max(0, Number(d.transitDays) || 0);
    const qty = Math.max(1, Number(order && order.qty) || 1), needBy = order && order.needBy, today = (order && order.today) || null;
    const later = (iso, days) => iso && days ? addDays(iso, days) : iso;
    const byPart = {};
    for (const o of orders || []) for (const k of o.keys || [o.part]) (byPart[k] = byPart[k] || []).push(o);
    // in transit to the factory (export invoices): [ { key, partNo, qty, unit, arrival, invoiceNo, mode } ]
    const byTransit = {};
    for (const t of Array.isArray(d.transit) ? d.transit : []) (byTransit[t.key] = byTransit[t.key] || []).push(t);
    // colour-order fallback (colourKey): alternate key -> the source's own keys, used only when no exact match
    const altIndex = (obj, rawOf) => { const m = {}; for (const k of Object.keys(obj || {})) { const c = colourKey(rawOf(k)); if (c) (m[c] = m[c] || []).push(k); } return m; };
    const stockAlt = stock ? altIndex(stock, k => (stockInfo[k] || {}).id || k) : {};
    const pronesAlt = prones ? altIndex(prones, k => prones[k].partNo || k) : {};
    const transitAlt = {};
    for (const t of Array.isArray(d.transit) ? d.transit : []) { const c = colourKey(t.partNo); if (c && !(transitAlt[c] || []).includes(t.key)) (transitAlt[c] = transitAlt[c] || []).push(t.key); }
    const altFind = (alts, idx) => { for (const c of alts) if (idx[c] && idx[c].length === 1) return idx[c][0]; return null; };
    // the same part on several BOM lines needs their total
    const lines = [], seen = {};
    for (const b of bom || []) {
      const pieces = partPieces(b.companyPn).concat(partPieces(b.partNo));
      const keys = [...new Set(pieces.map(partKey).filter(Boolean))];
      if (!keys.length) continue;
      const per = numOf(b.qty);
      const id = keys[0];
      if (seen[id]) { const l = seen[id]; l.perUnit = l.perUnit === null || per === null ? null : l.perUnit + per; l.bomLines++; continue; }
      const l = { partNo: str(b.partNo), companyPn: str(b.companyPn), description: str(b.description), category: str(b.category), unit: str(b.unit),
        leadTimeDays: numOf(b.leadTimeDays), keys, alts: pieces.map(colourKey).filter(Boolean), perUnit: per, bomLines: 1 };
      seen[id] = l; lines.push(l);
    }
    const out = lines.map(l => {
      const need = l.perUnit === null ? null : Math.round(l.perUnit * qty * 1000) / 1000;
      // every listed part found (several when the BOM cell lists more than one), else the colour-order fallback
      const skExact = stock ? l.keys.filter(k => k in stock) : [], pkExact = prones ? l.keys.filter(k => k in prones) : [];
      const sks = skExact.length ? skExact : [altFind(l.alts, stockAlt)].filter(Boolean);
      const pks = pkExact.length ? pkExact : [altFind(l.alts, pronesAlt)].filter(Boolean);
      const sk = sks[0] || null, pk = pks[0] || null;
      const colourMatch = [];
      if (sk && !skExact.length) colourMatch.push("stock");
      if (pk && !pkExact.length) colourMatch.push("prones");
      const tKeys = l.keys.some(k => byTransit[k]) ? l.keys : l.keys.concat(altFind(l.alts, transitAlt) || []);
      if (tKeys.length > l.keys.length) colourMatch.push("transit");
      // several PRONES items: one combined item (stock per warehouse, open orders and their lines added up)
      const pi = pks.length > 1 ? mergeProNES(pks.map(k => prones[k])) : pk ? prones[pk] : null;
      // stock quantities are converted into the BOM unit (e.g. factory "Mtr" for a BOM line in mm)
      const units = [];
      const conv = (q, u) => { const f = unitFactor(u, l.unit); if (f === null) { units.push(u); return q || 0; } return q ? Math.round(q * f * 1000) / 1000 : 0; };
      const si = sk ? stockInfo[sk] || {} : {};
      // factory stock of every matched part, each converted from its own unit
      const stockParts = sks.map(k => ({ id: (stockInfo[k] || {}).id || k, qty: conv(Number(stock[k]) || 0, (stockInfo[k] || {}).unit), unit: (stockInfo[k] || {}).unit || "", location: (stockInfo[k] || {}).location || "" }));
      const factory = Math.round(stockParts.reduce((t, x) => t + x.qty, 0) * 1000) / 1000;
      const pStock = pi ? conv(Object.keys(pi.stock).filter(c => !use || use.includes(c)).reduce((s, c) => s + (Number(pi.stock[c]) || 0), 0), pi.unit || si.unit || "") : 0;
      // PRONES has no unit: the factory stock's U/M of the same item is used
      const pUnit = pi ? pi.unit || si.unit || "" : "";
      const pOpen = pi ? conv(pi.open, pUnit) : 0;
      // purchase orders: the PO list (own ETAs), else the 品目検索 backlog (残数, next delivery 次の納期)
      const pos = [], seenPo = new Set();
      for (const k of l.keys) for (const o of byPart[k] || []) if (!seenPo.has(o)) { seenPo.add(o); pos.push({ poNo: o.poNo, open: o.open, eta: o.eta }); }
      // per-order lines (PRONES 在庫・手配 workbook): only orders delivered into a counted warehouse (same ticks as the
      // stock); the others are listed as not counted
      const otherOrders = [];
      if (!pos.length && pi && Array.isArray(pi.orders)) for (const o of pi.orders) {
        const line = { poNo: o.poNo, open: conv(o.open, pUnit), eta: o.eta, answered: o.answered, loc: o.loc, supplier: o.supplier, count: pi.summaryOnly ? pi.openCount : 0 };
        if (!use || !o.loc || use.includes(o.loc)) pos.push(line); else otherOrders.push(line);
      }
      else if (!pos.length && pi && pi.open > 0) pos.push({ poNo: pi.openCount > 1 ? `${pi.openCount} open orders` : "open order", open: pOpen, eta: pi.nextEta, count: pi.openCount });
      pos.sort((a, b) => (a.eta || "9999") < (b.eta || "9999") ? -1 : (a.eta || "9999") > (b.eta || "9999") ? 1 : 0);
      const onOrder = pos.reduce((s, o) => s + o.open, 0);
      const ships = [], seenT = new Set();
      for (const k of tKeys) for (const t of byTransit[k] || []) if (!seenT.has(t)) { seenT.add(t); ships.push({ invoiceNo: t.invoiceNo, qty: conv(t.qty, t.unit || si.unit || ""), arrival: t.arrival, mode: t.mode, awaiting: !!t.awaiting }); }
      ships.sort((a, b) => (a.arrival || "") < (b.arrival || "") ? -1 : 1);
      const inTransit = ships.reduce((s, t) => s + t.qty, 0);
      const r = Object.assign({}, l, { transit: ships, inTransit, transitUsed: [], need, stock: factory, stockFound: !!sk, stockId: stockParts.map(x => x.id).join(", "), stockParts, stockUnit: si.unit || "", location: [...new Set(stockParts.map(x => x.location).filter(Boolean))].join(", "),
        unitMismatch: [...new Set(units)], colourMatch, openOrders: pos, otherOrders, prones: pi ? { partNo: pi.partNo, stock: pi.stock, counted: pStock, open: pi.open, openCount: pi.openCount, nextEta: pi.nextEta, unit: pi.unit } : null,
        pronesStock: pStock, onOrder, pos: [], used: [], readyDate: null, status: "unknown", shortBy: 0, etaUncertain: false });
      delete r.keys; delete r.alts;
      const text = (r.partNo + " " + r.companyPn + " " + r.description).toLowerCase();
      const skipBy = skip.find(x => text.includes(x));
      if (skipBy) { r.status = "skipped"; r.skippedBy = skipBy; return r; }
      // a part number the Analyzer could not read completely ("COT-F-D?-B": "?" for an unread size) cannot match any stock
      if (/[?？]/.test(r.partNo + r.companyPn)) { r.status = "incomplete"; return r; }
      if (need === null) return r;
      // BOM unit not convertible to the stock unit (e.g. a wire as "3 Pcs" while stock is in Mtr, until the Analyzer gives
      // lengths for every drawing): only "in stock or not" is checked - the first source with any quantity covers it
      r.presenceOnly = r.unitMismatch.length > 0;
      const target = r.presenceOnly ? Number.MIN_VALUE : need;
      // sources in order: factory stock (today); then in-transit shipments (arrival) and PRONES stock (today + transit),
      // earliest first (a shipment first on the same day: it is already on its way); then purchase orders (ETA + transit)
      const mid = ships.map(t => ({ kind: "transit", qty: t.qty, date: t.arrival && today && t.arrival < today ? today : t.arrival, ship: t }))
        .concat([{ kind: "prones", qty: pStock, date: later(today, transit) }])
        .sort((a, b) => (a.date || "") < (b.date || "") ? -1 : (a.date || "") > (b.date || "") ? 1 : a.kind === "transit" ? -1 : 1);
      const sources = [{ kind: "stock", qty: factory, date: today }].concat(mid)
        .concat(pos.map(o => ({ kind: "ordered", qty: o.open, date: o.eta ? later(o.eta < today ? today : o.eta, transit) : null, po: o })));
      let have = 0, noEta = false;
      for (const src of sources) {
        if (have >= target) break;
        if (!(src.qty > 0)) continue;
        have += src.qty; r.used.push(src.kind);
        if (src.ship) r.transitUsed.push(src.ship);
        if (src.po) { r.pos.push(src.po); if (src.po.count > 1 && !r.presenceOnly) r.etaUncertain = true; }
        if (!src.date) { noEta = true; continue; }
        if (!r.readyDate || src.date > r.readyDate) r.readyDate = src.date;
      }
      if (have < target) {
        r.shortBy = r.presenceOnly ? 0 : Math.round((need - have) * 1000) / 1000;
        if (prones && !pi && !sk && !ships.length) { r.status = "not-found"; r.readyDate = null; return r; }
        r.status = "short";
        // not ordered yet: the part's purchase LT (from the BOM), if known, gives an estimated date
        r.readyDate = r.leadTimeDays !== null && today ? later(addDays(today, r.leadTimeDays), transit) : null;
        r.estimated = r.readyDate !== null;
        return r;
      }
      if (noEta) { r.status = "no-eta"; r.readyDate = null; return r; }
      const last = r.used.includes("ordered") ? "ordered" : r.used.includes("prones") ? "prones" : r.used.includes("transit") ? "transit" : r.used[r.used.length - 1];
      r.status = needBy && r.readyDate > needBy ? "late" : last;
      return r;
    });
    const unitIssues = out.filter(r => r.unitMismatch.length).length;
    const counts = { stock: 0, transit: 0, prones: 0, ordered: 0, late: 0, short: 0, "no-eta": 0, "not-found": 0, unit: 0, unknown: 0, incomplete: 0, skipped: 0 };
    out.forEach(r => counts[r.status]++);
    const dated = out.filter(r => !["unknown", "unit", "incomplete", "skipped"].includes(r.status));
    const undated = dated.some(r => !r.readyDate);
    const readyDate = !dated.length || undated ? null : dated.reduce((m, r) => (r.readyDate > m ? r.readyDate : m), today || dated[0].readyDate);
    // with undated lines the date is only a lower bound: latestKnown / delayDays say "at least"
    const latestKnown = dated.filter(r => r.readyDate).reduce((m, r) => (!m || r.readyDate > m ? r.readyDate : m), null);
    const ref = readyDate || latestKnown;
    const delayDays = ref && needBy && ref > needBy ? Math.round((isoToUTC(ref) - isoToUTC(needBy)) / 86400000) : 0;
    const toOrder = out.filter(r => r.status === "short" && r.estimated).length;
    const blocked = counts.short - toOrder + counts["no-eta"] + counts["not-found"];
    // blocked: a line has no ready date (short without a purchase LT, an order without a date, not in the PRONES list);
    // late: ready after needBy; action: parts still to be ordered but in time; check: lines without a BOM quantity
    return {
      status: !out.length ? "no-bom" : !stock && !prones && !orders ? "no-data" : blocked ? "blocked" : delayDays ? "late" : toOrder ? "action" : counts.unknown || counts.unit || counts.incomplete ? "check" : "ready",
      toOrder, blocked, unitIssues, transitDays: transit, uncertain: out.filter(r => r.etaUncertain).length,
      hasStock: !!stock, hasTransit: Array.isArray(d.transit), hasProNES: !!prones, hasOrders: !!orders, needBy, qty, readyDate, latestKnown, delayDays, counts, lines: out
    };
  }


  /*
   * Recalibrate the master data from past finished orders (Tracker feed `leadTimes`:
   * [{ lt: actual days start -> FG, req: customer's requested days (optional), cct, qty, c: customer (optional), t: WP type }]).
   * Keeps the formula LT = (Base + Drawing + Difficulty buffer + Specials) x Qty factor and fits:
   *   - Base days per CCT range (target quantile of the implied base, never decreasing with CCT),
   *   - Qty factors per quantity range (the first range keeps its factor; never decreasing with qty),
   *   - a suggested customer level (difficulty buffer closest to the customer's typical extra days).
   * Branch count and specials of past orders are not known: drawing days of the CCT range and the customer's level are used.
   * opts: { target: "median" | "safe" | "request", minOrders: 5 }
   *   median = what orders usually take, safe = 75% of orders finish within it, request = what customers ask for.
   */
  function quantileOf(values, q) {
    const v = values.slice().sort((a, b) => a - b);
    if (!v.length) return null;
    const p = (v.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p);
    return v[lo] + (v[hi] - v[lo]) * (p - lo);
  }
  function calibrate(leadTimes, m, opts) {
    const o = Object.assign({ target: "median", minOrders: 5 }, opts || {});
    const q = o.target === "safe" ? 0.75 : 0.5;
    const custLevel = name => { const c = name ? findCustomer(m, name) : null; return c ? Number(c[1]) : null; };
    const bufferOf = lvl => { const d = lvl === null ? null : findDifficulty(m, lvl); return d && d.buffer !== null ? Number(d.buffer) : 0; };
    const rows = (Array.isArray(leadTimes) ? leadTimes : []).map(x => {
      const cct = Number(x && x.cct), qty = Number(x && x.qty), lt = Number(x && x.lt), req = Number(x && x.req);
      if (!(cct >= 1) || !(qty >= 1) || !(lt >= 1)) return null;
      const ci = m.cct.findIndex(r => inRange(cct, r)), qi = m.quantityFactors.findIndex(r => inRange(qty, r));
      if (ci < 0 || qi < 0) return null;
      const lvl = custLevel(x.c);
      return { cct, qty, lt, req: req >= 1 ? req : null, c: x.c || null, lvl, ci, qi, fixed: m.cct[ci].drawingDays + bufferOf(lvl),
        target: o.target === "request" ? (req >= 1 ? req : null) : lt };
    }).filter(Boolean);
    const used = rows.filter(r => r.target !== null);
    const base = m.cct.map(r => r.baseDays), factor = m.quantityFactors.map(r => Number(r.factor));
    const formulaOf = (r, b, f) => b[r.ci] === null ? null : (b[r.ci] + r.fixed) * f[r.qi];
    // Alternate: bases given factors, then factors given bases.
    for (let it = 0; it < 4; it++) {
      m.cct.forEach((rule, i) => {
        const v = used.filter(r => r.ci === i).map(r => r.target / factor[r.qi] - r.fixed);
        if (v.length >= o.minOrders && rule.baseDays !== null) base[i] = Math.max(0, Math.round(quantileOf(v, q)));
      });
      for (let i = 1; i < base.length; i++) if (base[i] !== null && base[i - 1] !== null) base[i] = Math.max(base[i], base[i - 1]);
      m.quantityFactors.forEach((rule, i) => {
        if (i === 0) return;
        const v = used.filter(r => r.qi === i && base[r.ci] !== null && base[r.ci] + r.fixed > 0).map(r => r.target / (base[r.ci] + r.fixed));
        if (v.length >= o.minOrders) factor[i] = Math.round(quantileOf(v, 0.5) * 100) / 100;
      });
      for (let i = 1; i < factor.length; i++) factor[i] = Math.max(factor[i], factor[i - 1]);
    }
    const score = (b, f, key) => {
      const e = used.map(r => { const lt = formulaOf(r, b, f); return lt === null ? null : Math.ceil(lt) - r[key]; }).filter(v => v !== null && !Number.isNaN(v));
      const abs = e.map(Math.abs);
      return { n: e.length, bias: e.length ? Math.round(quantileOf(e, 0.5)) : null, mae: e.length ? Math.round(abs.reduce((s, v) => s + v, 0) / e.length) : null,
        within7: e.length ? Math.round(100 * abs.filter(v => v <= 7).length / e.length) : null };
    };
    // How often the formula would promise no later than the customer asked (orders with a request).
    const meets = (b, f) => { const w = rows.filter(r => r.req !== null && formulaOf(r, b, f) !== null); return w.length ? Math.round(100 * w.filter(r => Math.ceil(formulaOf(r, b, f)) <= r.req).length / w.length) : null; };
    const oldBase = m.cct.map(r => r.baseDays), oldFactor = m.quantityFactors.map(r => Number(r.factor));
    const bands = m.cct.map((rule, i) => {
      const g = rows.filter(r => r.ci === i), med = k => { const v = g.map(r => r[k]).filter(v => v !== null); return v.length ? Math.round(quantileOf(v, 0.5)) : null; };
      const f = g.map(r => formulaOf(r, oldBase, oldFactor)).filter(v => v !== null);
      return { label: rule.label, n: g.length, nTarget: used.filter(r => r.ci === i).length, actual: med("lt"), fast: g.length ? Math.round(quantileOf(g.map(r => r.lt), 0.25)) : null,
        request: med("req"), formula: f.length ? Math.round(quantileOf(f, 0.5)) : null, baseDays: oldBase[i], suggested: base[i], changed: base[i] !== oldBase[i] };
    });
    const qtyBands = m.quantityFactors.map((rule, i) => ({ label: rule.label, n: used.filter(r => r.qi === i).length, factor: oldFactor[i], suggested: factor[i], changed: factor[i] !== oldFactor[i] }));
    // Customer level: typical extra days over the fitted formula without a buffer -> closest difficulty buffer.
    const customers = [];
    const names = [...new Set(used.map(r => r.c).filter(Boolean))];
    for (const name of names) {
      const c = findCustomer(m, name); if (!c) continue;
      const g = used.filter(r => r.c === name && base[r.ci] !== null);
      if (g.length < o.minOrders) continue;
      const extra = Math.round(quantileOf(g.map(r => r.target / factor[r.qi] - base[r.ci] - m.cct[r.ci].drawingDays), q));
      const levels = m.difficulty.filter(d => d.buffer !== null);
      const best = levels.reduce((a, d) => (!a || Math.abs(d.buffer - extra) < Math.abs(a.buffer - extra) ? d : a), null);
      customers.push({ name: c[0], n: g.length, level: Number(c[1]), extraDays: extra, suggested: best ? best.level : Number(c[1]), changed: best && best.level !== Number(c[1]) });
    }
    const keyOf = o.target === "request" ? "req" : "lt";
    return {
      target: o.target, quantile: q, orders: rows.length, used: used.length, withRequest: rows.filter(r => r.req !== null).length,
      bands, qtyBands, customers,
      before: Object.assign(score(oldBase, oldFactor, keyOf), { meetsRequest: meets(oldBase, oldFactor) }),
      after: Object.assign(score(base, factor, keyOf), { meetsRequest: meets(base, factor) }),
      // customers usually ask for less than even the fastest quarter of real orders: parameters alone cannot close it
      gap: (() => { const r = rows.filter(x => x.req !== null); if (r.length < o.minOrders) return null;
        const req = Math.round(quantileOf(r.map(x => x.req), 0.5)), fast = Math.round(quantileOf(rows.map(x => x.lt), 0.25)), med = Math.round(quantileOf(rows.map(x => x.lt), 0.5));
        return { request: req, actual: med, fast, belowFast: req < fast }; })()
    };
  }
  /** A copy of the master data with the calibration applied (customers only when withCustomers). */
  function applyCalibration(m, cal, withCustomers) {
    const out = clone(m);
    cal.bands.forEach((b, i) => { if (b.changed && out.cct[i] && out.cct[i].baseDays !== null) { out.cct[i].baseDays = b.suggested; out.cct[i].baseWeeks = Math.round(b.suggested / 7 * 10) / 10; } });
    cal.qtyBands.forEach((b, i) => { if (b.changed && out.quantityFactors[i]) out.quantityFactors[i].factor = b.suggested; });
    if (withCustomers) cal.customers.forEach(c => { if (!c.changed) return; const x = findCustomer(out, c.name); if (x) x[1] = c.suggested; });
    return out;
  }

  return { INPUT_SCHEMA, DEFAULT_MASTER, ANALYZER_HINTS, fromAnalyzerResult, analyzerWorkbookToResult, clone, normalizeMaster, findCustomer, findBranchLevel, findDifficulty, parseInput, calcLeadTime, rocketPlan, calibrate, applyCalibration, planCapacity, planRocket, planBackward, addDays, nextWorkday, addWorkdays,
    MATERIAL_COLUMNS, partKey, colourKey, unitFactor, isInvoiceWorkbook, parseInvoiceWorkbook, invoiceMode, invoiceCarrier, parseStockTable, isPronesStockWorkbook, parsePronesStockWorkbook, parseOrdersTable, parsePronesItems, isPronesItemList, checkMaterials };
});
