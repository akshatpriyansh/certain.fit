---
name: deploy-certain-platform
description: >-
  Complete deployment, database migration, configuration, and product/UX runbook
  for the Certain Health platform across Supabase Mumbai, Vercel (certain.fit),
  the Python Coach CRM, and the native SwiftUI iOS app (CertainApp / TestFlight).
  Use whenever deploying web/API changes, running Supabase or CRM SQLite schema
  migrations, pushing a new iOS build to TestFlight, debugging auth/sync/WebView
  bridges, or applying founder product/design conventions.
---

# Deploy & Operate the Certain Health Platform

Certain Health spans **four tightly coupled components** on this machine. Never
assume configuration is missing without checking the exact local credential and
CLI locations documented below—everything required to test, back up, migrate,
and deploy all four components is already configured on the host Mac.

**Security invariant:** Never print, log, echo, or commit secret values
(`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_PASSWORD`, `WORKOS_API_KEY`, `.p8`
keys, or JWT tokens) into source files, commits, or chat output. Reference them
strictly via environment files and CLI profiles.

---

## 1. Platform Topology & Local Credential Locations

| Layer | Local Path | Remote / Production Target | Auth & Config Location on Host Mac |
|---|---|---|---|
| **1. Python Coach CRM** | `/Users/mayankvarma/Downloads/certain-crm` (`app.py`, `certain/`) | Local coach server on `http://127.0.0.1:5050` + SQLite `data/certain.db` | `/Users/mayankvarma/Downloads/certain-crm/.env` (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_PASSWORD`) |
| **2. Supabase Cloud DB & Storage** | `/Users/mayankvarma/Downloads/certain-crm/certain.fit/supabase/schema.sql` | Org `ypzxopuldppujypdtqup` · Project Ref **`xviqcnmvxxddnibnajko`** (`certain-health`, Mumbai `ap-south-1`, Free Tier) | `/opt/homebrew/bin/supabase` CLI (already logged in) + `/Users/mayankvarma/Downloads/certain-crm/.env` |
| **3. Web App & Serverless API** | `/Users/mayankvarma/Downloads/certain-crm/certain.fit` (`src/`, `api/`, `lib/`) | GitHub `akshatpriyansh/certain.fit` (`main`) → Vercel `certain-health/certain-fit` → **`https://www.certain.fit`** | `/opt/homebrew/bin/vercel` CLI + `git` (`origin/main`) |
| **4. Native iOS App (`CertainApp`)** | `/Users/mayankvarma/Downloads/certain-crm/CertainApp` (`project.yml`, `Certain/`) | Bundle ID `fit.certain.app` · Team `G68HGYM4MD` · App ID **`6844080567`** · TestFlight (`Founders` + `Early Access`) | `~/.appstoreconnect/asc-env.sh` + `./scripts/upload-testflight.sh` |

### Key Public Identifiers (Non-Secret)
- **WorkOS Client ID:** `client_01M95JJE2WP29YP24QYQNJEPY2` (configured in `project.yml` and Vercel `Production / Preview / Development`).
- **Supabase Project Ref:** `xviqcnmvxxddnibnajko` (`https://xviqcnmvxxddnibnajko.supabase.co`).
- **Private Storage Buckets:** `blood-reports` (25 MB limit, PDF/PNG/JPEG), `checkin-photos` (2 MB limit, JPEG/PNG), and `coaching-voice` (1 MiB, audio/mp4, up to two minutes).
- **TestFlight Internal Group (`Founders`):** `411d2315-4e51-422c-9db4-484179336304` (`hasAccessToAllBuilds = true`).
- **TestFlight External Group (`Early Access`):** `44df1ad4-396c-4265-8286-8cc64ab642d5` (public link `https://testflight.apple.com/join/AgQ79ShH`). Active testers install from **`Early Access`**, so every release must be attached to `Early Access`.

---

## 2. Supabase Mumbai Backup & Schema Migration Workflow

Note: Certain Health uses a single Free-Tier Supabase Mumbai project (`xviqcnmvxxddnibnajko`); there is no separate paid staging project. Before running any DDL/schema change on `xviqcnmvxxddnibnajko`, **always capture a recoverable local table + storage bucket backup first**.

### Step 2.1 — Capture Full Table + Private Bucket Backup
Run the bundled zero-secret backup script from `/Users/mayankvarma/Downloads/certain-crm`:

```bash
cd /Users/mayankvarma/Downloads/certain-crm
python3 skills/deploy-certain-platform/scripts/backup_supabase_cloud.py
```

This exports every `public.*` table (`app_clients`, `app_blood_reports`,
`app_weekly_checkins`, `checkins`, `app_client_telemetry`, `app_events`, `editorial_events`,
`app_consultation_leads`, `app_coaching`, `app_coaching_days`, `app_habits`,
`app_habit_days` when present) as JSON and downloads every binary
object from `blood-reports`, `checkin-photos` and `coaching-voice` into a `0700`-protected folder
under `/Users/mayankvarma/Downloads/certain-crm/backups/supabase-cloud-<timestamp>/`
with byte-size verification in `manifest.json`. An absent voice bucket is expected
only before the first migration. Stop if any linked recording is missing or fails its hash check.
Compare the manifest with the live public table inventory and row counts, and with
the object count and total bytes in each private bucket. Keep the detailed manifest
local. Restore into isolation before migration. For coaching upgrades use the section
beginning exactly `-- 10. Coaching upgrade.` through its `COMMIT;`. Habit history
is a **separate** transaction; do not replay older sections on the live project.

### Step 2.2 — Execute Remote SQL DDL Non-Interactively
1. Keep `/Users/mayankvarma/Downloads/certain-crm/certain.fit/supabase/schema.sql` updated as the canonical schema file, and ensure **`ALTER TABLE public.<table> ENABLE ROW LEVEL SECURITY;`** is enabled on every new table (all client access goes through Vercel API routes verifying WorkOS RS256 JWTs and querying PostgREST with `service_role`).
2. Append `NOTIFY pgrst, 'reload schema';` to the migration SQL file so PostgREST refreshes its schema cache immediately.
3. Run via Supabase CLI (**do NOT** call `security find-generic-password -s "Supabase CLI"` directly, which can block on a macOS GUI prompt; `supabase db query` uses its authorized keyring non-interactively):

```bash
supabase db query --remote=xviqcnmvxxddnibnajko --yes -f /tmp/migration.sql
sleep 3
```

4. Wait ~3 seconds after `NOTIFY pgrst` before probing newly created tables or views via `/rest/v1/...` so PostgREST's schema cache reload finishes.

---

## 3. Web & Serverless API Deployment (`certain.fit` → Vercel + GitHub)

**Local-first mobile sync:** Follow the first checklist in
`certain.fit/docs/software-gaps-audit.md` and the isolated checks in
`CertainApp/AGENTS.md`. Release the API before iOS. Preserve complete POSTs
for earlier builds and negotiate partial telemetry PATCHes with `partial_updates`.
Keep stable photo paths and removal receipts available to offline devices.
This change uses the existing section 11 database and private buckets.

**Private foods and recipes:** Follow the [section 13 checklist](../../../docs/member-api.md#food-library-rollout).
After backup and isolated restore, install only that transaction, then the
hosted API and diary, then native. Require `app_food_library` and its revision
sequence in post-migration backups. No public catalogue publication is involved.

**Local meal logger:** Requires the private library above, not another migration.
Publish the hosted client and matching recipe schema before the native build.
Keep `certainMealInput` attached across WebKit prewarm and parking. Run
`ClientTabsTests/testMealLoggerEditsAndSavesAReusableRecipe` with the local
CRM fixture and local `dist` app shell. Confirm **Log meal** stays above the
tab bar. The first tap in the raised card must show every ingredient even
with a blocked catalogue. The second tap must jump to a missing field or
open **Meal details**. Tap Close on a touch screen: it must not dismiss
the card behind the dialog. Confirm **Apply** works with the keyboard up,
and **Save** creates one entry. Check reopening Recipes with the same account,
the separate Home meal swap, and typed entry without Apple Intelligence.
For the signed archive verify both speech and microphone usage descriptions.
On a compatible phone check **Dictate → Done**, cancel, permission denial and
backgrounding; no audio or free-text transcript goes to the sync endpoint.

**Remote food lookup:** Follow the [section 14 rollout and rollback guide](../../../docs/meal-resolution.md#rollout-and-rollback).
This is a separate migration from the private library. Verify the backup
and isolated restore, install only section 14, seed and project the approved
catalogue, and deploy the authenticated API before shipping the new
`certainFoodResolution` bridge. Test database-only resolution first with
`FOOD_LOOKUP_PROVIDER=off`. Enabling paid work is a separate release step.
Install [section 15 for packages](../../../docs/meal-resolution.md#counted-packages-and-complete-labels)
and [section 16 for generic estimates](../../../docs/meal-resolution.md#shared-generic-estimates)
independently after section 14. Verify backups include each installed cache
and all job columns. Do not replay queued work on restore. For new product
labels follow the [required web search checks](../../../docs/meal-resolution.md#required-web-search-for-a-new-label);
no new label search without approved hosts and a sufficient reservation.
Retailer lookup requires the section 15 `photo_reserved` column and revised
worker RPC, two available member call slots, `FOOD_LOOKUP_RETAILER_DOMAINS`
and at least `60000` micro-USD reserved per label. Check a wrong but plausible
photo read is rejected before allowing any cross-member reuse.

**Five-credit Luna planner:** Follow [section 17](../../../docs/meal-resolution.md#five-ai-meal-credits).
A populated catalogue does not imply the package and generic caches exist.
Check each table, job column, trigger and RPC separately. Back up and restore
before each missing transaction. The backup must cover `app_meal_sessions`
and `app_meal_turns` as a pair after section 17. Use
`FOOD_LOOKUP_MEAL_MODEL=gpt-6-luna` when the discovery worker needs a
different `FOOD_LOOKUP_MODEL`; keep its budgets. Deploy the compatible API
and disclosure before enabling `FOOD_LOOKUP_MEAL_PLANNER=1`. Check the
write-only provider settings during the production build, never by copying
secrets into a local file. Release the native capability last.

**Hosted Luna diagnostics:** Follow the [section 19 installation and inspection steps](../../../docs/meal-resolution.md#hosted-luna-diagnostics).
The section 17 credit ledger cannot reconstruct a provider reply. Run the
separate `supabase/luna-diagnostics.sql` only after backup and isolated
restore. Verify the private schema, service-only writer, account cascade
and scheduled expiry before configuring the production public key. Never
upload the local private key or export ephemeral log rows into backups.
Use the local reader, not a second paid request, to investigate a failure.
On rollback disable the public-key setting and redeploy; leave expiry active.

For an optimized archive, verify the app and widget signatures and check
Vision linkage with `xcrun otool -L` and `xcrun nm -u` on the app executable.
Require `VNRecognizeTextRequest` and `VNImageRequestHandler`. Match UUIDs
with `xcrun dwarfdump --uuid` on the executable and its `.app.dSYM`, then
confirm `NutritionLabelReader.swift` in `xcrun dwarfdump --debug-line`
on that dSYM. The release optimizer can strip the Swift type name and the
short `scanLabel` literal even when the OCR code is compiled.

**Habit consistency:** Follow the habit checklist in `certain.fit/docs/software-gaps-audit.md`.
Both habit tables may be absent only before the first section 11 migration. Stop on
partial coverage. Restore `app_habits` after `app_clients`, then `app_habit_days`
ordered by `(habit_id, day, kind)`. Preserve IDs, stamps and revisions, including
removals, `undone` and `clear`. Advance both sequences past the restored maxima.
Deploy section 11 first, then `/api/mobile/sync/habits`, then the native beta.
This requires neither a new CRM SQLite version nor an additional public bucket.

**Home meal sheets / build 42:** Ship the hosted diary before the native beta.
Follow the meal-sheet checks at the top of `certain.fit/docs/software-gaps-audit.md`.
There is no new database or CRM migration from build 41.

**Home / voice notes / build 41 prerequisite:** Follow the release checklist in
`certain.fit/docs/software-gaps-audit.md` before deploying the app or coaching
handler. Apply the complete section 10 transaction in `supabase/schema.sql` after
backup. Verify the `app_coaching_days` relationship, `record_coaching_day` RPC
and expanded inbox view. Verify the private `coaching-voice` bucket and `voice_duration_ms`
before deploying the API and account-deletion handler. Keep `coaching_version = 1` for older apps; new actions
use the GET coaching feed's capabilities. Deploy API and diary before restarting
the CRM and distributing iOS. This checklist is not a record of deployment.

### Step 3.1 — Run All Web & API Tests
```bash
cd /Users/mayankvarma/Downloads/certain-crm/certain.fit
npm run build
npm run test:seo
npm run test:estimator
npm run test:nutrition
node --test scripts/test-coaching.mjs
```

### Step 3.2 — Critical Vercel & WorkOS Rules
1. **NEVER `vercel promote` a Preview deployment:** In Vercel (`certain-health/certain-fit`), `SUPABASE_SERVICE_ROLE_KEY` is scoped **exclusively to `Production`** (not `Preview` or `Development`). Promoting a UI-only preview leaves database access disabled. Always run a **fresh production deployment**:
   ```bash
   cd /Users/mayankvarma/Downloads/certain-crm/certain.fit
   vercel --prod --yes
   ```
2. **Always commit & push to GitHub `origin/main`:** Vercel is linked to `akshatpriyansh/certain.fit` (`main`). If you deploy via `vercel --prod --yes` without pushing to `main`, the next GitHub push will overwrite your live API/UI changes! Always stage clean source files (never `.env*`, `.vercel`, or `supabase/.temp`) and push `origin main`.
3. **`WORKOS_API_KEY` is optional:** Mobile and web API authentication (`api/mobile/index.js`, `api/account/profile.js`, `api/account/delete.js`) verifies WorkOS RS256 JWTs directly against WorkOS's public JWKS endpoint (`https://api.workos.com/sso/jwks/{WORKOS_CLIENT_ID}`). Never block `/api/account/delete` with HTTP `503` when `WORKOS_API_KEY` is unset: always delete 100% of the member's Supabase rows and private storage files (`blood-reports`, `checkin-photos`, `coaching-voice`) first, and if `WORKOS_API_KEY` is absent return `{ deleted: true, cloudDeleted: false }`.
4. **Concurrent workspace edits:** Run `git status --short --branch` and verify
   `git ls-remote origin refs/heads/main` before release. If other work is present,
   commit only the reviewed paths and build/deploy a clean export of the exact pushed
   revision linked to `certain-health/certain-fit`. Do not upload the dirty working
   directory. Recheck the remote head before assigning the production domain.

---

## 4. Python Coach CRM Migration & Server Restart (`127.0.0.1:5050`)

1. Back up `/Users/mayankvarma/Downloads/certain-crm/data/certain.db` into `backups/` before bumping `SCHEMA_VERSION` / `MIGRATIONS` in `certain/db.py`.
2. Run CRM migrations and the full Python test suite:
   ```bash
   cd /Users/mayankvarma/Downloads/certain-crm
   python3 -c "from certain import db; c = db.connect(); db.init_db(c); c.close()"
   python3 -m unittest test_app.py test_diet_plan.py test_coach_ui.py test_mobile_api.py test_transcripts.py
   ```
3. **Restart the live local CRM server (`127.0.0.1:5050`):** `app.py` does not hot-reload Python modules. Whenever `app.py` or `certain/*.py` changes, stop any existing listener on port `5050` (`lsof -iTCP:5050 -sTCP:LISTEN -P -n` → `kill <PID>`) and start a fresh detached server with `.env` loaded so cloud sync works:
   ```bash
   cd /Users/mayankvarma/Downloads/certain-crm
   set -a && source .env && set +a
   python3 app.py --no-browser >/tmp/certain-crm.log 2>&1 &
   ```

---

## 5. Native iOS App (`CertainApp`) & Wireless TestFlight Deployment

### Step 5.1 — Project Generation & Fast Simulator Testing
- **XcodeGen owns `Certain.xcodeproj`:** Never hand-edit `project.pbxproj`. Increment `CURRENT_PROJECT_VERSION` in `/Users/mayankvarma/Downloads/certain-crm/CertainApp/project.yml` and run `xcodegen generate`.
- **Use an already-booted iOS Simulator (`xcrun simctl list devices booted`)** so `CertainTests` finishes in ~4 seconds instead of cold-booting a new simulator:
  ```bash
  cd /Users/mayankvarma/Downloads/certain-crm/CertainApp
  xcodegen generate --quiet
  BOOTED_SIM=$(xcrun simctl list devices booted | grep -E "\([0-9A-F-]+\)" | head -n1 | sed -E 's/.*\(([0-9A-F-]+)\).*/\1/')
  xcodebuild test -project Certain.xcodeproj -scheme Certain -destination "platform=iOS Simulator,id=$BOOTED_SIM" -only-testing:CertainTests
  ```

### Step 5.2 — Wireless Upload & TestFlight Distribution
```bash
cd /Users/mayankvarma/Downloads/certain-crm/CertainApp
CERTAIN_KEEP_BETA_BUILDS=1 ./scripts/upload-testflight.sh
# Inspect live Internal & External TestFlight build states at any time:
./scripts/upload-testflight.sh --status
```

### Hard-Won App Store Connect & TestFlight Rules
1. **Never delete the N-1 or N-2 build from `Early Access`:** A removed build can leave testers without an update while Apple's CDN propagates. Set `CERTAIN_KEEP_BETA_BUILDS=1` to keep all existing assignments. Omit it only when deliberately pruning to the latest three builds. Confirm membership with `--status` after distribution.
2. **`/v1/buildUploads` vs. `/v1/builds` during Apple processing:** Immediately after `xcodebuild -exportArchive` uploads `Certain.ipa`, the build will **not** appear in `GET /v1/builds` until Apple's binary scanner (`PurpleSource`) finishes (`2–25 minutes` depending on US peak queue load). Query `GET /v1/apps/6844080567/buildUploads?limit=3` to confirm `state: "PROCESSING"` with `errors: []` rather than assuming the upload failed.
3. **App Store Connect write-shard `404` lag (~45–90s after `VALID`):** Right after `GET /v1/builds` flips `processingState == "VALID"`, `POST /v1/betaGroups/{ext_group_id}/relationships/builds` frequently returns `404 ("There is no resource of type 'builds' with id ...")` for up to 90 seconds while Apple's write shard indexes the build. Always retry `404` in a loop (`sleep 8` × 30).
4. **Always sort `/v1/builds` with `sort=-uploadedDate`:** Earlier `0.x` pre-release versions reused low build numbers (`1..36`), so filtering by `version` without `sort=-uploadedDate` can match an old build.

---

## 6. Product, Design & Architecture Rules (Founder Preferences)

1. **Interactive HTML Mockups First for UI Redesigns:** Before rewriting major UI screens, build interactive HTML iPhone mockups in session storage and open them in the browser (`open <path>.html`) so the founder can review layout, Free vs. Premium states, and theme behavior before implementation—unless explicitly instructed to implement right away.
2. **Visual Identity & Bespoke 3-Color Luxury Theme Triads:**
   - Certain is as much a luxury visual experience as a strength & nutrition tracker (`Newsreader-SemiBold` display serif for editorial headings + clean sans/tabular numerals).
   - Every one of the **8 themes** (`Ember`, `Glacier`, `Orchid`, `Grove`, `Crimson`, `Gold`, `Cobalt`, `Rose`) defines a curated 3-color triad in `CertainWellnessModels.swift`:
     - `theme.accent` (`highlight`) — Primary CTAs, Calorie Ring, Protein.
     - `theme.companion` (`companionSwatch`) — Weight curve, Steps bar, Carbs, secondary badges.
     - `theme.spark` (`sparkSwatch`) — Plotted check-in dots on curves, delta pills, completed ticks, Fat, unread badges.
   - Exported to Web Nutrition as `--certain-ios-accent`, `--certain-ios-companion`, and `--certain-ios-spark`. Never hardcode static green/coral/orange or stock UIKit grey (`secondarySystemGroupedBackground`) on themed screens.
3. **Home & Check-In UX Rules:**
   - Editorial Home header: `EEE, d MMM` uppercase date (`• PREMIUM` inline for paid; **no `FREE MEMBER` badge** for free), `10pt` whitespace above `<FirstName> ↗` in `Newsreader-SemiBold`, top-right `🔔` CRM Updates bell + `⚙` Settings.
   - **Pattern 2 Disappearing Check-In Banner:** Single unified prompt below header when daily weight or weekly check-in is pending; collapses completely (`0pt`) once completed.
   - **Centered Floating Modals** (not bottom sheets) on Home for `Start a Workout` (`Start quick workout` button above `YOUR TEMPLATES`) and `🔔 Updates`.
   - **Daily essentials:** the weekly review replaces a completed daily check-in when due, using the same tile and a different illustration from the selected theme. Show check-in, then daily habits and a compact next plan item. Keep the compact Progress bars fixed above the Home navigation, with a draggable detail sheet and weight chart. For the Home Done button, follow the [diary release checklist](../../../docs/member-api.md#logging-from-home-or-the-diary).
   - **Coach:** the heart-in-bubble button beside Settings opens Certain Coaching for eligible members. Show the preset reasons directly for help, changes and wins. One tap selects a reason; only explicit Send queues the update. Keep voice and text optional. Name the coach on replies, not outgoing updates. Never put audio in telemetry or private journal entries.
   - **Home meals:** open the selected day, meal ID and plan version in a dedicated sheet. Share the active account’s `WKWebsiteDataStore`, not the Nutrition tab’s `WKWebView`. Keep the parked diary’s coach plan in sync or a storage event can overwrite the logged meal IDs while preserving the calories. Programme links still open Nutrition.
   - **Coach Note** lives at the top of the **Premium `Coaching` Tab** (not on Home).
   - **Optimistic `<1ms` Local Check-In + Sound:** Daily weight check-in commits locally immediately (`saveDailyWeightCheckInOptimistically`), plays `CertainSoundEngine.shared.play(.checkInComplete)` + CoreHaptics tick, shows the animated **`Checked in!`** jewel tick, and syncs to Supabase in the background.
4. **Workouts & Nutrition UX Rules:**
   - **Workouts Tab:** Full-row `Quick Start` button at the top, followed by `Routines | History | Exercises` segmented switcher and section content below.
   - **Nutrition Tab:** Merged single diary (`Diary | Shopping | Nutrients`, no separate `Meal Plan | Calorie Tracker` split); only prescribed meal slots render in coach mode; tapping a meal opens `CoachMealModal` (`Link above` → `Ingredients | Recipe` tabs → `Ate as planned` / `Had something else`); `Shopping` tab shows `[Checkbox] · Ingredient Name · Weight in grams` (no `%` bars).
   - **WebKit Bridge Invariant (`FoodWebWarmPool` + `app-host.ts`):** `FoodWebWarmPool` prewarms `/app/nutrition?native=1` on `MainTabView.onAppear` and **must** keep `certainDiary` `WKScriptMessageHandler` registered during prewarm and while parked across tab switches; `app-host.ts` must resolve `window.webkit?.messageHandlers?.certainDiary` dynamically via `getBridge()` on every call (never cache at module load time).
5. **Units, Founder QA & Event Pipeline (`public.app_events`):**
   - Default weight unit is **`kg`**. Always store explicit `weightUnit` on `BodyMeasurementEntry` and compute 7-day True Weight over **7 calendar days** (not array index slices).
   - Keep **Founder QA Controls** (`Live DB | Free | Premium` switcher + `Replay First-Time Setup` in `ProfileTabView.swift` / `WorkOSAuthService.swift`) available in Release/TestFlight builds gated by `akshatpriyansh1769@gmail.com`—do **not** strip them with `#if DEBUG`.
   - Record state-changing user actions to `public.app_events` via `CertainEventTracker.swift` (offline-safe batched queue) and server-side `recordServerAuditEvent` in `api/mobile/index.js`.
