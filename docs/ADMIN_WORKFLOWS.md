# ClearWood Admin — Workflows

Each workflow lists who can run it, the steps an operator sees, the API calls in order, and the
backend rules the screen must explain. Paths are relative to `/api/v1/admin` unless they start with
`/api/v1` or `/`. Error codes are the backend's own (catalogue in
[ADMIN_STATE_AND_ERROR_MODEL.md](ADMIN_STATE_AND_ERROR_MODEL.md)).

---

## A. Access and session

### A1 Sign in
- **Screen** `/login`: email, password, "Keep this device name" (sends `deviceLabel`, max 80,
  default "<Browser> on <OS>").
- **API** `POST /auth/login` → `AdminMe` (+ `tokens`, ignored). Cookies are set by the response.
- **Outcomes**
  - `mustChangePassword: true` → `/change-password` (every other admin route answers
    `403 PASSWORD_CHANGE_REQUIRED` until then).
  - otherwise → `next` (same-origin relative path only) or `/`.
  - `401 INVALID_CREDENTIALS` → "Email or password is incorrect." (identical for unknown, disabled,
    suspended and invited accounts — by design).
  - `429 SIGN_IN_COOLDOWN` + `details.retryAfterSeconds` → "Too many attempts from this device.
    Please try again in 3 minutes, or ask a super admin to clear it." ("in a minute" under 60 s).
    A-020 (backend c5fc753): a failed sign-in never locks the account; after `LOGIN_MAX_ATTEMPTS`
    (5) failures this browser or network waits 1, 2, 4… up to `LOGIN_LOCK_MINUTES` (15) minutes,
    while every other device signs in as usual. 401 `ACCOUNT_LOCKED` is no longer answered. The
    form keeps what was typed. A super admin clears an account's blocks from its page or from its
    Needs attention entry (pass 6 D1).
  - `429 RATE_LIMITED` → "Too many attempts from this network. Wait a minute." (admin-login limiter).
- **Forgot password?** is an explanation, not a form: email reset is on hold, so a Super Admin (or
  anyone allowed to manage the account) sets a temporary password from Admin users (B6); the
  owner must replace it at next sign-in. Built in Phase 0.

### A2 Forced password change
- **Screen** `/change-password` (reachable only with a pending-change session).
- Fields: current password, new password, confirm. Hints mirror the server policy: at least
  `PASSWORD_MIN_LENGTH` characters (shared schema floor 10; the server may require more), not a
  common password, not your email or phone, not one repeated character, different from the current
  one.
- **API** `POST /auth/change-password` → then `GET /auth/me`.
- `401 INVALID_CREDENTIALS` here means **wrong current password** (field error; never a sign-out).
  `422` with `details.issues[]` → list every policy issue under the field.
- Success: "Password changed. Other devices were signed out." → dashboard.

### A3 Silent session renewal
- Access cookie lifetime `ADMIN_ACCESS_TOKEN_TTL` (default 15 min), refresh `ADMIN_REFRESH_TOKEN_TTL`
  (default 7 days).
- On `401 TOKEN_EXPIRED` or `401 NOT_AUTHENTICATED` from any non-auth call: take the cross-tab lock,
  replay the request once, else `POST /auth/refresh` (empty body), update the session from the
  response, replay. Refresh failure → sign-out flow A5 with reason "Your session ended".
- `401 TOKEN_REUSE` → "For your safety this session was ended because it was used from two places.
  Please sign in again."

### A4 Permissions changed while signed in
- A Super Admin changes your roles → your next call gets `401 TOKEN_EXPIRED` → renewal returns the
  new permission list → navigation updates and a toast says "Your access changed." If the current
  page is no longer permitted, it switches to the no-access state.

### A5 Sign out, sign out everywhere, end a session
- User menu → **Sign out**: `POST /auth/logout` → clear query cache → broadcast to other tabs →
  `/login`.
