# Manufacturing Lead Time Calculator v2

Static PWA for GitHub Pages.

## Deploy to GitHub Pages

1. Create a new GitHub repository, for example `manufacturing-lt`.
2. Upload these files to the repository root:
   - `index.html`
   - `manifest.json`
   - `sw.js`
   - `icon.svg`
   - `lt-core.js`
3. In GitHub: **Settings → Pages**.
4. Under **Build and deployment**, select **Deploy from a branch**.
5. Select `main` and `/ (root)`, then Save.
6. GitHub will provide the Pages URL.

## Notes

- No backend is required.
- Master data and history are stored in the user's browser using localStorage.
- Use Master Data → Export JSON to back up the rules.
- Use History → Export CSV to export calculations.
- Current ETD calculation uses calendar days.


## V2.3 update
- Added **Back to Top** navigation for History and Master Data pages.
- Bumped the service-worker cache to `mfg-lt-v2-3`.

## V2.4 update
- Added **Set Current Data as Default** in Master Data. The saved data is used by **Reset Master Data to Default** (and for a fresh start) instead of the built-in rules.
- Added **Restore Factory Default** to remove the saved custom default and go back to the built-in rules.
- The custom default is stored in this browser only (localStorage). Use Export JSON to share it with other devices.
- Bumped the service-worker cache to `mfg-lt-v2-4`.

## V2.5 update
- Added **Branch Count** input to the calculator.
- Branch count maps to a level (0–10 → L1, 11–30 → L2, 31–60 → L3, >60 → L4), editable in Master Data → Branch Count Levels.
- The applied difficulty level is the **higher** of the customer level and the branch count level; its buffer is used in the LT.
- History and CSV export now include branch count and branch level.
- Older saved/exported master data without branch levels gets the default branch levels automatically.
- Bumped the service-worker cache to `mfg-lt-v2-5`.

## V2.6 update — BOM Analyzer integration prep
- Moved the master-data defaults and the lead-time formula into **`lt-core.js`** (no UI code), so the calculator and a future BOM analyzer / drawing-recognition tool share one formula. Results are unchanged (checked against 504 input combinations).
- **Input contract** `manufacturing-lt/input@1` (see the About tab for the full example and a downloadable sample):
  `customer`, `wireCount` (= CCT count), `branchCount`, `qty`, `startDate`, `specials`, plus optional `source` (`tool`, `drawingNo`, `revision`, `detected`, `bom`).
- **Load from BOM / Drawing JSON** button on the Calculator tab, and pre-fill by link, e.g.
  `index.html?wireCount=180&branchCount=25&customer=KOBELCO&qty=20&specials=Marker,Braiding&drawingNo=WH-12345`.
  Values are filled in only; a person checks them and presses Calculate. Unknown customers or special treatments are shown as warnings.
- Pre-filled fields are tagged **auto**, and change to **edited** when someone corrects them. History and CSV record the drawing number and input source (manual / auto / edited fields).
- BOM part lead times are shown (longest part LT) but **not yet added** to the LT — the rule for combining material and manufacturing LT is still to be decided.
- Fixed: the default start date and the ETD saved in History could be one day early in time zones ahead of UTC (e.g. Japan, Indonesia).
- Editing Master Data no longer clears the selected customer and special treatments on the Calculator tab.
- Bumped the service-worker cache to `mfg-lt-v2-6` and added `lt-core.js` to the offline cache.

Using the formula from another app:
```js
// <script src="lt-core.js"></script>  or  const LTCore = require("./lt-core.js")
const master = LTCore.normalizeMaster(LTCore.clone(LTCore.DEFAULT_MASTER));
const { inputs, warnings } = LTCore.parseInput(payload, master);
const result = LTCore.calcLeadTime(inputs, master); // { status: "ok" | "review" | "error", totalLT, etd, ... }
```
- Kept one **Set Current Data as Default** implementation (status line + Restore Factory Default). A default saved with the earlier ★ version (`mfg_ltc_user_default_master`) is migrated automatically on first load.

