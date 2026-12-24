# Certain Health — End-to-End Software Gap Audit & Remediation Runbook

**Last updated:** December 19, 2026 (mobile sync and habit consistency; original audit December 8)

**Scope:** Native iOS App (`../CertainApp/Certain.xcodeproj`), Web & Serverless API (`certain.fit` on Vercel at `https://www.certain.fit`), and Python Coach CRM (`../app.py` & `../certain/`).

---

## Local-first mobile sync: release and recovery

For full saved diary, session, routine and custom exercise versions, use the
[section 27 contract](member-api.md#member-activity-history) in addition to
this checklist. The section 11 compatibility notes below concern summaries,
not the new detailed activity writer.

This is a checklist, not a deployment record. Ship the hosted API before the
native beta. No new SQL, bucket, environment variable or CRM restart is needed
on a platform already running section 11. Do not promote a UI-only preview.

1. Run the hosted checks in the deployment skill, including
   `node --test scripts/test-coaching.mjs`. The handler tests use synthetic
   identities and intercept storage and database calls. Never use a member's
   token, diary or photos. Run `CertainTests/MobileSyncTests` and the isolated
   journeys in `../CertainApp/AGENTS.md`. Measure startup separately from taps:
   a history pull can contain registrations without any day edits.
2. Check the wire contract. A new signed-in session first sends the summary,
   recent workouts, measurements and nutrition days via **POST**
   `/api/mobile/sync/telemetry`. After `partial_updates: true`, **PATCH** sends
   just changes. The handler uses a merge-upsert keyed by `workos_user_id`;
   **omitted columns must stay untouched** and `[]` explicitly clears one
   collection. Never default a missing list to `[]`. Verify with a synthetic
   full POST, then PATCH one section and compare every other stored value.
   Expect `synced: true` and `backup_saved: true` only when a backup was
   actually included and saved. An invalid snapshot must fail the whole write.
   After a PATCH 404/405, the phone retries a complete POST for older servers.
   When a legacy POST says only `synced: true`, read back the stored backup
   and compare it with the submitted snapshot before clearing a checkpoint.
   Current servers do not require this extra read.
3. Routine actions wait for 10 seconds of inactivity, at most 60 seconds
   from the first change while the app is active. The habit endpoint keeps
   the final state per habit/day/kind; the separate `/api/mobile/events`
   batch retains each action. Keep stable event UUIDs on retries. A receipt
   needs `saved: true` **and** an exact `accepted` count. Replaying a batch
   must not create duplicate rows. Profile, baseline, goal and target edits
   also retain their mutation IDs. A rejected edit that requires review must
   not loop automatically or displace a coach's prescription.
4. A standalone photo uses `photo_uuid` when signing and registering the
   upload. The private object path is derived from the signed-in member and
   that UUID. Keep older weekly/CRM paths readable. After a successful PUT
   with an interrupted registration, retry only `/api/mobile/photos`, not
   the image transfer. Confirm both the UUID and path; a conflicting replay
   must not be reported as saved.
5. **POST** `/api/mobile/photos/delete` takes `mutation_id`, `pose` and
   `storage_path`. Keep the deletion event even if object removal fails.
   Clear only the matching member, pose and path in `app_weekly_checkins`.
   Return `deleted: true` and the same ID/path only after storage confirms
   removal. Replay with the original ID. Check `deleted_photo_paths` in
   onboarding and verify removed paths are absent from both photo projections
   and signed-read requests. A removal marker is not proof of storage deletion;
   a failed storage request still needs a retry. This operation does not
   erase an independent historical copy already held in the coach CRM.
6. For a release, push only the reviewed files, build a fresh production
   deployment, and verify the hosted privacy page and the new authenticated
   routes before distributing iOS. Keep existing TestFlight builds assigned.
   For rollback, pause new distribution and preserve the compatible routes,
   event UUIDs, removal markers and private objects. Never clear a member's
   local files or reset their account to work around a pending sync.

## Habit consistency: release and recovery

Release in this order: **Supabase section 11, hosted API, native TestFlight**.
Build 42 can keep using its existing telemetry endpoint. No CRM restart, SQLite
change, new Vercel secret or storage bucket is required. This is a checklist,
not a record that a build is live.

1. In `certain.fit`, check the target is `certain-health` (`xviqcnmvxxddnibnajko`).
   Run `python3 ../skills/deploy-certain-platform/scripts/backup_supabase_cloud.py`
   before DDL. Match `manifest.json` to the live public table inventory, exact
   counts, and object counts and byte totals in all three private buckets.
   Only a database without section 11 may omit **both** habit tables. Stop if
   either is missing on an upgraded project. Keep the snapshot private and
   restore it in isolation. Restore clients before habit IDs, then their day rows
   in `(habit_id, day, kind)` order. Preserve `removed`, `stamp`, `revision`,
   `undone` and `clear`. Do not reuse identity or revision numbers: restore the
   sequence high-water marks, not just row counts. The backup utility reads
   both positions with the authenticated Supabase CLI. Use the `habit_sequences`
   section of the private manifest and `setval(sequence, last_value, is_called)`
   after restoring explicit IDs in isolation. Restore matching object
   bytes to the original keys. Never copy member data into public test fixtures.
2. Extract only the new transaction, including the PostgREST notification:

   ```bash
   migration=$(mktemp -t certain-habits)
   sed -n '/^-- 11\. Habit history\./,/^COMMIT;$/p' supabase/schema.sql > "$migration"
   grep -E '^(-- 11\.|BEGIN;|NOTIFY |COMMIT;)' "$migration"
   ```

   Inspect the exact SQL. On a disposable database run the transaction twice
   and exercise two synthetic members: registration, check, undo, a replay of
   the older check, review and clear, multiple pages, deletion and account
   deletion. After verifying the backup and target, run
   `supabase db query --remote=xviqcnmvxxddnibnajko --yes -f "$migration"`.
   Remove the temporary SQL file. Confirm RLS on `app_habits` and
   `app_habit_days`, both cascading foreign keys, `ix_habit_days_revision`
   and `public.sync_habits(text,jsonb,jsonb,bigint)`. Only `service_role`
   among application roles may call it or read/write the tables. Confirm
   PostgREST sees both tables with zero-row reads. Verify a post-change backup.
3. Run the hosted checks from the deployment skill (build before SEO). Include
   `lib/habits.js` and `api/mobile/index.js` in the same release. Push the
   reviewed source to `origin/main` and make a fresh production deployment,
   **not** a promoted preview. Verify `/api/mobile/keepalive` reports `awake`,
   the production privacy page explains habit sync, and a signed-out POST to
   `/api/mobile/sync/habits` is rejected rather than returning HTML or 503.
   Test authenticated writes in isolation, not with a production member.
4. `POST /api/mobile/sync/habits` serves Free and Premium members. WorkOS
   supplies the owner; send `{cursor, habits, entries}` with at most 300 edits
   and registrations combined. The per-device cursor is a **server revision**.
   An empty batch pulls changes. Keep requesting pages while `more` is true.
   Keep local pending edits until the matching receipt, even on an offline
   relaunch or account switch. Legacy completions use `stamp: 0`; an explicit
   undo wins over imports. Never infer missing dates from a streak, store
   pre-assignment days as misses, or use a history entry to assign a coach
   habit. The coach plan owns assignments. Weekly habit choices are separate
   from the coaching inbox and weekly member check-in.
5. Regenerate with `xcodegen generate --quiet` in `../CertainApp` after adding
   or moving Swift files. Use a fresh loopback `scripts/coaching-fixture.mjs`
   per independent Premium journey and a local diary origin as described below.
   Run `CertainTests` and `ClientTabsTests` methods
   `testProgressReturnsToInlineHabitsOnHome`,
   `testHabitHistoryAndWeeklyReviewDoNotToggleOrMessageTheCoach` and
   `testNewFreeHabitAtLargerTextShowsOnlyTrackedDaysAndNoCoachAction`. Confirm
   that the UI runner received the fixture URL and none of these tests skipped.
   Check all 28 dates, the seven Home marks, separate tick and reminder targets,
   Undo, previous/next week, a saved/cleared response and cancelling a coach
   draft. In a shared workspace check Apple for intervening uploads and use
   a fresh archive path. Keep previous betas and verify Early Access membership
   **and** `IN_BETA_TESTING` before telling testers the update is available.
6. Recovery: pause the new beta if necessary, but keep the route and both
   tables available for installed copies and offline retries. Do not drop
   history or replace the live database with an older snapshot. For a restore,
   reconcile changes after the snapshot and confirm the next generated
   revision exceeds previously issued cursors before resuming sync.

**Duplicate starter habits:** See the upgrade/reinstall procedure in
`../CertainApp/AGENTS.md`. Older app versions could register the built-in set
as four personal UUIDs. The native client resolves those historical keys
alongside the four starter keys. Return the complete catalog and original
entry keys in sync receipts: filtering by title would lose history or break
acknowledgments. Do not mark the old keys removed as a cleanup step.

## Illustrated tabs and meal details: rollout and recovery

Release the hosted diary **before** the native beta. No API, database, bucket or
CRM migration is needed for these controls. Keep the previous TestFlight builds
assigned. Use the isolated runner, fresh fixture and private web origin described
in `CertainApp/AGENTS.md`; never use a real member for these checks.

1. In `certain.fit` build the clean release and run the hosted checks in the
   deployment skill. Serve `dist` with `/app/*` routed to `app.html`. Check that
   all eight `quick-meal-*.webp` strips and the Newsreader font are present.
   Each strip contains six frames. Keep the card's accent lookup in sync with
   `CertainAppearance.palette` when editing a theme. Older native clients supply
   the accent but not a theme name.
2. Run `CertainTests`, then run
   `CertainUITests/ClientTabsTests/testIllustratedCardsStartEmptyWorkoutAndKeepMealScrollInTheDiary`
   on a standard and a compact iPhone. The whole Workouts card must call
   `startEmptyWorkout()` even with a scheduled lift. The separate play button
   must still start that lift. Check the Programme schedule against actual
   training days and completed sets. For a Free member without training, the
   card opens the existing builder, not a generated sample week.
3. There are two presentation owners. **Home** owns an iOS sheet and supplies
   `mealSheet: true`; the page must not create another drawer or change the
   tab bar. **Nutrition**, including Programme links, keeps its current web
   view and opens the hosted drawer. The current `certainDiary` bridge receives
   `mealSheetVisibility` on presentation and dismissal. This temporarily hides
   the native tab bar and blocks tab swipes. Do not navigate or recreate the web
   view when the visible area changes. Older apps can ignore the new message.
4. Open a long recipe, scroll to both ends and pull again. The selected day,
   meal, recipe tab and underlying diary must not reset. Drag only the handle
   to dismiss, then repeat with Close and a tap on the dimmed area. Check that
   the tab bar returns. On compact screens, start the test gesture inside the
   scroll region, not on a recipe step hidden behind the fixed action buttons.
   WKWebView can expose a button with `aria-haspopup="dialog"` as Other; keep
   the diary rows as native HTML buttons and wait for the slide to settle.
5. Run `testHomeMealSheetLogsAndUndoesWithoutSwitchingTabs` and
   `testMemberFeedbackAndFollowUpWithLocalFixture`. Check two meals sharing a
   slot, a cancelled swap, a changed plan and a quick log. Only the selected
   item should change; logging must not send feedback. Verify a previous app
   with the updated diary and a new app with the previous diary. If the beta
   needs to be paused, leave the compatible hosted assets in place. For a web
   rollback deploy the last reviewed revision as a fresh Production build.

## Home meal sheets: build 42 rollout

Release the hosted diary first. Build 42 supplies `mealSheet` through the native
bridge and sends the day, meal ID and plan version through `certain:open-diary`.
Older apps and ordinary web visits still open the full diary. There is no new API,
Supabase or SQLite migration on top of build 41.

1. Run the web checks and build. Serve the compiled `dist` locally with `/app/*`
   rewritten to `app.html` as in production. Set `CERTAIN_APP_ORIGIN` to that
   loopback origin in both test targets. Use a fresh `node scripts/coaching-fixture.mjs`
   for each independent member journey. Set `CERTAIN_COACHING_FIXTURE_URL` on the
   UI test runner; never use a member account.
2. In `ClientTabsTests`, run `testHomeMealSheetLogsAndUndoesWithoutSwitchingTabs`
   before opening Nutrition. Verify both the logged label and the protein bar:
   a parked web view with a stale plan can count protein but lose meal IDs when
   the sheet writes to shared storage. Open Nutrition, return, undo from Home
   and check both surfaces. Try cancelling a swap, logging a swap, and opening
   an outdated plan. The last case must not offer another meal to log.
3. Run `testMemberFeedbackAndFollowUpWithLocalFixture` with `CERTAIN_CAPTURE_THEME=ember`
   to exercise Programme, the expanded Home plan, nested feedback, and return to
   Home without logging. Check preset-only updates, microphone denial, pinned
   Progress after scrolling, and the daily-to-weekly tile swap. Confirm that
   completed reviews disappear. In the one-at-a-time Home layout, habits
   precede the next meal. Check [Done and Undo](member-api.md#logging-from-home-or-the-diary)
   separately from the sheet.
4. Verify the production diary assets and the non-sheet experience before uploading
   the beta. Keep the compatible web bridge available to installed builds if the
   beta is paused. A Home sheet must not take ownership of the Nutrition tab's
   prewarmed view or reset it when retrying a connection.

## Home, Coach and private voice notes: build 41 rollout

This is an implementation checklist, **not a deployment record**. Build 41 uses the
existing Premium gate and `coaching_version = 1`. `voice_notes` in the authenticated
coaching feed enables the microphone. Without it the editor remains text-only.

1. Stop writes and back up both CRM and cloud following the platform runbook. Use
   `skills/deploy-certain-platform/scripts/backup_supabase_cloud.py` from the combined
   workspace. Before the first rollout there may be no `coaching-voice` bucket.
   After rollout check the backup manifest contains the private bucket and every
   `app_coaching.voice_path` has a matching object. Restore binaries under their
   original keys, alongside the matching table snapshot. Do not log audio or keys.
2. Rehearse on a disposable database. Run the **entire section 10 coaching transaction**
   in `supabase/schema.sql`, then repeat it. Compare the original rows and revisions,
   including `app_coaching_days`. Check `SELECT public, file_size_limit, allowed_mime_types
   FROM storage.buckets WHERE id='coaching-voice';` returns one private bucket,
   `1048576`, `{audio/mp4}`. Confirm `SELECT voice_duration_ms FROM
   public.app_coach_inbox LIMIT 0;` works for service role only. Do not grant browser
   access to private objects. Verify that a voice row without duration or with a key
   belonging to another owner fails, and that legacy text and weekly rows still work.
3. After a verified backup, apply the same transaction before shipping the API,
   account deletion handler, and `lib/coaching*.js` together. Verify the member
   API still rejects free accounts and never returns object paths. A recording is
   at most 120 seconds of mono 24 kHz AAC in M4A; `voice_audio` is base64 on the
   existing create mutation sent to `POST /api/mobile/coaching/voice`. The separate
   endpoint prevents an older handler from silently saving only the text. Retry with
   the **same** mutation and item IDs. The service verifies the media, derives the
   private key from the owner, item and content, and acknowledges a single thread.
   Playback is authenticated `GET /api/mobile/coaching/voice?id=<item UUID>`.
4. Restart the local CRM. No SQLite upgrade is needed: only duration is added to
   the revisioned payload. Select **Refresh inbox**, open an update, play and seek,
   then reply. Verify the same thread in the client's Health history. No audio
   should download before playback; the local player checks the current account
   link on each request. Retest a relink and a missing object. Confirm a disposable
   account deletion removes its voice files before removing the account.
5. Run `node --test scripts/test-coaching.mjs` in `certain.fit`, the local member
   journey below, and the CRM voice tests in `test_app` and `test_coach_ui`. For
   `CertainTests/testNativeVoiceDeliveryWithLocalFixture`, set **both**
   `CERTAIN_CRM_API_URL` and `CERTAIN_COACHING_FIXTURE_URL` to a fresh loopback
   coaching fixture in the test host. It exercises interruption, preview, removal,
   re-recording, delivery and playback with Apple-encoded silence. Run
   `ClientTabsTests/testDecliningTheMicrophoneStillAllowsATypedCoachUpdate` on a
   disposable English-language simulator using the UI runner setup below. It
   resets the app's microphone permission before and after, declines the prompt,
   and sends only sample text. Neither test captures the host microphone.
   On an iPhone, test first-time permission, interruption, timeout, listen,
   remove, sending with and without text, offline relaunch, account switching, and
   the coach's reply. Check microphone usage and App Store audio-data disclosures
   before releasing the app. Verify Mini bars opens Progress without leaving Home.
6. Rollback: disable the `voice_notes` capability to stop new recordings. Keep
   playback, upload retries, the private bucket, metadata and account deletion
   support available. Do not delete pending notes or restore an old snapshot over
   newer coaching replies. Restore matched database and object backups only into
   isolation, reconcile later changes, then resume writes.

## Landscape and scheduled changes: build 39 release checklist

This describes the implementation, **not a production deployment**. Build 38 compares
`coaching_version` to `1` for both messages and scoreless reflections. Keep that value.
New controls depend on the `capabilities` array on **GET `/api/mobile/coaching`**
(`trial_days`, `edit_choice`, `edit_outcome`), not a new membership tier.

1. Use a disposable database and synthetic members for rehearsal. Back up the CRM
   and cloud before a live rollout, following the platform deployment skill. Pause
   writes and check both the row counts and restore of the backup. On the first
   upgrade `app_coaching_days` does not yet exist. On subsequent upgrades back it
   up **and** restore it after `app_coaching`. Its primary key is
   `(coaching_id, action_date)`. Never restore an older empty snapshot over live answers.
2. Apply **the entire transaction in section 10** of `supabase/schema.sql` first.
   It adds the schedule columns, revisioned day RPC, child table and the expanded
   `app_coach_inbox` projection. The child table cascades with its parent. Check
   `SELECT to_regclass('public.app_coaching_days'), to_regprocedure('public.record_coaching_day(text,uuid,integer,uuid,date,text)');`
   and `SELECT action_dates, trial_days, response_changed FROM public.app_coach_inbox LIMIT 0;`.
   Both object names must resolve, the view must be selectable by the service role,
   and neither anonymous nor signed-in browser roles may call the RPC directly.
   Confirm PostgREST sees the relationship before deploying the handler that embeds
   `trial_days:app_coaching_days(action_date,response)`.
3. Ship the authenticated router, `lib/coaching.js`, hosted Nutrition and its assets
   together. Verify a paid fixture sees the three capabilities and a free one is
   denied. A day submission supplies the coaching ID, expected revision, unique
   mutation ID, local `activity_date` and `day_response` (`done`, `skipped`, `undo`).
   Replay a successful submission and race a stale revision. Expect one parent revision
   increase for the first answer, a single day row, and no silent stale overwrite.
4. Restart the local CRM with its configured environment. The schema-23 cache already
   stores a revisioned payload; no new local table is needed. Refresh Today. From a
   linked Premium fixture with coaching unlocked, propose a change with two local
   dates, an IANA zone, a reminder time and a later review. Preview, edit, then send.
   Accept in the app, skip, undo and complete an action. Refresh Today and check the
   same thread, not separate tasks for each tick. Correct the choice before an outcome;
   correct an outcome before closing the trial. Check that a changed answer resurfaces.
   Completion never marks food eaten or promotes an experiment into future planning.
5. Run the isolated member journey described below. Set `CERTAIN_CAPTURE_THEME` on
   the **UI test runner** to one of `ember`, `glacier`, `orchid`, `grove`, `crimson`,
   `gold`, `cobalt`, `rose` to attach `landscape-<theme>-<scene>` screenshots,
   including Home, the Coach sheet, the update editor and Progress.
   Restart the loopback fixture for each run. Export with `xcrun xcresulttool export
   attachments --path <run.xcresult> --output-path <empty-directory>`. Compare to
   `strategy/Certain-app-themes.html#all/today/landscape/compare` in the combined
   workspace. Use the same test states; OS controls, live dates, unavailable Health
   data and member-specific content are not design constants.
6. Check the installed beta on a physical phone before wider release. Verify the cold
   and prewarmed meal links, an edited or expired plan, offline retry, reminder opt-in,
   a day boundary in the member's time zone, paused rest through backgrounding, and
   private vs shared vs withdrawn journal text. Test an older app against the new
   service and a new app without capabilities. Reply badges arrive on sync; local
   scheduled notifications are separate and do not contain personal coaching text.

**Rollback:** stop authoring scheduled actions first. Keep the additive schema,
history and compatible API available to installed clients with unsent updates.
Withdraw new capabilities from the feed if new writes must be paused. Restore the
last compatible web and CRM versions, retain the previous TestFlight builds, and
confirm the older app can still send feedback. Do not erase the member's private
store, pending updates, or saved diary to troubleshoot an upgrade.

## Coaching experience: what reaches the coach and what reaches the client

**Pre-change source review, December 17.** The five scenarios below describe the original failures and regression criteria, not the current implementation, a deployment or evidence of client outcomes. For the implemented workflow and deployment order, see the coaching release runbook below.

Use fictional records only. Paths below start at the combined workspace root. For CRM replays use an in-memory SQLite connection with `sqlite3.Row` and `db.init_db` as in `test_diet_plan.py`. Stub `cloud_sync.config`, `_rest`, `sync_client_photos` and `sync_events` for sync replays; never point a fixture at the coach's database, real accounts or storage. Use an isolated browser profile for the embedded diary.

### 1. Keep reported facts separate from setup status

1. With no local or remote report, simulate **Mark completely onboarded**. Inspect the outgoing updates in `certain/cloud_sync.py` (`complete_app_setup`, `_ensure_remote_report_confirmed`). The setup shortcut can write `plan_ready` and an uploaded, coach-confirmed report marker without an actual report. The mobile response in `certain.fit/api/mobile/index.js` uses any confirmed row for the checklist.
2. Repeat with an older confirmed report and a new, unreviewed upload. Check the individual rows after `sync_all`: a client-wide update can mark all uploads confirmed.
3. **Pass:** record externally completed setup independently. Only the specific report checked against its original is confirmed; a new report remains pending. Distinguish setup, transcription check, clinician guidance and an available published plan. Do not infer clinical clearance or create a report to dismiss a checklist.

### 2. Check food constraints at every delivery path

1. Import `Non-Vegetarian` from the iOS baseline into a blank CRM food-restrictions field. `certain/meal_planner.py::expand_exclusions` matches the word after the hyphen and currently excludes chicken and eggs. A label such as `Eggetarian` alone does not exclude meat. Test the exact picker strings in `CertainApp/Certain/Views/OnboardingChecklistViews.swift`.
2. Save a calendar containing an egg ingredient. Then add **Egg → Must avoid** in the health model. Compare `screen_recipes_for_client` with `certain/app_program.py::snapshot` for the calendar. The new exclusion is present in screening but the saved egg can still enter the publication payload.
3. **Pass:** keep diet pattern, preferences, hard exclusions and unresolved questions distinct. Recheck the final ingredient tree, including nested recipes, manual entries, imports, locked meals and substitutions, against the latest rules before app publication or PDF sharing. Show the conflicting meal and allow a replacement. Unknown composition requires review, not an assurance of safety. Flag affected live plans for coach follow-up; never silently rewrite them.

### 3. Make an edited weekly request actionable

1. Start a new paid weekly pulse. In `WeeklyCheckInAndBodyViews.swift`, favourable answers start selected and a front photo gates submission. In `ClientOnboardingService.swift::submitWeeklyPhotoCheckIn`, a locally saved record can return success without a successful server receipt. Simulate a failed submission with a stub transport; check what Home calls complete.
2. Simulate a weekly row, sync once, then edit that same cloud ID and week from **Mostly ready** to **Simplify plan** with **Busy work / travel**. Sync again. The mobile API edits the existing row; `certain/cloud_sync.py::sync_all` only inserts previously unseen IDs. Compare the local `client_app_checkins` row with **Plan → App activity** (live) and **Weekly review** (`app.py::weekly_review`, `certain/metrics.py::week_summary`). The live record can show the edit while the cached copy stays old and the review uses daily logs instead of the pulse.
3. **Pass:** allow a text-only request without a photo, weigh-in or default answers. Show *saved on device*, *sent* and *reviewed* only with corresponding evidence. Retry without duplicating. Keep the week and latest revision, handle out-of-order edits and display freshness. Surface an edited request once in the review and coach worklist, even if an earlier version was read. Keep confidence bands as reported rather than inventing a numeric score.
4. A coach should be able to answer, ask a question or agree to keep the plan. Link the decision to the request, a follow-up date and a client-visible explanation. Preview only the approved message and plan change. Private feedback, transcript excerpts and coaching hypotheses must stay private. At the next review ask whether the change helped, did not fit or was not tried.

### 4. Never mistake a plan or partial log for intake

1. In embedded Nutrition, load a coach day with meals totalling 1,570 kcal and an empty diary. Compare **Diary** and **Nutrients**. `certain.fit/src/client-app/Nutrition.tsx` shows zero logged but supplies the plan to a breakdown labelled as logged. Log one meal and compare again.
2. Log two substitutions, sync, then undo both while retaining a different entry that day. `ClientApp.tsx` omits a zero `offplanMeals` count and `certain/cloud_sync.py::_upsert_daily_logs_from_telemetry` preserves the old value. Check the weekly scorecard. Also compare seven non-empty log dates spread over two weeks with the actual last seven calendar days in `ClientOnboardingService.swift::syncTelemetryToCloud`.
3. **Pass:** label *planned*, *logged* and *unknown* separately. Corrected app data must clear stale counts without overwriting coach-entered observations. Group a multi-item replacement by meal, not by ingredient. Show date coverage and distinguish partial days. Neither a swap nor an empty log proves the client failed.

### 5. Rehearse the client's actual week

1. Author only an office Monday and an at-home Saturday, then inspect the calendar produced by `certain/app_program.py::build_diet_payloads`. Two templates become 30 days; Tuesday can inherit Saturday. Compare dates outside the approved interval in the Swift and React `resolvedDay` / `resolveCoachNutritionDay` functions. Both can cycle templates beyond those dates.
2. Assign a named workout for a later day and leave it unperformed. Compare **Programme** to **Today's lift** in `CertainClientScreens.swift::nextCoachRoutine`. That shortcut sorts by last performance, not the assigned day.
3. **Pass:** let the coach distinguish a one-off, a weekday rule and a flexible option. Preview the next seven days including rest, repeat and expiry. Home, Nutrition, Shopping and Workouts should respect the same effective dates. If scheduling is unknown, say *next available* rather than *today*. A one-day exception should not change the following week.

---

## Coaching release runbook (staging first, not a deployment record)

**Order matters.** The iOS build, web diary, hosted API and local coach CRM are different delivery units. The SQLite CRM is not the app's production server. Rehearse with disposable accounts, mock uploads and a separate staging Supabase project. Do not start this checkout against production credentials or real client data for testing.

**Preflight before changing any live service:**

- Inspect `www.certain.fit` using `vercel inspect https://www.certain.fit` in `certain.fit/` and retain the ready deployment ID for rollback. Do not assume GitHub `main` is identical to a CLI deployment. In particular, compare `/our-process`, the navigation, sitemap and route rules before promoting any candidate: that page was already live while absent from `main` at `829d348`. Keep unreleased material, `.env*`, Supabase CLI state, CRM records and local backups out of the upload. Never push `main` merely to obtain a preview.
- Check **Vercel → certain-health/certain-fit → Settings → Environment Variables** by name and target. The API needs `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `WORKOS_CLIENT_ID`. `WORKOS_API_KEY` is optional for deleting the WorkOS identity: without it, account deletion still removes Supabase data and private objects and reports `cloudDeleted: false`. Keep keys out of the repository, logs, command arguments and Preview. A frontend-only preview without a matching staging service role is not a working backend.
- With the Supabase CLI, check `supabase projects list`, `supabase branches list --remote=<production-ref>` and `supabase backups list --remote=<production-ref>`. Check both the timestamp and successful status of the actual restore point. A physical-backup capability flag or an empty backup list is not a backup. Verify private object backups independently; database snapshots do not include the uploaded files. Do not create billable resources, clone real member records into test environments or modify setup markers on a still-live old client just to get past a release gate.
- Check the current external builds with `bash CertainApp/scripts/upload-testflight.sh --status`. Set `CERTAIN_KEEP_BETA_BUILDS=1` when uploading to preserve all group assignments. Otherwise the helper prunes to the three newest builds. Archiving is independent of distribution. Do not distribute until the backend is verified.

**Preview versus release.** A team-protected, UI-only build can be made from a clean deployment package with `vercel deploy --environment preview --env SUPABASE_URL=`. This deliberately fails closed for mobile data. **Never promote this preview**: it has a deployment-specific empty URL. After staging is configured, create a fresh Preview against the separate staging project. After the production database upgrade, build a new production candidate with production variables and `--skip-domain`, inspect it and verify the authenticated workflows before switching aliases. For a CLI-deployed baseline, get the current deployment ID using `vercel inspect`, then compare the `src` subtree of `vercel api /v6/deployments/<deployment-id>/files` against local SHA-1 file hashes. Remove the first `src/` path component only. The `out` subtree can show functions only; check prerender output in build logs as well. Use `vercel deploy --dry --json` on the scoped package to check the exact upload list.

The Supabase CLI may report a successful `db dump --dry-run` without a working Docker runtime. A dry run or empty dump file is not a recovery point. Run the actual export on an approved backup host, check exit status and restore into isolation before proceeding. The CRM backup is a separate artifact and cannot restore the cloud database or its object buckets.

1. **Pause writes and back up.** Stop CRM sync and take a restorable SQLite backup including reports, transcripts and photos. Snapshot the staging Postgres database and both private storage buckets. Record the web/API release and native build you can return to. Before upgrading, run `SELECT workos_user_id,week_start,count(*) FROM public.app_weekly_checkins WHERE week_start IS NOT NULL GROUP BY 1,2 HAVING count(*) > 1;`. If there are collisions, stop. Compare responses and photo paths with the owner and resolve manually; never choose a winner based on score or recency. Check for multiple active CRM identities sharing an app ID or email and reconcile before linking.
2. **Database before API.** For an existing current database run the complete transaction under section 10 of `supabase/schema.sql` in the staging SQL editor. A fresh project needs the entire file. It replaces the partial week index only after creating the full unique one, preserves undated history, separates `crm-onboarded/` setup markers from uploaded reports and creates one linked item per answered week. Check historical auto-filled scores with the coach: a legacy default is not reliable evidence of adherence. Re-run the transaction; counts must not change. Verify RLS on `app_coaching`, `service_role` access to `app_coach_inbox`, and no anonymous/authenticated direct access. Check `SELECT count(*) FROM public.app_blood_reports WHERE storage_path LIKE 'crm-onboarded/%' AND upload_status='uploaded';` returns zero.
3. **Deploy the staged API and web assets together.** Include `lib/coaching.js` with `api/mobile/index.js`; the existing `/api/mobile/*` router handles `/coaching`. Test the same workflow against an older app. The database tier owns existing accounts. A signed identity may initialise a new account; caller-supplied tier/email headers must not grant coaching or attach a CRM record. Where the identity has no signed email, explicitly link by WorkOS subject. Keep the anonymous browser diary separate from member messaging.
4. **Upgrade a copy of the CRM.** Point `CERTAIN_DB` to the copy, configure only staging, then initialise normally. Check `meta.schema_version` is `23` and `PRAGMA foreign_key_check;` returns no rows. **Sync iOS Cloud** links accounts and imports reports/activity. **Refresh inbox** only refreshes shared updates for already linked clients. A stale timestamp or partial sync is not an empty queue. Retry the failed feed before acting; on a revision conflict refresh and re-read rather than resending. Confirming a report requires the matching attachment and results. Completing setup alone neither confirms a report nor publishes a plan.
5. **Exercise native delivery.** Install the new Debug build with fixture services, not TestFlight or production. Follow the release checks below. Submit help offline, restore connectivity, retry, edit a weekly reflection, refresh Today, preview a reply, propose one change, accept or decline, report the outcome and explicitly share then withdraw a journal lesson. Check one item per ID/week and no message text in events. Only a member-reported helpful result may be kept. Verify free accounts retain consultation, switching accounts cannot expose a draft, and deleting a disposable account removes its cloud rows and uploaded objects. Refresh the CRM to reconcile the coaching cache. Local clinical records, audit history and backups are separate: apply the organisation's retention/deletion procedure to them rather than assuming cloud deletion erases them.
6. **Rollback.** Stop new submissions and CRM sync first. Save any new coaching and weekly responses. Revert web/API and CRM binaries together; keep the additive schema and nullable fields until pending clients are drained. Do not reinstate a mandatory score or fabricate values. If restoration is necessary, restore a matched database/storage snapshot and SQLite backup into an isolated environment, reconcile post-snapshot changes, then verify account links, counts and attachments before resuming. Do not drop the new tables to roll back a UI.

Replies are refreshed in-app, **not** delivered through APNs. Do not enable a push capability without signed provisioning, opt-in/out, token rotation and account-switch tests. Local scheduled workout and habit reminders are independent.

### Reproduce the client journey without production services

1. From `certain.fit/` run `node --test scripts/test-coaching.mjs scripts/test-nutrition.cjs`, then start the web app with `npm run dev -- --host 127.0.0.1 --port 4217 --strictPort`. If the port is busy, choose another unused port; never stop an unknown process. In a second terminal run `node scripts/coaching-fixture.mjs`. It prints an ephemeral loopback URL and supplies a synthetic member, meal and coach proposal in memory. Restart the fixture between runs. It is not an alternative production API.
2. Open `CertainApp/Certain.xcodeproj` on a disposable iPhone simulator. In the **Test** action pass `CERTAIN_APP_ORIGIN` (the Vite origin, including port) and `CERTAIN_COACHING_FIXTURE_URL` (the second URL) to the UI test runner. Run `ClientTabsTests/testMemberFeedbackAndFollowUpWithLocalFixture`; a skipped test means the fixture variable did not reach the runner. The test itself passes the fixture URL into the isolated app as `CERTAIN_CRM_API_URL`. Verify that the exact lunch opens, feedback does not log it, the reply opens above the fold, a daily action can be undone, journal sharing starts off and a scoreless reflection can be reopened. Stop both servers and remove temporary scheme variables.
3. From the combined workspace run `SUPABASE_URL='' SUPABASE_SERVICE_ROLE_KEY='' python3 -B -m unittest test_app test_mobile_api test_diet_plan test_blood_reports`. With Playwright and local Chrome installed, include `test_coach_ui.CoachBrowserTests.test_today_filters_preview_and_sends_one_client_reply`. The disposable UI fixture does not replace the separate Postgres migration and authenticated staging checks.
4. Check **App schedule** in the CRM. `dates` uses only authored dates, `weekdays` repeats the first week with explicit date exceptions, and `rotate` retains the former 30-day cycling behaviour for existing plans. Release the native and web resolvers before publishing sparse or weekday-only schedules: old clients can still rotate meals past the end date. Confirm corrected meals retain their old diary history and one swap is counted per replaced meal, not per ingredient. Verify a newly entered must-avoid item blocks both fresh app publication and PDF delivery; **Today** can flag matches against the last local publication but cannot detect unsynced changes or cross-contact.

The active iOS account has its own WebKit store. Only a session restored during the upgrade can inherit the original default diary. Signing out detaches the store; deleting the account clears the active member's web data. The managed target source is the account snapshot, not the startup URL. Private journal drafts and retry IDs stay in the account's protected onboarding snapshot, outside workout backups and event payloads.

## Original app redesign decision: what could ship without backend changes

**Pre-change baseline, not the current implementation or a release sign-off.** This compares `strategy/Certain-app-themes.html` with the December 17 local workspace. The approved implementation includes backend changes; the earlier “hold back” recommendations below apply only to deployments without the coaching upgrade.

### Where the data comes from

`CertainApp/Certain/App/CertainApp.swift` owns five native tabs, sign-in, initial setup, the tour, workout presentation and the connection to the app’s stores. `ClientOnboardingService.swift` refreshes the member snapshot from `/api/mobile/onboarding` at launch, foreground and explicit refresh. The release service is `certain.fit/api/mobile/index.js`, not just the smaller local Python mobile API. `certain/app_program.py` selects the fields published to the client. CRM-only information is **not** automatically available on the phone.

Nutrition is a hosted React diary inside `ClientFoodWebView.swift`. Programme can also show a hosted week, distinct from a published coach plan and a native self-guided training programme. The mockup is a standalone HTML file; changing it will not update either production surface. Restyle the existing views, use `CertainTheme.webColors` for the hosted controls and keep one source of truth for each action.

### Scope by mockup screen

| Mockup area | Reuse with existing services | Adapt or hold back |
|---|---|---|
| Home: Today, Daily progress, Quick update | Keep **Today / Progress** visible at the top. Reuse calorie and protein totals, HealthKit, weight trend, workout and habits on Progress. Keep setup, check-ins, profile, settings and the updates bell reachable. | Show a **scheduled** meal only when the published plan supports it. No plan: offer the relevant check-in, diary or workout. Replace Quick update with a clearly labelled WhatsApp handoff only when configured; no in-app sent/read claim. |
| Workouts: Routines, Active workout, Workout feedback | Keep `WorkoutStore`, the real keyboard, prescribed sets, timed and distance entries, units, exercise swaps, warm-ups, effort, rest, resume, history, PRs and Live Activity. | Use existing timer actions rather than a pretend pause. Effort on a set is not a request to a coach. Defer the new feedback submission. |
| Programme: This week, Daily habits, Body & lifts | Keep self-guided weekdays, assigned workout and habit IDs, reminders, measurements, comparisons, report management, pinned lifts and history. | The CRM’s `day` is optional text, not a calendar rule. Do not infer times, office days, rest days or agreed review dates. If unclear, show the coach’s text under **Available workouts**. |
| Nutrition: Food diary, Meal details, Meal feedback | Restyle the existing React components. Preserve food search, manual entry, recipes, barcode scanning, portions, links, swaps, nutrients and shopping. Show optional recipe details only when present; use a neutral illustration when there is no dish image. | Keep food logging separate from coach feedback. A diary change must not send a support request. Hold back native “already eaten” and “next unlogged” claims until meal state is reconciled. |
| Coaching: Your coach, Weekly reflection, Coach reply | Show the actual current coach note, published guidance, existing weekly check-in and reports. Preserve the free consultation path. | A directive is not a reply to a question. Do not present generic fallback text as a personal message. Do not replace the current check-in with the scoreless “answer any one” mockup on this contract. |
| Follow-up: Agreed change, Did it help?, Growth journal | A published habit can be shown as a habit. A private, device-only journal would be a separate local feature. | Shared proposals, acceptance or decline, scheduled prompts, outcomes and shared journal history need durable records. Never infer benefit from completion. |
| Profile: Your profile, Appearance, Daily check-in | Preserve macro editing for free members, coach-set targets for coached members, existing unit conversion, weight edits, reminders, account actions, export and accessibility. Reuse Ember for free accounts and all eight base themes plus optional Adaptive for Premium. | Do not ship fixture identities, statistics or default targets as verified coach prescriptions. Keep Adaptive artwork on device and respect Reduce Transparency, increased contrast and Reduce Motion. |

### Client-only release gates

Use a disposable profile and fictional records. These steps describe the acceptance criteria for the redesign, not functionality added by this audit.

1. **Run the same journey in three states:** free/self-guided, Premium awaiting setup or without a published plan, and Premium with a plan. Repeat with just targets, a legacy text plan and a partial update. Do not assume `plan_ready`, paid status or `plan_json` alone means a dated menu exists. Open the original Progress tools in one tap. Daily check-in and habit reminder taps must reach the intended controls, including when Today is selected.
2. **Exercise the real diary, not the HTML demo.** Start the hosted frontend locally (`cd certain.fit && npm run dev -- --host 127.0.0.1 --port 4217 --strictPort`). For a Debug simulator point `CERTAIN_APP_ORIGIN` at `http://127.0.0.1:4217` and configure `CERTAIN_CRM_API_URL` separately for a fixture service. Do not use real accounts or the production CRM. Test both an existing iOS client against new web assets and a new client against older assets. A missing bridge capability must degrade to opening the diary, not to a fabricated state.
3. **Refresh targets without reloading.** In an isolated browser, open `/app/nutrition?native=1&calories=2100&protein=130`, observe writes to `certain:nutrition:v1`, then dispatch `window.dispatchEvent(new CustomEvent('certain:native-targets', {detail:{calories:1950,protein:105}}))`. Compare against `?native=1` without target parameters. The local browser replay produced repeated identical writes with startup targets. `ClientApp.tsx` reapplies URL values in an effect depending on `change`; `nutrition/use-diary.ts` recreates that callback and saves a new state even on a no-op. **Pass:** initialise once, let newer targets win, stop writing when unchanged, and preserve a partially edited meal through a theme change, tab switch and foreground refresh.
4. **Reconcile planned and eaten.** Author a dated lunch, log it, then replace the dish at the same date, slot and index. `certain/app_program.py::structured_meal_payload` reuses the meal ID; `Nutrition.tsx::isSlotAteAsPlanned` matches that ID. The old entry can therefore match a different lunch. Preserve the actual historical entry. Compare the plan revision and original meal content before carrying completion forward. Test two items in one slot, a swap, undo, no food logged, a removed plan, midnight and dates just outside the published interval. Both Swift and React currently rotate beyond the end date. **Pass:** Home, Programme, Diary and Shopping agree. Use dated meal-level state from the diary; `dailySummary` is totals and counts, not a list of eaten meals. When state is unavailable, label a meal **Planned**, not **Missed** or **Eaten**.
5. **Start the same assigned workout from every entry point.** Give an exercise a previous nonzero load. Publish a set with an explicit zero and one with an omitted load. Start separately from Home, Programme and Workouts. `SyncedCoachPlan.Workout.start(in:)` passes the optional prescribed loads; the existing Home shortcut starts a materialised routine directly, where zero can fall back to history. **Pass:** all paths respect zero versus unspecified, preserve the assigned exercise and units, and resume an active session rather than starting a second one. Check a self-guided session separately.
6. **Check continuity and delivery.** Update an existing install with a saved workout, habit reminder and diary entry. Try a missing HealthKit reading, a failed upload, offline launch and account switch. Preserve the existing storage and tab lifetimes. The web diary and shopping checks are local; summary sync and the workout backup are not a complete cloud food diary. Never label a local save as coach receipt. Compare the Home numbers with Nutrition and the widget after a successful update.

### Boundary for the coaching release

- A synthetic reason tag can reach the existing CRM Notifications feed through `app_events`. Its available action is **Mark read**, and it is a general activity log, not a private conversation. Do not put personal feedback in telemetry, overload a weekly row, or use the latest directive as a reply thread. A client-initiated WhatsApp handoff should preview the content, require the client to send it and work only with a configured coach contact.
- The app’s active weekly flow requires a front photo. The hosted endpoint can accept a missing photo, but it stores one check-in per member/week, requires an adherence score and substitutes 8 when omitted. The default iOS pulse starts at 9. The hosted reload returns text, not `metrics_snapshot` or the check-in’s `updated_at`. Confirm these details before changing the form. Keep existing data on edits and distinguish no answer from a positive answer.
- For the full design, use linked client requests, coach-approved responses, agreement, due date and reported outcome, plus a separate private/shared choice for journal entries. Capture the original plan version and context, handle repeat submissions and offline retries, and sync edits into the CRM. Show **sent**, **reviewed** and **replied** only from the corresponding records. Current Home updates are detected on refresh; real-time alerts while the app is closed would be a separate push delivery feature.

---

## 0. Current System Architecture & Key Invariants (Read Before Editing)

1. **Repository & Directory Layout (Case-Insensitive APFS Warning):**
   - `/Users/mayankvarma/Downloads/certain-crm/CertainApp` — Native SwiftUI iOS app (`Certain.xcodeproj`, generated from `project.yml` via `xcodegen generate --spec project.yml`).
   - `/Users/mayankvarma/Downloads/certain-crm/certain.fit` — Marketing website, embedded `/app` React client (`Nutrition` & `Programme`), and Vercel serverless routes (`/api/account/delete.js`, `/api/account/profile.js`, `/api/mobile/index.js`, `/auth/callback`, `/privacy`, `/terms`).
     - **Canonical GitHub Repository:** `https://github.com/akshatpriyansh/certain.fit.git`
     - **Production Vercel Project:** `certain-health/certain-fit` (`prj_QqdkgMJiSFodBWgpoWv7QIFbnivU`, `certain.fit` `308` → `www.certain.fit`).
     - **Namecheap DNS Note (Important):** Namecheap XML API access is unavailable on this account (requires 20+ domains or $50+ 2-year spend). All DNS changes for `certain.fit` (`dns1/dns2.registrar-servers.com`) **must be applied manually** in Namecheap → Domain List → `certain.fit` → **Advanced DNS** (`@` `A` → `216.198.79.1`, `www` `CNAME` → `b21de1c1686ee329.vercel-dns-017.com.`, while always preserving Google Workspace `MX 1 smtp.google.com.` and `TXT v=spf1 include:_spf.google.com ~all`).
   - `/Users/mayankvarma/Downloads/certain-crm/certain` & `../app.py` — Local Python 3 Coach CRM (`SQLite` at `../data/certain.db`, `http://127.0.0.1:5050`).
   - **Invariant:** Never rename `../CertainApp` to `../Certain`; on macOS case-insensitive APFS it collides with `../certain`.

2. **Apple Developer & TestFlight Signing:**
   - **Team ID:** `G68HGYM4MD`
   - **Bundle Identifiers:** `fit.certain.app` (main app), `fit.certain.app.LiveActivity` (Dynamic Island / Lock Screen widget), `fit.certain.tests`, `fit.certain.uitests`.
   - **Universal Links:** `Certain/Certain.entitlements` (`applinks:www.certain.fit`, `applinks:certain.fit`) paired with `https://www.certain.fit/.well-known/apple-app-site-association`.
   - **Public TestFlight Link:** `https://testflight.apple.com/join/AgQ79ShH` (External Group: `Early Access` — remember External Groups require manually clicking `Builds → +` in App Store Connect for each new build).

3. **WorkOS Authentication & Tier Sync (`free` vs. `paid`):**
   - **Redirect URI:** `https://www.certain.fit/auth/callback` (forwards sanitized PKCE `code` & `state` to `certainfitness://auth/callback`).
   - **JWT Template Requirement:** Public PKCE `/user_management/authenticate` responses omit `user.metadata` from the JSON `user` object unless a WorkOS JWT Template is active on the environment:
     ```json
     {
       "metadata": {{ user.metadata }},
       "urn:certain:tier": {{ user.metadata.tier || 'free' }}
     }
     ```
     *(Already configured on Staging via `PUT https://api.workos.com/user_management/jwt_template`; must also be set on Production when switching to Production keys.)*
   - **Cold-Open Sync:** `CertainLogoSplashView` (`../CertainApp/Certain/Views/WorkOSLoginView.swift`) awaits `workOSAuth.refreshOnColdOpen(timeoutSeconds: 2.5)` before dismissing the logo splash so closing and reopening the app reflects the latest WorkOS `metadata` on Frame 1.

---

## 1. 🔴 P0 — Critical End-to-End & Revenue Gaps (Broken Loops)

### Gap 1: In-App "Request 1-on-1 Consultation" Drops Leads Without Sending Anywhere
- **Locations:**
  - `../CertainApp/Certain/Views/CertainClientScreens.swift` (`CoachingConsultationRequestSheet`, ~lines 660–735)
- **Current Problem:**
  - When a `Free Member` opens the **Coaching** tab, taps **Request 1-on-1 Consultation**, fills in Full Name, Email, Phone/WhatsApp, Primary Goal, and Notes, and taps **Submit Consultation Request**, the button only sets `@State private var submitted = true` in local view state.
  - No HTTP request, database insert, or coach notification is sent — inbound ₹15,000/mo coaching leads from iOS users are silently lost.
- **Exact Remediation Steps:**
  1. Create a Vercel serverless endpoint `certain.fit/api/leads/consultation.js` (`POST /api/leads/consultation`, wired in `certain.fit/vercel.json`) that validates the user's WorkOS Bearer JWT (reusing the RS256 JWKS verifier in `api/account/profile.js`), sanitizes `{ name, email, phone, goal, notes }`, stores the lead in your cloud database, and triggers an immediate email/webhook notification (e.g., Resend / Postmark / Slack / WhatsApp webhook) to the coach.
  2. Update `CoachingConsultationRequestSheet` in `CertainClientScreens.swift` to `POST` the form payload to `https://www.certain.fit/api/leads/consultation` with a loading spinner and real error handling before setting `submitted = true`.
  3. Keep zero pricing or checkout URLs in the sheet to preserve 0% Apple commission compliance under Guideline `3.1.3(d)`.

---

### Gap 2: Coach CRM (`app.py`) Runs Only on `127.0.0.1:5050` — TestFlight Client Onboarding & Lab PDFs Stay Trapped on User Phones
- **Locations:**
  - `../CertainApp/Certain/Services/ClientOnboardingService.swift` (`effectiveCRMBaseURL`, lines 142–163)
  - `../app.py` (`HOST = "127.0.0.1", PORT = 5050`) & `../certain/mobile_api.py`
- **Current Problem:**
  - On iOS Simulator (`#if DEBUG && targetEnvironment(simulator)`), `ClientOnboardingService` syncs with `http://127.0.0.1:5050/api/mobile/*`.
  - On physical TestFlight / App Store devices (`Release` builds), `CERTAIN_CRM_API_URL` is unset (`nil`) because `app.py` and `data/certain.db` only run locally on the coach's MacBook.
  - Consequently, when a remote TestFlight client saves **Step 1 (Baseline Check-In)** or uploads **Step 2 (Blood Report PDF)**, the data is saved only inside their iPhone's local encrypted container — the coach cannot view the PDF or confirm results from the CRM.
- **Exact Remediation Steps:**
  1. **Deploy Cloud Storage & Hosted CRM / API:**
     - Option A (Fastest preserving `app.py` as-is): Host `app.py` on a private Mumbai VPS (e.g., AWS Lightsail / Hetzner / Railway / Fly.io `bom` region) behind HTTPS (`https://crm.certain.fit`) with WorkOS admin login protecting all HTML coach routes (`/`, `/clients/*`) while keeping `/api/mobile/*` authenticated via WorkOS RS256 Bearer JWTs, backed by persistent encrypted disk + daily S3/R2 backups.
     - Option B (Serverless Cloud Native): Provision **Supabase (`ap-south-1` Mumbai)** or **Neon Postgres + Cloudflare R2 / AWS S3 (`ap-south-1`)** with Row-Level Security and 60-second pre-signed PDF upload/view URLs.
  2. Set `CERTAIN_CRM_API_URL: "https://crm.certain.fit"` in `../CertainApp/project.yml` → regenerate `Certain.xcodeproj`.
  3. Verify end-to-end: upload a sample PDF on a physical iPhone → confirm it appears in `/clients/<id>/reports` → click **Confirm report results** & **Start coaching** → reopen iPhone app and verify Step 3 (`Coach review & Week 1 plan`) flips to `Complete ✓`.

### Gap 1 & Gap 2 Update (✅ LIVE IN PRODUCTION — Supabase Mumbai `ap-south-1` + TestFlight Build 5):
- **Status:** **100% Live** (`₹0/month` for first 50–100 users).
- **Live Cloud Resources:**
  - **Supabase Organization:** `Certain Health` (`ypzxopuldppujypdtqup`)
  - **Supabase Project:** `certain-health` (`xviqcnmvxxddnibnajko`, **South Asia — Mumbai `ap-south-1`**, `https://xviqcnmvxxddnibnajko.supabase.co`)
  - **Schema & Bucket Applied:** `app_clients`, `app_blood_reports`, `app_consultation_leads`, `app_weekly_checkins` (RLS enabled) + private `blood-reports` bucket (`25 MB`, PDF/PNG/JPEG).
  - **Vercel Env & Cron Live:** `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` configured on `certain-health/certain-fit`; `GET https://www.certain.fit/api/mobile/keepalive` verified returning `{"ok":true,"supabase":"awake"}` with daily `0 6 * * *` cron.
  - **Local Coach CRM Wired:** `/Users/mayankvarma/Downloads/certain-crm/.env` (`0600`, gitignored) auto-loaded on `python3 app.py` startup; click **Sync Cloud App** on `http://127.0.0.1:5050` to pull new client baselines, lab PDFs, and leads and push confirmed reports/plans back to Mumbai.
  - **TestFlight:** **`Certain 1.0 (Build 5)`** uploaded to App Store Connect with `CERTAIN_CRM_API_URL: "https://www.certain.fit"`. *(Remember to add Build 5 under **App Store Connect → TestFlight → External Groups → Early Access → Builds → `+`** once processing finishes.)*
- **Architectural Notes & Limits Discovered:**
  1. **Vercel Hobby Plan Limits:** Vercel Hobby allows max **12 Serverless Functions** per deployment and caps serverless request bodies at **`4.5 MB`**. Therefore, all mobile endpoints are consolidated into a single router (`certain.fit/api/mobile/index.js`, keeping total functions at 3: `api/account/delete.js`, `api/account/profile.js`, `api/mobile/index.js`).
  2. **25 MB Lab PDF Direct Signed Upload:** To bypass Vercel's `4.5 MB` payload cap without exposing credentials, `POST /api/mobile/reports/upload-url` verifies the user's WorkOS RS256 JWT and mints a 60-second pre-signed `PUT` URL from Supabase Storage (`POST /storage/v1/object/upload/sign/blood-reports/<path>`). `ClientOnboardingService.swift` streams the PDF directly to Supabase Mumbai (`ap-south-1`), then calls `POST /api/mobile/reports/complete`.
  3. **Supabase Free 7-Day Pause Prevention:** `certain.fit/vercel.json` configures a daily Vercel Cron (`0 6 * * *` → `/api/mobile/keepalive`) so the free Supabase Mumbai Postgres instance never auto-pauses during quiet weeks.
  4. **Local Coach CRM Two-Way Sync:** `../certain/cloud_sync.py` adds a **`Sync Cloud App`** button (`POST /cloud/sync`) to `../app.py` (`http://127.0.0.1:5050`) that pulls new client baselines, consultation leads, weekly check-ins, and lab PDFs into local `data/certain.db` + `data/reports/` and pushes coach-confirmed lab reviews, directives, and macro targets back to Supabase.

---

### Gap 3: Coach-Prescribed Calorie & Protein Targets Do Not Push Down Into the Embedded Nutrition WebView
- **Locations:**
  - `../CertainApp/Certain/Views/ClientFoodWebView.swift` (`FoodWebSurface.startURL` & `themeScript`, lines 135–175)
  - `certain.fit/src/client-app/app-host.ts` (`publishNativeTargets`, line 11)
  - `certain.fit/src/client-app/nutrition/use-diary.ts` (`storageKey = "certain:nutrition:v1"`, lines 3–40)
- **Current Problem:**
  - The WebKit bridge is currently **one-way (`Web → Native`)**: editing targets inside the WebView posts `{ action: "targets", calories, protein }` to Swift, updating `@AppStorage("certain-diary-calories")` and `@AppStorage("certain-diary-protein")`.
  - However, when targets change on the **Native** side — e.g., synced from WorkOS `metadata` (`{"calories": "1850", "protein": "160"}`), synced from the CRM, or edited offline in `OfflineNutritionFallbackView` — **they are never pushed into `certain:nutrition:v1` inside `WKWebView` `localStorage`**.
  - Result: **Home** displays `1,850 kcal · 160g protein`, while the **Nutrition** tab still shows `2,100 kcal · 130g protein`!
- **Exact Remediation Steps:**
  1. Pass `calorieTarget: Int`, `proteinTarget: Int`, and `isPaid: Bool` into `ClientFoodWebView` / `FoodWebSurface`.
  2. Append `&calories=\(calorieTarget)&protein=\(proteinTarget)` (or inject a `WKUserScript` / `evaluateJavaScript` event `window.dispatchEvent(new CustomEvent("certain:native-targets", { detail: { calories, protein } }))`) whenever `calorieTarget` or `proteinTarget` changes in Swift.
  3. In `certain.fit/src/client-app/nutrition/use-diary.ts` (and `ClientApp.tsx`), listen for initial query params / `certain:native-targets` and update `diary.targets` in `localStorage` without touching logged daily meals.

---

### Gap 4: Zero Cloud Sync for Workouts, Body Measurements & Nutrition Diary (Coach Blindness + Device-Loss Wipe)
- **Locations:**
  - `../CertainApp/Certain/Services/WorkoutStore.swift` (`certain_workouts_v6_<hash>.json`, lines 170–230, 1870–1895)
  - `certain.fit/src/client-app/nutrition/use-diary.ts` (`localStorage`)
  - `../CertainApp/Certain/Views/CertainClientScreens.swift` (`PaidWeeklyCheckInSheet`, lines 735–795)
- **Current Problem:**
  1. **Coach Blindness:** Even when a `Premium Member` logs every workout, morning weight, and meal, none of those logs sync to the server. The coach cannot review their client's weekly protein hit-rate, 7-day moving-average weight, or lifting volume remotely, and `PaidWeeklyCheckInSheet` relies on manual `ShareLink` copy-pasting instead of posting directly to the CRM's `daily_logs` / `weekly_reviews`.
  2. **Reinstall / Upgrade Data Loss:** Because local files have `isExcludedFromBackup = true` (for unencrypted backup security) and live only in the app sandbox / `WKWebView` `localStorage`, deleting the app or switching iPhones permanently erases all workouts, PRs, custom routines, measurements, and food logs.
- **Exact Remediation Steps:**
  1. Add authenticated sync endpoints (`/api/mobile/sync/workouts`, `/api/mobile/sync/measurements`, `/api/mobile/sync/diary`, and `POST /api/mobile/checkins`) keyed by `workos_user_id` with `updated_at` last-write-wins / idempotent UUID upserts.
  2. Queue offline mutations locally in `WorkoutStore` and flush automatically on workout completion, measurement save, check-in submit, and app foreground.
  3. Update `PaidWeeklyCheckInSheet` so tapping **Submit Check-In** posts directly to `/api/mobile/checkins` (populating `daily_logs` / `weekly_reviews` in the Coach CRM) while keeping `ShareLink` as an optional WhatsApp copy button.

---

## 2. 🟠 P1 — Core Product Logic & UX Gaps Inside `Certain.app`

### Gap 5: Daily Habits Never Reset at Midnight & Workout Streaks Inflate Multiple Times Per Day
- **Locations:**
  - `../CertainApp/Certain/Models/CertainWellnessModels.swift` (`DailyRitual.isCompletedToday: Bool`)
  - `../CertainApp/Certain/Services/WorkoutStore.swift` (`finishActiveWorkout`, ~line 938: `settings.activeStreakDays += 1`)
- **Current Problem:**
  1. `DailyRitual` stores `isCompletedToday: Bool` with **no calendar date key (`YYYY-MM-DD`)**. Once a user checks off a habit on Monday, it stays checked off on Tuesday, Wednesday, and forever until manually unchecked.
  2. `finishActiveWorkout` increments `settings.activeStreakDays += 1` unconditionally on every finished workout — finishing 3 short sessions in a single day adds `+3 days`, and skipping 30 days never resets `activeStreakDays` to `0`.
- **Exact Remediation Steps:**
  1. Add `completedDayKey: String?` (`"YYYY-MM-DD"` in the user's local `Calendar`) and `lastCompletedDayKey: String?` to `DailyRitual`; compute `isCompleted(on date: Date, calendar: Calendar)` dynamically and roll `streakDays` forward only on consecutive calendar days (resetting to `0` if yesterday was missed).
  2. Replace manual `settings.activeStreakDays += 1` with a deterministic function computing consecutive active days (or consecutive weeks hitting `targetWorkoutsPerWeek`) from `workouts` + `dailyRituals` timestamps, refreshed on `scenePhase == .active` and midnight rollover.
  3. Add unit tests in `CertainTests.swift` advancing an injected `currentDate` clock across midnight and across a missed 48-hour gap.

---

### Gap 6: No Apple Health (`HealthKit`) Sync for Live Daily Steps or Smart-Scale Weight
- **Locations:**
  - `../CertainApp/Certain/Views/CertainClientScreens.swift` (`ClientHomeView.targetTiles`, lines 290–316)
  - `../CertainApp/project.yml` (missing `com.apple.developer.healthkit` entitlement & `NSHealthShareUsageDescription`)
- **Current Problem:**
  - The **Home** screen Steps tile only shows the static target (`7,500` or `8,500`), never `actualStepsToday / stepsTarget`, and users with Withings / Garmin / Apple Watch must re-type morning scale weight manually.
- **Exact Remediation Steps:**
  1. Add `com.apple.developer.healthkit: true` to `Certain/Certain.entitlements` and `NSHealthShareUsageDescription` / `NSHealthUpdateUsageDescription` to `project.yml` + `PrivacyInfo.xcprivacy`.
  2. Create `HealthKitSyncService.swift` querying `HKQuantityType(.stepCount)` (`HKStatisticsQuery` `.cumulativeSum` for start-of-day → now) and latest `HKQuantityType(.bodyMass)` sample, plus optionally writing finished `Workout` sessions (`HKWorkout`) to close Apple Watch Move/Exercise rings.
  3. Render `6,420 / 8,500 steps` with a subtle progress bar on Home (gracefully falling back to target-only if the user declines HealthKit permission).

---

### Gap 7: Coach Weekly Programme Uses Manual `.json` Import & Exposes Coach Edit Controls in Client WebView
- **Locations:**
  - `certain.fit/src/client-app/nutrition/ProgrammePlan.tsx` (lines 25–145)
- **Current Problem:**
  - When `Programme` loads `/app/programme?native=1`, if no `.json` file was manually imported, `showExamples` defaults to `true` (showing example Push/Pull/Legs days) and allows the client themselves to open `SessionEditor` and edit `"Coach directive"` inside the WebView.
- **Exact Remediation Steps:**
  1. Pass `&mode=client&tier=\(workOSAuth.accountTier.rawValue)` to `/app/programme` from `ClientFoodWebView`.
  2. When `mode=client`, hide coach-authoring controls (`SessionEditor` / manual `.json` export) and auto-hydrate the week's workouts, meals, and daily directives directly from `/api/mobile/onboarding` (`customer_plans`).

---

### Gap 8: Everyday Workout & Body-Tracker UX Polish Gaps
- **8a. No "Edit Routine" Flow:**
  - **Location:** `../CertainApp/Certain/Views/StartWorkoutTabView.swift` (`RoutineCardView`, lines 425–445).
  - **Fix:** Add an **Edit Routine** action to `RoutineCardView`'s `⋯` menu opening `NewRoutineSheetView` in edit mode (updating routine title, folder, notes, exercise order, and target set counts).
- **8b. No Search Bar in Exercise Library / Picker:**
  - **Location:** `../CertainApp/Certain/Views/ExercisesTabView.swift` (`BodyPartGrid` & `ExerciseList`, lines 28–105).
  - **Fix:** Add `.searchable(text: $searchQuery, prompt: "Search 104 exercises")` across `ExercisesTabView` and the active-workout **Add / Replace Exercise** picker so lifters can type `"RDL"` or `"Lateral"` directly without drilling into body-part folders.
- **8c. Cannot Delete or Edit Mistyped Body Measurement Entries:**
  - **Location:** `../CertainApp/Certain/Views/MeasureTabView.swift` (`History` section, lines 75–90) & `WorkoutStore.swift`.
  - **Fix:** Add `deleteMeasurement(_ id: UUID)` on `WorkoutStore` and `.onDelete` swipe-to-delete on measurement history rows so a typo (e.g. `1780 lbs` instead of `178.0 lbs`) doesn't permanently flatten the Swift Charts scale.
- **8d. History Tab Routine-Cap Bypass & Background Mismatch:**
  - **Location:** `../CertainApp/Certain/Views/HistoryTabView.swift` (lines 44 & 58).
  - **Fix:** Pass `isPaid: workOSAuth.isPaid` to `store.saveWorkoutAsRoutine(workout, isPaid: workOSAuth.isPaid)` (showing the 3-routine limit alert when false) and replace `Color(.systemGroupedBackground)` on line 58 with `CertainScreenBackground()` + `.certainPanel(...)` cards so History matches the rest of the app's dark landscape aesthetic.

---

## 3. 🟡 P2 — Pre-Public App Store Launch & Retention Readiness

### Gap 9: Cut Over WorkOS from Staging to Production + Configure Vercel Secrets
- **Locations:** `../CertainApp/project.yml` (`WORKOS_CLIENT_ID`, line 31), WorkOS Dashboard, and Vercel Project Settings (`certain.fit`).
- **Checklist Before Public v1.0 App Store Release:**
  1. In WorkOS Dashboard, switch top-left environment from **Staging → Production**.
  2. Set Branding Display Name to **`Certain Health`** (`#FF6A12` accent, `#0A0A0A` dark canvas).
  3. Add Redirect URI **`https://www.certain.fit/auth/callback`** (set as Default).
  4. Configure **JWT Template** in Production:
     ```json
     {
       "metadata": {{ user.metadata }},
       "urn:certain:tier": {{ user.metadata.tier || 'free' }}
     }
     ```
  5. Connect your production **Apple Services ID** (under Team `G68HGYM4MD`) and **Google OAuth Client ID/Secret** in WorkOS Production Authentication so users see *"Sign in to Certain Health"* instead of staging credentials.
  6. Add `WORKOS_API_KEY` (`sk_live_...`, Sensitive) and `WORKOS_CLIENT_ID` (`client_01...`) in **Vercel → `certain.fit` → Settings → Environment Variables** and redeploy so `/api/account/delete` permanently deletes cloud WorkOS users too.
  7. Replace `WORKOS_CLIENT_ID` in `../CertainApp/project.yml`, bump `CURRENT_PROJECT_VERSION`, run `xcodegen generate`, and archive/upload to App Store Connect.

### Gap 10: Remote Push Notifications (`APNs`) for Coach Plan Updates & Evening Nudges
- **What's Missing:** Only local rest-timer notifications (`WorkoutRestNotificationManager`) exist today.
- **Fix:** Enable Push Notifications capability under `G68HGYM4MD`, register `deviceToken` against the user's CRM record, and send silent/alert APNs pushes when a coach confirms bloodwork, updates a Weekly Directive, or sends a Sunday check-in reminder.

### Gap 11: 2-Tap "Quick Add Calories & Protein" + Indian Household Portion Shortcuts in Nutrition
- **Location:** `certain.fit/src/client-app/Nutrition.tsx` & `FoodPicker.tsx`.
- **Fix:** Add a **Quick Add Macros** sheet (`Meal Slot + Calories + Protein + Optional Label`, e.g. *"Wedding dinner estimate — 850 kcal, 45g protein"*) alongside full food search/barcode scanning so dining out, travel, and home-cooked Indian meals never break logging streaks.

---

## 4. Verification Commands Reference (For Humans & AI Agents)

- **Regenerate Xcode Project after `project.yml` or file additions/deletions:**
  ```bash
  cd /Users/mayankvarma/Downloads/certain-crm/CertainApp && xcodegen generate --spec project.yml
  ```
- **Run all iOS Unit Tests (`71` tests across `CertainTests`, `AdaptiveThemeTests`, `TrainingProgrammeTests`):**
  ```bash
  cd /Users/mayankvarma/Downloads/certain-crm/CertainApp && \
    xcodebuild test -project Certain.xcodeproj -scheme Certain \
    -destination 'id=DDDBA0BD-F454-44C1-B5BE-C6A498D8F71D' -only-testing:CertainTests
  ```
- **Run Python Coach CRM + Mobile API Tests (`51` tests):**
  ```bash
  cd /Users/mayankvarma/Downloads/certain-crm && python3 -m unittest discover -s . -p "test_*.py"
  ```
- **Archive & Upload a New TestFlight Build (bump `CURRENT_PROJECT_VERSION` in `project.yml` first):**
  ```bash
  cd /Users/mayankvarma/Downloads/certain-crm/CertainApp && \
    xcodegen generate --spec project.yml && \
    xcodebuild archive -project Certain.xcodeproj -scheme Certain -configuration Release \
      -destination 'generic/platform=iOS' \
      -archivePath "$HOME/Library/Developer/Xcode/Archives/$(date +%Y-%m-%d)/Certain.xcarchive" \
      -allowProvisioningUpdates
  ```