- `/account` → **Sessions**: `GET /auth/sessions`; each reads "{device} · signed in … · last used …"
  (UX-77: the device as the API names it, "Unknown device" when it could not; "not used since it
  signed in" until the session renews), then its IP and when it ends; the current one is marked.
  **End session**: `DELETE /auth/sessions/{id}` (confirm). **Sign out everywhere**:
  `POST /auth/logout-all` (confirm; signs this device out too), then "Signed out of {n} sessions."
  from `sessionsRevoked`.
- Account suspended/disabled by someone else → the next renewal fails with `ACCOUNT_DISABLED` →
  "Your account is no longer active."

---

## B. Administration

### B1 Add an admin (`system.user.create`)
1. `/system/users` → **Add admin**: name, email, phone (optional, Indian mobile), roles (seeded or
   active custom roles; roles the actor cannot grant are disabled with "You can't give a role with
   permissions you don't have"), temporary password (required; **Generate** creates a strong one and
   offers Copy).
2. `POST /users` → 201 `AdminUserDto` with `mustChangePassword: true`.
3. Success panel: "Share the temporary password securely. They must choose their own password the
   first time they sign in."
- Errors: `409 CONFLICT` email exists; `403 ROLE_NOT_GRANTABLE`; `422` password policy, unknown or
  inactive role.
- The invite-by-email path (no password) is not offered: SMTP is on hold.

### B2 Change an admin's roles (`system.user.update` + `system.role.read` → SUPER_ADMIN only)
- **Change roles** → pick roles (seeded or active custom) → `POST /users/{id}/roles`. Copy: "Their
  access changes on their next click; they stay signed in."
- `403 LAST_SUPER_ADMIN`, `403 ADMIN_USER_NOT_MANAGEABLE`, `403 ROLE_NOT_GRANTABLE`, `422` inactive
  role shown verbatim with a plain explanation.

### B3 Suspend, disable, reactivate (`system.user.update`)
- `PATCH /users/{id}` `{ status }`. Suspend/Disable confirm: "They are signed out everywhere
  immediately." Reactivate has no confirm. The last active SUPER_ADMIN cannot be suspended/disabled.

### B4 Delete an admin (`system.user.delete` → SUPER_ADMIN)
- Typed confirmation (their email). `DELETE /users/{id}`. Not available on your own row. No restore.

### B5 Review activity (`system.audit.read`)
- `/system/audit-log`: filters actor, action, entity, entity id, severity, realm, date range →
  `GET /audit-logs`. Rows open a drawer with `changes` (before/after diff) and `meta`. Every entity
  editor has a **History** tab = the same query pre-filtered by `entity` + `entityId`.

### B6 Reset another admin's password (`system.user.update`; backend b5861fd)
- **Reset password** on a manageable admin (never on your own row: use My account) → temporary
  password with **Generate** + Copy → irreversible confirmation: "All of their sessions end now and
  they must choose a new password when they next sign in." → `POST /users/{id}/password`.
- Only someone holding every permission the target holds may do it, so a SUPER_ADMIN only by a
  SUPER_ADMIN (`403 ADMIN_USER_NOT_MANAGEABLE`); audited as CRITICAL.

### B7 Custom roles (`system.role.create|update|delete`; backend b5861fd)
- `/system/roles` → **New role**: code (UPPER_SNAKE), name, description, permissions grouped by area
  (dangerous ones flagged); only permissions you hold can be granted (`ROLE_NOT_GRANTABLE`).
- **Edit**: grants loaded from `GET /roles/{id}`; the full set is sent with `PATCH /roles/{id}`; a
  system role cannot be deactivated; a role carrying permissions you lack cannot be changed.
- **Delete**: custom roles only, and only when no admin holds them (409 otherwise).

---

## C. Catalog

### C0 As built in Phase 2 (backend `3a81325`)

Where the screens differ from the plan below, this is what they do now. Every step is tested
against the real local API (`e2e-real/catalog*.spec.ts`).

- **Workbench** beside the product, category and collection editors: state badges, completeness
  factors (each links to the tab that fixes it), live publish blockers from
  `GET /catalog/products/{id}/publish-blockers`, each with a link that names its tab (**Go to
  Pricing**; UX-50). The media summary leaves out what "Needs attention" already lists, and the
  Publishing tab's media checklist leaves out the primary image while a blocker asks for it, so one
  missing image is said once per panel. Next actions (only those the
  admin may perform), related counts, facts and recent activity (`system.audit.read` only).
- **Products** (`/catalog/products`): search, filters (status, publication, stock, images,
  completeness, visibility, made to order, customisable, deleted) kept in the URL; row menu (Open,
  Publishing checklist, Publish/Unpublish, Restore, Move to trash…); page selection → bulk actions
  through `POST /catalog/bulk` (Publish, Unpublish, Set back to draft, category, collection, brand,
  tax class, Restore, Move to trash) with a per-product result summary that stays until closed.
- **New product** (`/catalog/products/new`): name, SKU, URL slug, product type, base price, primary
  category → **Create draft** (Idempotency-Key) → editor.
- **Editor sections**, each saving on its own with the loaded `version` (a stale save opens
  "Someone else changed this record": **Compare** lists your value against theirs for every field
  you sent, **Reload latest** discards yours): General (+ categories), Pricing (+ the product's
  price rules), Inventory (stock per variant → Adjust), Specifications, Variants, Media,
  Fulfilment, SEO (+ old addresses), Publishing (checklist, Publish now, Schedule, Unpublish),
  History. **More** → Duplicate…, Move to trash….
- **Variants**: **Generate combinations** → tick option values → **Preview combinations** (new /
  already exist, SKUs) → **Create N variants**; **Add variant** refuses an existing combination
  ("That combination already exists"); row menu: Set as default, Move up/down, Edit, Delete….
- **Categories**: tree / search list / including deleted; **New category** (name, parent, kind);
  row menu Open, Add subcategory, Move up/down, Move to another parent…, Activate/Deactivate,
  Delete… (strategy + server impact preview + typed name). The editor is a sheet with the
  workbench and tabs Details, Attributes, Products (curated order), Old addresses.
- **Stock**: low-stock queue (made-to-order and trashed products excluded by the API), variant
  stock page with the ledger, **Adjust stock…** (add / remove / set to, reason, note) showing the
  exact before → after and sending `expectedBalance`; bulk adjust by selected rows or SKU lines.
- **Collections**: manual (add by search, remove, drag or move up/down, all one draft until **Save
  products**, UX-49; the list is the collection's stored order, products keep their place and new
  ones go to the end) or
  rule-based (rule builder, preview, re-evaluate; its products are listed read-only, a page at a
  time); workbench with Delete…. The list's **Refresh all automatic collections** (pass 6, L3) runs
  as a background job with its progress on the list and names the collections it could not refresh.
- **Media**: library (upload queue with per-file progress, folders, filters, selection → Move to
  trash…) and the product **Media & Gallery** section (C6).
- **Price rules** (E1) and **Tax & GST** classes (E8) are built; opening "New price rule" from a
  product's rules targets that product. Other pricing areas stay for Phase 5.
- **Import & export** (F): Download (export or empty template), Import (**Check file** → rows with
  errors or "Checked: ready to apply" → **Apply N rows**). Since pass 6 (L3) the apply is a
  background job: the server applies the file it checked (nothing is attached again, also after a
  reload) and the check shows the job's progress; "The validated file is no longer kept" sends the
  admin back to **Check file**. An error about the whole file (row 0) has no row number.
- Not built in Phase 2: merchandising (C9, Phase 4), catalog settings (C10), related products,
  tier prices and "Explain price".

### C1 Build the category tree (`catalog.category.*`)
1. `/catalog/categories` loads `GET /catalog/categories/tree` (flat list → tree client-side;
   inactive shown dimmed; soft-deleted rows are not returned).
2. **Add category** → name (slug auto-generated, editable, lowercase-dashes), parent, kind (each
   explained; *Service* = enquiry form instead of products and needs a lead form key such as
   `contract-work`), active, show in menu, menu column (1–12), featured, short/long description,
   icon/banner/mobile banner via MediaPicker, SEO fields → `POST /catalog/categories` with an
   `Idempotency-Key`.
3. **Move / reorder** by drag: new parent → `POST /catalog/categories/{id}/move` `{parentId, position, version}`;
   same parent → `POST /catalog/categories/reorder` `{items:[{id, position}]}`. The tree updates
   optimistically and rolls back on error.
4. **Edit** in the side panel → `PATCH /catalog/categories/{id}` with dirty fields + `version`.
   Deactivating warns: "Hides this category, its N sub-categories and their products from the
   storefront, menus and search. Nothing is deleted."
- Rules to surface: a category holding products cannot become *Service* (`409 CATEGORY_HAS_PRODUCTS`);
  cannot restore under a deleted parent (`409 CATEGORY_PARENT_DELETED`); a slug rename creates a
  permanent redirect (Redirects panel: `GET /catalog/categories/{id}/redirects`).

### C2 Delete a category
1. **Delete…** opens a dialog with the four strategies in plain words. Selecting one calls
   `GET /catalog/categories/{id}/delete-impact?strategy=` and shows children, descendants, products
   and whether it is blocked (`blockReason`).
2. Confirm → `DELETE /catalog/categories/{id}?strategy=` (CASCADE_SOFT requires typing the category
   name). `409 CATEGORY_IN_USE` explains what blocks it.
3. **Recently deleted** (needs `system.audit.read`): built from `GET /audit-logs?entity=Category&action=DELETE`
   → **Restore** `POST /catalog/categories/{id}/restore` (the paginated trash list is unreachable —
   backend F1).

### C3 Attributes and values (`catalog.attribute.*`)
- `/catalog/attributes`: groups panel (`/catalog/attribute-groups`), attribute table
  (`GET /catalog/attributes`, filters: group, variant-defining, filterable).
- Attribute editor: code (UPPER_SNAKE, immutable after use), name, group, input type (select, multi,
  colour swatch, image swatch, text, textarea, number, yes/no), data type, unit, flags (variant-defining,
  filterable, searchable, required, comparable, show as swatch), help text → create/`PATCH` with version.
- Values: code, label, description, colour hex or swatch image, numeric value, order →
  `POST /catalog/attributes/{id}/values`, `PATCH /catalog/attribute-values/{valueId}` (version),
  reorder, delete (`409 ATTRIBUTE_IN_USE` lists where it is used).
- Category links: category editor → Attributes tab → attach with per-category overrides
  (`POST /catalog/categories/{id}/attributes`). The admin endpoint returns direct links only;
  inherited attributes come from ancestors, shown read-only by walking the tree.

### C4 Create a product and take it live (`catalog.product.create`, `.update`, `.publish`)
1. `/catalog/products/new`: SKU, name, product type, visibility, brand, tax class, base price (₹ →
   paise), compare-at and cost price, primary category + extra categories (Service categories are
   excluded — `422 CATEGORY_NOT_PURCHASABLE`), made-to-order + lead time, customisation allowed,
   in-house manufacturing note, warranty, care, dimensions (mm) and weight (g), min/max order qty →
   `POST /catalog/products` (Idempotency-Key) → redirect to `/catalog/products/edit?id=…`. The
   product starts as **Draft**.
2. Editor tabs, each saving independently:
   - **Overview** → `PATCH /catalog/products/{id}` (dirty fields + version).
   - **Categories** → `PUT /catalog/products/{id}/categories`.
   - **Specifications** → `PUT /catalog/products/{id}/attribute-values`. When the live publish
     blockers include `INVALID_CATEGORY_ATTRIBUTES`, the specifications it names
     (`details.attributeIds`) are listed in a warning and marked "Not in the primary category"; the
     fix is to remove them or to link the attribute to the category (or an ancestor).
     UX-48: what the category requires comes first ("Required for <category>"), then the
     category's groups; one answer from a few (select, swatch, yes/no) is a radio choice with Clear,
     never a "Not set" option; long text (TEXTAREA) is a text area.
   - **Variants** → C5.
   - **Media** → C6.
   - **Pricing** → price rules scoped to this product (`GET /catalog/price-adjustments?productId=`),
     tier prices, and **Explain price** (`GET /pricing/explain/{id}`).
   - **Merchandising** → featured (+ until), new arrival, special collection, best seller, badge text
     and colour (PATCH).
   - **Related** → `PUT /catalog/products/{id}/relations` (types RELATED, SIMILAR [mirrored],
     ALTERNATIVE, REPLACEMENT, COMPLEMENTARY, FREQUENTLY_BOUGHT, CROSS_SELL, UPSELL, BUNDLE_ITEM,
     VARIANT_OF_STYLE; no self-relations, no duplicates per type, no deleted products).
   - **SEO & search** → SEO fields, redirects, "What search sees"
     (`GET /catalog/products/{id}/search-document`), meta preview (`GET /seo/preview/PRODUCT/{id}`,
     needs `cms.page.read`).
   - **Publishing** → readiness checklist from `GET /catalog/products/{id}/publish-blockers` and the
     completeness score; **Publish now** or **Schedule** (`POST …/publish` with optional `publishAt`);
     `422 PRODUCT_NOT_PUBLISHABLE` lists every blocker at once; **Unpublish** → `POST …/unpublish`.
   - **History** → audit entries for the product.
3. **Duplicate** (`POST …/duplicate`, choose what to copy) and **Delete** (soft; restorable from the
   Deleted filter via `POST …/restore`).

### C5 Variants
- Variant-defining attributes are those flagged globally or linked as variant-defining on the
  primary category; siblings must use the same attributes (`422 ATTRIBUTE_NOT_VARIANT_DEFINING`,
  `VARIANT_OPTIONS_INCONSISTENT`).
- **Generate variants**: choose attributes (≤5) and values → `POST …/variants/matrix/preview` shows
  total, new, existing, orphaned combinations and generated SKUs (pattern `{PRODUCT_SKU}-{INDEX}` by
  default) → **Create N variants** → `POST …/variants/matrix/generate` (Idempotency-Key).
  `422 VARIANT_MATRIX_TOO_LARGE` above `VARIANT_MATRIX_MAX` (default 200).
- Single variant: add (`409 VARIANT_COMBINATION_EXISTS`), edit (version), set default (exactly one),
  reorder, delete (`409 VARIANT_RESERVED` while stock is reserved). UX-51: a product's first option
  is offered from `GET /catalog/categories/{id}/attributes/resolved`, the primary category's
  variant-defining attributes first ("For <category>"), then the globally variant-defining ones
  ("Other attributes"); the price field hints the base price it falls back to, and the dialog's
  actions stay in view while its form scrolls.
- Opening stock at creation goes through the ledger (`openingStock`); later changes use C7.

### C6 Product gallery (Media & Gallery section, as built)
- "These are the images customers will see." A status line (primary set / no primary image, image
  count against the API's "three or more" factor, variant-specific images, images processing or in
  the trash) sits above two entry points: **Upload new images** (drop zone + native multi-file input;
  a phone opens its photo picker) and **Select from media library** (multi-select; images already in
  this gallery are shown but cannot be chosen; files are linked, never copied). UX-52: a file that
  is not ready (uploading, processing, failed, quarantined) is shown with its state and cannot be
  chosen in any library picker: the publish gate refuses it (`MEDIA_NOT_READY`).
- Uploads: limits and types from `GET /media/config`; obvious refusals (type, size, empty) are
  listed before sending; each file is its own `POST /media/upload` (XHR, real byte progress), two at
  a time, in the chosen order; per-file Cancel (while queued or sending), Retry (network or server
  failures), Remove (finished rows); "3 uploaded successfully / 1 failed" with the API's reason. A
  `429` puts the file back in line and pauses the queue for `Retry-After` ("Uploading resumes in N
  s"). Leaving the page while uploads run asks first.
- UX-49 (lead decision L1): the gallery is a draft until **Save gallery** ("N unsaved gallery
  changes", Discard reverts, leaving asks first). A finished upload goes to the media library at
  once and joins the draft in the chosen order ("In the media library; joins this product when the
  gallery is saved"; a file still uploading holds back the ones after it; failed ones are skipped);
  library picks join it too ("N images added: save the gallery to keep them"); the first image
  becomes Primary when the gallery has none. A file the library already had ("This image is already
  in your media library.") joins only on **Use existing image**. New cards read "Added".
- In the draft: drag by the handle or Move earlier/later/first/last, **Make primary** (the old
  primary shows as Gallery), alt text on the card, **Remove from this product** (the card stays,
  dimmed, "Leaves on save", with **Undo**), and **Details** (sheet): focal point (click or
  percentages), alt text on this product, title in the media library, role, **Shown for** (all
  variants / one variant of this product / one option value its variants use), device.
- Save applies the draft in the API's order: `POST /products/{productId}/media` per added image
  (its role and fields; `409` = attached meanwhile), `DELETE …/media/{id}` per removed one, `PATCH
  /media/{id}` for file fields, `PATCH …/media/{id}` per changed item (a promotion to Primary last),
  then one `PATCH …/media/reorder` when the order is not where the API put them. A refusal stops
  there: what came before is stored, the rest stays unsaved, in the API's words.
- **Preview** (large rendition, previous/next and arrow keys, zoom, position, role, scope, alt text,
  file facts). **What customers see** (live products only) asks the storefront's
  `GET /catalog/products/{slug}/gallery` for a chosen variant and device.
- Removing from the product (above) never touches the file, which stays in the library. **Delete
  media file…** lists every usage from `GET /media/{id}`, then offers **Move file to trash**
  (`DELETE /media/{id}`; restorable, and the card offers **Restore file**) or **Delete permanently…**
  (typed DELETE → `DELETE /media/{id}/permanent`; the API refuses with `409 MEDIA_IN_USE` while
  anything uses the file, shown in the dialog).
- The workbench shows a **Media** block ("Primary image configured" / "No primary image — Add
  primary image", count, processing) and the Publishing tab a media checklist with **Add image**
  links; both read the API's completeness factors and publish blockers.

### C7 Stock (`catalog.inventory.*`)
- `/catalog/inventory`: low-stock queue (`GET /catalog/inventory/low-stock`, threshold filter).
- Variant stock card: `GET /catalog/variants/{id}/inventory/snapshot` (on hand, reserved, available)
  + ledger (`GET …/inventory`, reason filter).
- **Adjust**: add/remove (`delta`) or set to (`absolute`), reason (manual adjustment, initial stock,
  purchase, production, return, damage, correction, cancellation), note →
  `POST …/inventory/adjust` with `expectedBalance` = the on-hand value shown and an
  Idempotency-Key. `409 INVENTORY_CONFLICT` → "Stock changed while you were editing" + reload.
  Reserved stock cannot be undercut (`409 STOCK_BELOW_RESERVED`).
- **Bulk adjust** (≤1,000 lines by variant id or SKU) → `POST /catalog/inventory/bulk-adjust`;
  per-line results shown.

### C8 Collections (`catalog.collection.*`)
- **Manual** (UX-49, L1): adding (product search), removing (the row stays, dimmed, "Leaves on
  save", with **Undo**) and reordering (drag or Move up/down) are one draft: "N unsaved changes" with
  **Discard** and **Save products**; leaving asks first. Save applies it in the API's order: who is in
  (`PUT /catalog/collections/{id}/products`, built on a fresh read so a product added elsewhere
  stays), then where (`POST …/products/reorder`, only changed positions, read back from where the
  API put them). A refusal leaves what was not applied as unsaved, in the API's words.
- **Automatic**: rule builder (match ALL/ANY; groups of rules; fields such as category, category path,
  brand, price, attribute value, flags, stock status; operators equals, between, in, contains…) →
  **Preview** `POST /collections/rules/preview` (matched count + sample) → save → **Refresh
  membership** `POST /collections/{id}/evaluate`. The backend also re-evaluates on schedule.
- Date window (`startsAt`/`endsAt`), active flag, images/banners; delete → Trash; restore from
  Trash (`GET /catalog/collections?includeDeleted=true`, `POST …/restore`).

### C9 Merchandising
- `/catalog/merchandising`: product list presets (Featured, New arrivals, Special collection, Best
  sellers) using the list filters; select rows → **Set merchandising** → `POST /catalog/bulk`
  `{action: SET_MERCHANDISING, ids, merchandising:{…}}` with per-product results.
- Links to Catalog settings (badges, new-arrival days) and to category curated order.
- New arrivals = flagged products plus products published within `newArrivalDays` (0 = flag only).

### C10 Catalog settings
- `GET/PUT /catalog/settings`: default/max page size (default ≤ max), show out-of-stock products,
  new-arrival days (0–365), badges per code (label + colour; clear to switch one off). The form sends
  only changed fields (the schema requires at least one).

---

## D. Media

### D1 Upload
1. Browse or drop files, in the media library and in a product gallery. Limits come from
   `GET /media/config` (`maxUploadSizeMb`, `maxUploadFiles` per selection, allowed types,
   `minProductImageDimension`).
2. Client pre-check (UX only): type and size; rejected files are listed with the reason. In a
   product gallery a JPEG/PNG/WebP/AVIF whose shortest side is below `minProductImageDimension`
   (1024 px by default) is refused before it is sent, with its measured size; the picker shows such
   library images as "Too small" and does not offer them. The API enforces the same rule on attach
   (`422 IMAGE_TOO_SMALL`); uploads to the library itself (icons, swatches, logos) have no minimum.
3. Files are sent **one per request** (the API validates a multipart batch as a whole, so one bad
   file would fail its neighbours), two at a time, to `POST /media/upload` (multipart `files`,
   optional folder) with XHR byte progress. The endpoint allows 10 requests/minute per network in
   production: a `429` pauses the queue for `Retry-After` and resumes on its own.
4. Result per file: new, **Already in library** (deduplicated by checksum), or failed:
   `413 FILE_TOO_LARGE`, `415 UNSUPPORTED_FILE_TYPE` "The file's contents are not a supported
   type", `422 UNSAFE_SVG`, network/server failures (retryable).

### D2 Edit, organise, replace
- Asset drawer (`GET /media/{id}`): preview, renditions with sizes, **Used by** list, alt text,
  title, tags, focal point (click on image; stored in basis points), folder → `PATCH /media/{id}`.
- Folders: create, rename/move, delete (empty and non-system only).
- **Replace file** (`POST /media/{id}/replace`) warns: "Every page using this image will show the new
  file."
- **Regenerate sizes** (`POST /media/{id}/reprocess`).

### D3 Delete
- **Move to trash** (single or up to 100) → restorable. In **Trash**: **Restore**, or **Delete
  permanently** → `DELETE /media/{id}/permanent`; `409 MEDIA_IN_USE` is shown as "Image still in
  use". The admin never sends `force=true` (detach everywhere); a file is removed from its products
  first (C6).

---

## E. Pricing & promotions

Copy on every pricing screen: *"Previews are calculated by the server. The storefront always
recalculates prices; nothing here changes an order already placed."*

Priority (UX-69), read from the backend and said the same way on every screen and dialog: price
rules and automatic discounts — every matching rule applies, the lowest number first (a discount
rule can stop the ones after it); price lists, customer groups and the fallback delivery zone — one
is chosen, the highest number wins; delivery rates — one is chosen, the lowest number wins.
Overlapping pincode ranges are not ordered by priority at all (the backend takes the first range it
finds), so the zone dialog no longer claims they are.
- **E1 Price rules** — scope (global, category, product, variant, attribute value, customisation),
  type (fixed amount, percent, per unit, multiplier), basis (base or running subtotal), value (₹ or
  %), priority, quantity range, date window, active. Conflicts panel
  (`GET /catalog/price-adjustments/conflicts`). UX-68: the dialog names the rule's product (never
  "the selected product"), puts % after the number, says its cut-offs as the matcher reads them
  (at least / at most units in the line, from / up to and including a moment) and shows the server's
  collision for the rule being edited.
- **E2 Tier prices** — product or variant, optional customer group, minimum quantity, **either** a
  price **or** a discount %.
- **E3 Price lists** — code, customer group, channel, priority, window; items editor (product/variant,
  min qty, price) saved as a whole (`PUT …/items`, ≤2,000 rows).
- **E4 Automatic discounts** — conditions (whitelisted fields/operators) and actions (percent, fixed,
  free shipping, cap), priority, stop further rules, window, usage limit; **Test** against a sample
  cart (`POST /pricing/discount-rules/evaluate`).
- **E5 Coupons** — code, type (percent, fixed, free shipping, tiered), value, minimum subtotal, cap,
  usage and per-customer limits, window, stackable, auto-apply, first order only, applies to
  (products, variants, categories, collections, customer groups, exclusions), terms; activate /
  deactivate via PATCH; redemptions tab; **Generate codes** (≤500 from a template, prefix).
- **E6 Customer groups** — code, name, default, priority, group discount %; members added/removed by
  customer id (no customer search API — ids are copied from Carts).
- **E7 Simulator** — build a cart (products, options, qty), coupon, pincode, channel, shipping
  method, optional customer group/customer and "price as of" date → `POST /pricing/simulate`; the
  result shows the component waterfall (base, adjustments, discounts, coupon, shipping, tax,
  rounding) and the rule trace. UX-68: the trace is grouped by cart line, then by step in the engine's
  order (base, price list, quantity price, price rules, customisation, customer group, automatic
  discounts; then coupon and delivery for the whole cart), with cut-off reasons in words and a mark on
  any rule the server reports as colliding.
- **E8 Tax & GST** — tax classes (code, name, rate %, HSN, default); pricing settings (prices include
  tax, seller state, default place of supply, shipping taxable + class, round to rupee, free shipping
  threshold, minimum order value, savings badge).
- **E9 Delivery charges** — zones → rates (method, condition by price/weight/items, ranges, base/per
  unit, free above, ETA days) → serviceable pincodes (single, ranges, CSV import). Label: *"Used to
  price delivery at checkout. It does not book couriers."*
  UX-67: a rate reads as checkout charges it: "Free" (never "₹0"), the charge for each item after
  the first (the engine adds it per item beyond the first), weights in kg, "from 1 item", "1 day" /
  "3–7 days", and formatted counts.

---

## F. Import & export (`catalog.product.import` / `.export` + entity permissions)

| Step | Screen | API |
| --- | --- | --- |
| 1 Select what | entity cards the admin may import (Products, Variants, Categories, Attribute values, Price rules, Stock) | — |
| 2 Template | **Download template** | `GET /catalog/import/templates/{entity}` |
| 3 Upload | choose a CSV (≤ `IMPORT_MAX_ROWS`, default 20,000); the client stores its SHA-256 | — |
| 4 Validate | **Check file** (dry run; writes nothing) | `POST /catalog/import/{entity}` multipart `files`, `dryRun=true` |
| 5 Show errors | table of `errors[]` (row, column, message), counts, summary; download errors as CSV (client-side) | response `ImportJob` |
| 6 Preview | totals to create/update from `summary` | — |
| 7 Commit | **Import N rows** — enabled only when status is VALIDATED; the same file must be re-selected (the API compares its sha256 and answers `409 IMPORT_FILE_MISMATCH` otherwise, since b5861fd); typed confirmation for > 500 rows | `POST /catalog/import/jobs/{id}/commit` multipart `files` + Idempotency-Key |
| 8 Result | success/error rows; link to affected list | response `ImportJob` |
| 9 History | jobs by entity/status | `GET /catalog/import/jobs`, `GET …/jobs/{id}` |

Irreversibility copy: *"Import updates existing records matched by SKU, slug or code and creates new
ones. It cannot be undone automatically — export first if you may need to roll back."* Export:
`GET /catalog/export/{entity}` with filters (search, category, status, brand, include deleted,
limit), downloaded as a file; spreadsheet formulas are neutralised by the server.

---

## G. Search

- **G1 Insights** — `GET /search/analytics?days=` (top queries, zero-result queries, CTR, trend).
  Each zero-result query offers **Create synonym** (pre-filled).
- **G2 Synonyms** — term + synonyms list; create/edit/delete; optional live test with the public
  search endpoint.
- **G3 Index** — **Rebuild** (entity type or all; full or incremental) → `POST /jobs`
  (kind `search.reindex`, a new Idempotency-Key per click) → "Rebuild queued", then the job's
  progress in the card, read every 2 s while it is queued or running ("Waiting to start",
  "Indexing N of M", "Search index rebuilt", or the server's sentence with **Rebuild again**);
  the recent rebuilds list shows when each was queued; **Recompute popularity**. Workflow counted:
  "Rebuild the search index as a job", 3 steps (open Index maintenance, **Rebuild**, **Rebuild
  now**); the card follows the job to "Search index rebuilt" with no further step. The API counts
  products only (`total`, `processed`): the counts say so ("64 of 64 products indexed"), and a
  rebuild of the brands, pages… says what it changed ("6 search entries updated", or "Already up to
  date"), never "0 of 0" (UX-89).

---

## H. Content

- **H1 Page lifecycle** — create (slug, title, type, template, excerpt, hero/OG image, SEO,
  canonical, no-index) → build blocks → **Preview** (draft render, data view) → **Publish**
  (`422 PAGE_NOT_PUBLISHABLE` lists every blocker, e.g. `BLOCK_REFERENCE_MISSING`) or **Schedule**
  (start, optional expiry) → **Unpublish**. Duplicate with new slug/title. Delete (no restore).
- **H2 Block builder** — palette from `GET /cms/block-types` (22 types, categories Hero, Commerce,
  Content, Social, Layout; `maxPerPage` enforced); each block has a typed form generated from the
  shared `blockRegistry` config schema (draft-tolerant) and is checked against the stricter publish
  schema before publishing; device visibility, schedule window, anchor id; add/edit/remove/reorder.
  `RICH_TEXT` and `CUSTOM_HTML` are sanitised by the server; the admin previews them only inside a
  sandboxed iframe and edits `CUSTOM_HTML` as plain text. UX-52: the pickers show each record's
  state from its read; what publishing would refuse (`BLOCK_REFERENCE_MISSING`: a product that is
  not published or archived, a switched-off collection, category or FAQ) is listed but disabled,
  with the reason; a stored one that has since been switched off stays chosen, with a warning.
  UX-57: a new block whose publish schema needs at least one item (a hero's slides) starts with one
  blank item to fill in; a single image is chosen by clicking it in the library (no "Use image"
  step); beside an image only the image's own description is offered (the storefront reads it
  first), and an item's stored description shows as "Fallback image description" until cleared.
- **H3 Revisions** — list; **Restore this version** writes a new revision (history never shrinks).
- **H4 Banners** — placement (home hero, home strip, category top, PDP sidebar, cart promo,
  checkout, announcement bar, popup, footer), desktop/mobile image, texts, CTA (relative or https
  URL only), colours, window, device, targeting categories/collections; reorder; impressions/clicks.
  UX-59: the list shows each banner's place ("1st", "2nd") only once a placement is chosen (the API
  then lists that placement in display order); list thumbnails wait for a backend ask (rows carry
  `mediaId` only).
- **H5 Announcement bars** — message, link, colours, dismissible, window, device, order. UX-59: each
  row reads its place in line in the API's display order (position, then newest), not "Order 0".
- **H6 Navigation** — five menus (Main, Footer primary, Footer secondary, Mobile, Top bar); item types
  Category, Collection, Page, URL, Lead form; the server verifies targets (live category/collection,
  published page, relative/https URL; no `//host`), depth ≤ 3, badges, highlight, new tab; drag to
  reorder. Deleting an item with children is refused (`409 NAVIGATION_HAS_CHILDREN`). UX-52: a
  switched-off category or collection is listed "(switched off)" and cannot be chosen.
  UX-61: the screen opens on Main navigation (the header) and lists the menus in the storefront's
  order (header, footers, mobile, top bar).
- **H7 FAQs** — categories + questions (visibility: global, product, category, order, shipping,
  payment, warranty, care; targeting products/categories); reorder. UX-60: **Find a question**
  filters the full list the API sends (question or answer text); reordering pauses while a search
  is on. Every reorder list longer than three also offers **Move to the top / bottom**.
- **H8 Help centre** — category tree + Markdown articles (draft/published/archived, related
  articles, SEO); reorder. UX-60: a category's count and list include its sub-categories'
  articles (the delete warning names what the server refuses on: its sub-categories first, then its
  own articles).
- **H9 Testimonials, store locations** — CRUD + reorder; stores include address, state code,
  pincode, map link, coordinates, opening hours, images, flagship. UX-61: a rating reads "4.5 out of
  5"; a store's address in the list keeps its locality (address line 2).
- **H10 Site & SEO settings** (`system.setting.*`) — the 20 whitelisted keys (contact phone,
  WhatsApp number, support email, address, GSTIN display, five social links, business hours,
  announcement/newsletter toggles, USP lines, title template, default description, default OG image,
  robots extra, Google site verification, allowed iframe hosts) and the two optional public settings
  (backend 2fb2c74): **Assisted-order enquiry form** (`checkout.assisted_enquiry_form`, a lead form
  key) and **Typical delivery time**, "From (days)" and "To (days)" (`shipping.typical_eta_days`,
  `{ min, max }`). Emptying one sends `null`, which removes it; a refusal shows the shared schema's
  message on its field. **Rebuild sitemap** on the Pages toolbar and here.

---

## I. Enquiries (`lead.enquiry.*`)

1. Queue: `GET /enquiries` with status tabs (New, Contacted, Quoted, Closed, Spam), form, category,
   assignee, search.
2. Drawer: contact details, form answers (`details`), budget (₹), quantity, source category/product,
   internal note, history. UX-64: everything in words: the form's name ("Bulk order"), the source
   ("Website form"), each answer's key as a label ("GST invoice required") and its value (Yes/No, a
   code as words, typed text and numbers as sent). Closed is neutral, not green: the API does not
   record whether a lead was won or lost.
3. Actions (`PATCH /enquiries/{id}` with version): move status; assign (needs
   `lead.enquiry.assign`; the picker lists eligible admins from `GET /enquiries/assignees`, which
   needs the same permission and no `system.user.read`); internal note.
   `409 STALE_RESOURCE` if a colleague changed it.
- Copy: *"Enquiries are requests, not orders — nothing is priced, reserved or charged. Email alerts
  are not active yet, so check this queue regularly."*

## J. Customers, carts & wishlists (`order.customer.*`)

- **Customers** (`/customers`, AG-1): search by the start of a name, email or phone (from the 2nd
  character), filter by status; columns Name, Email, Phone, Status, Joined, Last sign-in. A closed
  account reads "Closed account" and shows no contact details.
- **Customer page** (`/customers/view?id=`): contact with verified badges, consent, last sign-in,
  the last status change and its reason; **Orders** (the orders list filtered to this customer) and
  **Live cart** (read when opened).
- **Block…** / **Unblock…** (`POST /customers/{id}/status`, `order.customer.block`; not on a
  closed account) — confirm with a required reason: "Block {name}?" – "They are signed out
  everywhere at once and can’t sign in or check out until you unblock them." / "Unblock {name}?" –
  "They can sign in and check out again." The version last read goes with it; `409 STALE_RESOURCE`
  "Someone else changed this customer. Reload to see the latest, then try again.", `409
  CUSTOMER_CLOSED` "This customer closed their account, so it can’t be blocked or unblocked."; the
  customer is read again after every outcome.
- Carts table with filters (status, has customer, abandoned, minimum value, updated since, search);
  stats header; cart drawer with event timeline and a live re-quote (current prices, not the stored
  snapshot); customer cart lookup by id; wishlist insights. UX-65: the figures are drawn at their
  final size while they load (nothing below them moves); the average cart is in whole rupees; a cart
  issue's level reads Note, Warning or Stops checkout.
- **Run cart cleanup** (`POST /carts/cleanup`, optional thresholds) — confirm: "Marks idle carts as
  abandoned and expires old guest/customer carts. Expired carts cannot be recovered."

## K. Orders console (P9 — only if approved)

- Permanent banner: *"Online payments, refunds, returns and courier booking are not active. Orders
  here are cash-on-delivery or manual."*
- Orders list and detail; **Change status** (fulfilment steps only since the interim guard ADM-08:
  Cancelled, Expired, Payment failed, Refunded and Partly refunded are set by their own actions; the
  backend enforces allowed transitions; refusals show the allowed next states from
  `details.allowed`); **Cancel** (reason, note; typed confirmation),
  enabled only while the server's `order.cancellable` is true, otherwise disabled with the reason
  in words (`cancelBlockedReason`, backend 3fab82c); cancelling returns the order's units to stock,
  shown on the order as "Returned to stock (order cancelled)".
- Fulfilment: **Create manual shipment** (`manual: true`; over-shipping refused), **Record docket
  number** (`manualAwb`, courier name), **Update status** by hand, **Cancel shipment**; failed-delivery
  decisions (reattempt, return, contact buyer).
- Documents: **Issue GST invoice** (once, never regenerated; confirm), download PDFs.
- Notification log (read-only; shows SKIPPED because delivery is on hold). Reports: sales, GST/HSN
  and top products for admins holding `order.order.export`; inventory movement for
  `catalog.inventory.read` (per-kind permissions since b5861fd). Refund and split-payout reports stay
  hidden (on hold).
- **Needs attention** (`GET /payments/attention`, `order.refund.read`; screen and dashboard tile):
  the entries grouped as the API groups them (refunds, payout reversals, stock, partner payouts,
  payment events, orders, cash on delivery). Each shows its kind in staff words, the server's reason
  word for word, who settles it ("Settled by the next check or by a person" when it offers no retry)
  and a link to its order by id, on the Payments tab for money entries. Retry buttons wait for online
  payment (L3). **Run reconciliation** (`POST /orders/reconcile`, `order.order.update`): confirm, then
  the report in words (bank waits, orders it couldn't check, refunds asked for, checkouts closed,
  stock still held, reserved-stock mismatches, failed steps); 409 `RECONCILIATION_RUNNING` says it is
  already running. The queue and the orders read again after a run.

Owner decision (2026-12-09): no cash on delivery (lead decision L1, pass 6). The shop opens with online
payment only, once Razorpay is live. K1 and K2 stay built and tested, neither deleted nor hidden: with
cash on delivery switched off in Payment settings there are no COD orders, so their actions never
appear. The local stack keeps it on, because the real-stack specs place orders that way.

### K1 Cash on delivery: the cash recorded (pass 5, backend Phase 3)

- The order's **Payments** tab shows the cash-on-delivery payment in words: "Cash due ₹… — collection
  not recorded yet", or "Paid in cash: ₹…, recorded <IST> (reference …)" with who recorded it.
- **Record cash collected** (`POST /orders/{id}/cod-collected`, `payment.cod.collect`: SUPER_ADMIN and
  ADMIN in the seed) once the order is out for delivery or delivered: the amount due as the server
  holds it, a reference (collection run, receipt or deposit slip), a note, the order number typed to
  confirm, one Idempotency-Key per attempt. It marks the order paid and moves no status or stock.
- Counted (`e2e/workflows.spec.ts`): a shipped order delivered and its cash recorded, 13 steps (open,
  Shipping, the parcel's status to Delivered, back to the order, Payments, record); from a "Cash not
  recorded" entry in Needs attention with the keyboard only, 6 steps.

### K2 Cash on delivery: a refund paid offline (pass 5)

- **Raise a refund** (`order.refund.create`): units per line, reason, note and the delivery-charge
  option, with the server's live preview (goods, tax, delivery, rounding, total); the ask is enabled
  only while the preview matches the inputs. **Refund delivery charge** once every unit has gone back.
- **Approve** (`order.refund.approve`, confirm), then pay the customer by bank transfer or UPI outside
  the system and **Record payout** with its UTR and the order number typed; no bank detail is asked
  for or kept. **Credit note** for a processed refund (one per refund; asking again shows the one
  issued). Online refunds stay read-only until online payment starts (L3).
- Counted: 17 steps from the orders list (search, open, Payments, raise with one unit and a reason,
  approve, record the payout with its UTR, issue the credit note).

### K3 Payment settings (pass 5)

- `/orders/payment-settings` (`payment.settings.read`, saving `payment.settings.update`): cash on
  delivery on or off, its largest order and fee, the days before uncollected cash is flagged, the
  per-phone, email, device and connection limits, the hold and the customer's cancellation window.
  Every field is in effect at checkout ("Saved. Checkout uses it now."); the online-payment fields are
  read-only under "Online payment (starts later)", and the guest OTP check is disabled until the
  server can send SMS.

## L. System status (any admin)

- API health (`/health`, `/ready` incl. `degraded` when Redis is down), version and active drivers
  (`/api/v1/version`), the on-hold integrations table, and maintenance actions shown only with the
  permission: **Storage check** (`GET /media/gc`, read-only report) and, since pass 6, **Run
  retention purge now** (`system.setting.update`; a job: what it deleted per table, "More expired
  records remain; the hourly purge continues." when it ran out of time). **Refresh all automatic
  collections** moved to the Collections list as a job (L3).
- **Background jobs** (`/system/jobs`, pass 6 L3): every job of the kinds the admin holds, newest
  first, with when it was queued, its progress and its outcome; filters by kind (held kinds only)
  and status; read again every 5 s while a row is queued or running.
