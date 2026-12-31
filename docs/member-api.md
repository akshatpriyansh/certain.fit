# Certain member API

This is the HTTP contract used by the native app and embedded diary. It is
not the coach workspace API. Paths in the first three tables are relative to
`https://www.certain.fit/api/mobile`. Use JSON and a WorkOS access token
in `Authorization: Bearer …`. Never send a database key. The authenticated
subject determines the account; a request cannot select another member.
`GET /keepalive` is the exception and does not return member data.

## Starting a session

1. `GET /onboarding` restores member state. A first request may provision
   the signed-in member. Read `tier`, `profile`, `targets`, `checklist`,
   `plan`, `nutrition_plan`, reports, weigh-ins, weekly check-ins,
   progress photos and removed paths. Initial setup, baseline completion,
   coach setup, report confirmation and programme delivery are different
   states. A null plan means there is no displayable coaching programme.
2. A plan version identifies the programme the app received, **not** a
   workout, meal or confirmation that the programme was followed. Use
   `nutrition_plan.diet_version` for the meal calendar. Respect its start
   and end dates, exact dated meals and repeat policy. Keep the meal ID
   and versions that were shown when the member acted.
3. The app can keep using complete telemetry POSTs. Only send sparse
   PATCHes after `partial_updates: true`. Read coaching capabilities from
   the coaching response. Do not treat a missing field as a deletion.