## V2.7 update — Production capacity check (ASSY FINDER link)
- New **WP Type** input (P / E / - / /, or Any) on the Calculator tab.
- **Master Data → Production Capacity**: paste the ASSY FINDER web app link (`…/exec`) and press **Save & Test**. Saved in this browser only.
- After a calculation, the result card shows a **Capacity-based ETD**: the first weekly ETD on or after the formula ETD whose free capacity fits the order (CCT × Qty).
  - Capacity per ETD = ASSY FINDER's average weekly CCT × QTY reaching FG for that WP type (last 12 weeks; "Any" = total capacity).
  - Booked = CCT × QTY of unfinished items already on that ETD (ETDs in the same week share one week's capacity). Unfinished items with a past ETD are booked in the current week.
  - An order bigger than one week's capacity is flagged with the number of weeks it needs.
- The feed (`?api=capacity`, schema `assy-finder/capacity@1`) has only totals per WP type and ETD — no item or customer details. JSON is tried first, then JSONP.
- History and CSV export now include WP Type, Capacity ETD and Capacity Note.
- `LTCore.planCapacity(feed, { load, wpType, earliest })` is available for other tools.
- The service worker no longer caches requests to other sites (the capacity feed is always fetched live). Cache bumped to `mfg-lt-v2-7`.

## V2.8 update — Median weekly capacity
- The capacity check now plans with the **median** weekly capacity (a normal week) instead of the average, so batch or catch-up weeks in the FG data no longer inflate it. A WP type made in fewer than half of the weeks still uses the average (its median would be 0).
- The feed sends `capacity[type] = { value, stat, median, average }`; the calculator uses `value` and shows which statistic it is. Older feeds that send only `average` still work.
- Cache bumped to `mfg-lt-v2-8`.

## V2.9 update — PROTO CONTROL naming
- The tools now form one suite, **PROTO CONTROL**: Analyzer (BOM / drawing analyzer) → **Planner** (this calculator) → **Tracker** (formerly ASSY FINDER) → Insight (performance & capacity pages in the Tracker).
- This app is renamed **PROTO CONTROL · Planner** (title, header, PWA name). "ASSY FINDER link" is now **Tracker link**.
- Nothing else changes: saved master data, history and the saved Tracker link stay in place, and the feed id `assy-finder/capacity@1` is kept so existing links keep working.
- Cache bumped to `mfg-lt-v2-9`.

## V3.0 update — Load results from the PROTO CONTROL Analyzer
- The Analyzer is the desktop **Harness BOM Analyzer** (reads the drawing, company parts DB, factory WOS). Its **Quick check** already opens this calculator with a pre-filled link.
- New: **Load BOM Analyzer result / JSON** also takes a finished analysis as a file: `work/<drawing>/result.json` or the exported `<drawing>_BOM.xlsx` (for when the result is on another PC or came by mail).
  - CCT = **process CCT** (factory QTY CCT), else cut wire pieces, else the count printed on the drawing (with a warning: not the factory count).
  - Branch count = **branch segments** (as `calculator_branch_count` in the Analyzer's `quick_customers.json`), else branch points.
  - Customer from the title-block company, else the drawing-number prefix; special treatments from keywords in the drawing notes and BOM lines — the same hints as `quick_customers.json` (`LTCore.ANALYZER_HINTS`).
- The source box shows **how** each value was found (CCT / branch count source, customer, the note that ticked each special treatment). Links can carry this as `cctSource` / `branchSource`.
- Converters are in `lt-core.js`: `LTCore.fromAnalyzerResult(result)` and `LTCore.analyzerWorkbookToResult(sheets)`.
- Excel files are read with SheetJS Community Edition 0.18.5 (`vendor/xlsx.full.min.js`, Apache-2.0, see `vendor/SHEETJS-LICENSE`), loaded only when an .xlsx is chosen.

## V3.1 update — Rocket special treatment
- **Rocket** (−14 days) is a default special treatment. Rocket is a business decision and is not shown on drawings, so it is never ticked automatically: tick it by hand, or send `specials=Rocket` in a link.
- Master data already saved in a browser gets Rocket added once, on the first load of v3.1. Your own changes are kept, and Rocket is not added back if you later rename or change it.
- Special-treatment days can be negative; they are shown as "−14 days".
- Like the other buffers, Rocket's −14 days is added before the quantity factor is applied.

## V3.2 update — Rocket ETD: must achieve, earlier when capacity allows
- **Rocket** is a must-achieve short-lead-time service. The formula ETD with Rocket's −14 days is the **Rocket ETD**: the latest allowed date. It is labelled *🚀 Rocket ETD — must achieve*.
- With the Tracker capacity link, the Planner searches every week from the **earliest possible date** to the Rocket ETD, and suggests the earliest ETD with enough free capacity.
  - The earliest possible date is start + drawing breakdown days for the CCT range + one production week.
  - Normal orders still search *later* than the formula ETD.
- If no week up to the Rocket ETD has room, the Rocket ETD is **kept** with a red warning showing how much capacity is short. If the order alone is bigger than one week's capacity, the warning says to split it instead.
- History records the result in the capacity columns, e.g. "Rocket: 27 days early" or "Rocket: short 200 CCT".
- **Rocket's days come off after the quantity factor, scaled by (2 − factor), never below 0**: a bigger lot is harder to rush.
  - The savings by quantity factor are: 1 pc −14 days, ×1.1 −13, ×1.2 −11, ×1.3 −10, ×1.5 −7.
  - With a factor of 2.0 or more, Rocket saves nothing.
  - This applies to any special treatment with negative days. The *Short-LT reduction* row in the result shows it, e.g. "−7 days (14 × 0.50)".
  - It replaces the v3.1 behaviour, where the −14 was multiplied by the factor.
- Core: `LTCore.calcLeadTime()` returns `rocket: { deadline, floor }`; `LTCore.planRocket(feed, { load, wpType, floor, deadline })`.

## V3.3 update — Backlog carried forward in the capacity check
- Load a week cannot finish is now **carried into the following weeks**. This covers overdue items (backlog, booked in the current week) and weeks booked above capacity. The capacity tables show "incl. N carried in" under Booked CCT.
- Before v3.3, backlog stayed in the current week, and overload beyond one week's capacity was dropped. Later weeks therefore looked freer than they were.
- Needs the updated Tracker (`Code.gs`) or `CapacityFeed.gs`. Both now send **every ETD up to 26 weeks ahead**, not only the next 10. Before, weeks after the 10th ETD date showed 0 booked.
- Items without a date in column J (NO ETD) are still left out.

## V3.4 update — New versions show up on the next visit
- Before v3.4, a browser could keep showing the previous version for up to 10 minutes after a deploy. GitHub Pages lets browsers reuse a page for that long, and the offline cache accepted that copy. This is why Edge and Chrome could show different versions.
- The page is now always checked with GitHub Pages (a small "has it changed?" request), and a new version appears on the next visit.
  - The service worker itself is also checked on every visit.
  - Its offline files are fetched fresh when it installs.
- Offline use is unchanged: without a network the last saved version opens.
- Browsers still on v3.3 need one hard reload (Ctrl+Shift+R), or a wait of about 10 minutes, to get v3.4. After that, updates come through by themselves.

## V3.5 update — Combined WP type P + E
- New **WP Type** choice **P + E (main teams)**. The capacity check plans with both teams together.
  - Capacity is the sum of their weekly capacities.
  - Booked load is both teams' load per ETD, and backlog is carried forward as one.
  - Use it when an order can be split between team P and team E. An order too big for one team often fits both.
- In `lt-core.js`, `wpType` accepts types joined with "+" (e.g. `"P+E"`), so other combinations can be added later.
- The combined capacity adds each team's typical (median) week. When one team uses the average (it builds in fewer than half of the weeks), the stat is shown per team, e.g. "P median, E average".

## V3.6 update — Rocket: find ASSYs to exchange
- When a Rocket order is short of capacity, the Rocket box shows **🔁 FIND ASSYs TO EXCHANGE**. It opens the Tracker's CAPACITY page (sign-in needed) with a **ROCKET EXCHANGE** card.
- The card lists unfinished, non-Rocket ASSYs that meet all of these, most spare days first:
  - their ETD is on or before the Rocket ETD;
  - they are the same WP type(s);
  - their customer due date is at least 7 days after the Rocket ETD, so they can take a later ETD and still be on time.

  It marks the set that frees enough CCT, or says when even all of them are not enough.
- **Master Data → Production Capacity → Tracker page link**: the Tracker you open in the browser. It can be left empty when the capacity link is the Tracker itself.
- Only the Rocket ETD, the CCT short, the WP type and the order's CCT are put in the link. ASSY numbers and customers stay in the Tracker; the public capacity feed still has totals only.
- WP type "-" (e.g. 01-10) is no longer a choice. It is made too rarely (a few CCT a week) to plan with; its load still counts in "Any (total capacity)".

## V3.7 update — Backward planning from a required ETD
- New **Plan From** choice: *Start date → ETD* (as before) or **Required ETD → latest start date**. Use it when the ETD is fixed because it must meet the customer due date.
- The result shows the **latest manufacturing start date** (required ETD − total LT). If that date has passed, it shows in red with the ETD you get when starting today.
- The capacity check searches the ETD weeks from the earliest possible ETD (today + LT) up to the required ETD and picks the **latest week with room**, so production starts as late as possible. Each week shows its own *Start by* date.
- If no week has room, it shows the CCT short and **FIND ASSYs TO EXCHANGE**, with the required ETD as the deadline. If even starting today is too late, it says how many days and suggests shortening the LT or agreeing a new ETD.
- History records the plan mode (`plan: forward | backward`).
- Core: `LTCore.planBackward(feed, { load, wpType, deadline, lt, today })`; `LTCore.addDays` is exported.

## V3.8 update — WP lines S and C
- WP Type now lists every line by name:
  - **P** prototype line
  - **E** pre-mass production line
  - **/** regular line
  - **S** small volume line (new, e.g. 03S08)
  - **C** Caterpillar line (new, e.g. 10C08)
  - **P + E**
- The Tracker / capacity feed must send S and C capacity: update the Tracker `Code.gs` (or `CapacityFeed.gs`).

## V3.9 update — Production / Quotation booking
- New ticks under the inputs: **Production** (book the CCT on its ETD week) or **Quotation** (record only), with the **ASSY No.** (or a quotation reference).
- After the capacity check the result is sent to the Tracker (`PLANNER_BOOKINGS` tab):
  - **Production**: the CCT × Qty is added to the Tracker capacity on the planned ETD (capacity-based ETD, else the formula ETD), so the same room is not promised twice. It stops counting when the ASSY gets a new row in PRIORITES BARU (the real order is counted there), when the ETD passes, or when it is cancelled in the Tracker.
  - **Quotation**: recorded only. It can be confirmed as production in the Tracker (CAPACITY → PLANNER BOOKINGS) when the order comes.
  - Re-planning the same ASSY replaces its booking, and its own booked load is left out of the check.
- Booking needs the Tracker owner key: Master Data → Production Capacity → **Booking key** (paste the link from `createOwnerLink`). Without it the Planner still calculates.
- P + E bookings count half on P and half on E; "Any" counts in the total only.
- Needs the Tracker `Code.gs` with `doPost` (Planner bookings).

## V3.10 update — backward plan when the required ETD cannot be met
- When even starting today misses the required ETD, the backward plan now searches forward from today instead of stopping:
  - It shows the earliest ETD with free capacity and how many days after the required ETD that is.
  - The capacity table lists the weeks from the earliest possible ETD.
  - When the first possible ETD week is full, **FIND ASSYs TO EXCHANGE** opens the Tracker with the ASSYs that could move later to bring the order back to that week.
- With Production / Quotation ticked, that earliest free ETD is the one booked.
- Tracker link: a `/dev` test link is refused with an explanation (it only works inside the Apps Script editor). An owner link (`…/exec?key=…`) pasted there is split: the key is saved as the booking key and the plain `/exec` link is stored.

## V3.11 update — 3D special treatment
- **3D** (+5 days) is a default special treatment: the harness must be shaped as drawn — arrow views (矢視), section views (K-K) or *HARNESS FORMING* / *DIRECTION OF HARNESS* figures with bend angles and branch directions.
- Master data already saved in a browser gets 3D added once, on the first load of v3.11 (like Rocket in v3.1).
- **The Analyzer decides**: its result files now carry `lt_specials` (each with the evidence text), found in the notes, BOM lines and the text printed anywhere on the sheet. *Load BOM Analyzer result* uses them first; the keyword hints only fill in for older result files.
- Links can send it as `specials=3D`.

## V3.12 update — repeat order
- New tick **Repeat order**: the drawing is already broken down, so the drawing breakdown LT is 0 days (the result shows the days it saves).
- Applies everywhere the drawing LT is used: total LT, ETD, backward start date, and the Rocket earliest ETD (start + 1 production week).
- History shows "Repeat order" under Special. Input JSON / URL accept `repeat` (`true`, `1`, `yes`).
- Core: `calcLeadTime(inputs)` takes `inputs.repeat`; the result has `repeat` and `drawingDays` (the drawing days actually used).

## V3.13 update — Analyzer special treatments only; braiding = woven braid
- A BOM Analyzer result that carries `lt_specials` is used **as it is**: the calculator no longer adds treatments from its own keyword hints on top. The hints are only for older result files without `lt_specials`.
- **Braiding** means woven braid made in the factory from braiding yarn — *woven braid*, *ウーブン*, *yarn*, Caterpillar *BRAID-YL* (mostly Caterpillar and Komatsu harnesses). Twist tube and other sleeves (e.g. Federal-Mogul TwistTube) are **not** braiding.

## V3.16 update — past lead time beside the formula
- After a calculation, a **📊 Past orders like this** box shows what similar finished orders actually took:
  - **Median actual LT** and **Fastest quarter** (25th percentile), next to the **Formula LT**.
  - **"<customer> usually asks for"**: the median of the customer's requested lead time (due date − start).
  - A one-line verdict: how many days longer or shorter the formula is than past orders, and whether the customer's usual request is below even the fastest quarter.
- Actual LT = the first day the ASSY appeared in PRIORITES BARU (its ORIGINAL row in ETD_HISTORY) → DATE TO FG, one record per lot (its last delivery), lots finished in the last 12 months. Lots already in the sheet when ETD tracking started are left out.
- Similar orders: the closest match with at least 5 orders, relaxed step by step — customer · WP line · CCT ½–2× · qty ½–2×, then without qty, without CCT, without customer, WP line only, all orders. The box says which match was used.
- The data comes from the Tracker capacity feed (`leadTimes`); customer names are sent only with the booking key. Needs the updated Tracker `Code.gs`. The formula LT, ETD and capacity check are unchanged.
- The 未完製品入荷フロー dashboard of V3.14–V3.15 (`incomplete.html`, `tracker/IncompleteCases.gs`) moved out of the Planner into its own app, [Baz5488/incomplete-case](https://github.com/Baz5488/incomplete-case), which keeps its cases in its own Google Sheet and Apps Script. The Tracker `Code.gs` no longer hooks it into `doGet` / `doPost`.
  - Before deleting the INCOMPLETE_CASES tab in the Tracker spreadsheet, copy its cases to the new app's spreadsheet.
  - In the Tracker's Apps Script, delete the `IncompleteCases` file. Never keep `incompleteGet_` / `incompletePost_` lines in `doGet` / `doPost` without that file: every request would fail, including the Planner's capacity feed.

## V3.17 update — past lead time: say when the Tracker does not send it
- When the Tracker link works but the Tracker does not send past lead times yet (its `Code.gs` is older than V3.16), the 📊 box now says so instead of staying hidden.

## V3.18 update — Material readiness (BOM vs PRONES and factory stock)
- After a calculation, a **📦 Material readiness** box checks every BOM part from the Analyzer. Each part's need is covered in this order:
  1. **Factory stock**: uploaded by hand in Master Data, checked first, ready today.
  2. If that is not enough: **company warehouse S3000 + S4000** from PRONES. Ready on today + **warehouse → factory transit days**.
  3. **PRONES open orders**: 残数, arriving on 次の納期 + transit days.
- Need = BOM qty per harness × manufacturing qty. The same part on several BOM lines is added up.
- Materials are **needed at the shop by** start date + drawing breakdown days, because cutting starts after the breakdown. A repeat order needs them on the start date. In backward planning the latest start date is used.
- Status per part:
  - **Factory stock**
  - **PRONES stock**
  - **On order — in time**
  - **Late**
  - **On order — no date**
  - **Not enough — order**. If the BOM line has a purchase LT (`leadTimeDays`), the arrival is estimated as today + LT + transit.
  - **Not in PRONES data**
  - **No BOM qty**
- **残件数 > 1**: PRONES 品目検索 shows only the next delivery date (次の納期). When a part needs more than one of several open orders, its date is marked *next delivery only*, because the later deliveries may come after it.
- When the last part arrives after the needed date, the **ETD moves by the same number of days** (*ETD with materials*):
  - The capacity check starts from that material-ready ETD.
  - A Rocket search starts that many days later.
  - A backward plan warns that the required ETD cannot be met and shows the earliest ETD with materials.
- **Export material list (CSV)** lists every part with need, stock per source, open orders, ready date and shortage, for purchasing.
- **Master Data → Material Readiness**:
  - **PRONES 品目検索**: load an export (.xlsx / .csv), or select result rows **with the header row** on the 品目検索 page, copy them and paste them into the box. Pasted parts are added to the loaded list, so a BOM can be filled in search by search.
    - Columns read: 品番 (the 材料 / 製品 badge is removed), S#### and 他在庫 stock, 残件数, 残数, 次の納期, and the unit from 仕入先 (単位 Pcs).
    - A PRONES purchase-order list (one row per order, with Order Qty / Remaining, ETA, PO No, Status) is also accepted.
  - **PRONES stock columns counted**: S3000 + S4000 (the company warehouses). 他在庫 and any other column are shown but not counted unless ticked.
  - **PRONES → factory transit (days)**: default 0.
  - **Factory stock** (upload by hand, checked first): the factory **Report Stock Value** .xlsx.
    - The title block is skipped. The *Printed :* date is shown as the date of the stock data.
    - Columns read: Item ID, Qty, U/M and Location. Other exports work with header names Company PN / Item Code / Part No / 品番 and Free Stock / Available / Stock.
    - Inactive rows are skipped.
    - A leading **"+"** on an Item ID is ignored. "+03.00699" and "03.00699" are the same part, and their quantities are added up.
    - Each part's location(s) are shown in the result and the CSV.
  - **Units**: stock is converted into the BOM unit when both are the same kind (Mtr ↔ mm ↔ cm, Gr ↔ Kg, Ml ↔ L). A unit that cannot be converted is checked for **in stock or not** only. Example: a wire the Analyzer gives as Pcs while stock is in Mtr, because the Analyzer does not yet give wire lengths in m / mm for every drawing.
    - The order is the same: any factory stock, then any S3000 / S4000, then any open PRONES order, else *Not enough — order*.
    - The part is marked *stock yes/no only — no length*.
- Part numbers are compared without a leading "+", case, spaces, hyphens, dots or slashes ("2208360-3" = "22083603"). Data is saved in this browser only; the box shows how old it is.
- Stock is not reserved: parts already promised to other orders are not subtracted.
- History and CSV export get a **Materials** column (Ready / Late Nd / Order N part(s) / Blocked …).
- Analyzer results now pass each BOM line's `unit` (and `lead_time_days` when present) to the Planner.
- Core: `LTCore.parsePronesItems(rows)`, `LTCore.parseOrdersTable(rows)`, `LTCore.parseStockTable(rows)`, `LTCore.checkMaterials(bom, { prones, pronesUse, orders, stock, transitDays }, { qty, needBy, today })`.

## V3.19 update — PRONES S3000_S4000 在庫・手配 extract (replaces 品目検索)
- The PRONES slot in **Master Data → Material Readiness** now takes the extract **S3000_S4000 在庫・手配 (.xlsx)**, uploaded by hand. The 品目検索 paste box is removed.
  - **在庫・手配** sheet: S3000 / S4000 stock per part (PART NO.).
  - **手配履歴(2025年以降)** sheet: every order. An order counts as open when 手配残 is ○.
    - Open qty = 手配数 − 受入数, so partly received orders count only what is still to come.
    - Date = 回答納期, else 手配納期. Dates without a supplier reply are marked * in the result.
    - Each order keeps its 在庫場所 (where it is delivered).
  - Without the history sheet, only the one order shown on the 在庫・手配 row is known, and the result says so.
  - The footer "YYYY/MM/DD HH:MM 抽出" is shown as the data date.
- The check order is unchanged:
  1. factory stock;
  2. warehouse S3000 + S4000 (+ transit days);
  3. open orders, **only those delivered into S3000 / S4000**.
- Orders into other warehouses (S5000, S6000, S0700 …) are listed as *not counted* in one line per part. Tick a warehouse under **Warehouses counted** to use its orders.
- The current extract SQL takes only parts with S3000 / S4000 stock ≠ 0. A part that is neither at the factory nor in the extract shows **No warehouse stock — order**, and its open orders are unknown.
- The extended SQL (`stock_and_orders_for_parts_all.sql`, kept outside this repo) also takes parts with an open order (`F_手配完納区分 = '0'`) into S3000 / S4000, even with no stock. The Planner reads the workbook's **SQL** sheet to tell which version made the file:
  - extended version: a missing part has no stock *and* no open S3000 / S4000 order;
  - current version: Master Data says that parts with only orders are not in the file.
- PRONES has no units: the factory stock's U/M of the same item is used for unit conversion.
- Export CSV lists every order with its warehouse, qty and date, and marks uncounted ones.
- Core: `LTCore.parsePronesStockWorkbook(sheets)`, `LTCore.isPronesStockWorkbook(sheets)`. The 品目検索 and PO-list readers are kept in `lt-core.js`.

## V3.20 update — incomplete part numbers, items not checked
- **Part no. incomplete — check drawing**: a BOM part number with "?" can never match stock. For example `COT-F-D?-B`, where the Analyzer could not read the tube size. Such a part is no longer shown as *No warehouse stock — order*:
  - it is left out of the material-ready date;
  - the result asks for a check on the drawing.
- **Items not checked** (Master Data → Material Readiness, comma-separated, default `Barcode`): a BOM line is not checked when its part number or description contains one of these words (any case). Use it for standard factory items made in-house that are not in the stock lists. Such lines show **Not checked** in the ready group.

## V3.21 update — material in transit to the factory (export invoices)
- Material already shipped from the company to the factory used to be invisible: it has left S3000 / S4000 in PRONES but is not yet in the factory's Report Stock Value. The Planner now reads the **export invoices** from `輸出03_インボイス(通関)`.
- **Master Data → Material Readiness → ③ In transit**:
  - **Load invoice folder** reads the whole folder in one pick; **Load invoice files** takes selected .xlsx files.
  - Only invoices of the last 60 days are read. The year-month in the file name (IV**2612**A004 = 2026-12) is used, else the file date.
  - Loading again adds new invoices; invoices older than 60 days are dropped.
- **What is read from each invoice**:
  - part no., qty and unit from the attached sheet (`AS…`: CONTROL NO. | … | PART NO. | PART NAME | ORIGIN | QTY | UNIT, up to the TOTAL row);
  - invoice no., ship date (*SAILING ON OR ABOUT*);
  - **air or sea** from the folder: a file under a folder with `AIR` in its name (e.g. `2025_AIR_IV_PL`) is air, one under `SEA` (e.g. `2025_SEA_IV_PL`) is sea. Pick the parent folder (`輸出03_インボイス(通関)`) to read both.
    - For files picked one by one, the mode is guessed from *BY* / *VESSEL*: air when they name a courier or air (FedEx `C_FDX`, DHL, UPS, AWB …), otherwise sea.
- **Arrival** = ship date + **air 3 days** / **sea 21 days**, editable in Master Data.
- A shipment counts as **in transit** while its arrival is after the factory stock report's print date. Earlier arrivals are taken to be in that stock already. Without a factory stock file, today is used.
- **Check order**:
  1. factory stock;
  2. in-transit shipments and S3000 / S4000 stock (+ warehouse transit days), **whichever arrives first**; on the same day the shipment is used first;
  3. open PRONES orders.
- The result table gets an **In transit** column: qty · ✈ / 🚢 arrival date · invoice no. Shipments not needed for the order are shown faded. A part covered this way shows the status **In transit**.
- The export CSV gets an *In transit* column. Invoice units `Mtr-R` / `Mtr-` count as metres.
- Core: `LTCore.parseInvoiceWorkbook(sheets, fileName)`, `LTCore.isInvoiceWorkbook(sheets)`, `checkMaterials(bom, { …, transit: [ { key, partNo, qty, unit, arrival, invoiceNo, mode } ] })`.

## V3.22 update — air / sea from the invoice number
- Invoice numbers follow the rule **IV + YYMM + A / S + number**: `IV2611A046` = air shipment no. 46 of Nov 2026, `IV2612S001` = the first sea shipment of Dec 2026.
- This rule now decides air or sea first. The folder name (`…_AIR_IV_PL` / `…_SEA_IV_PL`) and then *BY* / *VESSEL* are only fallbacks for numbers that do not follow the rule.
- Invoices already saved in the browser are re-read by their number, so there is no need to load them again.
- This fixes air invoices that were counted as sea (+21 days instead of +3) and so stayed "in transit" too long.
- **KWE** (Kintetsu World Express) shipments take **10 days** to the factory, editable in Master Data as *KWE days*.
  - An invoice is KWE when its *BY* / *VESSEL* / *AWB* text or its file name contains `KWE` or `KINTETSU`. A real KWE invoice has `BY: A_KWE-NCOO`, `VESSEL OR: KINTETSU WORLD EXPRESS` and `_KWE` in its file name. This check comes before the A / S number rule.
  - KWE shipments show as **✈ KWE** in the In transit column, and the status line counts them separately.

## V3.23 update — keep shipments in transit until they are in the factory stock
- Before, a shipment was dropped as soon as its arrival date was on or before the factory stock print date. Shipments arriving on a weekend, or not yet booked in, disappeared from both lists. Example: IV2611A046, shipped 26 Nov by air, arrived Sun 29 Nov.
- **Weekend arrivals** (Saturday / Sunday) move to Monday.
- **Receiving** (Master Data → Material Readiness, default **2 working days**): a shipment stays *in transit* until arrival + receiving days has passed the factory stock report's print date. Only then is it taken to be in that stock.
- A shipment that has arrived but is not yet booked shows **arrived — awaiting receipt**, and counts as available today.
- Core: `LTCore.nextWorkday(iso)`, `LTCore.addWorkdays(iso, n)`.

## V3.24 update — calculator layout
- **Left column**: Calculation Inputs, then a **Lead Time** card directly under the CALCULATE button. It holds the total days, the breakdown table and the ETD.
- **Right column**: **Materials & Capacity**, with material readiness, the production capacity check, past orders like this and the Tracker booking. Before a calculation it shows a short hint.
- The page is wider on large screens (up to 1400 px), so the material table has room.
- On phones everything stacks: inputs → lead time → materials & capacity, with no sideways scrolling. Wide tables scroll inside their own box.

## V3.25 update — Rocket counted back from the customer's ETD; recalibrate from past orders
- **Rocket is a date, not −14 days.** Ticking Rocket shows a **🚀 Rocket ETD** field for the customer's must-achieve date (required). *Plan From* is hidden, and the start date is the order date (default today).
  - **Available LT** = Rocket ETD − start date. It is shown as the big number, with the standard LT beside it.
  - **Rocket minimum LT** = drawing breakdown + **Rocket production days** (Master Data, default 7) + special-treatment days. Rocket gives up the queue time, the difficulty buffer and the quantity factor.
  - Verdict: *standard LT already fits*, *achievable as Rocket* (slack days, and how many days of the standard LT must be given up), or *cannot be achieved* (days short, and the earliest Rocket ETD = start + minimum).
  - **Counted back**: drawing breakdown must start by, materials at the shop and production start by, and the Rocket ETD. Passed dates are shown in red.
  - Material readiness for Rocket uses the latest production start as the date materials are needed. Late parts say by how many days the Rocket ETD is missed.
  - Rocket's days in the special-treatment list are no longer used, and neither is the (2 − factor) scaling for Rocket.
- **Overloaded capacity → exchange.** When no week from start + minimum to the Rocket ETD has room, the Rocket box names the ETD week that needs the **least exchange** and the CCT to move out (backlog carried into that week is shown). **FIND ASSYs TO EXCHANGE** opens the Tracker for that week and CCT, instead of the deadline week.
- **Master Data → Recalibrate from past orders**: fits the parameters to the Tracker's finished orders (`leadTimes`). The formula is unchanged.
  - Target: *typical actual LT* (median), *safe actual LT* (75% of orders faster) or *what customers ask for* (median requested LT).
  - Suggests **Base days** per CCT range, **Quantity factors** (the 1 pc factor stays fixed) and **customer levels** when the feed has customer names. A range with fewer orders than the minimum (default 5) is kept. Base days never go down as CCT rises, and factors never go down as qty rises.
  - Shows the current vs suggested error, the share within ±7 days, and the share within the customer's request. It also warns when customers usually ask for less than even the fastest quarter of real orders, because parameters cannot close that gap.
  - **Apply suggested values** keeps the previous master data for **Undo last calibration**.
- Core: `calcLeadTime(inputs)` takes `inputs.rocketEtd` (required with Rocket) and returns `rocket: { etd, availableLT, minLT, standardLT, compression, slack, shortDays, status, earliestEtd, productionStartBy, drawingStartBy, floor, makeDays }`. Also new: `LTCore.rocketPlan`, `LTCore.calibrate(leadTimes, master, { target, minOrders })` and `LTCore.applyCalibration(master, cal, withCustomers)`. `planRocket` returns `exchange: { etd, shortBy, free, carriedIn }`. Input JSON and links accept `rocketEtd` (alias `requiredEtd`). Master data gets `rocket: { productionDays }`.

## V3.26 update — repeat order: fixed 28-day lead time
- A **repeat order** (drawing already broken down) now always gets a **fixed lead time of 28 days** from start to ETD. CCT, quantity, difficulty, special treatments and the CCT > 1000 / Level 5 review do not change it.
- The breakdown rows show "— (repeat order)" and the total shows *28 days (repeat order)*. Backward planning (latest start = required ETD − 28), the capacity check, booking and material readiness use these 28 days.
- With Rocket, 28 days is the standard LT, and the Rocket minimum has no drawing breakdown days.
- Editable in **Master Data → Repeat order lead time** (default 28). Older saved master data gets 28 automatically.
- Core: `master.repeatLeadDays`; `calcLeadTime` returns `fixedLT` (the repeat lead time, else `null`), and `preQtyLT` is `null` for a repeat order.

### V3.27
- Multicore cables: core colours may be listed in another order in the BOM and the stock lists ("MVVS 0.5 7C BBrGLRWY" vs "MVVS 0.5 7C BGLRWYBr"). When no exact part number matches, a part whose words before the last one match and whose last word has the same letters is used (only if exactly one such part exists). The Factory column shows "as <stock item ID>".
- A BOM cell with several part numbers ("64322-1039, 64323-1039", also separated by ";", "、", " / " or " or ") is checked against every listed part: factory stock, PRONES stock and orders, and shipments are added up. The Factory column shows each part's quantity.

### V3.28 — Master Data for the owner only, shared with the team
- The **Master Data** tab is shown only to the Planner owner: a browser that holds the booking key and that the Tracker confirms is the owner key. Everyone else uses the owner's parameters and cannot change them.
- The owner's parameters (CCT ranges, customers, difficulty buffers, special treatments, branch count levels, quantity factors, repeat order and Rocket days) are saved in the Tracker, in the **PLANNER_MASTER** tab. Each save is a new row and the newest row is used. Every change is sent about 2 seconds after it is made; the top of the tab shows whether the team already uses it, with a **Share now** button when sending failed.
- **Owner sign-in**: the 🔑 link in the footer, then paste the Tracker owner link from `createOwnerLink`. A browser that already has the booking key signs in by itself. **Sign out** hides the tab again.
- **Team link**: `index.html?tracker=<Tracker /exec link>` (copy it from the top of Master Data) connects a team member's Planner to the Tracker for capacity and the shared parameters. Until the Tracker answers, the Planner uses the last shared copy, or the built-in parameters.
- Material readiness files and settings are in the Master Data tab, so they are owner-only too.
- Tracker (Code.gs): `doGet ?api=master[&key=…][&callback=…]` returns `{ schema: "planner-master@1", master, savedAt, owner }`; `doPost { api: "master", key, master }` saves (owner key only).

### V3.29
- **Record in Tracker** (Production / Quotation) is shown only to the Planner owner. The team does not see it, since booking needs the owner key.
