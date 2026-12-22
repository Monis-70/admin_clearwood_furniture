# ClearWood admin — UX/UI audit (Pass 4)

Every screen of the admin, in every state, at every width an operator uses, checked against what
the brief asks of it: honest (no control the API cannot back, the server's words for refusals),
plain-spoken (no codes, keys or jargon where a word will do), accessible (WCAG 2.2 AA) and quick
to work with. Pass 4 ran on the fake API only (no local stack): its fixture world is bound to the
endpoint registry and answers in the backend's shapes, so every screen renders real-looking data,
including its refusals.

- **Gallery:** `.artifacts/ux-admin/index.html` (git-ignored; rebuild it with `npm run ux:capture`).
  54 screens in up to five states at four widths (264 states, 1,056 screenshots), each state's
  probe results beside its screenshots, captured after UX-41.
- **Findings:** 85 numbered (UX-01 to UX-85): 41 fixed in this pass, 44 left with a reason, plus 8
  observations that turned out not to be defects. Every fix is its own commit with a test that
  fails without it (each was proved by putting the old file back and running the test). Pass 6
  (A10) added UX-86 to UX-88, found by its new baselines, and Push A's real-stack run UX-89; all
  fixed (§4).

## 1. How the audit was done

| Source | What it covered |
|---|---|
| Capture (`e2e-ux/capture.spec.ts`, `playwright.ux.config.ts`) | Each of the 54 screens in five states (populated, empty, error, loading, read-only; sign-in screens: populated and error) at 375, 768, 1280 and 1920 px: 264 states, 1,056 screenshots. Probes per state: axe (WCAG 2.2 AA tags, colour contrast included), the h1, sideways scrolling, touch targets, raw codes, money and date formats, layout shift (CLS), failed requests and console errors. |
| Walkthroughs | Six agents built the fixture world one domain each (orders, catalog, pricing, content, people, system) and walked their screens and write flows, noting what an operator would trip on. |
| Static review | Shared formatters, state components, copy patterns, permission notices. |
| Workflows (U5) | The top operator tasks scripted end to end with every action counted (§6). |

Severity: **P1** misleads, blocks or breaks a rule of the brief (a control the API refuses, a
wrong figure or state, lost work, an inaccessible path); **P2** slows or confuses; **P3** polish.
Owner: **ADMIN** (this repository can fix it), **BACKEND** (needs a backend change: an ask for the
lead), **ADMIN+BACKEND** (the admin did what it can; the rest is an ask).

## 2. Counts

| | P1 | P2 | P3 | Total |
|---|---|---|---|---|
| Fixed | 19 | 22 | 0 | 41 |
| Left | 0 | 26 | 18 | 44 |
| **Total** | **19** | **48** | **18** | **85** |

| Owner | Fixed | Left | Total |
|---|---|---|---|
| ADMIN | 36 | 30 | 66 |
| ADMIN+BACKEND | 5 | 7 | 12 |
| BACKEND | 0 | 7 | 7 |

Every P1 is fixed. The capture, run again on the final build (gallery above), against the first run
(`npm run ux:summary` prints these counts from the capture):

| Probe (264 states, 4 widths) | First capture | After the fixes |
|---|---|---|
| axe violations (WCAG 2.2 AA) | 0 | 0 |
| Sideways scrolling | 10 | 0 |
| States without an h1 | 68 (32 loading, 24 read-only, 12 error) | 32 (loading only: UX-80) |
| Shell controls under 44 px on a phone | every signed-in screen | 0 (page controls: UX-85) |
| Layout shift over 0.1 | 2 (carts) | 2 (carts: UX-65) |
| Failed requests and console errors | 2 each | 2 each (the 401 of a wrong password, by design) |

The sweep (§6) keeps these results from regressing.

## 3. Fixed in this pass

| # | Sev | Owner | Screen (state) | What was wrong | What changed | Commit |
|---|---|---|---|---|---|---|
| UX-01 | P1 | ADMIN | every screen | Windows static export wrote segment prefetch files as nested folders: every link prefetch answered 404 (vercel/next.js#92339). | Post-build step flattens them (`scripts/flatten-export-segments.mjs`). | `6f37fcb` |
| UX-02 | P1 | ADMIN | order, Ship items | The dialog worked out "still to ship" itself and offered units already in a packed parcel (refused SHIPMENT_OVER_QUANTITY); shipment refusals had no words. | Reads the server's `remaining`; "Nothing left to ship"; words for four shipment codes. | `31d0776` |
| UX-03 | P1 | ADMIN+BACKEND | order (final states) | Change status and Ship items offered on cancelled, expired, refunded and delivered orders: the API refuses every one. | Interim mirror (cited) of the backend's shippable and final statuses; ask: the order carries its allowed actions. | `a991678`, `c05205f` |
| UX-04 | P2 | ADMIN | orders, products | Two unlabelled badges in one cell ("Cancelled Cancelled", "Archived Archived"). | Orders get a Payment column; products show one badge when both say the same. | `5cf9c79` |
| UX-05 | P1 | ADMIN | ~15 record dialogs (409) | A stale save said "Reload to see their changes" with no way to: reopening failed again until a full reload. | Re-reads what the screen shows, says nothing was saved and what to do, disables Save. | `8778592` |
| UX-06 | P1 | ADMIN | reports, audit log | "Today" was the UTC date (wrong before 05:30 IST); day boundaries followed the browser's time zone; a 366-day check let through spans the API refuses. | IST helpers (`istDate`, `istDayStart`, `istDayEnd`); 366 calendar days. | `4553172` |
| UX-07 | P2 | ADMIN | reports (totals) | Totals labelled with API keys (`subtotalPaise`, `inwardUnits`). | Words for every totals key. | `d5a16ad` |
| UX-08 | P2 | ADMIN | reports | Refund and payout reports offered while those domains are on hold. | Report kinds carry their on-hold domain and are left out. | `a4dd219` |
| UX-09 | P1 | ADMIN | order, Documents | "Issue tax invoice" issued a permanent GST invoice on the first press. | Confirms first; a refusal shows inside the dialog. | `43b8339` |
| UX-10 | P2 | ADMIN | detail screens (error, not found) | No h1 on a detail screen that could not be read; "Not found" without a way back. | `DetailErrorState`, `NotFoundState` as h1 with a back link; "This item no longer exists". | `607dfa0` |
| UX-11 | P2 | ADMIN | every date | Browsers spell September "Sept" beside three-letter months. | Months from a fixed list. | `b937fdc` |
| UX-12 | P1 | ADMIN | price lists, automatic discounts | Ended, scheduled or used-up records read "Active". | `scheduleState()`: Active, Scheduled, Ended, Used up, Off. | `3f20344` |
| UX-13 | P1 | ADMIN | price rules (conflicts read fails) | A failed read hid the panel, which reads like "no overlapping rules". | "Overlapping rules could not be checked" with the reason and "Check again". | `01bf97f` |
| UX-14 | P1 | ADMIN | pricing settings, delivery pincodes | The GST state hint said "e.g. 27" while the engine compares two-letter codes: following it made every sale IGST. | State select by name storing the code; non-codes refused. | `5e4cd7b` |
| UX-15 | P2 | ADMIN+BACKEND | customer groups | "The admin has no customer directory yet" (it has); members as bare ids. | Links to Customers and to each member; ask: members carry names. | `edd6c3c` |
| UX-16 | P2 | ADMIN+BACKEND | notification log | "Whatsapp", "Sms"; expected skips in red; every "Open order" link alike (WCAG 2.4.4). | Channel names, muted skips, link names say which message; ask: rows carry the order number. Pass 6 A5 (867b7cf): each row links "Open order CW/…" by its number; "Order not found" for an id without one. | `a5b1df0` |
| UX-17 | P2 | ADMIN | order, Overview | Raw payment method and refund codes; "IGST ₹0" listed; refunds notice on unpaid COD orders; "QtyStock". | Registries typed by enum; only charged GST heads; notice once paid; spacing. | `0a08c42` |
| UX-18 | P1 | ADMIN | shipments sheet, delivery problems | Finished parcels offered tracking, status and cancel (all refused); "96000 g"; delivery problems without links or words. | Interim mirror of final shipment statuses (cited); kg; links and decision labels. | `b90ed27` |
| UX-19 | P2 | ADMIN | every table | "Rows per page" did nothing on fixed-size lists; pager on single pages; duplicate ids. | Page size only when it can matter; paging only with more than one page. | `1ab3a6b` |
| UX-20 | P2 | ADMIN | order, Money check | Passing limit checks read like mismatches; 27 checks in one list. | Failing checks with figures and what to do; passing ones folded. | `1da18b6` |
| UX-21 | P2 | ADMIN | collections | No Scheduled or Ended state; a switched-off collection read "Shown: Always". | `collectionState()`; "Not shown: switched off". | `95c1168` |
| UX-22 | P2 | ADMIN+BACKEND | search index, insights | Lower-case status codes; "1 errors"; a pending job without a time; averages rounded away. | Words, counts and one decimal; ask: jobs carry their queued time. | `f5e9884` |
| UX-23 | P2 | ADMIN | permission and error states | Whole-page permission notice as h2; FAQs, Help and Navigation lost their header on error. | h1 unless compact; header kept above the error. | `a21e30c` |
| UX-24 | P1 | ADMIN | products, inventory @768; merchandising @375/768; collection editor, navigation @375 | Pages scrolled sideways: sr-only cell text escaped the table scroller; fieldsets never shrank; grid cards and URLs did not wrap. | Scroller `relative`; `fieldset { min-inline-size: 0 }`; `min-w-0`; `break-all`. Sweep asserts no sideways scroll on all 54 screens at 375, 412, 768 and 820 px. | `8ff735e` |
| UX-25 | P2 | ADMIN | page editor, help centre | "6 categorys", "1 slides", "3 faqs", "1 fields", "9455 views". | Noun table and `formatCount`. | `b923905` |
| UX-26 | P2 | ADMIN | import and export | Job summary printed raw keys repeating the figures above. | Figures once; other keys in words. | `89b7f57` |
| UX-27 | P1 | ADMIN | banners, announcements, pages | "On" when expired or not started; pages "Scheduled" when live or ended. | `windowState()`; pages' storefront line mirrors the backend's `isLive`. | `a6ae7e2` |
| UX-28 | P2 | ADMIN | the shell on a phone or tablet | Menu 36×36, logo 32×32, search 36×36, account 40 px tall. | 44 px below 1024 px; the sweep checks the banner's controls at 375 px. | `b8f2b2b` |
| UX-29 | P2 | ADMIN | seven record sheets | Title, workbench and form touched the sheet's edge; titles ran under Close. | Sheets pad their body and keep the title clear of Close; the sweep measures it at 1366 and 375 px and runs axe with each sheet open. | `f0ee1d1` |
| UX-30 | P1 | ADMIN | product in the trash | Its workbench read "Ready: nothing is blocking this product". | The trash is the blocker it lists. | `f585b31` |
| UX-31 | P1 | ADMIN | customer (blocked, closed) | A closed account read "Last sign-in: Never" and "Never changed" beside "closed on …", and offered Live cart; the Blocked notice did not say why. | Reason and date in the notice; "Last block or unblock"; what closing cleared; no Live cart. | `7636062` |
| UX-32 | P2 | ADMIN | media library, drawer, image details | "UPLOADING", "application/pdf"; a quarantined file in a blue info notice; "No alt text" on files still uploading. | `MEDIA_STATUS` (meaning and next step) and file-type words; danger for failed and quarantined. | `3ddd0f8` |
| UX-33 | P1 | ADMIN | media drawer (PDF) | Alt text and "Regenerate sizes" offered for a PDF: only images get renditions, the request did nothing. | Both for images only. | `2d45a8a` |
| UX-34 | P1 | ADMIN+BACKEND | page editor (scheduled, ended) | "Publishes …" after both dates had passed; Publish promised "goes live within seconds" although the backend's publish keeps a later start and a passed end. | Storefront line in the header; the confirmation says what publishing will do (interim mirror of `page.service publish`); ask filed. | `ad80af5` |
| UX-35 | P1 | ADMIN | page editor (refused publish) | "hero slider (block 1): … [object Object]"; "no longer exists" for a switched-off collection. | `blockerDetails()` reads the backend's `issues`/`missing` into words; blocks named and numbered as shown; announced. | `efbf269` |
| UX-36 | P1 | ADMIN | page settings (409) | A conflicting save rebuilt the form from the other admin's values and said "All changes saved": the edit was gone. | The version-conflict dialog, as the product tabs have. | `27348c7` |
| UX-37 | P2 | ADMIN | New product → publish | Publishing needs a tax class the New product form did not offer: a Pricing tab detour on every product. | Tax class on the New product form: 22 steps → 20. | `4e0572a` |
| UX-38 | P2 | ADMIN | audit log | When: "3 days ago" only, the time in a hover title. | IST date and time, "how long ago" as the hint. | `c9ceaa1` |
| UX-39 | P1 | ADMIN | product pickers (collections, price rules, price lists, page blocks) | The previous term's results stayed clickable while a new search ran: wrong products added. | Results only for the term in the box; "Searching…" until it answers. | `62b62ed` |
| UX-40 | P2 | ADMIN | sidebar at 1366×800 | The current entry sat hidden under Collapse. | Brought into view by the menu's own scroller (the first Tab still reaches the skip link). | `9cd7528`, `5a71bfe` |
| UX-41 | P2 | ADMIN | toasts | Opened over the account menu, the environment badge and a sheet's Close. | Open below the header. | `5953869` |

## 4. Left, with the reason

| # | Sev | Owner | Screen (state) | What is wrong | Why it is left |
|---|---|---|---|---|---|
| UX-42 | P2 | BACKEND | orders (delivered COD) | A delivered cash-on-delivery order reads "Unpaid". | Pass 5 (A-038, ADM-13), outside this pass. |
| UX-43 | P3 | ADMIN | orders | The on-hold notice says only cash on delivery is taken beside UPI and card orders. | Wording follows ADM-09 (pass 5). |
| UX-44 | P3 | ADMIN | order header | Shipping word and "Placed …" run together. | Fixed, pass 5 (`e7fdd91`, `733ddb0`): "Shipping: X", the date on its own line (no line ends on a separator on a phone). |
| UX-45 | P2 | ADMIN+BACKEND | order, History | "No recorded activity" while the status history lists changes. | Ask: status changes as audit rows for the order. |
| UX-46 | P2 | DONE (pass 6) | Ship items | A hand-arranged parcel needs a second dialog for courier and tracking number. | Backend 8e0b91c: the shipment create books a manual parcel with its courier, AWB and an optional https tracking link; the Ship items dialog asks for them, AWB_TAKEN shows on its field and the link shows on the parcel. Order from new to delivered: 15 → 13 steps. |
| UX-47 | P2 | ADMIN | products at 1366 | Price, stock and actions need sideways scrolling inside the table. | Fixed, pass 5 (`b73a0c3`, `f42073d`): column priorities, the rest in each row's details; a long product name is capped (it set the column's width). |
| UX-48 | P2 | ADMIN | product, Specifications | ~20 fields in 6 groups, required ones scattered; option attributes "Not set"; long text in one-line inputs. | Fixed, pass 5 (`0bed303`): required first, choices as radios, text areas. |
| UX-49 | P2 | ADMIN | product Media, collection Products | Mixed save models; removing a member has no confirmation or undo. | Fixed, pass 5 (`3be6ca2`, lead decision L1): one draft, Save and Discard, Undo on removal. |
| UX-50 | P3 | ADMIN | product, Publishing | One missing image flagged four times; "Fix issue" says not where; "the API refuses". | Fixed, pass 5 (`f618972`): said once per panel; links "Go to <tab>"; no API wording. |
| UX-51 | P3 | ADMIN | variant dialog | Add variant below the fold at 800 px; "0" placeholder; other categories' attributes offered. | Fixed, pass 5 (`90a9f98`): actions stay in view; the base price as the hint; the category's options first, then the global ones. |
| UX-52 | P2 | ADMIN | product, collection, media pickers | Drafts, switched-off collections and unready files look selectable, then publishing refuses them. | Fixed, pass 5 (`f6fb3cc`): each record's state; what the API refuses is disabled with the reason. |
| UX-53 | P3 | ADMIN | catalog screens, dashboard | Tree collapsed by default; mixed date styles; no back link on New collection; "Values 0"; truncated names; and similar. | Fixed, pass 5 (`337bfbf`): `When` date cells; tree open one level; "linked directly"; back link; a dash for typed answers; full names on hover. |
| UX-54 | P2 | BACKEND | categories, inventory | A parent reads "0 products"; stock moves show ORDER, not the order number. | Ask: rolled-up counts; moves carry the order number. |
| UX-55 | P2 | ADMIN | page editor, reorder lists | Tabs without aria-controls or arrow keys; Move up/down named alike in every row. | Fixed, pass 5 (`10c0731`): TabNav (also order, shipments, carts); Move buttons name their item. |
| UX-56 | P2 | ADMIN+BACKEND | page editor, Preview/Search preview/History | Block keys, raw JSON and raw notes; "Who changed what" empty. | Pass 5; ask: audit rows for blocks. |
| UX-57 | P3 | ADMIN | block dialogs | A hero starts empty; three clicks per image; two alt fields per slide. | Fixed, pass 5 (`7822a5a`): one slide to fill in; one click picks an image; the image's own description only (a stored slide text shows as the fallback). Page workflow 20 → 18 steps. |
| UX-58 | P2 | ADMIN+BACKEND | New page, page settings | A slug clash shows at the top, not on URL slug. | Ask: SLUG_TAKEN carries `details.field`. |
| UX-59 | P3 | ADMIN | pages, banners, announcements lists | Old publish dates on drafts; wraps; "Order 0"; no thumbnails. | Fixed, pass 5 (`126e9d8`; drafts already by UX-27/UX-34): places in line ("1st in line"), banner order only per placement, `When`. Thumbnails: asked (rows carry `mediaId` only). |
| UX-60 | P3 | ADMIN | FAQs, help centre | 35 FAQs without search; one-step reorder; counts exclude children. | Fixed, pass 5 (`7f0fe77`): Find a question; Move to the top / bottom; help counts include sub-categories. |
| UX-61 | P2 | ADMIN | testimonials, stores, navigation | "☆ 5" without a scale; store address drops the locality; navigation opens on Footer. | Fixed, pass 5 (`e7b53f1`). |
| UX-62 | P3 | ADMIN+BACKEND | site settings | Two save flows; GSTIN not validated. | GSTIN format belongs in the shared schema (ask). |
| UX-63 | P3 | BACKEND | pages | Block edits leave the page's Updated date unchanged. | Backend behaviour. |
| UX-64 | P2 | ADMIN | enquiry drawer | Raw keys and codes; green "Closed" for lost leads. | Fixed, pass 5 (`51ba9c7`). |
| UX-65 | P2 | ADMIN | carts | Average in paise; "info"; layout shift on load (CLS 0.47 read-only). | Fixed, pass 5 (`5b9c8f7`, `880c6ef`): reserved space (CLS proof in `e2e/carts.spec.ts`, signing in like every spec). |
| UX-66 | P3 | BACKEND | customers | Search matches only from the start of a name. | Backend search. |
| UX-67 | P2 | ADMIN | delivery | "₹0" beside "Free"; "from 1 items"; grams; "1–1 days"; unformatted counts. | Fixed, pass 5 (`034b2ed`). |
| UX-68 | P2 | ADMIN | price-rule dialog, simulator | Cut-off direction labels; "%" before the number; no conflict warning; "The selected product"; flat trace. | Fixed, pass 5 (`aca5941`): words, product named, server collisions, grouped trace. |
| UX-69 | P2 | ADMIN | pricing forms | Priority reads opposite ways across rules, lists and groups, unsaid. | Fixed, pass 5 (`efa2fe7`): one sentence per kind, read from the backend. |
| UX-70 | P2 | ADMIN | simulator | Group select disabled without a message when its read fails. | Fixed, pass 5 (`ae5fc1a`). |
| UX-71 | P2 | BACKEND | price lists, rules, discounts | Rows without the product's name; discount rules without filters. | Ask. |
| UX-72 | P2 | BACKEND | delivery | Pincode ranges can be added, not listed or deleted. | ADM-22 BLOCKED. |
| UX-73 | P2 | ADMIN | user sheet, audit entry sheet | A tooltip pops over the actions as the sheet opens. | Fixed, pass 5 (`500957f`): every sheet opens on its title. |
| UX-74 | P3 | ADMIN | admin users | "IST" wraps; default sort unmarked; phone unformatted. | Fixed, pass 5 (`ab72121`): no-break space before IST; Added marked as sorted; "+91 98204 18873". |
| UX-75 | P2 | ADMIN+BACKEND | roles | Delete offered on a role admins hold (refused). | Fixed, pass 6 A5 (81ba358, 4231cd2): "Held by N admins"; Delete only at 0, else its reason; the 409 says "N admins still have this role. Give them another role first, then delete it." |
| UX-76 | P2 | ADMIN+BACKEND | audit log | "Updated · Product", never which product. | Ask: rows carry the record's name. |
| UX-77 | P3 | ADMIN+BACKEND | account | Session rows without a device; "signed in" is the last renewal. | Fixed, pass 6 A5 (ab9ebcb): "{device} · signed in … · last used …", "not used since it signed in", "Unknown device"; "Signed out of {n} sessions." |
| UX-78 | P2 | ADMIN | search insights, synonyms | "Add synonym" for a query that has one; no links; no search on synonyms. | Fixed, pass 5 (`6a2916f`); the synonyms search box needs the API to search them: asked. |
| UX-79 | P3 | ADMIN | media, status | Pagination style; "Used in 0 places" beside "Nothing uses this file". | Fixed, pass 5 (`61b960d`, `92c8a9b`): "Where it is used"; the shared pagination. |
| UX-80 | P3 | ADMIN | 32 loading states | No h1 while loading. | Transient. |
| UX-81 | P3 | ADMIN | banners, insights, pricing | Percentages formatted by hand (1 or 2 decimals). | Fixed, pass 5 (`88aaae6`): one `formatPercent` from basis points. |
| UX-82 | P3 | ADMIN | dialogs, toolbars, empty states | Dismiss wording varies; noun buttons; empty states without a description. | Fixed, pass 5 (`7c66efa`): verbs; Cancel / Keep the … / Done / Close; every empty state explains. |
| UX-83 | P2 | ADMIN | detail screens | Browser tab titles generic ("Order", "Customer"). | Fixed, pass 5 (`6b0445c`); customer tabs stay generic (privacy). |
| UX-84 | P3 | ADMIN | lists on a phone | List links 20 px tall. | Within WCAG 2.2 target size (spacing). |
| UX-85 | P2 | ADMIN | every screen on a phone or tablet | Page controls below the system's 44 px under 1024 px: inputs and buttons 36 px, icon buttons 32 px, table checkboxes 16 px (WCAG 2.2 AA met). | Fixed, pass 5 (`6ce6fc1`, L8): every control 44 px below 1024 px (a checkbox keeps its 16 px box inside a 44 px touch area), the wide screen keeps its density; a nested menu and a long schedule window re-laid for a phone (`e2e/density.spec.ts`, 18 baselines re-accepted by eye in `251caaf`). |
| UX-86 | P3 | ADMIN | Notification log | An order number broke at its hyphen ("Open order CW/2026-" / "27/000040") on a wide screen. | Fixed, pass 6 (A10, found by the new baseline): the line breaks before the number, never inside it. |
| UX-87 | P3 | ADMIN | My account on a phone | A wrapped session line started with "·" ("· signed in 1 hour ago"). | Fixed, pass 6 (A10, found by the new baseline): the separator ends the device's part. |
| UX-88 | P2 | ADMIN | Index maintenance | The rebuild card follows a running rebuild ("Indexing 41 of 64") without saying what it rebuilds, under a "What to rebuild" choice that may say something else. | Fixed, pass 6 (A10, found by the new baseline): the card names it ("Products", "Everything, cleared first"), in Background jobs' words. |
| UX-89 | P1 | ADMIN+BACKEND | Index maintenance, Background jobs | A rebuild of the brands, categories, collections, pages or help articles read "0 of 0 indexed" after doing its work: the API counts `total` and `processed` for products only. | Fixed, pass 6 (found by Push A's real-stack runs): such a rebuild says what it changed ("6 search entries updated", or "Already up to date": the driver rewrites only changed entries), and "Indexing" while it runs; the API's counts say they are products ("64 of 64 products indexed"); the fake counts as the API does. Ask: count every kind (reindex-counts-non-product). |

## 5. Asks for the lead (backend)

1. The order detail carries its allowed actions and statuses, so UX-03's interim mirror goes (A-030).
2. Read-by-id routes for the records edited in dialogs (brands, pricing, content), so a stale save
   can show the full comparison instead of UX-05's fallback.
3. Customer-group members carry names (UX-15); the notification log carries the order number (UX-16);
   search jobs carry their queued time (UX-22).
4. Price-list items and price rules carry the product's name; discount rules gain list filters (UX-71).
5. Rolled-up category product counts; stock moves carry the order number (UX-54).
6. Shipment create accepts a hand-arranged AWB and courier (UX-46: 3 steps fewer per parcel).
7. Page publish starts a page now and clears a passed end date, or refuses with a code (UX-34);
   SLUG_TAKEN carries `details.field` (UX-58); audit rows for block edits (UX-56).
8. Roles carry their admin count (UX-75); audit rows carry the record's name (UX-76); order status
   changes as audit rows (UX-45).
9. Already on record: A-038 COD collection (UX-42, pass 5), A-178 session "signed in" (UX-77),
   ADM-22 pincode range list and delete (UX-72).

## 6. Sweep, baselines and workflows

- **Sweep** (`e2e/sweep.spec.ts`): all 54 screens on the fixture world (pass 5: 55 routes and the
  order's Payments tab), signed in as a super
  admin: no console error or failed request; axe clean at 1366 and 375 px; its own title; one h1;
  no sideways scroll at 375, 412, 768 and 820 px; the shell's controls 44 px at 375 px. Pass 6
  (A8): a same-origin 404 fails the screen, assets included, and so does one the browser fetches
  on its own (the icons and manifest the head links, or `/favicon.ico` when it links no icon):
  headless Chromium asks for none of them, which is how pass 5's missing favicon surfaced only
  under Edge. Plus the seven record sheets (eight states): padded, clear of Close, axe clean with
  the sheet open.
- **Baselines** (`e2e/visual.spec.ts`): 19 key screens and 2 dialogs at 390×844 and 1440×900 (42 images, ≤ 1 % of
  pixels may differ), clock frozen, animations off, fonts loaded, the viewport settled. Pass 5 added
  the order's Payments tab and Payment settings; pass 6 the screens its Part A changed: background
  jobs, roles, the account (the whole page, for its sessions), the notification log and index
  maintenance; A11 the announcement dialog (its colour presets) and the block dialog (its advice). The images
  are Windows renderings (`*-win32.png`); another platform needs its own set. Accept a change only
  after looking at it: `npx playwright test e2e/visual.spec.ts -g "<screen> at" --update-snapshots=all`
  (the bare flag rewrites only images that fail, so a change under the 1 % tolerance would keep the
  old image).
- **Workflows** (`e2e/workflows.spec.ts`), every action one counted step, asserted:

  | Workflow | Steps before | After | Note |
  |---|---|---|---|
  | Order from new to delivered, manual shipment | 15 | 13 | Keyboard-only twin passes (Tab, Enter, arrow keys, typing): 13. Pass 6 (UX-46): the courier and its tracking number go in the Ship items dialog, so the tracking-number dialog and its two steps go. |
  | Order cancelled with typed confirmation | 5 | 5 | The typed confirmation stays (brief). |
  | Customer found, blocked with a reason, unblocked | 9 | 9 | |
  | Price rule for one product | 8 | 8 | From the product's Pricing tab ("Manage price rules") the product is pre-chosen: 5. |
  | New product published (image, variant, specifications) | 22 | 21 | UX-37 made it 20; UX-49 (L1, pass 5) adds **Save gallery** after the upload: 21. |
  | Hand-picked collection: created, two added, reordered, one removed | 11 | 11 | UX-49 (L1, pass 5): the adds, the move and the removal are one draft, saved once (Save products), still 11. |
  | Page built from a hero and a product grid, published | 20 | 20 | |
  | COD order delivered and the cash recorded (pass 5) | — | 13 | The cash part from a "Cash not recorded" entry, keyboard only: 6. |
  | COD refund paid offline with its UTR, and its credit note (pass 5) | — | 17 | |
  | Search index rebuilt as a job (pass 6, L3) | — | 3 | Open Index maintenance, Rebuild, Rebuild now; the card then follows the job by itself (queued, indexing, rebuilt) and the recent rebuilds list shows it. |

## 7. Not defects

| Observation | Why it is not a defect |
|---|---|
| A 401 and a console error on the sign-in and change-password error states | Those states are a wrong password. |
| axe across 264 states | No violation. |
| The dashboard work queue read "Not found" | A gap in the fake, fixed in the fixtures. |
| ISO dates on import and export | They are file names. |
| "₹50,000,," flagged as money | A comma in prose after an amount. |
| Upper-case codes beside names (SKU, coupon and attribute codes) | Identifiers, shown second by design. |
| "Festive - sale editor" | The text is "Festive-sale editor"; badge letter spacing in a screenshot. |
| Toasts never closing in the captures | The capture freezes the clock; sonner's timers wait for it. |

## 8. How to re-run

```sh
npm run build                                  # the static export the tests serve
npm run ux:capture                             # capture + gallery (UX_SCREENS=/orders,/customers narrows it; UX_WORKERS=3)
npm run ux:summary                             # what the probes found, by kind (the counts in §2; MAX=40 for more examples)
npx playwright test e2e/sweep.spec.ts          # every screen and the record sheets
npx playwright test e2e/visual.spec.ts         # baselines
npx playwright test e2e/workflows.spec.ts      # step counts and the keyboard-only order flow
```