| Method and path | Request | Successful result |
| --- | --- | --- |
| `GET /keepalive` | None | Check both `ok` and `supabase: "awake"`; HTTP 200 alone is insufficient. |
| `GET /onboarding` | None | Current member state, including up to 90 daily weights and 52 weekly records. |
| `GET /health` | None. Verified subject only. | `{version:1, reports, bites}`. See [Health records](#health-records). |
| `GET /coach-messages` | Optional `id` (recipient message UUID). Both tiers. | `messages`: newest 100 or the single matching message. [Coach announcements and private messages](#coach-announcements-and-private-messages). |
| `GET /coach-threads` | Optional opaque `after` from a previous page. | `entries`, `next`. See [private conversations](#private-conversations). |
| `POST /coach-threads` | `source`, `root_id`, `mutation_id`, `body`, optional `quote` and `voice_audio` | Confirmed position, mutation ID, timestamp and optional clip duration. |
| `GET /coach-threads/voice` | `source`, `root_id`, `id` (reply UUID) | Owner-only, no-store AAC recording. |
| `POST /coach-awards/open` | `{id}`: a coach message UUID or an earned milestone key for the signed-in account. | `{id, opened_at}`: immutable first-open receipt. [Coach awards](#coach-awards). |
| `GET /coach-awards/voice` | `id` = coach award message UUID. Signed-in recipient, either tier. | Private `audio/mp4`, no-store. [Award voice notes](#award-voice-notes). |
| `POST /onboarding/initial-profile` | `first_name`, `age`, `weight`; optional `last_name`, `gender`, `weight_unit`, `height_ft`, `height_in`, `mutation_id` | Member state. A starting weight is not a daily check-in. |
| `POST /onboarding/baseline` | Selected baseline measurements, goal, dietary preference, restrictions, environment or medical context | Member state. Use `dietary_preference` and `food_restrictions` together for the new input format. |
| `POST /onboarding/macro-targets` | `calorie_target`, `protein_target` or nested `macro_targets.calories`, `macro_targets.protein_g`; optional macro details, steps and goal | Member state. Managed Premium targets are protected. Refresh on conflict. |
| `PATCH` or `POST /profile/preferences` | Changed `name`, `step_target` or `target_weight_kg`; optional `mutation_id` | Member state. Null explicitly clears the goal. `targets.target_weight_origin` distinguishes `member`, `coach`, `legacy` or unknown. A clear must not resurrect a previous plan goal. |
| `POST /leads/consultation` | Email if not on the identity; optional `name`, `phone`, `goal`, `notes` | `saved`. This creates a consultation submission, not a programme or a paid membership. |

## Recording a day

Use local calendar dates (`YYYY-MM-DD`) and Monday for `week_start`. Send
weights with a unit (`kg` or `lbs`); storage and comparisons use kilograms.
Timestamps are instants with offsets. For example, the following is a
fictional `PUT /daily-checkin` body:

```json
{
  "checkin_date": "2026-12-14",
  "weight": 72.4,
  "weight_unit": "kg",
  "mutation_id": "10000000-0000-4000-8000-000000000001"
}
```

| Method and path | Request | Successful result |
| --- | --- | --- |
| `GET /daily-checkin` | None | `daily_checkins`, newest first; up to 90 rows. |
| `PUT` or `POST /daily-checkin` | See example. Send the date explicitly for offline edits. | `saved` and `checkin` with `checkin_date`, `weight_kg`, `display_weight`, `weight_unit`, `updated_at`. One row per account and date. |
| `POST /checkins` | Premium weekly details: `week_start`, `uploaded_date`, optional `weight_kg`, `adherence_score` (1–10), `sleep_and_energy`, `wins_and_obstacles`, photo paths, `metrics_snapshot` | The weekly record. Updating a photo is not a new reflection. |
| `GET /sync/telemetry` | None | `has_backup`; optional `backup_snapshot`, `nutrition_days`, `updated_at`. This is recovery data, not a complete history. |
| `POST /sync/activity` | Both tiers. Section 27. `changes` containing 1–20 saved versions, maximum 800,000 UTF-8 bytes. | `accepted`: the exact mutation UUIDs in request order. [Details and upgrade procedure](#member-activity-history). |
| `POST` or `PATCH /sync/telemetry` | `summary`, `workouts` (up to 40), `measurements` (120), `nutrition_days` (30), optional string `backup_snapshot` (2,000,000 UTF-8 bytes). At least one section. | Check `synced`, `partial_updates`, `activity_version`, `backup_saved`, `updated_at`. Acknowledge a pending backup only when it was actually saved. |
| `POST /sync/habits` | `habits`, `entries`, integer `cursor` starting at 0. At most 300 registrations and edits combined. | `habits`, `entries`, `accepted`, `cursor`, `more`. Apply winning edits, persist the returned cursor and repeat while `more`. |
| `POST /sync/food-library` | `cursor` starting at 0 and `changes` (0–8 saved foods or recipes). Both tiers. | `items`, `cursor`, `more`. A successful write returns the stored item, not just a count. |
| `POST /foods/meal` | Section 17. Authenticated `balance`, `read`, `reply` or `close`. See [meal credits](meal-resolution.md#five-ai-meal-credits). | Status, available credits and reset instant. A v2 read or reply returns editable `nutrition`. Current pages request `fullNutrition: true`, `includePacks: true` for [market sizes](meal-resolution.md#market-packs-in-meal-review) and `includeImageUrl: true` for [direct image links](meal-resolution.md#product-thumbnails) in the same response. Only v1 pages use text positions and `options`. |
| `POST /foods/resolve` | Section 14. `requestId` (UUID), 1–40 unique `items` with product, optional brand, market, preparation, unit and key. With section 17 enabled include the active `mealId` for both permission and dispatch. For an approved external request only, include `consent` tied to a prior request. | `requestId`, `revision`, `provider` and ordered `items` with matches, choices, pending work, permission requirements or explicit misses. |
| `GET /foods/resolutions/{requestId}` | Section 14. Own receipt only, no body. | Same response, updated job results. Never starts a provider call. |
| `POST /foods/report` | Section 14. `foodId` (private discovery UUID). | `reported: true` after invalidation. Does not change the diary or another account. |
| `GET /events` | `limit` defaults to 50; maximum 200 | Recent account events, sorted by occurrence time. |
| `POST /events` | One event or `events` array, up to 100 per request. Use stable `event_uuid`, `event_name`, `client_ts` and minimal event-specific fields. | `saved`, `accepted`. Accepted inputs are not necessarily new rows. Never send audio, access tokens or journal text. |

Activity version 2 adds optional attribution to existing sections. This
example replaces the supplied sections, not every section of the backup:

```json
{
  "workouts": [{
    "id": "20000000-0000-4000-8000-000000000001",
    "dayKey": "2026-12-14",
    "routineTemplateId": "20000000-0000-4000-8000-000000000002",
    "coachPlanVersion": 8,
    "sets": 6
  }],
  "nutrition_days": [{
    "dayKey": "2026-12-14",
    "entriesCount": 1,
    "loggedMealIDs": [],
    "swappedMealIDs": ["lunch-1"],
    "mealEvidence": [{
      "mealID": "lunch-1",
      "state": "swapped",
      "planVersion": 8,
      "dietVersion": 3
    }]
  }]
}
```

Use `logged` or `swapped` for meal evidence. An empty observed day can
correct a previous day. A day outside the rolling window has unknown state.
Session and measurement removals use explicit `workout.deleted` and
`measurement.deleted` events with the original `entity_id`. Never infer a
deletion from a shorter window.

### Health records

`GET /health` is an authenticated, no-store read, not a client-selectable
topic filter. `public.member_health(text)` resolves the current authorised
link. `reports` contains only the member’s uploaded, consented, original-backed,
Coach-confirmed reports for a Premium member. Each has `id`, `report_date`
(nullable), `uploaded_date` and `results` (`test`, `value`, `unit` and
`reference_range` as strings). Use the existing signed endpoint to open a
file. Never return OCR or Coach notes. Compare by test date (upload date
if missing), latest vs earliest by default. Don’t equate different units,
missing tests, qualitative readings or unclear ranges with zero or normal.

**Membership changes after sign-in.** The API verifies the WorkOS access
token before reading Health. A paid database tier or a verified WorkOS
Premium grant qualifies for report comparisons. The service derives
`p_owner` and `p_workos_premium` from the verified identity, never from
request parameters, preview settings or a tier header. Without a WorkOS
grant the original one-argument RPC still uses the database tier alone.
This read does not promote an account, assign a coach or authorize messaging
or weekly check-ins. A subsequent Free token removes the WorkOS grant.
Uploading a report, changing its status and supplying the confirmed test
results are distinct operations.

**Upgrade an installed section 33, not a fresh install.** First take a
protected cloud backup and verify the isolated restore. Rehearse only the
section from `-- Health reader upgrade:` to immediately before `-- Commit
receipts` in `supabase/member-health.sql`. In one transaction install the
two function definitions and their service-only grants, then `NOTIFY pgrst,
'reload schema'` and commit. Never replay the tables, triggers or seed.
Check both signatures, verify an unconfirmed or unlinked report is absent
under both grants, and take and verify a new backup. Deploy the API after
the database. For rollback revert the API first; the original one-argument
call remains compatible.

On Android and iOS, open **Health → Biomarkers** after confirming a
consented report. Check a paid database member and an existing Free row
with a verified Premium token. Check **Body** with just the starting
weight and then with a newer measurement. Setup weight must not create a
dated reading, populate a trend or complete a daily check-in.

`bites` is the intersection of the assigned topics and the static catalogue.
No selection, no bites. There is no generation, fallback topic, personal
copy or per-day row. Each entry has `id`, `topic`, `label`, three `pages`
of `title` and `body`, and `sources` with `publisher`, `title` and HTTPS
`url`. Illustrations use the immutable ID and page offset. Store only
bookmark IDs locally by account; never show a removed topic in Saved.

Apply section 33 to the installed Coach practice only after backup, restore
and rehearsal. Insert `health-bites.sql` immediately before `COMMIT` in
`member-health.sql` in the same transaction. Never seed again during
restore; restore both tables from the new backup. Verify with
`node --test scripts/test-member-health.mjs scripts/test-coaching.mjs`.
The private Coach controls replace the selected topic list with a revision
check. Account erasure also erases that selection, not the catalogue.

`reports/complete` and photo registration check private object headers.
The report transition emits `blood_report.uploaded`, `.confirmed` or
`.deleted` to Coach notifications transactionally. A retry is not another
upload. `usage.health_section`, `usage.report_compared`,
`usage.biomarker_opened`, `usage.photo_library`, `usage.photos_compared`,
`usage.bite_opened`, `usage.bite_completed` and `usage.bite_saved` are
quiet observations. No test identifiers, values, photo references or topics
belong in these observations.

### Feature observations and coach notifications

Use the existing signed-in `POST /api/mobile/events` batch. `usage.*` is the
quiet channel, **not** a second notification or a saved member record.
The event name is stable; the payload carries the schema version. Example:

```json
{"events":[{"event_uuid":"31d50b88-245a-46b3-9c76-b51337b44895",
  "event_name":"usage.meal_reviewed","category":"usage","entity_type":"feature",
  "client_ts":"2026-12-18T06:15:00Z","app_build":"71",
  "payload":{"schema":1,"producer":"web","surface":"diary","method":"luna",
    "outcome":"preview","action_id":"cd668686-b753-4fb1-9e1c-1c9301cb284f"}}]}
```

1. Keep `event_uuid` unique **per observation** and unchanged on retry.
   `action_id` is a random correlation UUID shared by stages of the same
   action within one account. It is not the WorkOS subject, a lookup
   credential, a recipe title, or an identifier shared across people.
   Use the authenticated owner only. Reject unsupported signals, schema
   versions, producers, missing surfaces and invalid UUIDs before writing
   the batch. The [v1 projection](../lib/product-usage.js) drops unapproved
   fields, entity references and arbitrary strings. Never include a name,
   coaching message, medical or body value, habit cue, ingredient, barcode,
   meal description, audio, transcript, path, URL or provider response.
   Only `guide_opened`, `coach_composed` and `meal_removed` may carry a
   UUID `parent_id` for the originating workout, quick update or planned
   log. `web_build` is the eight-character Vite app entry fingerprint
   when available, not a URL, Git SHA or the iOS bundle's `app_build`.
   Compare it with `dist/app.html` from the exact release.
2. `observe` looks up the current `certainDiary` handler at call time. Do not
   capture it during module load. A prewarm, background sync, credit check,
   screen refresh, demo, timer tick or cancelled prompt is not a save.
   The standalone diary has no authenticated queue: do **not** add a
   visitor identifier or a second public endpoint. Test the parked diary,
   `home_shortcut`, `home_sheet`, `diary` and `programme` separately.
3. A meal logger visit can reach input, review, correction, discard or
   exit. Only the actual storage write produces `meal_saved` or
   `meal_removed`. `meal_failed` is not success. One primary diary mutation
   carries the optional observation ID and surface in its **local** pending
   record. Never send that field to `/sync/activity`. Only after verifying
   the ordered receipt and saving the shorter queue emit `meal_confirmed`.
   Replays, imports and additional removals in a swap must not produce
   extra confirmations. Preserve the normal section 27 record for Coach;
   never add usage stages to the number of diary entries. For `meal_saved`,
   `elapsed_ms` measures the local change only (integer, 0–60,000), not
   time spent composing, WebKit prewarm, network latency or delivery.
4. `shopping_share_requested` is intent. Record one `shopping_share_result`:
   `shared`, `copied`, `cancelled`, `failed` or `unavailable`. A cancelled
   share must not copy the list. `shared` means the share API resolved,
   not that someone received or read it. Earlier
   `nutrition.shopping_list_shared` events are requests only.
5. Rehearse with `npm run build`, `npm run test:nutrition` and
   `node --test scripts/test-coaching.mjs scripts/test-coach-store.mjs scripts/test-barcode-camera.mjs`
   using Chrome and synthetic fixtures. A malformed observation must
   never enter the iOS queue; a rejected or partial receipt must not
   acknowledge a batch. When adding a signal, update the iOS allowlist,
   this API projection and the Coach projection in lockstep. Activate
   the private Coach reader first so old hosts that label diary events
   `nutrition` still suppress `usage.*` by **name**, then the hosted
   endpoint and diary, then iOS. Keep queued v1 events readable during
   rollback. No DDL or replay of sections 26/27 is required.

### Free coaching preview in the embedded diary

This is a presentation capability, not a tier lookup or a new member API.
Deploy the hosted diary before the iOS build. Older apps, prewarmed pages
without an attached tab, standalone browsers and Home meal sheets must not
show the invitation. Do not infer eligibility from the absence of a plan.

1. The attached iOS Nutrition tab sets `coachingOffer: true` in
   `window.__certainMemberFeatures` only when the active Free member can open
   the preview. Refresh on `certain:member-features`; keep the existing
   `certainDiary` handler registered while parked and resolve it anew on
   each tap. A change to Premium or dismissal must not reload the diary.
2. Only the Diary view offers **Explore coaching**, above the existing
   **Log meal / Recipes / Scan** row. The bridge carries only
   `{ action: "coachingOffer", intent: "explore" | "hide" }`. Neither intent
   creates a consultation. The sheet opens on the source topic. Examples
   are local samples, not changes to a plan, log, report or workout.
   Dismissal is scoped to that account, tab and local day.
3. `offer_shown` means the preview opened, `offer_selected` means the
   consultation form opened, and only **Submit Consultation Request**
   can POST to `/api/mobile/leads/consultation`. The existing confirmed or
   failed observation shares the offer action ID. No new analytics fields,
   database migration, permission or public lead endpoint are needed.
4. Run `npm run test:nutrition`. With a local production build and a fresh
   `CERTAIN_FREE_FIXTURE=1` instance of `node scripts/coaching-fixture.mjs`,
   use `ClientTabsTests/testFreeCoachingPreviewsKeepLoggingAndConsultationSeparate`.
   Check the compact and full-width layouts and that the final meal can scroll
   clear of the dock. Run `testPremiumHasNoContextualCoachingOffer` with a
   fresh default fixture. Never submit a smoke-test lead to production.

### Member activity history

This is a separate, automatic upload, not an extension to the rolling telemetry
window. Keep the old POST/PATCH routes and recovery checkpoints. Never combine
their calorie totals or workout counts with the same detailed records.

```json
{"changes":[{"mutation_id":"aead688a-aa5b-4c7b-87d6-4054e08e205d","kind":"diary",
  "id":"2026-01-01:example","day":"2026-01-01","action":"create","at":1767272400000,
  "data":{"name":"Curd","slot":"Lunch","portion":"100 g","nutrients":{"calories":70},
    "ingredients":[{"name":"Curd","amount":100,"unit":"g"}]}}]}
```

1. After a local save, keep the mutation and a strictly increasing millisecond
   `at` stamp with the account. Send the original UUID and bytes until the
   reply covers the whole batch. Reusing a mutation for a different version
   is an error. A lost response is not a deletion. Ignore a late reply from
   another account. The signed WorkOS session is the only owner selector.
2. The [validator](../lib/member-activity.js) accepts `import`, `create`,
   `edit` and `remove`. Use `YYYY-MM-DD:entryID` for a diary ID: a prescribed
   meal can have the same entry ID on different days. Store the logged portion,
   ingredient quantities and available nutrients, not the current recipe or
   a later catalogue lookup. `per100` is the reference per 100 g or ml;
   `amount` is the quantity in the logged portion. Keep missing values and
   `partial` distinct from zero. Do not upload images, drafts, speech, prompts,
   or private notes. `remove` sends just the prior name and identity.
3. A `workout` is an active or finished session, not a `routine` template.
   Preserve UUIDs for the session, source routine, movement, instance and set.
   A routine with `programmeId` uses a one-based `week` and zero-based
   `weekday` (Monday = 0). Exercise `phase` is `warmup`, `workout` (the
   default for older plans), or `cooldown`. This is independent of the set
   type `Warm Up`. Keep repeated movements, explicit zero loads, plate
   counts, local distance units, rest seconds and unticked sets intact.
   `markedOnFinish` means no set was checked separately. Empty sessions,
   active drafts, plan saves and opening a meal are not completed training
   or food intake. `exercise` is a custom library entry, not a logged set.
   A dated Programme selection is a `routine` with `id: "schedule:YYYY-MM-DD"`,
   matching `day`, and `data: {name, scheduled}`. It does not modify a UUID
   template. The embedded Programme page can send these dated choices and
   diary entries, not native sessions or templates. Never copy day notes,
   movement notes or unlogged meals into activity.
4. The hosted diary checks `certainDiaryActivity` and `certainDiary` at
   call time. On older hosts or a standalone browser do not migrate that
   browser's diary. On upgrade the signed-in store sends its own saved
   entries in pages, including dates older than fourteen days. Two web
   views share the store: reread it before a save and before confirming a
   batch. Never clear local entries because another device has no history.
5. [Section 27](../supabase/member-activity.sql) orders non-import changes
   by `(changed_ms,revision)` per owner/kind/item. An import never supersedes
   an existing item, including a removal. Real actions append an `app_events`
   reference atomically. Only the assigned Coach projection can resolve
   that reference in Coach. Account deletion cascades. Do not replay events
   as commands, infer a meal from a tap, infer marketing consent, or use
   the activity endpoint as a replacement-device download.

**Rollout:** use the combined CRM runbook's section 27 backup, rehearsal,
installation and recovery checks. Test with `npm run test:nutrition` and
`node --test scripts/test-coaching.mjs scripts/test-coach-store.mjs`.
Deploy the handler, existing privacy policy and hosted diary together from
the same clean production commit. Restart the private Coach reader after
installation. Release iOS last. During rollback keep section 27, the receipt
route, account erasure, old summaries and pending queues.

### Logging from Home or the diary

Release the hosted diary **before** the matching iPhone build. This uses
the existing section 27 writer; no new route or database change is needed.

1. The meal name opens details as before. **Done** on Home calls
   `window.__certainHomeMeal` on the account's prewarmed `/app/nutrition`
   view, not the separate sheet. Use `action: "log"` or `"undo"`, local
   `day`, `mealID`, `planVersion`, optional `dietVersion` and a new
   `entryID` UUID for each log. Undo must reuse that UUID. Never retry a
   failed reply as a toggle. A missing handler is not a failed food entry:
   wait for the signed-in diary to recover, then send that same command.
   Never infer that a meal was eaten from a page load or a calorie total.
2. Resolve the selected date and publication again before writing. A
   plan event and a Home command can arrive in the same JavaScript turn.
   Install the plan listener in a layout effect, reread the current plan
   after registering, and commit external updates synchronously. A parked
   view may not get a render frame before the next tap. A current command
   must work immediately, but a mismatched date, publication, diet version
   or meal ID must still fail. Exercise the parked-diary case in
   `node --test scripts/test-barcode-camera.mjs` against a fresh `dist`.
   A matching diet version can survive a change outside the meal calendar.
   A conflicting version keeps the old entry in the totals and **Other
   entries**; it must not check off the new meal. A swap can be replaced
   only through the explicit sheet action. The local diary and outbox
   are written together. `saved: true` means local persistence, not
   delivery to a coach. Do not emit another event for the same log.
3. Run `npm run test:nutrition`. With a fresh loopback fixture, run
   `ClientTabsTests/testHomeDoneLogsIntoTheParkedDiaryAndUndoesOnlyThatMeal`
   before opening Nutrition. Check that the protein bar updates on Home,
   **Undo** restores the meal and logging again yields one item under
   **Logged**. Repeat the existing sheet, feedback and swap tests on
   separate fixtures. An older client must still open the diary and
   see its own logs without implementing the Home shortcut.
4. Verify a known fibre amount, a mixed diary (`≥`), a food with no
   reported fibre (`—`) and a measured zero. The optional fibre target
   belongs to the local diary. Changing or removing it must not overwrite
   managed calorie or protein targets. Neither a calorie target nor a
   fibre target is a prerequisite for completing the day.

#### Recovering the Home shortcut after a WebKit interruption

The diary stores one optional `lastHomeMeal` receipt in the same local
write as the meal and its pending activity. It contains the entry UUID,
action, day, meal ID and publication versions, never a second food record.
If a message reply is lost, retrying the same action acknowledges only a
matching receipt **and** matching current contents. A repeated log must
still have that meal and UUID. A repeated Undo must have removed that UUID
without a newer log or swap. The acknowledgement emits no additional
meal event. A retry of the old log after Undo must not restore it.

Deploy this compatible diary first. With `npm run build` complete, run
`node --test --test-name-pattern='parked diary' scripts/test-barcode-camera.mjs`
and `npm run test:nutrition`. On the simulator interrupt the result after
the write, restart the diary, and verify one entry, a working Undo and
the same account store. Repeat with the tab visible, a failed first
document and a stalled script. A genuine plan rejection is not a reason
to reload, change the date or generate another log ID.

### Logged nutrient totals

`certainDiary` still posts whole-number `caloriesLogged` and `proteinLogged`
for older hosts. `recentDaysJson` carries the daily totals forwarded in
`nutrition_days`. It includes the known nutrient amounts in the diary's
[units](../src/client-app/nutrition/model.ts), not the ingredient list.
`partial` lists keys for which some, but not all, ingredients report a value.
For example, `protein: 15` with `partial: ["protein"]` means at least 15 g.
Omission means unknown on a logged day; an explicit zero is a measurement.
Do not include partial values in micronutrient trends, or unreported protein
days in the protein average. An empty day clears prior progress.

To verify a release, use the isolated iPhone fixture in `CertainApp/AGENTS.md`:

1. Log `20 g chicken sausages, 120 g raw eggs`. Enter only **200 kcal per
   100 g** for the sausages. Save and check **212 kcal**, **≥ 15.07 g**
   protein and **≥ 2.1 mg** iron on Nutrients, then check Home and Progress.
2. Reopen the diary. Older multi-ingredient entries recover dropped amounts
   from their own ingredient snapshots, never from a newer catalogue. Keep
   the original calories, portion, ID and coach attribution.
3. Edit the eggs to 100 g. Expect 183 kcal and 13 g of known protein on
   Home, not a second entry. Delete the meal and check the original daily
   totals return. A separately saved recipe must still be available.

Habit registrations contain `key`, `title`, `category`, `started_on` and
`removed`. Entries contain `key`, `day`, `kind`, `value` and millisecond
`stamp`. Day values are `done` or `undone`; Monday review values are
`worked`, `timing`, `simplify` or `clear`. Retain the original `starter:`,
`personal:` or `coach:` identity. Never join by title.

## Private food library

See [meal resolution and rollout](meal-resolution.md#rollout-and-rollback)
for sections 14–16, the `certainFoodResolution` handler and publication. These
routes require a separate migration; do not infer deployment from this file.
Discovery snapshots can be ingredients of a saved recipe, never standalone
private label uploads. The `discovery` field distinguishes a sourced match
from an explicitly accepted estimate, and retains method, provider, checked
time, preparation, note and optional HTTPS citation. A reviewed package
instead has `catalog` with optional `sourceUrl`, `brand` and `product`.

On an exact generic miss, [section 16](meal-resolution.md#shared-generic-estimates)
may return a previous OpenAI `estimate` without a new grant or paid call,
even when the provider is off. The member receives their own discovery ID;
`/foods/report` invalidates only that private association. An estimate is
not a package label. A new automated [package lookup](meal-resolution.md#required-web-search-for-a-new-label)
requires OpenAI web search and a matching product citation. Never strip
the brand or accept a text-only model answer when the search is unavailable.
`pack.fromPhoto: true` on a new sourced discovery means the exact product's
public pack images were read and its core nutrition was corroborated against
that SKU's per-100 metadata. `discovery.url` links to the product page, not
the image CDN. No member photo is sent. Extra nutrients without corroboration
are omitted. A UI may display `servingSize` but only `pack.servings` can
convert a named count to grams or ml.

`food.pack` is optional, including on older saved foods. See
[counted packages](meal-resolution.md#counted-packages-and-complete-labels).
For a printed column per 40 g and an explicit two-slice serving:

```json
{
  "version": 1, "market": "IN", "basis": 40, "net": 200, "servingSize": 40,
  "servings": [{ "unit": "slice", "count": 2, "amount": 40, "evidence": "label" }]
}
```

`basis`, `net`, `servingSize` and declaration `amount` use `food.unit`.
The optional `gtin` must pass its check digit. Optional `other` contains
additional printed `{name, unit, value}` rows normalized to the same 100-unit
basis as `nutrients`. An ingredient with `counted: {unit: "slice", quantity: 3}`
must have `amount: 60` for the example above. A measured edit drops `counted`;
it never changes the label or an earlier snapshot. Do not combine `counted`
with the bone-in `packGrams` fields.

`ingredient.serving` is a separate, optional record for a confirmed
non-pack portion. For example, `{"unit":"egg","quantity":2,"gramsEach":50,"reference":173424}`
belongs to a 100 g ingredient. `reference` is the numeric USDA ID for a
reference portion, including the standard counted whole egg rule; omit it for a member-entered per-item
weight. A serving requires a supported unit and a gram-based food, and the
quantity times the weight per item, rounded to three decimals, must agree
with the saved total. It cannot coexist with `counted` or `packGrams`.
Both the diary and sync handler validate this. A later total-weight edit
removes the serving from that snapshot. Neither the unit nor the per-item
weight can create a reusable label fact, and neither goes to food discovery.

Release the API validator before the hosted diary; older API builds reject
unknown ingredient fields. The private library already stores structured
JSON, so there is no DDL or backfill. Existing grams-only recipes and
verified pack counts remain valid. Exercise
`ClientTabsTests/testMealLoggerRetainsEggsAndTablespoonsAcrossSaveAndCorrection`
with a fresh local fixture. After saving two boiled eggs by count and a
tablespoon of olive oil, reopen the entry and verify both original units.
`Make it 3 eggs` must change only the egg count and its weight (150 g),
not the spoon or the original saved recipe.

This is a collection of reusable items, not a backup of the diary, an AI
transcript, or a submission to the public catalogue. Store the original label
per 100 **g or ml**, not the calories scaled to today's portion. For example:

```json
{
  "cursor": 0,
  "changes": [{
    "kind": "food", "stamp": 1797670800123,
    "value": {
      "id": "66b15f3a-82d9-4382-ab13-4dfb59dd1095",
      "name": "My curd", "source": "manual", "category": "Manual",
      "aliases": [], "unit": "g", "portion": 100, "portionLabel": "100 g",
      "nutrients": { "calories": 70 }
    }
  }]
}
```

- Each change has `kind`, an edit `stamp` in Unix milliseconds and a `value`
  matching the [server schema](../lib/food-library.js). `recipe` values have
  `id`, `name`, `servings`, up to 40 `{food, amount}` ingredient snapshots and
  optional `videoId` and `calorieOverride` (kcal for the whole recipe).
  Ingredients may include a display `label` and a separate `packGrams`.
  An optional `market` snapshot holds size choices and either the selected
  index and count or a weighed drink conversion. Its total must match
  `amount`. Do not reapply the count, or confuse it with a bone-in weight.
  A saved Luna ingredient can also retain a validated [pack `imageUrl`](meal-resolution.md#product-thumbnails)
  for display. It is not a citation or a nutrition source. The encrypted
  [response log](meal-resolution.md#hosted-luna-diagnostics) is separate
  from the member library and not available via this API.
  Always calculate with `amount`, not `packGrams`. For a [bone-in estimate](meal-resolution.md#bone-in-portions)
  the optional `estimatedFromPack: true` marks `packGrams` as the single
  user-entered weight in grams; `amount` already includes the adjustment.
  Without that flag, including older recipes with both fields, show and use
  `amount` directly. Never apply the adjustment twice. Preserve source metadata and missing nutrients. A
  legacy `source: "manual"` snapshot with `catalog` is **not** a private label.
  Only confirmed manual labels, scanned products and saved recipes enter the
  queue. On the first signed-in sync, queue existing `diary.recipes` once.
  Use stamp 1 for undated copies, never replacing pending or newer server
  edits. Persist the marker and pending edits in the same local write.
  Don't backfill historic scaled entries or upload imported programmes.
- The app writes the item and pending stamp together to its account-specific
  diary. The main-frame `certainFoodLibrary` reply handler accepts serialized
  batches only on the Nutrition origin and path. Swift supplies the session,
  verifies the active account before and after the request, and returns JSON.
  Never send the token to the page or put the owner in the batch. Older hosts
  and standalone browsers keep local functionality without calling this route.
- Send `changes: []` to restore. Each item is keyed by authenticated member,
  kind and immutable ID. A later stamp wins. Retry the **same** ID and stamp.
  Responses include up to eight sequential changes plus any winners for
  submitted IDs outside the page. Only the server's `cursor` moves the page.
  Validate all winners, keep edits made in flight, and commit items and cursor
  together. Continue while `more` or pending edits remain. Missing rows never
  mean deletion. Removing a meal doesn't remove its reusable ingredients.

### Checking live barcode scans

1. From `certain.fit/` run `npm run build` then
   `node --test scripts/test-barcode-camera.mjs` with Chrome installed.
   This uses live canvas streams, the built diary and isolated product
   responses. The portrait case disables `BarcodeDetector` to exercise
   the bundled ZXing decoder. A bad check digit and a different product
   outside the visible guide must not trigger a lookup.
2. On a phone open **Nutrition → Scan** or **Log meal → Scan barcode**
   in a blank meal. Allow camera access once. Centre the full EAN or UPC
   across the line. No shutter, second camera button or label photo is
   required. Decode only the guide area, accounting for the preview's
   centred `object-fit: cover` crop. Never upload or record video frames.
3. Expect the camera indicator to turn off on recognition, then one
   Open Food Facts product request for the valid code. Use the returned
   front image, pack/serving sizes and nutrients directly in **Meal details**.
   A missing photo must not block nutrition. A failed or stalled image
   can retry the smaller front image from the same product response once.
   Never refetch a label or change products for a photo. No Luna call, credit debit
   or diary entry is expected. Choose a portion and tap **Save** to log.
4. Check denied access, backgrounding, closing during camera startup and
   leaving during a slow lookup. No stale preview or late result should
   reopen the scanner. For an unknown product, retain the code and offer
   **Scan again**, number entry, a saved image or a manual label.
   **Scan nutrition label** is a separate on-device OCR workflow below.

### Checking on-device nutrition labels

1. Ship the hosted diary before the iOS build containing `NutritionLabelReader`
   and the updated camera usage description. Neither alone enables scanning.
   Check `certainMealInput` capabilities at runtime: `scanLabel: true` means
   Apple Vision is available independently of dictation and Apple Intelligence.
   With the flag absent (including build 58), **Enter label** must still work,
   including on a short screen. No additional API, bucket or migration is needed.
2. Use a synthetic nutrition table on an isolated account. In **Log meal**,
   type one ingredient, then **Scan label**. Check both **Take photo** on a
   phone and **Choose photo**. The image (up to 12 MiB) crosses the local
   WebKit bridge only; Vision returns text rows to the requesting view.
   Verify cancellation and a retry without losing the typed ingredient.
3. Compare the editable fields to the photo. Prefer the per-100 column, not
   the serving or daily-value percentage beside it. For a serving-only label,
   120 kcal per 30 g should store 400 kcal per 100 g and log 60 kcal for 15 g.
   Keep ml separate from grams and preserve blanks rather than recording zero.
   Replace an existing row and check **Undo** restores its previous values.
4. Confirming a label only updates the draft. Close without saving and check
   that no item was queued. Repeat and **Save**. Inspect the isolated
   `certainFoodLibrary` batch: expect a `manual` food with per-100 values and,
   if selected, a recipe. Never persist a photo, preview URL or raw OCR rows
   in the diary, telemetry or sync payload.

### Private Cloud Compute preflight

This is a release checklist, not an enabled service. `MealInterpreter` uses
`SystemLanguageModel.default` on-device. A successful Siri answer is not a
capability check for this app. Private Cloud Compute (PCC) is a separate
native model, not an API key or a hosted setting.

1. Check [Apple's eligibility rules](https://developer.apple.com/private-cloud-compute/)
   for the team that owns `fit.certain.app`. Eligible developers have no
   cloud API charge. If eligibility is lost, Apple allows six months to migrate.

   - The Account Holder must confirm **enrollment**, not just eligibility,
     in the [App Store Small Business Program](https://developer.apple.com/app-store/small-business-program/).
     A working TestFlight account is not proof. To enroll, check **App Store
     Connect → Business → Agreements → Paid Apps** for the latest accepted
     agreement, even if the app is free. Include associated developer accounts
     and applicable transfers when checking Apple's USD 1 million proceeds
     ceiling for the previous calendar year and the current year to date.
   - Check **App Store Connect → Analytics → First-Time Downloads** for each
     app. Each must have fewer than two million. Apple permits TestFlight and
     ad hoc testing and excludes those installs from this count.
   - In **Certificates, Identifiers & Profiles → Identifiers → fit.certain.app
     → Capability Requests**, [check status](https://developer.apple.com/help/account/capabilities/capability-requests/)
     before the Account Holder [requests PCC](https://developer.apple.com/contact/request/private-cloud-compute/).
     The App Store Connect API's list of enabled capabilities does not tell
     you whether a managed request is pending, approved or declined. Approval,
     enabling the capability on the app ID and signing a new app are separate.

2. Before testing a cloud-enabled build, check the signed app, not just its
   source entitlements. With `ARCHIVE_PATH` set to that build's `.xcarchive`,
   run the following on macOS. Both checks must print `True`. Build 58
   has neither grant. Do **not** send a probe prompt without the grant:
   [Apple documents](https://developer.apple.com/documentation/foundationmodels/detecting-available-apple-foundation-models)
   that `isAvailable` can be true but the first request can terminate the app.

   ```bash
   app="$ARCHIVE_PATH/Products/Applications/Certain.app"
   codesign -d --entitlements - --xml "$app" |
     python3 -c 'import plistlib,sys; print(plistlib.loads(sys.stdin.buffer.read()).get("com.apple.developer.private-cloud-compute") is True)'
   security cms -D -i "$app/embedded.mobileprovision" |
     python3 -c 'import plistlib,sys; print(plistlib.loads(sys.stdin.buffer.read())["Entitlements"].get("com.apple.developer.private-cloud-compute") is True)'
   ```

3. Only in entitled iOS 27+ builds, check `PrivateCloudComputeLanguageModel`
   availability **and** `quotaUsage.isLimitReached`. Test approaching and
   exhausted quotas under **Edit Scheme → Run → Options → Simulated Apple
   Foundation Models Availability**. Also test no network, a service failure,
   and an older device. Keep local matching, manual entry and the draft
   usable in all cases. Never promise a fixed number of requests or require
   cloud access to save a meal. See [Apple's usage guidance](https://developer.apple.com/documentation/foundationmodels/adding-server-side-intelligence-with-private-cloud-compute).
4. Distinguish [missing food references](../README.md#nutrition-diary-and-coach-handoff)
   from interpretation failures. A cloud session using the current extraction
   instructions still cannot supply missing nutrition. Prefer verified matches.
   If estimating an unknown food, disclose that its description goes to PCC,
   send only the necessary ingredient details, and show the editable estimate
   separately from verified data. Never send diary history, account details,
   recordings or label photos with a lookup.
5. Treat App Review separately from entitlement approval. Before releasing
   cloud entry, check the in-app disclosure, `public/privacy.html` and App
   Store privacy answers against the actual data flow. Distinguish processing
   a food description from retaining a saved food or recipe in the member's
   library. Keep estimates subject to review, not automated medical decisions.
   See [Foundation Models use requirements](https://developer.apple.com/support/terms/acceptable-use-requirements-for-the-foundation-models-framework/)
   and [App Review guidelines 1.4 and 5.1](https://developer.apple.com/app-store/review/guidelines/).

### Food library rollout

1. Follow the platform backup and isolated restore checklist. Before first
   installation only, the library can be absent. Apply **only section 13**
   of `supabase/schema.sql` from `BEGIN` through `COMMIT`. Verify the RLS
   table, its owner foreign key with cascade, and service-only RPC. After
   installation, require the table and `food_library_sequences` in backups.
   Restore `app_clients` first, preserve the library IDs, stamps and revisions,
   and advance `app_food_library_revision_seq` to at least the saved high
   water mark and maximum restored revision. Do not reset live client cursors.
2. Release the mobile route and hosted diary before the native build. No
   new public catalogue, private bucket or coach CRM import is required.
   The interactive HTML mock is intentionally not a cloud client.
3. On isolated accounts, save a label offline and a recipe containing it.
   Reopen, reconnect and verify the original label and recipe appear on a
   clean device for the same member only. Exercise the Home sheet and parked
   diary together, replay the same request, edit during a delayed response,
   and confirm other accounts and historical portions are unchanged. Verify
   account deletion cascades in the isolated database, never on a real member.

## Coaching and private media

| Method and path | Contract |
| --- | --- |
| `GET /coaching` | Premium feed: `items` and `capabilities`. Re-read after a conflict. |
| `POST /coaching` | UUID `mutation_id` and `action`. Create with `id`, `kind`, `activity_date` and a note or reason. Item feedback also needs `subject` and `item_id`. For an existing item, send `id` and current integer `revision`. |
| `POST /coaching/voice` | New coaching item plus `voice_audio` (base64 M4A, single AAC track, up to 1 MiB and two minutes). The server chooses the private object path. |
| `GET /coaching/voice?id=…` | Authorized `audio/mp4` bytes for that item, not a persistent public link. |
| `POST /reports/upload-url` | Explicit `consent: true`, `filename`, `size_bytes`, `content_type` (PDF, PNG or JPEG, up to 25 MiB). Keep the returned `report_id` and upload via the temporary `upload_url`. |
| `POST /reports/complete` | Send `report_id` **after** upload succeeds. This does not confirm measured values. |
| `POST /reports/defer` | `deferred` boolean. Returns current state. |
| `GET /reports/{id}/download-url` | Returns temporary `url` for the member's uploaded report. Do not log it. |
| `DELETE` or legacy `POST /reports/{id}` | Remove the specified report and refresh member state. |
| `POST /checkins/photo-upload-url` | `pose`, `size_bytes`, `content_type`, optional dates. A weekly photo (no `photo_uuid`) requires the same paid membership as `POST /checkins` before signing. Standalone library uploads use their stable `photo_uuid` and `POST /photos`. Use PNG/JPEG up to 2 MiB. |
| `POST /photos` | Register `storage_path`, original `photo_uuid`, `pose`, `captured_date` and optional `weight_kg`, `note`. Keep the same UUID across retries. |
| `POST /photos/delete` | Exact `storage_path`, `pose` (`Front`, `Side`, `Back`) and UUID `mutation_id`. Check the removal receipt; do not re-upload a removed path. |

Coaching `kind` is `help`, `change`, `win`, `meal`, `workout` or `habit`.
Besides `create`, actions are `edit`, `choice` (`accepted`/`declined`),
`day` (`day_response` of `done`, `skipped` or `undo` on an agreed date),
`outcome` (`helped`, `partly`, `not_helpful`, `not_tried`) and `journal`
(`share` and optional `lesson`). The weekly `reflect` action instead uses
`week_start`, `activity_date`, prior `previous_id` when editing, and at
least one of `worked`, `obstacle` or `confidence` (`ready`, `unsure`,
`simplify`). Successful mutations echo `mutation_id`.

## Other hosted routes

- `GET /api/account/profile` uses the same WorkOS identity. It returns
  allowlisted metadata, or `configured: false` when metadata lookup is off.
- `POST /api/account/delete` is destructive. It removes the member's
  Supabase data and private objects. `deleted: true, cloudDeleted: false`
  means WorkOS identity deletion was not performed. This is not CRM archive.
- `POST /api/editorials/event` is a separate public analytics endpoint.
  Send an editorial slug and `event_type` (`view`, `scroll`, `heartbeat`,
  `copy`, `share_click`, `cta_click`) or a batch of up to 25. Never send
  health or account information. This does not create a consultation lead.

### Weekly reviews and photos

Use `GET /onboarding` for the signed-in account's tier. A local Premium
preview is not a coaching entitlement. Weekly photo preparation and the
final save are separate requests. A 200 on signing or on the storage PUT
does not confirm the check-in. Require `saved: true`, the requested
`weekly_checkin.week_start` and the exact path for each uploaded pose.
On 403 check the member's coaching access, not the size of the photo.
On 409 refresh the week before editing. Do not replay the image on a timer.

**Skip this week** is an account-scoped reminder preference on that iPhone.
It does not send `/checkins`, `/coaching` or a photo, create a reflection,
or remove a pending update. It expires at the next local Monday. A later
real answer takes priority. Photo-only records remain distinct from answers.

## Retry and change policy

Mobile errors use `{"error":"…"}`. Correct invalid input (400), refresh
authentication (401), check eligibility (403), refresh a missing resource
(404) or reconcile current state (409). Treat timeouts and 5xx responses as
unconfirmed. Retain mutation identities, pending bytes and offline edits;
read back state before retrying non-idempotent operations. There is no
universal exactly-once guarantee for all POSTs.

### Optional daily weight review (section 23)

The default is still the build 66 contract. Installing
[weight-pilot.sql](../supabase/weight-pilot.sql) after sections 20–22
enrolls nobody and leaves existing weights unversioned. Keep
`CERTAIN_WEIGHT_PILOT_SUBJECT` **unset** for normal operation. Do not
select a tester by email, subscription tier, request body or device header.

For the separately enrolled disposable member only, the API compares
the verified WorkOS subject with the server setting. The database also
requires an active operator registration. A device sends
`X-Certain-Checkin-Versions: 1` on state and check-in requests. A day
with a revision includes it in the response. With the header,
`GET /daily-checkin?checkin_date=YYYY-MM-DD` re-reads that exact day
even outside the latest 90 entries.

Save the base `expected_revision` alongside the original value, unit,
date and `mutation_id`. Use no base or zero for a new day. Retry the
same request after a lost reply. Compare `checkin.revision` with `head`:
the receipt for a successful older edit is not necessarily the current
value. On a stale receipt or `409` with `conflict: "stale"`, show
`current` and the pending edit together. Re-read before keeping the saved
value. Only an explicit choice to replace it gets a new UUID and the
reviewed revision. Do not silently retry `key_reuse` with a new ID.

For a selected account, `426` requires a capable build and `503` keeps the
edit pending. Never retry a versioned write using an unversioned upsert.
Pause via the private registration, keeping committed check-ins, history
and guards intact. The registration is restricted to one unlinked test
member, never a coach or linked client. Only that enrollment can leave
a removal digest; it contains no check-in data. Do not enroll until the
test owner agrees to keep this replay guard until stale credentials,
device queues and restorable pre-removal copies are retired or reconciled.

Source: [mobile router](../api/mobile/index.js), [coaching](../lib/coaching.js),
[habits](../lib/habits.js), [routing](../vercel.json) and
[database schema](../supabase/schema.sql). Update the corresponding contract
and fixture together. Run `node --test scripts/test-coaching.mjs` and
`npm run test:nutrition` before releasing a member sync change.
## Coach announcements and private messages

Section 28 is independent of programme publication and Premium replies. On
`GET /onboarding` send `X-Certain-Coach-Messages: 1` to negotiate
`coach_messages_version: 1`. Fetch `/coach-messages` with the signed-in
member's WorkOS token. Each entry is `{id, kind, headline, body, created_at}`.
The `id` is unique to that recipient, even for a broadcast. The response
never includes another recipient, a batch, device tokens or the Coach
roster. A missing or other-account `id` gives an empty list. This endpoint
is read-only. Members can return to Updates when push is off.

Use `PUT /programme-push/device` with the existing environment, binding
and token, plus `alerts: {programme, announcement, private}` (all three
booleans). Omitting `alerts` preserves the old programme-only contract.
On sign-out or disabling every alert, revoke this binding with DELETE.
Only recent devices enabled for the chosen type get a job. A new binding
or disabling the type cancels its previous pending deliveries. The app
stores read status in the signed-in account's protected local snapshot.

`certain_route: "coachMessage"` and `message_id` open the matching
authenticated message, never text copied from the push. An announcement
can include a 54-character headline and up to 240 characters of text in
the notification. A private message is for exactly one client, up to
1,500 characters. The worker gets no private text from the claim, and
always uses “Your coach sent you a message.” regardless of other fields.
An announcement sent to one selected client is still an announcement.

For rollout, back up and verify the combined practice, restore offline
and rehearse `supabase/coach-messages.sql` after sections 18 and 27. Apply
only that transaction, recheck the new backup, then release the web API
and privacy page before Coach and iOS. Use `node --test
scripts/test-coach-store.mjs scripts/test-programme-push.mjs
scripts/test-coaching.mjs` with synthetic clients. The dedicated worker
endpoint `POST /coach-messages/dispatch` accepts a batch UUID with the
existing dispatch credential, not a body, token, audience or message.
Never send a real alert as a deployment check. Cron also retries leased
jobs. On restore keep both outboxes disconnected from live delivery.

## Private conversations

Section 34 is additive to `coach_messages_version: 1` and `coaching_version: 1`.
Negotiate `X-Certain-Coach-Threads: 1` on onboarding and require
`coach_threads_version: 1`. `source: message` uses one recipient's message
UUID, never an announcement batch. Both tiers may reply, privately. An award
is not a conversation. `source: update` uses a Premium coaching item UUID;
its existing structured reply, agreements and journal controls stay separate.
Only active linked assignments are eligible. No browser or app gets database
grants. The API supplies the verified WorkOS subject, never a client parameter.

Fetch all pages before replacing history. A root is position zero. Subsequent
positions are immutable `member`, `coach`, `close` or `reopen` entries. A
quote is zero or a prior message position in the same thread. Closing leaves
the original and history intact. A new reply reopens the conversation.
The member sends up to 1,500 UTF-16 units of text and/or a private
`coaching-voice` clip under the existing 2-minute / 1 MiB limit. Retry the
same UUID and identical contents after an unconfirmed send. Do not upload path
or author fields. Never log the contents, audio or private storage locator.

Each coach turn creates a private `notice_id` through the existing delivery
outbox. Older apps read it as a private message. New builds resolve this
identifier to the original thread; do not create a second bell row or show
private reply text on the lock screen. Read markers are local to the
member's device, shared by the bell and Coaching. Member deletion cascades
through the original records and removes the same private voice prefix.

The writer inserts one `coaching.thread_replied` event per member turn in
the same transaction. `entity_id` is the entry UUID. Its payload is empty;
the practice resolves the current assignment before linking the alert.
Do not post a second notification from the API or device queue.

Install `supabase/coach-threads.sql` once, after section 33. From the combined
practice checkout, use the section 34 deployment runbook and
`node skills/deploy-certain-platform/scripts/verify_coach_threads.mjs "$CLOUD" --rehearse`
on a fresh verified backup before first install. Use `--verify` on a new
backup afterwards. Never replay the transaction on an installed schema.
Release the API, then the loopback Coach receiver, then iOS. To withdraw
the feature, remove the negotiated capability, not the stored history.

## Coach awards

Section 31 adds one table, `public.awards`, keyed by account and `award_key`.
A `coach:<uuid>` award references the existing private message. The note
stays in `coach_messages`; neither that table nor `app_client_telemetry`
needs a new column. Nothing is backfilled. `public.coach_award_feed` joins
the medal to the note for the service only. The Coach sender must use the reviewed single-client
award command. The award and eligible delivery jobs commit together. The
private notification preference controls this alert; device revocation and
account erasure follow the existing private message path. The generic alert
is **You just earned recognition from your coach!** The push job gets an
opaque `message_id` and `kind: "award"` but no title, note or medal. Continue
to route via `coachMessage` and fetch only the signed-in member's update.

With `X-Certain-Coach-Awards: 1`, `GET /coach-messages` returns `messages`
(100 ordinary updates), `awards` (up to 50, newest first) and `next_award`
(nullable cursor). Pass the returned cursor as URL-encoded `before_award`
with the same header to page past the first 50. Do not round the timestamp.
`?id=` still returns one item in `messages` or none, never another award.
An award has `kind: "private"`, an empty `headline`, a personal note in
`body`, `award_title`, `award_medal` and nullable `award_opened_at`. Older
apps see a plain private note; they cannot confirm an award opening.

Opening a medal from Home, an alert, Updates or Progress removes that card
from Home immediately. An ordinary read flag, including **Mark all read**,
does not do this. Persist the change and pending ID in the member's protected
snapshot before networking. Retry `POST /coach-awards/open` until the same
ID and a valid `opened_at` are confirmed. Replaying an open returns the
original timestamp. Unknown, other-member and non-award message UUIDs return 404.
Only a successful first open produces a server observation, with no award
ID or free text. A refresh may advance, never clear, the opened state.
An open on another device takes effect on the next successful sync.

Opening a habit or record detail sends `habit:first:YYYY-MM-DD`,
`habit:run:YYYY-MM-DD`, `habit:week:YYYY-MM-DD:logged:target` or
`workout:<lowercase UUID>` as the ID. An offline receipt can arrive before
the workout or habit. It never creates a visible achievement by itself.
The assigned coach's `certain_crm.client_awards` view derives milestones
from completed habit days and records from current finished workouts.
A removed workout must not reappear from an older telemetry copy.

`POST` and `PATCH /sync/telemetry` may include `weekly_award` as
`{"day":"2025-04-10","logged":4,"target":5}`. Send only the first qualifying
week's date and score: target 1–7, logged = ceil(0.8 × target). Never send
the private cue, habit text or reflection here. Omitting the field preserves
the score; explicit `null` clears it without deleting a first-open receipt.
The API confirms `sync_weekly_award` separately from ordinary telemetry.
Retry the same payload if either write is unconfirmed. Only show the score
when the corresponding habit days are also present.

Use the platform backup and restore procedure. From the combined CRM root
run `node skills/deploy-certain-platform/scripts/verify_coach_awards.mjs "$CLOUD" --rehearse`
against a fresh pre-change backup (basename only). Apply only the section 31
transaction in `supabase/coach-awards.sql` once. Capture a new backup,
require `coach_awards: true` and `tables.awards` even when empty, then run
the same verifier with the new basename and `--verify`. Restore app clients
and messages before awards. Keep restored delivery workers disconnected. Run
`node --test scripts/test-coach-store.mjs scripts/test-programme-push.mjs scripts/test-coaching.mjs`.
Release the member API, dispatcher and privacy page, then the iOS reader,
then activate the Coach editor. Do not send a member award as a smoke test.
To pause delivery disable award composition; retain the archive, receipts
and existing private message reader.

### Award voice notes

Section 32 adds nullable `voice_path` and `voice_duration_ms` to the existing
awards table. It does not change the text sender, membership tiers, alert
preference or acknowledgement rules. The coach records locally and reviews
one client, medal, title, written note and optional audio before sending.
The CRM normalises a 1–120 second clip to 24 kHz mono AAC (at most 1 MiB),
checks the private upload, and commits the attachment, message and alert
jobs together. A failed upload must not send a text-only substitute.

The negotiated award feed adds only `award_voice_duration_ms` (integer,
1000–120000 or null). Never include the object locator, batch, transcript
or audio in the feed, push, analytics or member snapshot. After an explicit
Play, fetch `GET /api/mobile/coach-awards/voice?id=<message UUID>` using the
same member bearer token. A malformed UUID returns 400; a missing,
unrecorded or other-account award returns 404. Keep the note readable and
allow retry if the authenticated download fails. Playing or stopping audio
is not a second opening. No microphone permission is needed for playback.

Before upgrading, back up and restore the section 31 database and private
buckets. Run `node skills/deploy-certain-platform/scripts/verify_coach_awards.mjs "$CLOUD" --rehearse-voice`
from the combined CRM root. Apply only `supabase/coach-award-voice.sql`.
Capture another full backup; require `coach_award_voice: true` and run
the verifier with the new basename and `--verify-voice`. Check both award
and coaching recordings in the private `coaching-voice` bucket. Award
objects use the same flat owner hash prefix as account deletion, then
`award-<batch UUID>-<SHA-256>.m4a`. Restore the new transaction after
`coach-awards.sql`. Never run delivery workers on restored data. Release
the API before the iPhone reader and activate the CRM editor last.

## Beta member habits and notifications (sections 35 and 36)

The iOS and Android member apps identify their build with `X-Certain-App-Build`
(`ios-beta.N` or `android-beta.N`) and send their calendar day in
`X-Certain-Day`. Only `create_mobile_member`'s successful insert creates
`Check-in weight in the morning` and `10 min walk after dinner`. They use
the existing Training and Movement keys so older clients can read the
catalogue. An empty list, zero cursor, fresh phone, repeated signup request
or new programme is **not** a signal to add defaults. Never backfill them.

`POST /sync/habits` returns the whole registration catalogue and paged
history. A member can remove a coach, starter or personal key. Preserve the
removal across stale uploads, login and programme revisions. Use a fresh
assignment ID for a genuinely new assignment. An explicit non-coach edit
can set `edit: true`; an older queued check-in must not rename it. Retired
days remain stored but do not appear in active sync. Do not purge legacy
personal UUIDs. Swift used four such IDs for the original default set.
Only an unambiguous set is eligible for automatic reconciliation. A blank
removal can complete the four only if the three exact matches and that
removal are the entire same-day group, each in its original category,
and the matching four stable keys exist.
The private practice reads `member_habits` and `member_habit_marks` through
`member_links`. Show current published assignments and active registrations
even without check-ins. Never convert these rows into publishable drafts.

Onboarding advertises `mobile_push_version: 1` for a configured beta provider.
This does not enable device handoff. With OS consent send authenticated
`PUT /delivery/device` with the installation UUID in `X-Certain-Installation`
and `{binding, provider, token, preferences: {programme, announcement, private}}`.
The three preferences are independent booleans. Providers are `apns-production`,
`apns-sandbox` and `fcm`. Refresh opted-in devices on launch and token change.
On opt-out or sign-out, `DELETE /delivery/device` with `{binding}` on the
same account and installation. A registration receipt is not delivery.

Both queues retain their existing leases, preference checks and finish
receipts. The original Swift topic is unchanged. The separate beta's
generic alert carries only `kind`, `reference` and `binding` as routing
data. Reject a different binding. Open content from the signed-in feed,
never the push. Programme references are release revisions, not plan
versions. Android uses the `coach` channel and a short-lived credential
from the production Vercel OIDC identity; `CERTAIN_FCM_PROJECT_NUMBER`
is production-only. Never put a sender key in the app.

**Rollout:** verify a full database and storage backup and rehearse
`scripts/mobile-rollout.mjs` in an isolated PGlite restore. Its `migration()`
combines only the updated `sync_habits` function with `member-habits.sql`
and `mobile-push.sql` in one transaction. Verify a fresh post-migration
backup before releasing the hosted API, private CRM and then the clients.
The dispatcher-only `POST /delivery/validate` uses Firebase validation
mode and never accepts a destination from the caller. Test sign-out, a
second account, opt-out, renewal and stale deliveries on disposable devices.
For recovery, pause new registrations and dispatch, retain removal records
and both outboxes and never replay jobs from a restore.

### Configure the TestFlight APNs sender

**Why separate keys:** Apple returned HTTP 400 `TopicDisallowed` for
`fit.certain.mobile.beta` while accepting the same publication for
`fit.certain.app`. Push Notifications was enabled on the beta App ID and
the signed app had a production APS entitlement. These are separate from
the provider key's permission to publish to that topic. Changing phone
settings, rotating the app certificate or rebuilding TestFlight cannot
extend the key's permissions.

1. From `CertainMobile`, load the authorized App Store Connect profile
   and run `node tools/apple-beta.mjs` **without** `--register`. Verify
   `PUSH_NOTIFICATIONS` on the beta App ID and the separate TestFlight
   record. The App Store Connect API key is **not** an APNs signing key.
2. An Account Holder or Admin opens [Apple Developer > Keys](https://developer.apple.com/account/resources/keys/list)
   on the same team. For a new key choose **+ > Apple Push Notifications
   service > Configure > Production > Topic Specific**. Select exactly
   `fit.certain.mobile.beta`, not the widget or Swift app. Confirm, then
   download once. Preserve the original in protected key storage. Never
   paste a private key into chat, a command argument or a repository file.
   Do not revoke the working Swift key.
3. In Vercel `certain-health/certain-fit`, add **Production-only, sensitive**
   `CERTAIN_APNS_BETA_KEY_ID` and `CERTAIN_APNS_BETA_PRIVATE_KEY` as a pair
   from this APNs key. Use the matching ID and complete PKCS#8 PEM via
   protected input. Retain `CERTAIN_APNS_TEAM_ID` and the original
   `CERTAIN_APNS_KEY_ID` / `CERTAIN_APNS_PRIVATE_KEY`. Confirm names and
   scope only. The new pair applies only to `apns-production`. Never send
   sandbox traffic with this production key. A missing beta pair disables
   TestFlight registration; a claimed beta job requests retry rather than
   using the Swift key. Retries are bounded, not an indefinite hold.
4. Before releasing, run `node --test scripts/test-programme-push.mjs scripts/test-coaching.mjs`
   and the hosted release checks. Push the reviewed revision to `main` and
   deploy that clean revision with `vercel --prod --yes` **after** saving
   both variables. Do not promote a Preview. No new binary, token reset or
   SQL migration is needed for an already connected TestFlight install.
5. Use the per-app checks below with one authorized fresh alert. A private
   award is also stored as `kind='private'`; match `awards.message_id` to
   distinguish the generic award alert. Existing dropped jobs are final.
   Never replay all drops. For a bad key, pause new sends, repair the
   beta pair and redeploy before resuming. Do not change the Swift pair.

### TestFlight shows connected but no alert arrives

1. Distinguish registration, provider acceptance and display. **Coach alerts
   connected** confirms a saved registration. A dispatch HTTP 200 means the
   worker ran. CRM **Accepted** is `bool_or(state = 'sent')` across a
   member's jobs, so the original Swift app can mask a failed beta delivery.
   None of these proves an alert appeared on a particular iPhone.
2. For the authorized test account and time window, join `coach_messages`
   to `coach_message_outbox` by message ID, or `programme_alerts` to
   `programme_push_outbox` by revision. Match the current device by owner,
   environment, token and binding **inside SQL**. Return only times, counts,
   enabled flags, environment, attempts and state. Never export tokens,
   member identifiers, message bodies or raw provider responses. TestFlight
   uses `apns-production` (`fit.certain.mobile.beta`); `production`
   (`fit.certain.app`) is a separate device registration.
3. For one authorized private test, note the send time. In **Vercel >
   certain-fit > Production > Logs**, filter the time window and
   `/api/mobile/coach-messages/dispatch` for `APNs rejected`. For programme
   releases use `/api/mobile/programme-push/dispatch`; for scheduled retries
   use `/api/mobile/keepalive`. Match the topic and environment before
   interpreting the HTTP status and allowlisted Apple reason. `Unknown` or
   `Unreadable` does not identify the cause. Older drops have no stored
   reason. Do not replay the outbox or resend to a group to investigate.
4. `TopicDisallowed` calls for checking the APNs signing key's topic access
   in Apple Developer. `DeviceTokenNotForTopic` calls for matching the
   installed app's bundle and token to the request topic. Do not substitute
   the Swift topic for the beta. `BadDeviceToken` or HTTP 410 invalidates
   the matching registration; check the signed APS environment and save
   alerts again on that phone. For a `sent` beta row, check iOS notification
   permissions, Focus and Scheduled Summary, then confirm a new alert on
   the locked phone and that tapping it opens the correct signed-in item.

## Coach programme notifications

The CRM optionally uses `publish_coach_programme_alert` instead of the
existing publication RPC. It writes one alert and the linked member's
eligible device jobs in the same transaction as the release. Failed
publishes, no-op or version-only publishes, and draft edits generate no
alerts. Only the sections that actually changed are shown, even if the
coach published several sections at once. Private coach notes do not enter
this path. There is no historical notification backfill.

An authenticated onboarding GET with `X-Certain-Programme-Updates: 1`
gets the latest 40 receipt summaries when `CERTAIN_PROGRAMME_ALERTS=1` is
enabled on the API. Only revision, sections and the publication time are
returned. The app preserves read state per account and uses the release
revision to merge a receipt once. The authenticated device endpoint
registers or revokes the current iOS token and binding. A different account
registering the same device cannot inherit pending alerts for the old
binding. Member account deletion cascades to associated alerts and devices.

### Rollout and QA

1. Enable Push Notifications for `fit.certain.app` in Apple Developer and
   provision an APNs token-signing key allowed to send for that app.
   An App Store Connect API key is not a substitute. Start with a synthetic
   test account and a signed physical device. In Production Vercel, set
   `CERTAIN_APNS_TEAM_ID`, `CERTAIN_APNS_KEY_ID`, `CERTAIN_APNS_PRIVATE_KEY`,
   `CRON_SECRET`, `CERTAIN_PUSH_DISPATCH_SECRET` and
   `CERTAIN_PROGRAMME_ALERTS=1`. Keep key material out of sources, logs,
   payloads and shared backup locations. Put only the same dedicated
   dispatch secret and `CERTAIN_PROGRAMME_ALERTS=1` in the local CRM
   environment after the API and new app are ready; preserve
   `CERTAIN_COACH_SCHEMA=12`.
2. Verify a recoverable cloud backup and isolated restore before running
   `supabase/programme-notifications.sql` after section 12. Run
   `scripts/test-programme-notifications.sql` only in isolation; it
   checks account scope, retries, no-ops, removals and cascading deletion.
   Later backups must contain all three notification tables together.
   Keep device tokens local and protected. Never replay a restored push
   queue: clear the outbox before connecting a restored database to any
   delivery worker and re-register test devices.
3. Use a clean, reviewed API revision and deploy to Vercel Production, then
   release a new TestFlight build with a signed production
   `aps-environment` entitlement. A simulated notification or unsigned
   simulator build does not verify APNs access. Use **Settings →
   Notifications → Coach programme updates**, allow the OS permission and
   sign into the synthetic account.
4. Save a draft habit, then publish. Only the publish should create one
   Updates bell item and an OS push. The generic lock-screen alert
   opens Updates; a habit-only card opens Habits. Test a combined publish,
   a missed push, an opt-out, a sign-out/device account switch, and a
   second account that must never receive the first account's release.
   Simulate a transient APNs failure to verify the leased job is retried
   without rewriting the publication. APNs acceptance is not a device
   read receipt. Offline devices retain the in-app item.

To pause new programme alerts, remove the CRM flag and restart the CRM; this
returns new publishes to the original RPC. To pause both queues, stop
immediate dispatch and the scheduled worker together. Removing only the
CRM dispatch secret does not stop the cron worker; removing just the Swift
key still leaves TestFlight and FCM active. Leave the API flag
on to preserve access to existing bell items. Leave the additive database
objects in place. Before resuming delivery, review any still-pending jobs
so paused notifications are not sent unexpectedly.
