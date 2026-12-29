# Meal logging: validation, food discovery and sync

**Implementation and rollout guide, not a deployment record.** The phone owns the draft.
Supabase owns reusable food records. A lookup can discover a food without
recording that somebody ate it. **Save** in Meal details is the only action that logs
the meal; **Save to Recipes** remains optional.

**Current AI path: [direct Luna nutrition](#five-ai-meal-credits).** Apple
classifies intent, not ingredients. After the member chooses **Figure out Calories**,
one structured answer goes directly to review. The catalogue, original
wording checks, options and separate food research described below belong
to manual entry or older clients. They are not gates for this AI path.

See the proposed [intelligent food clarification plan](food-clarifications.md)
for the 25 → 100 → 500 family seed, top-three choices and consented
question discovery. It is separate from the nutrition resolver below.

## Market packs in meal review

The current diary sends `includePacks: true` alongside `includeImageUrl` and
`fullNutrition` on the same Luna read or correction. Older clients omit the
capability and get the previous response. Do not start a second nutrition,
barcode or image search. Apple screens intent first; the [Luna prompt and
schema](../lib/meal-planner.js) ask for the exact Indian product, nutrition
per 100 g or 100 ml, a public image, up to five `packOptions` and `packCount`.

1. A **size is not consumption**. For bare `diet coke` expect nutrition,
   `amount: null`, and choices such as a **300 ml can**, **330 ml can** or
   **200 ml glass bottle**. Do not log a can automatically or treat the
   label's 200 ml serving as a pack. A specified `250 ml` stays 250 ml.
   `2 cans of Diet Coke 300 ml each` should use 600 ml, not 300 or 1,200.
2. Keep only valid, unique `{format,size,unit}` choices in the same basis
   as the product. Wrong-unit or implausible options must not veto the
   nutrition. Without a reliable size keep measured entry available. These
   are suggestions, not printed evidence. Label entry and barcode scans
   use actual named units, net amount and serving size when available.
3. Select a size, then use minus/plus for count. Changing size within a
   format keeps the count. Switching format starts at one. Manual entry
   clears the selected pack. Weighed drinks require `gramsPer100ml`:
   convert grams to ml once and display the estimate. If it is unavailable
   do not assume 1 g = 1 ml. Keep the per-100 nutrient values unchanged.
4. Verify the final preview is unchanged after Save. Check `market` on
   the saved ingredient, the scaled quantity on recipe reuse, and the
   displayed total on reopen. The saved `amount` is already the entire
   portion. The [shared market rules](../lib/market-packs.js) check that
   the selected pack or conversion agrees with it. Do not add AI estimates
   to `food.pack.servings`, which is reserved for label facts.
5. Run `npm run test:nutrition`, `node --test scripts/test-coaching.mjs` and
   `node scripts/benchmark-meal-planner.mjs --apple` (scripted provider).
   On an isolated iPhone with `CERTAIN_PLANNER_FIXTURE=1` run
   `ClientTabsTests/testLunaPackChoicesSaveTwoCansWithoutAnotherCredit`.
   Check two cans, one saved entry, and four of five credits left.

## Product thumbnails

Meal review starts with the existing ingredient icon. The [thumbnail resolver](../src/client-app/nutrition/product-thumbnail.ts)
uses only display metadata, never another Luna turn, a paid lookup, a
member ID, a portion, or the submitted text. Keep image URLs out of plaintext
credit receipts, follow-up context, nutrient profiles, telemetry and events.

1. **Figure out Calories:** After the Apple intent check, one structured response must
   supply `imageUrl` as a non-null HTTPS image link on **every** item, including
   corrections. Use an existing public front-pack asset for that exact variant,
   not a product page. For generic foods, calorie-only rows and unknown packs,
   Luna returns `https://www.certain.fit/foods/meal-default.png` explicitly.
   The prompt may supply verified references, but only Luna selects a product.
   Do not do a second lookup, substitute a different pack or start paid search.
2. For `includeImageUrl: true`, `imageUrls` follows ingredient order, separate
   from `nutrition`. The direct link is available as **Photo** before Save.
   Opening it must not edit a portion, dismiss Review or record the meal.
   Default, rejected, broken and sub-32-pixel images use the food icon, not
   a misleading product link. Older pages that omit the capability keep their
   original response shape. On **Save** keep an approved link on that Luna
   ingredient snapshot, not the food. **Save to Recipes** also syncs the link
   with that private recipe. Never backfill old meals with a new model call.
   Check the diary row, details, Home swap, reload and recipe reuse. A portion
   edit preserves the link; replacing the food removes it. Test a calorie-only
   item before a branded food to catch index shifts. In [diagnostics](#hosted-luna-diagnostics),
   `accepted` means the URL passed the API check, not that the image loaded.
   Switching to another pack may change its photo **only** within the
   reviewed variants of the image Luna selected. Never translate a missing
   photo into a name match. Keep Diet Coke, Zero Sugar and Original separate.
3. **Non-Luna products:** Prefer a valid barcode. A fresh scan reuses the front photo metadata
   from its label request. Only accept small Open Food Facts front images
   whose product path matches the GTIN. Never substitute a name match for
   a missing barcode picture.
4. For named non-AI packages, use reviewed manufacturer links or retrieve a supported
   public brand's Indian listings from `search.openfoodfacts.org`. Match the
   brand and full product name locally. Ignore invalid barcode checksums
   before counting matches. Require one distinct valid barcode on a complete
   page, even if only one of two valid packs has a photo. Keep spelling
   corrections in Luna, not image search.
   Verify new manufacturer links on the exact product page; never trust a
   model-generated URL. Preserve variants such as whole wheat and tricolor.
5. In-flight catalogue requests and public records are shared in memory. A match is
   cached for 24 hours, empty results for one hour and a temporary failure
   for five minutes. The browser caches image bytes with the source's HTTP
   policy. Test the icon with slow, blocked and broken images. Replacing a
   food while a request is pending must not attach the old picture. Save
   must work even if there is no image. The portion and **Approximate**
   label must not change when a photo arrives.

**Photo maintenance (explicit network check).** Run
`node scripts/check-pack-images.mjs` from `certain.fit/` with Chrome
installed. This checks every URL in the [reviewed references](../lib/food-label-search.js)
without credentials, redirects, member data or AI calls. A successful decode
does not prove identity. Inspect the front shot against the exact variant on
the manufacturer's page or retailer gallery; the first image may be an ad.
For example, compare [Coca-Cola India's Diet Coke can](https://www.coca-cola.com/in/en/brands/coca-cola/products-diet-coke)
with the [can sizes](https://www.bigbasket.com/pd/40371247/coca-cola-diet-coke-330-ml-can/)
and [glass-bottle pack](https://blinkit.com/prn/coca-cola-diet-coke-soft-drink/prid/758021).
If a link expires, replace it only after checking the actual new photo or
remove the reference. Keep manufacturer approvals scoped to reviewed files.

## Interactive mockups

Open [the meal logging prototype](mockups/meal-resolution.html) locally
with the repository assets in place. Select any phone to interact with it.
The four storyboards cover [meal entry and clarification](mockups/meal-resolution.png),
[branded food lookup](mockups/meal-resolution-lookup.png),
[alternative paths and labels](mockups/meal-resolution-options.png) and
[saving and reuse](mockups/meal-resolution-reuse.png). A separate
[missing-weight walkthrough](mockups/meal-resolution-errors.png) shows the
same card before and after a retry, then the completed Meal details dialog.

Start at **Nutrition → Log meal**. The first tap in the raised card collects
ingredients and scrolls to them. Answer just the rice question and tap the
sticky **Log meal** again: the first incomplete row receives focus and the
lookup counters stay at zero. Fill in the missing amounts and tap **Log meal**
to open the separate **Meal details** dialog. Closing it returns to the card.

In the desktop preview's **Sample description** menu try **Licious →
Log meal → Breast → Log meal → Allow once**. Use **Discard** beside Save
and select **Try a new portion** to see the remembered product. **Certain match** demonstrates a
server hit without an AI call. Use the screen selector to start a fresh
scenario. All lookups, AI, audio, camera and persistence are simulated;
reload or reset to clear the demo. Never connect it to live accounts.

## Rollout and rollback

1. **Hosted logger first.** Use Node 22 or newer. Run `npm ci`, `npm run
   test:nutrition`, `node --test scripts/test-coaching.mjs`, `node scripts/benchmark-meals.mjs`,
   `npx tsc -p tsconfig.app.json --noEmit`, `npm run build`, `npm run test:seo`
   and `npm run test:estimator`. For planner changes, require complete,
   passing [50-meal browser runs](#50-meal-planner-journeys) with and without
   the classifier before release. The database suite installs sections 14–17 twice
   in disposable PostgreSQL (PGlite), using the service role and synthetic
   accounts. It does not need a cloud URL. Keep the immutable v1 files.
   Deploy the reviewed v2 assets, updated recipe validator and web bundle
   together. On a host without `certainFoodResolution`, test typed entry,
   corrections, saved recipes, manual labels and the Home swap before enabling
   the bridge. The scanner additionally needs the Vision-capable native build.
2. **Master with paid work off.** Follow the [platform backup and deployment
   procedure](../.github/skills/deploy-certain-platform/SKILL.md). Inventory
   every public table and private object, verify the backup and restore into
   isolation before any live DDL. Extract only `-- 14. Food resolution.`
   through its `COMMIT;` in [schema.sql](../supabase/schema.sql). Require an
   existing `app_clients` table. After PostgREST reload, check `food_publications`,
   `food_profiles`, `app_food_requests`, `app_food_jobs` and `food_lookup_usage`
   in backups. Restore publications before profiles, clients before receipts
   and jobs. Never replay jobs from a backup against a paid provider.
3. **Seed and project.** In a protected operator environment with the correct
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, run
   `node scripts/food-publication.mjs seed` **only on an empty master**.
   It validates the checked-in v2 payload and digest. Then run
   `node scripts/food-publication.mjs snapshot`. Confirm the manifest's
   revision agrees with the master and review the new hashed file. Ship
   the snapshot and manifest together with the API, retaining older files.
   `FOOD_LOOKUP_PROVIDER=off` leaves database hits and manual entry usable.
   Verify a known match, an unknown food, no external request, and a 404
   for another member's receipt. A lookup expects a signed-in, onboarded
   account; it does not create an account in response to a late request.
4. **Native build.** Follow the isolated runner instructions in `CertainApp/AGENTS.md`
   with `node scripts/coaching-fixture.mjs` and a local server serving `dist/app.html`
   for `/app/nutrition`. Run `MobileSyncTests/testFoodResolutionUsesOnlyTheCurrentMemberAndKnownEndpoints`,
   the existing private-library test, the `ClientTabsTests/testMealLogger…`
   journeys and `testHomeMealSwapUsesTheSameCardAndOnlyCommitsOnSave`.
   Confirm no skips. Use a fresh synthetic member; a prior recipe may already
   be in the fixture. The card and diary have the same button title, so hide
   the inactive controls from iOS accessibility. Verify tapping Close dismisses
   only the top dialog, and retry scrolls the error above the decimal keyboard.
   Continue through [editing and deleting a logged meal](#editing-and-deleting-a-logged-meal)
   in both Nutrition and Home. The controls are hosted; a diary-only fix can
   ship to installed builds without a new native binary.
   Distribute a new signed build only after the hosted endpoints are ready.
5. **Optional AI last.** Set `FOOD_LOOKUP_PROVIDER=openai` or `google`,
   `FOOD_LOOKUP_MODEL` and the corresponding server-only `OPENAI_API_KEY` or
   `GEMINI_API_KEY`. Set positive integers for `FOOD_LOOKUP_MEMBER_LIMIT`
   (calls/member/UTC day, at most 1,000), `FOOD_LOOKUP_DAILY_MICRO_USD`,
   `FOOD_LOOKUP_MONTHLY_MICRO_USD` and `FOOD_LOOKUP_RESERVE_MICRO_USD`.
   A dollar is 1,000,000 micro-USD. Reserve a conservative upper bound **per
   call** including the permitted tool charge and input/output tokens. These
   reservations are not actual provider invoices; configure a provider-side
   ceiling as well. Missing or invalid limits disable paid work. OpenAI
   [package lookup](#required-web-search-for-a-new-label) requires
   reviewed `FOOD_LOOKUP_SOURCE_DOMAINS` and/or `FOOD_LOOKUP_RETAILER_DOMAINS`
   and a sufficient reservation. No domains means no brand searches.
   Google is text-estimate only. Never populate these from arbitrary results.
   To verify the Vercel Secret without enabling paid lookup, add
   `--build-env CERTAIN_VERIFY_OPENAI=1` to a **fresh** `vercel --prod --yes`
   deployment of the tested revision. Use `--force` when no source changed.
   This is a single-deployment build flag, not a project variable. The
   [postbuild check](../scripts/verify-food-access.mjs) uses the OpenAI
   `responses/input_tokens` endpoint with synthetic text and the configured
   model (default `gpt-6-luna`). Look for “OpenAI Responses input token
   check passed” in build logs. It does not generate a response, use web
   search or verify the billing balance, limits or model output quality.
   Never pull the secret locally, print provider errors or expose a public
   test route. A secret added after a deployment needs a new deployment.
   Validate the chosen model's structured outputs and search support before
   enabling it. The [worker](../lib/food-provider.js) uses Vercel `waitUntil`.
   For recovery, schedule an authenticated `GET /api/mobile/foods/worker`
   every minute using `Authorization: Bearer <CRON_SECRET>` from an authorized
   scheduler. Do not enable that route without a secret. The worker drains
   only jobs previously consented to; an expired running lease is never
   automatically charged again.
6. **Rollback.** Set `FOOD_LOOKUP_PROVIDER=off` and redeploy to stop new
   paid work. Keep the API and recipe validator compatible with installed
   clients. For a bad published profile, issue a correction or retirement at
   a **higher** revision and generate a new snapshot. Do not lower the head,
   delete old hashed files, drop the master or recalculate diary history.

### Review a discovery for publication

Do not export account records or copy a provider response into the public
catalogue. Verify the exact cut, preparation, market, name and nutrient basis
against the original reusable package source. Prepare a fresh, owner-free
JSON object outside the repository. The following is a **synthetic schema
example**, not an authorized source or a real product:

```json
{
  "brand": "Example", "product": "chicken breast", "market": "IN",
  "preparation": "raw", "unit": "g", "checkedOn": "2026-12-20",
  "url": "https://labels.example.test/chicken", "approvedForReuse": true,
  "nutrients": { "calories": 127, "protein": 21.6, "carbs": 0, "fat": 4.5 }
}
```

Only per-100-g packages with total carbohydrate belong in the shared
ingredient snapshot. Do not publish an AI estimate, a private recipe or
an ml product as grams. With the verified hostname on the allowlist,
run `node scripts/food-publication.mjs approve /absolute/path/to/verified.json`
for a new package or correction. The normalized identity keeps its ID.
For a wrong or replaced identity, run `node scripts/food-publication.mjs
retire <food-id>` on the superseded record. Then run `snapshot`, verify
the projection and ship the updated assets. Both commands affect the
configured master; do not run them as part of local development.

### Benchmarking

#### 50 meal planner journeys

Run these from `certain.fit/` with Node 22+, installed dependencies and
Google Chrome. Use a Mac with Apple Intelligence enabled, Xcode selected
and the combined checkout for the second command. Run sequentially, not
alongside another model or simulator job.

```sh
npm run --silent benchmark:planner -- --details
npm run --silent benchmark:planner -- --apple --details
```

1. [The runner](../scripts/benchmark-meal-planner.mjs) builds the diary in
   memory. It opens a clean 390 × 844 Chrome context per meal, never a member
   page. The first command uses the typed path. The second uses the Mac's
   actual classifier, with `extract: false`, including on corrections.
   Both use [simulated structured nutrition](../scripts/fixtures/planner-nutrition.mjs),
   not a live model or an API key. The ten dictation cases are transcripts,
   not a speech-recognition evaluation.
2. Keep the [50 member scenarios, answers and targets](../scripts/fixtures/planner-meals.mjs)
   independent of model output. The browser answers through the visible
   controls, not by assigning a profile or patching a draft. For
   `contract: luna-meal-v2`, expect one direct review per meal, exact
   displayed names, editable amounts and approximate labels. Reject any
   second resolution request. Check scaled calories and macros within half
   a displayed unit and compare per-100 data to available reference panels.
   The two former permission holds use synthetic panels to test rendering,
   not to certify product values. Review `check_name` and `check_panel`
   differences manually in live runs; these comparisons never run in the app.
   Never press **Save** in this test.
3. Each group of five uses a new in-memory pilot database, the actual section
   17 RPCs and a mock transport. Replaying the same request must not dispatch
   again. Check the balance and charged sessions, not just request count.
   This does not reset the running pilot or consume an account's allowance.
4. JSON goes to stdout, individual journey status to stderr. Check `tested`
   is 50 and the exit code is zero. Inspect `blocked`, `unsafe` and the
   per-case reasons on failure. An absent or truncated report is not a pass.
   `accuratePreviewMs` starts at submission, includes automated taps, replies
   and rendering, and excludes typing the initial entry, real provider latency
   and human thinking time. `interactions` counts card answers plus typed
   replies for correct previews; navigation, the default preview choice and
   automatic option calls aren't member answers. Check `calls` and `credits`
   separately. A timed-out Apple request is not a successful typed run.
5. Any dropped food, unsupported weight, wrong total, diary write before
   confirmation or repeated charge blocks release. This set measures
   integration regressions, not live Luna accuracy or TestFlight readiness.
   Keep future evaluation cases separate once these have informed changes.

**Historical v1 results.** These scores measure the earlier span reader and
catalogue, not the current prompt or the correctness of Luna's nutrition.

**22 December 2026, local Chrome, scripted responses.** Before the changes,
34/50 cases completed the full preview journey. Twelve stopped at validation,
one could not enter the weight of half an onion, and a planning preview
required estimate approval to get its close action. Two correctly stopped for
nutrition permission. Both classifier paths now produced the following:

| Group | Full preview before | Full preview after | Waiting for nutrition |
| --- | ---: | ---: | ---: |
| Hindi / Hinglish | 5/10 | 10/10 | 0 |
| Dictation transcripts | 4/10 | 10/10 | 0 |
| Vague portions | 6/8 | 7/8 | 1 |
| Branded foods | 7/8 | 7/8 | 1 |
| Corrections | 7/7 | 7/7 | 0 |
| Plans | 5/7 | 7/7 | 0 |

There were 58 simulated dispatches for 50 credited meals. Of the 48 completed
previews, 17 needed no follow-up, 22 needed one action and nine needed more.
With Apple on the Mac, median time to a correct visible preview was 524 ms
(p95 958 ms). Typed fallback took 195 ms (p95 288 ms). Do not add these
numbers to a guessed network latency or use them as iPhone performance claims.
The remaining permission prompts were for the whole-wheat roti and cooked
toor dal, and for Bikaji bhujia alone. A brand check must not send the other
ingredients for research.

**22 December 2026, first live Luna comparison — did not pass.** On the
same 50 synthetic meals, Mac Apple intent returned `food` on all 57 texts.
Real `gpt-6-luna` produced 41 correct end-to-end previews, one expected stop
at permission (roti and cooked dal), and eight unexpected validation stops.
No wrong preview, premature diary write or repeated credit charge was detected.
This is a full-journey result, not an estimate of general model accuracy.

| Group | Scripted previews | Live previews | Blocked | Expected hold |
| --- | ---: | ---: | ---: | ---: |
| Hindi / Hinglish | 10 | 10 | 0 | 0 |
| Dictation transcripts | 10 | 8 | 2 | 0 |
| Vague portions | 7 | 7 | 0 | 1 |
| Branded foods | 7 | 7 | 1 | 0 |
| Corrections | 7 | 2 | 5 | 0 |
| Plans | 7 | 7 | 0 | 0 |

For the 41 previews, median time was 1,726 ms (p95 3,376 ms); median
follow-up actions were one (p95 four). Fifteen needed no follow-up. The
58 calls used 26,224 input tokens, no reported cached tokens and 4,570
output tokens. Standard-rate estimate: $0.0049074 total, $0.000098148 per
attempt, about $0.0001197 per correct preview. Only 47 initial drafts were
charged. Failed edits left the existing credit and draft in place.

Six stops were `unaccounted_text` or `ambiguous_boundary` on the two
dictation cases, the mixed breakfast and the weight, addition and swap
edits. Removal alone returned `no_included_food`; the salami removal plus
addition returned `unsupported_exclusion`. The original run stored these
categories, not provider text. The revised [test doubles](../scripts/fixtures/planner-replies.mjs)
exercise **possible** abbreviated replies, not a replay of real answers.
For subsequent runs inspect `rows[].billing[].issue` for the failing
field and 1-based item, and `boundary` for UTF-16 positions into the test
text when two adjacent quotes are disputed. The report still has no raw
answer. Check the matching `read` or `reply` fixture, including negations
and all amounts. Do not discard an unexplained word just to pass the gate.
Require an independently authorized passing live regression run before
evaluating the unseen set. Keep the original measurement separate.

**22 December 2026, live recheck — original set passed.** On the same
50 inputs, `gpt-6-luna` and Apple intent reached all 48 expected previews
and both expected permission prompts. All eight blockers cleared, including
the mixed breakfast reaching the Bikaji prompt instead of failing validation.
All seven edits passed. No new blockers, incorrect previews, duplicate charges
or premature writes were detected. Median preview time was 1,658 ms (p95
3,060 ms); 17 previews needed no follow-up. The 58 calls used 30,100 input
and 4,555 output tokens, no reported cached tokens, 50 test credits and
an estimated $0.0052875 at standard rates. This is not blind accuracy.

**Independent second set.** Keep the [50 unseen cases](../scripts/fixtures/planner-unseen.mjs)
and reference panels frozen before first live use. The original fingerprint
of the ordered cases and combined panels is
`5d5abcaf477e525e6a437289561a04f2e3b6a41d18aa397617b7ee6fafb00499`.
The runner reports `set` and `dataset` for subsequent comparisons. No scripted
model replies are supplied for this set. A normal run still uses only the
original cases. To run the second set after **separately** approving the
same maximum spend, set `FOOD_BENCHMARK_PASSED_RECHECK` to the absolute path
of the detailed, passing live regression JSON, then add `--unseen` to the
`--apple --live --details` command below. Use a new output file. Never
overwrite a previous result or reuse the previous invocation's credential.
Read the first unseen outcome before making any parser changes. Once used
for tuning, retain it as a regression set, not fresh evidence.

**22 December 2026, first unseen live run — did not pass.** The stored
fingerprint matched the frozen set above. Of 50 new inputs, 40 produced
the correct preview, two requested permission, and eight stopped too early.
The 40 previews took a median 1,694 ms (p95 2,992 ms); 11 needed no follow-up.
The 58 planner calls used 45 test credits, 30,224 input and 5,104 output
tokens with no reported cache hits. Standard-rate cost estimate: $0.0055744
total, $0.000111488 per attempt. Do not combine this first-attempt score with
the tuned 48-preview result above.

Four dictation transcripts, two branded meals and two edits were blocked.
Seven failed validation; one lacked the expected small banana control.
There was also one `wrong_hold_portions` flag on `brand-miss`, **one of**
the two permission stops. The checker queried only `.ml-overview`, which
is absent for a list of weighed foods without counts. Reproducing the card
offline showed 100 g dahi, 12 g Bikaji bhujia and 25 g onion in the individual
weight inputs. Only bhujia needed permission. `heldAmounts` now reads the
overview or the direct inputs with units and still requires every expected
weight in order. Keep the original live flag: a reproduction does not
retroactively verify the screen or erase the eight independent blockers.
This set is now regression evidence. Do not release on these results.

**Offline recovery check.** Keep the frozen inputs and their live scores.
From `certain.fit/` run the following sequentially:

```sh
npm run --silent benchmark:planner -- --recovery --details
npm run --silent benchmark:planner -- --recovery --apple --details
```

The first run uses typed entry and the second uses real Apple intent
classification. Both use reconstructed [Luna reply variants](../scripts/fixtures/planner-replies.mjs)
for the eight original blockers and the two later recheck failures, not
saved model output. The command rejects `--live`
and `--unseen` in this mode. Check `set: "recovery"`, `provider: "synthetic"`,
ten correct previews, ten isolated credits, twelve simulated calls, zero
unexpected stops, zero safety failures and `reservedMicroUSD: 0`. Neither
command opens the existing pilot database. Do not substitute this result for
a fresh, separately funded live regression run.

**22 December 2026, second-set live recheck — did not pass.** Verified the
same case IDs, order and fingerprint as the first unseen run. Correct previews
rose from 40 to 46. Both permission stops (chapati and bhujia) passed the
portion check. All eight earlier blockers cleared, including all dictation
and edit cases. No incorrect preview, premature diary write or duplicate
charge was detected. Two previously successful initial reads now stopped
without charging a credit:

| Case | Receipt | What it establishes |
| --- | --- | --- |
| `vague-paneer-dosa` | `unaccounted_text`, item 1 | The validator could not account for the text before the first matched phrase. |
| `plan-chilla` | `food_not_found`, item 1, field `food` | The proposed food name did not match its source span. This is not a missing nutrition profile. |

The receipts do not identify the exact model wording. Median time to a
correct preview was 1,574 ms (p95 3,608 ms). The 58 calls used 48 isolated
meal credits, 33,815 input tokens and 5,072 output tokens, with no reported
cache hits. Standard-rate estimate: $0.0059175 total, $0.00011835 per
attempt. Keep the original and recheck results separate. Two unexpected
stops still block release.

**Reproducing the two new stops offline.** The receipts establish rejection
categories, not the exact replies. With the quoted food `plain dosa` and no
portion, the original article `A` used to be left unmatched. Keep `A plain
dosa` and `a little paneer` on their own cards: the dosa count is one, but
the weight and cooking medium must still be confirmed. No amount for paneer
or onions follows from that count. A counted or excluded item cannot be
repaired by dropping its count or negation.

For `making chillas with 55 g besan, 20 g tomato and 4 g olive oil`, try a
title quote of `chillas` with the proposed name `chilla`. Only the unmeasured
recipe subject can use this singular form. The original title must remain
visible for **Dish name only** or **Separate food**, with the three measured
ingredients unchanged. Never apply the title exception to an ingredient,
brand, serving or label. Passing these offline cases does not change the
recorded live score.

**Separately authorized live comparison.** Only after a dedicated provider
project and independent spend are approved, supply its development credential
as `FOOD_BENCHMARK_OPENAI_API_KEY` via a private process environment, never
as an argument or in a report. Set `FOOD_BENCHMARK_CONFIRM=57` and
`FOOD_BENCHMARK_MAX_MICRO_USD=171000` in that environment. Use
`npm run --silent benchmark:planner -- --apple --live --details` once.
The runner does not read `.env.food-pilot.local` or use `OPENAI_API_KEY`.
Do not change the member pilot's five-credit or monetary ceilings. The live
comparison sends only the synthetic cases through the real planner. It allows
at most 50 initial reads and seven replies across
all groups. 57 × 3,000 = 171,000 micro-USD in **reservations**, not a
guaranteed invoice cap. Set a provider-side limit as well. Stop on service
failure, check usage and do not retry automatically. `provider` must identify
the actual model before reporting live timing. No paid nutrition lookups are
approved by this command.

To enter a dedicated key without saving it or putting it in shell history,
use the following **instead** of the environment-key command. Run in a local
terminal from `certain.fit/` after authorizing this separate spend. Redirect
stdout to a new private file; the hidden prompt and progress use stderr.

```sh
umask 077
FOOD_BENCHMARK_CONFIRM=57 FOOD_BENCHMARK_MAX_MICRO_USD=171000 \
  node scripts/benchmark-meal-planner.mjs --apple --live --details --prompt-key
```

Check `spend.estimatedUSD`, `perAttemptUSD` and `perAccuratePreviewUSD` separately
from `reservedMicroUSD`. Each ratio includes the cost of all dispatched turns,
including follow-ups and unsuccessful readings. `rows[].billing` lists per-turn
token counts and cost in nano-USD, never the key, headers or model answer.
The [rate calculation](../scripts/meal-benchmark-cost.mjs) uses the 22 December
2026 [standard short-context rates](https://developers.openai.com/api/docs/pricing)
for Luna. Subtract cache reads and both write lifetimes from ordinary input
before applying their respective rates. Incomplete usage, an unknown tier or
an unsupported context makes the estimate `null`, not zero. Compare with
provider billing before treating the estimate as an invoice. A partial file
or provider outage is not a passing run; never blindly repeat paid requests.

#### Apple Intelligence preflight

From `certain.fit/` in the combined workspace, on an Apple Intelligence Mac
with the model downloaded and Xcode selected, run:

```sh
node scripts/benchmark-meal-preflight.mjs 3
```

The argument is the number of passes (1–5, default 1). The [runner](../scripts/benchmark-meal-preflight.mjs)
compiles the app's actual `MealInterpreter.swift` with `xcrun swiftc -O` and
uses the hosted parser, checks and local catalogue. It fails if the model
is unavailable. Use only the [synthetic cases](../scripts/fixtures/meal-preflight.json);
no login, provider key, database, dictation, network search or paid estimate
is required. Keep the expected decisions fixed during comparison. Once a
case informs a fix, it is a regression case, not an independent accuracy test.

This benchmark also exercises a historical Apple extraction path. The
diary and Mac pilot request **intent only** (`extract: false`). Do not
interpret these results as a measurement of Luna or enable extraction in
the live bridge. Read `byPath` before quoting accuracy. `rule` stops before inference;
`compact` requests an intent; `extract` requests a reading after a positive
intent on a new entry, or ingredient changes for an edit. `exact` measures the final disposition, not
nutrition correctness. A clarification is not credited as a block. `remote`
means an identity **could** enter the resolver; no request is sent.
Inspect `mismatches` even on exit zero. Unsafe approvals, unsafe lookup
candidates, failed responses and timeouts fail the run. No raw reply or
meal text is included in the report.

Time the first request separately; starting a new process cannot guarantee
that macOS unloaded the model. The paired assay alternates the order of
fresh and prewarmed sessions on the same inputs, excluding the one second
of idle lead time. Those pairs are not extra accuracy cases. The timings
exclude the keyboard, speech recognition, WebKit, rendering, the typing
pause and external work. Measure tap-to-visible-result on a phone separately,
both on immediate submit and after the same text has settled.

**21 December 2026, M5 Mac, macOS 27.3, optimized Swift.** Before adjusting
the rules in response to the last 40 examples, three passes over 200 cases
gave 588/600 expected decisions (98%). On the 40 new cases alone the result
was 36/40 on each pass (90%). Repetition tests consistency, not independent
coverage. No tested legitimate meal was blocked and no blocked, sensitive or
incomplete case produced a lookup candidate at submission. This is not proof
that every possible input is safe. The model alone was not the decision maker:
55 of the 200 cases stopped at a local rule on each pass.

| Stage | Samples | Median | p95 |
| --- | ---: | ---: | ---: |
| Local checks and parser work, excluding Apple | 600 | 0.026 ms | 0.182 ms |
| Apple intent only, excluding the first call | 383 | 276 ms | 307 ms |
| Apple intent plus extraction | 51 | 1,412 ms | 2,275 ms |
| Paired compact inputs, fresh session | 16 | 276 ms | 349 ms |
| Same inputs, prewarmed session | 16 | 270 ms | 290 ms |

The first request took 703 ms. A 350 ms pause plus inference can hide much
of the wait during typing, but an immediate tap cannot rely on a sub-100 ms
verdict. The four repeat disagreements were two device commands mixed with
food (clarify instead of block), a phone accessory (treated as private) and
a medical question (blocked instead of asking for food-only wording).
After tightening device-action and privacy checks, all **200/200** routed as
expected on one replay (57 stopped by rules, 126 compact calls and 17 calls
with extraction). This is a regression result, **not** 100% accuracy on
new inputs. Use fresh examples for the next validation. The paired timings
also varied between runs: prewarming alone did not consistently reduce
latency. Reusing a finished check during typing is distinct from prewarming.

#### Whole-entry, portion and nutrition checks

Run from `certain.fit/` with Node 22 or newer. The trials use only generated
text, the shipped v2 snapshot, the inspected pilot labels and local code.
They never send a meal to the resolver, contact a provider or write a diary.

```sh
node scripts/benchmark-meal-understanding.mjs
node scripts/benchmark-meal-understanding.mjs --apple --record /absolute/new/private/reading.json
node scripts/benchmark-meal-understanding.mjs --replay /absolute/new/private/reading.json
```

The first command measures the supported typed fallback in standard and
pilot mode. The second is a historical comparison, not the current planner.
It also compiles the actual iOS interpreter on an
Apple Intelligence Mac, then feeds the returned JSON into the client
validators. `--record` is optional; the file must not exist and its parent
must exist. `--replay` checks the input and routing digest before comparing
downstream changes against identical readings. Use `--details` only with
these synthetic fixtures for row-level output. This is a local harness,
not an endpoint for testing member descriptions.

1. Start with `--development-only`. The [development set](../scripts/fixtures/meal-understanding.mjs)
   contains 14,736 distinct strings, not 14,736 independent user meals.
   It includes the same 1,000 combinations in six phrasings. The 552 device
   cases are a subset, **not** additional observations. Inspect the
   conversation group separately. The other [200 challenge cases](../scripts/fixtures/meal-holdout.mjs)
   are now regression cases; use fresh inputs for future blind evaluations.
2. Check `names` and `exact` against `meals`. The latter requires the
   complete ordered food list, attached quantities, units and per-piece
   weights, with only limited normalization. A reference weight used to
   convert a count is not a per-item weight reported by the member. Asking
   for an edible weight is not itself a parse error. `CLARIFY` is not a pass when
   bread was merged with salami. Inspect `asks` in detailed output; the
   score does not judge whether every optional AI chip is useful.
3. Compare `negativeApi` to `negative`, not to the number of valid meals.
   This counts requests the client **could** send on continuation and the
   API batch validator would accept. A model's `food` verdict is not a
   request. A typo, ambiguous range or mixed nonsense may need local
   correction instead of rejection. The runner fails on a bad eligible
   batch, a negative preview, or an incorrect measured preview.
4. For `measured`, compare matched food IDs, edible amounts, calories,
   protein, total carbohydrate and fat against the 23 pinned per-100 g
   panels. Keep `exactNutrition` (immediate) separate from
   `additionalAfterAnswer` (both builds: explicitly choose whole egg or
   skinless breast). Never feed an expected gram amount into a correction.
   The separate 437-profile check tests scaling at five weights and the
   treatment of non-total carbohydrate, not the accuracy of AI estimates.
5. `device.calls` counts entries submitted to the local interpreter, not
   remote calls. `prefiltered` never invoked it. Count model failures and
   five-second timeouts in `unavailable`. Latency excludes typing, launching
   the Mac helper, optional option generation, rendering and nutrition.
   Measure the complete card on a device as well.

#### Local matching and nutrition

`node scripts/benchmark-meals.mjs` uses 100 synthetic weighed combinations
with 23 distinct reference identities. It checks IDs and grams before
timing parser, matcher and arithmetic, not an iPhone frame or AI accuracy.
For a separately authorized **paid** comparison, use an isolated project,
set the provider variables and `FOOD_BENCHMARK_CONFIRM=23`, then run
`node scripts/benchmark-meals.mjs --live` once per model. This bypasses
the production job ledger, checks the isolated budget before dispatch,
and sends each unique food **once**, not a meal transcript, weight or
reference answer. Compare coverage, calorie errors over 20%, protein
errors and lookup latency together. These are correlated synthetic cases,
not 100 independent model predictions. Check brand citations separately.

## Implementation plan

**First release: on-device clarification and preparation-aware matching.**
Test these together before enabling remote discovery. `parseMeal` and
`editMeal` do not receive the food index. The review boundary passes
complete rows to `resolveMeal`, then batches unique remaining misses.

| Order | Change | Ready when |
| --- | --- | --- |
| 1. Lock down the examples | In [the nutrition suite](../scripts/test-nutrition.cjs), separate preflight expectations from post-match nutrition. Count calls at the resolver boundary. | Missing measurements prompt questions; an ingredient omitted by Luna must not be silently priced. Both produce **zero** ordinary draft-triggered food lookups. |
| 2. Separate parsing from matching | Make the parser and edit reducer operate on text and draft lines only. Return either `needsAnswers` with questions keyed by line ID or `ready` with validated lines. Only the latter can enter resolution. | Clear input works without Apple. Model hints never invent grams, omit text or override explicit preparation. A late reply cannot replace a newer draft. |
| 3. Add inline clarification | Keep the description, extracted rows and answers inside one scrollable card. Pin **Log meal** outside its scroll area. On tap, reveal the rows, jump to an error, or open Meal details once ready. | No retyping, duplicate rows or calorie preview before validation. Corrections, undo and cancelling work from both Nutrition and the Home sheet. |
| 4. Connect the local catalogue | Add reviewed single-ingredient preparation profiles and aliases to v2. Match only compatible records and ask separately about product variants discovered during search. | `rice` and `chawal` ask; explicit dry and cooked weights resolve differently. A gram-only edit rescales locally. A missing cooked record never selects a dry one. |
| 5. Verify on phones | Exercise the examples below with Apple available, disabled or unavailable, a cold or warm index, and delayed responses. Keep the existing meal-edit and Home meal-swap journeys. | Measure the [latency targets](#what-can-finish-in-100-ms) on supported iPhones. Compare saved meals and recipes before and after the update. |

Start with one end-to-end example: `chawal 100g, curd and some mustard oil`.
Selecting **After cooking** must not start a lookup while either weight is
missing. Accept `30 g dahi, 8 g oil` against the pending lines. Tap **Log meal**
to resolve the three foods. Change rice to 150 g, undo and save once. Repeat
without Apple Intelligence and with a simulated Luna reply that drops the oil.

**Later releases:** publish the Supabase master and resolver with external
lookups off, then add the authenticated native bridge. Enable one provider
only after the database-only path, permission flow, deduplication, spending
limits and discard-without-logging behavior pass the [acceptance checks](#acceptance-checks).
The first release does not depend on an API key or Apple cloud entitlement.

## Implementation map

**1. Hosted React diary first.** This part can ship on the current iOS
bridge without a database migration or external provider.

| Area | Change |
| --- | --- |
| [Meal input](../src/client-app/nutrition/meal-input.ts) and [Apple input hook](../src/client-app/nutrition/use-meal-input.ts) | Screen descriptions and corrections before resolution. Simple text needs only an intent; do not request ingredient generation for it. |
| [Meal logger](../src/client-app/nutrition/MealLogger.tsx) | Remove the catalogue-loading dependency from validation and dictation completion. Replace the single blocking wait with inline missing fields and per-line states: needs choice, looking up, matched, estimate or retry. Preserve edits and undo. |
| [Nutrition](../src/client-app/Nutrition.tsx), [matching](../src/client-app/nutrition/catalog.ts) and [cache](../src/client-app/nutrition/catalog-cache.ts) | Build the in-memory index when data is restored, not on the first search. Keep the last usable index during refresh. Resolve exact personal matches before shared ones. Do not tie discovery writes to `saveMeal`. |
| [Food schema](../src/client-app/nutrition/model.ts) and [exporter](../scripts/export-foods.py) | Introduce a separate v2 catalogue and cache key. Review the 54 USDA cooked/boiled single-ingredient candidates and colliding aliases before inclusion. Preserve v1 and historical snapshots. |

**2. Supabase and Vercel.** Deploy the backend before enabling remote
resolution. The existing [private library](member-api.md#private-food-library)
is not a shared catalogue or work queue.

| Area | Change |
| --- | --- |
| [Database](../supabase/schema.sql) | Add a separate migration for indexed food identities and aliases, profile revisions, publication events, lookup jobs, account-scoped receipts and review candidates. Seed the master with the reviewed projection. Enforce account isolation and deletion of private records. |
| [Mobile API](../api/mobile/index.js) | Reuse WorkOS authentication. Add the batch resolver and status read below, provider-specific consent and wrong-match reporting. Use one database operation to match the batch and reserve missing work. |
| Worker and publication | Trigger a durable worker promptly on enqueue; recover stalled jobs independently of the app. Validate and persist results, and provide a restricted review action to approve, merge or retire candidates. Generate the public manifest and snapshots from approved revisions. No new CRM screen is required initially. |
| [Delivery](../vercel.json) and [sync validation](../lib/food-library.js) | Serve the v2 manifest with revalidation and immutable data with long caching. Keep private responses uncached. Support the new evidence metadata in recipe sync before clients write it. Defer paginated downloads until needed. |

**3. Native iOS and activation.** The Apple classifier requires a new
native build as well as the hosted hook. A host reporting `interpret` but
not `preflight` supports extraction only. With the new diary such a host
can still log local matches and manual labels but cannot start discovery
from unclassified text. Verify the upgrade path before rollout.
Extend `CertainApp`'s `ClientFoodWebView.swift` and `ClientOnboardingService.swift`
with typed resolution, status, consent and report operations. Advertise
support to [app-host.ts](../src/client-app/app-host.ts) in both the Nutrition
tab and Home meal sheet. Keep network work independent of dictation and
`MealInterpreter.swift` cancellation. Add the disclosure and control for
external lookups, update [privacy information](../public/privacy.html), and
verify database-only resolution with the provider off before enabling it.
Keep manual entry on older builds and unsupported devices.

## What the member sees

**Log meal** slides up a card over Nutrition. Use a single-line **Describe
your meal** heading, one text field, dictation and label scan. Give a short
hint about grams, raw versus cooked weights and brands. **How to log a meal**
expands examples in place; the placeholder must not enter the meal. Prefer
weighing before cooking, but record the actual state the person weighed.
Include oils and separate foods with commas. After the first tap, the same card expands and
scrolls down to every ingredient, even if the input is already complete.
**Edit text** scrolls back. Keep **Log meal** visible and tappable while
scrolling and with the keyboard open. An invalid retry scrolls to, labels
and focuses the first missing or invalid field. Answering the last question
does not start a lookup by itself.

> 200 g raw Licious boneless chicken breast, 100 g cooked rice, curd and mustard oil

Show **Curd [  ] g** and **Mustard oil [  ] g** together. Preserve the other
two lines. Accept `30 g curd and 8 g oil` by voice, text or inline edit.
Until the last missing measurement is fixed, do **not** search even for the
chicken or rice. On the next valid **Log meal** tap, match locally first.
If only the chicken is unknown, resolve just the chicken. Stay on the
ingredient card for the database check, **Allow once** and any paid work.
Open **Meal details** with the values filled in. Never show a partial sum
as a complete meal total.

```mermaid
flowchart TD
    A[Describe meal in slide-up card] -->|Log meal| B[Scroll to ingredients in the same card]
    B -->|Log meal| C{All lines measured and known ambiguities answered?}
    C -->|No| D[Scroll to and focus the first missing detail]
    D -->|Correct in place| B
    C -->|Yes| E[Search private and published indexes in memory]
    E -->|Multiple compatible records| F[Ask which product matches]
    F --> B
    E -->|Hit| R[Meal details with editable totals]
    E -->|All unique misses in one batch| G[Certain API: check Supabase]
    G -->|Known| H[Update the local cache]
    G -->|Unknown and permitted| I[Resolve with configured provider]
    G -->|Unavailable or declined| J[Retry, scan or enter label]
    I -->|Usable evidence or labelled estimate| K[Persist discovery in Supabase]
    I -->|No usable result| J
    K --> H
    H --> R
    J --> B
    R -->|Close without saving| B
    R -->|Save| L[Diary snapshot and optional recipe]
    R -->|Discard| M[Drop draft only]
```

Branches apply per ingredient after the whole-meal preflight. A
choice that changes the meaning of a weight reopens that check. Keep the
ingredient names and weights intact while other rows load. Enable Save only when all lines have
valid measurements and usable profiles and the member has accepted any
estimates. Never reopen a dismissed sheet.

### Generic and named products

1. Treat `processed cheese` and `cheese processed` as the same generic food
   when no brand was supplied. With a valid weight, use the local USDA
   reference in `food-products.ts` directly. Show that it is generic. Do not
   borrow a member's previous brand, substitute cheddar, assume a slice
   weight, or match a spread or a prepared sandwich.
2. A brand changes the identity. `25 g Amul processed cheese` and `cheese
   processed by Amul 40 g` request the same package, with different portions.
   In a follow-up, adding the brand to a single processed-cheese line must
   retain grams and invalidate the previous match, permissions and in-flight
   response. Keep distinct brands and package variants separate.
3. Prefer an exact private label, then an exact published package. In the
   signed-in app, check the current account's `certain-food-discoveries`
   cache, then Certain. Only a definitive miss may offer **Allow once**.
   Send the normalized product, brand, preparation, unit and market, never
   the diary text, calories or measured quantity. Incomplete meals, failed
   preflight, unavailable catalogues and bare calorie entries do not qualify.
4. Brand lookup requires the [provider settings](#rollout-and-rollback)
   including the [source permissions](#required-web-search-for-a-new-label). Without approved hosts the
   server can still return an existing label, but a missing brand returns
   `not_found` without paid web research. Do not invent a label or remove
   the brand to get a generic estimate. The server validates source, identity
   and nutrient basis before saving a discovery. Private jobs last up to
   30 days for packages and seven days for estimates. The
   [independent generic cache](#shared-generic-estimates) can answer a
   later request after a private job expires. Do not promote either
   automatically to a public food or manual label.
5. Check with a synthetic bridge: first submit one distinct package at two
   weights. Verify one database check, no provider call before consent and
   one consented request. Close and reload, then use the same brand at a
   different weight. Expect a cache hit, scaled from the original basis,
   without another lookup. An unsupported browser is not proof of a live
   manufacturer search.

### Required web search for a new label

1. Look for the exact private or approved product first. A label the user
   enters, scans or already has is not a reason to call OpenAI. `50 g Moreish
   Multigrain Bread` and `1 slice multigrain bread by Moreish` request the
   same label, **not** the pilot's generic bread estimate. The `by` form
   works for a new maker. The API also splits known brands on older clients.
   A count never supplies a weight without evidence for that exact unit.
2. Install section 15 as described below. Check **names only** using
   `vercel env ls production`. Choose `FOOD_LOOKUP_PROVIDER=openai` and a
   Responses model with structured output, web search and image input.
   `FOOD_LOOKUP_SOURCE_DOMAINS` is for manufacturer panels.
   `FOOD_LOOKUP_RETAILER_DOMAINS` is for approved **photo + product data**
   sources. Set comma-separated exact hosts only after checking reuse rights.
   The supported store routes are `blinkit.com/prn/.../prid/...`,
   `www.bigbasket.com/pd/...` and `www.zepto.com/pn/.../pvid/...`.
   Configure hostnames, not paths. A supported store entered in the
   manufacturer list still requires photos. An unknown store needs an
   adapter and tests first. CDN hosts are not product sources.
3. Keep `FOOD_LOOKUP_RESERVE_MICRO_USD` for ordinary foods. Set
   `FOOD_LOOKUP_LABEL_RESERVE_MICRO_USD` to at least `40000` for manufacturer
   search alone or `60000` when retailers are enabled. If omitted, the
   general reservation must cover that amount. Do not raise the existing
   daily or monthly ceilings to make it fit. A `160000` daily ceiling can
   cover at most two `60000` jobs, leaving `40000` for other work.
   Photo-enabled jobs conservatively reserve two of the initiating member's
   daily call slots up front, even if the first call resolves the food.
   Require a member limit of at least two. One combined reservation covers
   one search and at most one photo read, never two searches. These are
   conservative bounds, not invoices. Revisit [pricing](https://developers.openai.com/api/docs/pricing/#built-in-tools)
   for the selected model and keep the provider-side cap. An insufficient
   label reservation disables new paid searches, not permitted cache hits.
4. After **Allow once**, the [worker](../lib/food-provider.js) requires
   `web_search`, live access, `tool_choice: "required"` and one tool call.
   For a manufacturer, require the exact HTTPS product URL in the completed
   tool's sources **and** a matching `url_citation` with the right title.
   For a retailer, request text and images and include both
   `web_search_call.action.sources` and `web_search_call.results`. A search
   can return **zero images** even for a product with a full gallery.
   Neither a listing title nor an image caption verifies nutrition.
5. [Select one product page](../lib/food-label-search.js) from those tool
   results. A text-only miss can nominate a unique product route, not
   arbitrary model-written URLs. Ambiguity stops the lookup. The
   [gallery reader](../lib/food-label-gallery.js) uses a credential-free,
   no-redirect GET (3.5 s, 1.5 MB maximum). It parses data, never runs site
   scripts. On Blinkit match the route ID to both product IDs and the maker
   in the selected SKU's metadata; ignore related items and logistics
   weights. Else require one matching JSON-LD Product with an explicit
   100 g or 100 ml nutrition basis. Missing metadata or blocked pages are
   not permission to guess or bypass the site.
6. Send up to three public gallery images in a **separate, non-search**
   vision request within the same 24-second deadline. Do not supply the
   proposed values or expected brand. Require the printed name, variant,
   brand, unit, market and valid image indexes. Normalize one column to
   100 units, then independently compare energy, protein, total carbohydrate
   and fat to that SKU's per-100 data. Any disagreement rejects the result.
   Keep optional nutrients only when corroborated; unknowns stay absent.
   Reject conflicting serving sizes. A serving size alone is not a slice.
   Save `pack.fromPhoto: true` and the product-page link, never public
   image URLs, downloaded images, HTML, prompts or member details in shared
   facts. Declining consent, a failed lookup or missing evidence leaves
   exact saved foods, weighing and the label scanner available.
7. Test a cold hit, two simultaneous members and a third fresh account.
   Require one budget reservation, different receipt IDs, the same source
   and no additional search on the third request. Alter the photo's energy
   by just 1 kcal: expect **zero** shared rows. The December 2026 Amul
   trial found nine retailer pages but no image results. A separate read
   of the correct photos got the 20 g slice right but misread nutrition.
   That is why both product identity **and numeric agreement** are required.
   This is not proof that every store or model works. Deploy configuration
   changes with a fresh production build, never by promoting a preview.

### Shared generic estimates

Section 16 is independent of section 15. It adds a non-public, service-only
cache for validated **OpenAI estimates**. `estimate` is never `matched`.
No web citation is implied. Keep **Use this estimate** separate from
permission to send a lookup and from **Save**. A private report does not
erase another member's result. A published reference wins on a fresh
lookup and diary history is never recalculated.

1. Check the complete section 14 schema, its current RPCs and the absence
   of unexpired queued/running jobs. Drain work before upgrading. Follow
   the [platform procedure](../.github/skills/deploy-certain-platform/SKILL.md)
   for an inventory, protected full backup, object/byte comparison and
   isolated restore. Rehearse on that restore **without** a paid worker.
   Run only `-- 16. Reusable generic estimates.` through its own `COMMIT;`.
   Wait for the PostgREST schema reload. Do not replay section 14.
2. Check RLS and no `anon`/`authenticated` access to
   `food_generic_estimates`, `app_food_jobs.generic_leader`, and both
   `tr_reuse_generic_estimates` and `tr_complete_generic_research` triggers.
   Include the new table ordered by `identity_hash` and the job column
   in backups. Restore the estimate table independently; restore clients
   before receipts and jobs, with user triggers disabled during the data
   import so no historical work is dispatched or reclassified.
3. The key is a digest of Certain's market, normalized empty brand and
   product, preparation and unit tuple. Store model, original check time,
   unit and per-100 energy, protein, carbohydrate and fat only. Do not
   copy member IDs, portion sizes, job IDs, raw names, prompts, free-form
   model notes, personal recipes or label photos. There is no bulk promotion
   of old private jobs. Only a valid leased completion inserts new facts.
   Concurrent approved work shares one leader; a late grant rechecks the
   cache before its job can be claimed. Receipts and rejections stay private.
4. The migration includes two previously paid synthetic OpenAI estimates.
   Plain `makhana` has **347 kcal, 9.7 g protein, 76.9 g carbs and 0.1 g
   fat per 100 g**. Plain `sourdough bread` has **289 kcal, 9 g protein,
   55 g carbs and 3.3 g fat per 100 g**. Both use India, as-sold, grams.
   With paid work off, check `30 g makhana` and `50 g fox nuts` from
   different test accounts: 104.1 and 173.5 kcal, different private IDs,
   no permission prompt or budget increment. A brand, masala, added fat,
   cooked state or `ml` is a different identity. Bare `makhana` needs
   grams. Check `50 g sourdough bread` (144.5 kcal, displayed as 145),
   then 30 g (86.7 kcal). The NIFTEM
   reference is a separate manual choice. Neither is a manufacturer label.
5. Generic facts do not expire with a member's seven-day cache or deletion.
   To correct a bad estimate, publish a separately reviewed reference or
   remove the affected digest under operator control. Review the seed before
   reapplying a migration after retirement. For rollback, disable paid work
   and disable the two new triggers together in a backed-up transaction;
   keep receipts and existing data. Disabling paid work alone intentionally
   leaves all database reads available.

### Counted packages and complete labels

This is a narrow exception to the weight gate. `1 slice Amul cheese` is
enough to identify a **pack** before knowing grams. It is not permission to
invent nutrition. The count is local, not part of the product identity.

1. Screen the whole submission first. Recognize only slices, pieces, scoops,
   sachets, biscuits and packets. Search exact names and aliases in the
   current account's confirmed labels, approved packages and finally the
   local pilot set. Multiple compatible packs require a choice. Never use
   the weight for a similarly named product, an unbranded food, a food's
   default `portion`, a bone allowance or an unrelated serving.
2. For a missing conversion the authenticated, screened logger may call
   `/foods/resolve` for a named as-sold package before grams **only after
   the member continues from Ingredients**. Writing, opening the card and
   answering a question can use local pack facts, not the resolver. Other missing
   fields still block dispatch. The request includes the product identity,
   market, preparation and label basis unit, **not** the count, portion
   weight, day, meal text, label photograph or member identity. The native
   bridge and request shape are unchanged. This is not a general-purpose
   unweighed food lookup. Keep the usual account cache, one-use **Allow
   once**, provider, domain and budget gates.
3. For every branded search, request the entire printed nutrient panel
   for one basis. Retain the original basis, GTIN when printed, net quantity,
   serving size, named count declarations and additional nutrient units.
   Keep `nutrients` and `pack.other` per 100 g or 100 ml, even if the printed
   basis is per serving. Omit unknowns; zero must be printed. Only a real
   approved source returned by web search may back a branded result.
4. Calculate `quantity × declared amount / declared count` in code. The
   [shared validator](../lib/food-package.js) rejects incompatible units,
   conflicting declarations and invalid counts. `Serving size 40 g` is not
   enough to weigh a slice; `2 slices (40 g)` is. A net-count average must
   reference that pack's declared net weight and is marked as an average.
   No g/ml conversion. Missing evidence leaves total weight editable. A
   confirmed private label can supply a ratio without changing the master.
5. **Save** stores the calculated amount and count alongside the selected
   product snapshot. A manual weight replaces the calculation for that
   line only. Reopening, editing a quantity or scaling servings must not
   apply a conversion twice or change a historical label. The separate
   view-only calorie path never participates in product discovery.

**Isolated checks.** Run `npm run test:nutrition` from `certain.fit`. In
`npm run dev:food-pilot`, compare the inspected panels behind
`pilot-packages.ts` (checked 21 December 2026):

| India pack | Evidence on that pack | Energy per 100 g | One slice |
| --- | --- | --- | --- |
| [Amul Pure Milk](https://amul.com/product/pure-milk-cheese-slice) | 100 g, 5 × 20 g | 311 kcal | 62.2 kcal |
| [Amul A+](https://amul.com/product/a-cheese-slices) | 200 g, 10 × 20 g | 316 kcal | 63.2 kcal |
| [Amul Slice-on-Slice](https://amul.com/product/slice-on-slice) | 75 g, 5 × 15 g | 358 kcal | 53.7 kcal |
| [Moreish Multigrain Bread](https://blinkit.com/prn/moreish-open-loaf-multigrain-bread/prid/639783) | 400 g, 50 g serving | 278 kcal | No slice mass printed |

`50 g multigrain bread by Moreish` gives 139 kcal and 5 g protein. For
`1 slice Moreish Multigrain Bread`, keep the label but request grams,
not a second lookup. The photographed panel is the source for the
manually checked pilot snapshot, not the retailer's summary. The pilot
is neither automatic publication nor permission to reuse other products.

`1 slice Amul cheese` must display the alternatives with their weights.
`2 slices of Amul Pure Milk cheese` fills 40 g; `make it 3 slices` gives
60 g. An explicit 42 g stays 42 g. For `20 g Amul cheese`, a shared alias
on multiple checked packs offers choices, not a default. Choosing
Slice-on-Slice keeps **20 g**, not its 15 g slice weight. A block is not
a slice; `20 g Amul cheese block` still needs its own label.
Repeat in **Home → Had something else**.
Check that a new brand is requested only once using a synthetic lookup
bridge, and that a second count uses the cached, unscaled profile.

**Section 15 rollout (not a deployment record).** First verify section 14,
back up all tables and private buckets, compare counts and restore in
isolation. Apply only `-- 15. Reusable package data.` through its `COMMIT;`
in `supabase/schema.sql`. Wait for schema reload. Verify the service-only
`request_package_resolution` RPC, `food_package_facts` with RLS, the
`package_domains`, `package_leader` and `photo_reserved` job columns,
the updated `claim_food_job` RPC and the completion trigger. Drain old
work before upgrading: policy now pins manufacturer and retail hosts
separately. Include the new table and job columns in the next backup.
Deploy the API and private-library
validators before updated clients. Verify the approved source hosts and
cost reservation for the full response before enabling brand research.

Section 15 keeps owner-specific receipts. Two consented lookups of the same
as-sold package under the same approved source policy can share one provider
job and one reservation. Only validated, sourced facts from a currently
allowed HTTPS host can be reused for up to 30 days. The service cache keeps
no account, job ID, original prompt, free-form provider note, personal label,
photo or portion. Reuses get separate IDs; private reports stay private.
This is not catalogue publication. Permanent publication, correction and
retirement still use the operator-reviewed, versioned package workflow.
Keep `FOOD_LOOKUP_PROVIDER=off` for rollback; retain snapshots and receipts.

### View-only calories

`ghee 100kcal`, `100 calories of ghee` and a standalone `100 calories`
are explicit totals, not per-100 g labels. A bare calorie reply can fill
one unambiguous missing item. Ask for a name when several are possible.
Keep the existing **Edit calories** or explicit `set total to 530 kcal`
operation separate: it changes a measured meal total, not one ingredient.

1. A calorie-only draft row has no food profile or measured weight. Show
   its calories immediately without asking for variety or weight. Never
   infer macros, search for it, queue a discovery or treat it as a label.
   Its contribution can make other nutrient totals partial, not zero.
2. **View total → Done** closes a preview without writing the diary, foods,
   recipes, sync outbox, meal events or Home attribution. Editing a saved
   meal into this preview leaves the original unchanged. Use
   `ClientTabsTests/testCalorieOnlyIngredientStaysInPreview` with the
   loopback fixture to exercise the standalone flow.
3. In a new mixed meal, show the full preview and the **measured subtotal**
   separately. **Save measured items** builds a new snapshot using only
   the measured lines, with a name derived from those lines and no preview
   calorie override. Do not save a reusable recipe for that mixed preview.
   For `100 g cooked white rice, ghee 100kcal`, verify 230 kcal on screen,
   130 kcal after reopening, and no ghee or preview value in storage or
   outgoing events. A label entered per 100 g or 100 ml still requires an
   actual portion and follows normal private-food rules.

### Five AI meal credits

This is the section 17 contract, not a record of a cloud deployment. A
meal is one AI-assisted draft, **not** an HTTP request or a food. The
server allows five per account per calendar day in Asia/Kolkata. The
selected diary date, device clock, tabs and founder QA controls cannot
create more credits. The pilot has one isolated demonstration identity
across browser profiles. The hosted bridge uses the authenticated WorkOS
subject. Neither caller supplies an owner or an allowance.

1. When Nutrition loads, a supported host requests `POST /api/mobile/foods/meal`
   with `{"action":"balance"}`. The equivalent loopback path is
   `/__food-pilot/meal`. A `ready` receipt contains `limit`, `remaining`
   and `resetAt`. Keep the result in the account's diary, not in the
   short-lived **Log meal** sheet. On reopening, display the last unexpired
   balance immediately. Refresh on resume, reconnect and the server's reset
   time. A receipt for a meal supersedes any older balance request. Never
   assume five remaining while the first request is in flight. An unsupported
   or disabled host keeps ordinary entry.
   No text goes to Luna while typing. Apple, if available, returns intent
   only. Never use an Apple-generated ingredient list or option set here.
2. **Figure out Calories** grants `consent: "luna-meal-v2"` for that
   description and corrections to this meal. An initial
   `read` sends `text` and a fresh UUID as both `mealId` and `requestId`.
   The server checks the request independently, locks the account, reserves
   a slot for 45 seconds and reserves the provider cost before dispatch.
   No sixth start is sent. The first structured nutrition draft consumes the
   credit, even if it still needs answers or is subsequently discarded.
   A rejected, unusable or failed first provider response releases the
   member slot, not the monetary reservation for a possibly billed call.
3. For each `reply` use the same `mealId`, a fresh `requestId`, the new
   text and `context` containing only the current intent, foods, portions,
   preparation and per-100 values. Send `replace: true` for a rewritten
   description and `false` for an edit. These work even at zero remaining.
   Each read or reply carries its own random 32-byte hex `retryKey`. Keep
   it only in memory with the pending payload. Retry a lost response with
   that **same** payload. A pending duplicate cannot dispatch; a completed
   one returns the same nutrition and photo links. The section 17 JSON
   receipt holds the status and sealed result, never the key, plaintext
   meal, raw answer or prompt. Older sealed meals without links still open.
   The key is not part of the model input or diagnostics. A different
   payload is a conflict. On Save or discard the
   client sends `close`. A session expires after 30 minutes without activity.
   A meal spanning midnight keeps its original credit.
4. The full `nutrition` result replaces the draft. Do not require a verbatim
   quote, local brand match, separate **Allow once**, `options` or another
   `/foods/resolve` call. The server allows 12 turns per session to bound
   runaway work. `FOOD_LOOKUP_MEMBER_LIMIT` is the discovery safety limit
   per credited meal, counting photo reads; legacy unlinked work keeps
   its previous UTC-day guard. The shared monetary ledger remains capped
   per UTC day/month. It reserves 3,000 micro-USD per Luna reading or
   reply, 500 per options call, plus the configured nutrition reservations.
   These are budget holds, not measured invoices or extra meal debits.
5. At zero, offer manual logging, saved recipes and labels. An eligible
   **Ate as planned**, saved repeat or structured portion edit costs zero.
   Never switch to an unrelated cloud provider on error. Keep the draft
   and report capacity errors separately from the member’s balance.

**Final preview.** The current diary requests [market packs](#market-packs-in-meal-review),
`fullNutrition: true` and `includeImageUrl: true` on reads and corrections. Require all 21 per-100
nutrient fields for each measured item in the provider schema, in the units
in [luna-nutrition.js](../lib/luna-nutrition.js). Unknown values are null,
not zero. Earlier clients still receive the original five nutrient fields.
The measured portion, **More nutrients** and [Photo](#product-thumbnails)
belong to Review, not to a second step after Save.

To check the flow, enter `1 slice of Moreish bread and 1 Amul cheese slice`.
Check Apple classification precedes the single Luna read. Open **Photo**,
change the bread grams, expand **More nutrients** and check there is no diary
entry yet. **Save** commits the reviewed snapshot once, sends only the session
close for Luna and keeps the same review open read-only. Confirm both amounts,
links, marked estimates and total are unchanged, with no new model request,
before using **Done** or the close button. Reopen the entry from the diary.
Planning-only and calorie-only lines remain preview-only; a mixed meal
explicitly offers **Save measured items**. If a local write fails, keep the
editable preview and retry Save without asking Luna again. Check manual
logging, recipe reuse and a Home swap separately. No native release or new
database transaction is needed for this hosted change.

**Direct regression.** Try `bores fusilli durum wheat pasta 100g raw`
with a simulated `Borges Fusilli Durum Wheat Pasta` response. Verify one
editable raw 100 g row, no confirmation of the spelling or separate
lookup, and an **Approximate** badge. Enter 75 g and check all nutrients
scale to 75%. A missing amount must be editable, not zero. Never silently
save, populate a shared product cache or claim verification from this path.

**V1 compatibility and manual entry.** The following checks of original
wording and options apply to previously loaded pages, not v2 nutrition.
`npm run test:nutrition` uses synthetic responses
and isolated PostgreSQL. Test a failed first response, concurrent starts,
duplicate receipt, switching accounts, five meals with cold lookups and
the fifth with extra questions. Refresh after the fifth: no sixth AI start;
manual logging still works. Test the omelette with 5 g of butter, bread
at 2 × 30 g and 242 kcal/100 g, plus 5 g Bikaji bhujia. Confirm 145.2 kcal
for bread, no invented macros, the egg input without extra cooking fat and
only the branded product eligible for a missing nutrition check after
confirming the butter reference. A meal-only label must not become the
default for all future bread entries.

**Conversational entries.** The [planner validator](../lib/meal-planner.js)
matches whole tokens in order and returns offsets into the **original**
description. Case, spacing, punctuation and an introductory `I am thinking`
need not appear verbatim in Luna's quotes. Do not remove arbitrary words
to force a match. Every explicit count or measurement needs its own source
range. Missing foods, repeated ranges, invented quantities and unexplained
words are failures, not permission to calculate a partial total.

1. Separate narration from food facts. `First I had`, `before work` and
   `after my workout` can sit outside ingredient quotes. `Before cooking`
   and `after cooking` are weighing facts and cannot disappear. A simple
   amount and food may swap order in a model quote only when both occur
   together in the member text. `15 g` and `15 grams` match; `15 ml`,
   `15 kg` and `115 g` do not. Never borrow an amount across a separator.
2. An explicit `without ghee` can follow a food without a comma. It must
   be excluded, not counted. A negation cannot authorize a different
   removal. A missing food hidden in a larger quote remains a failure.
3. `A small banana` retains one fruit and asks the member to confirm
   **Small · 101 g** or enter their own weight. Size alone is not a scale.
   `Change banana to 65g` is a weight correction, not a deletion followed
   by a second meal. Reconcile a split reply only with one existing named
   target and the same stated amount.
4. A slice entered as a slice takes precedence over a second ingredient
   reported only in grams. If two items are counted in slices, enter
   `Make that 2 slices` and check **Which ingredient should be 2 slices?**
   Select one, then try **Cancel change** on another edit. The other row
   must stay unchanged. In Meal details also check **Undo**. The selection
   is local to that exact draft and screened change; no second Luna turn
   or credit is needed. Changing the text or draft invalidates the choice.

Run `node --test --test-name-pattern 'conversational proposal|opted-in pilot|a Luna meal' scripts/test-nutrition.cjs scripts/test-food-resolution.mjs`
from `certain.fit/` for the no-provider regression cases. The expected
proposal has one piece of bread, one slice of Amul cheese, **some** cucumbers
and one onion. Keep all four cards editable. Do not invent a cucumber count,
bread weight or package choice. **Just planning** defaults to **Preview meal**;
**Close preview** changes neither diary nor recipes. **I ate it** enables
ordinary review; only **Save** records the meal. A validated preview still
uses one AI meal credit, not one per follow-up. Manual entry uses none.
On `I am planning on making rotis with 65g whole wheat atta and 4g ghee`,
confirm whether **Rotis** is the dish name or a separate food. Only the
member can remove the potential extra row. If a model skips **two rotis**,
do not treat a counted portion as a title. Preserve explicit values in
Hinglish and dictation, including amounts that precede the next food
without a spoken comma.

**Release and rollback.** The local pilot enables this mode for the
configured `gpt-6-luna` connection unless `FOOD_LOOKUP_MEAL_PLANNER=0`.
Hosted use requires explicit `FOOD_LOOKUP_MEAL_PLANNER=1` with OpenAI,
that model and the monetary settings above. Keep it off until sections
14–16 are installed, a recoverable backup and isolated restore are verified,
and the complete section 17 transaction in `supabase/schema.sql` is applied.
Include `app_meal_sessions` and then `app_meal_turns` in restores after
the owning clients. Verify RLS, service-only RPC access, the food request
meal link and cascade deletion. Deploy compatible API and disclosure first,
then the diary and supported native bridge. Older hosts retain local entry
and cache hits, not unmetered paid lookups. Turn off `FOOD_LOOKUP_PROVIDER`
as well as the planner flag to stop **all** new paid work. Do not clear the
usage tables or replay provider calls when rolling back.

**Deployment checks for the planner**

1. A catalogue revision is not proof of sections 15 and 16. Check the
   package and estimate tables, `app_food_jobs.package_domains`,
   `package_leader`, `photo_reserved`, `generic_leader` and their triggers.
   Stop on partial coverage or jobs with `state IN ('queued','running')`.
   Before each missing section, back up the current database and private
   objects and restore in isolation. Apply **only** that section through
   `COMMIT;` with the schema reload. Do not include notification SQL.
2. After section 17 verify service-only access to `meal_allowance`,
   `claim_meal_turn`, `finish_meal_turn`, `request_meal_foods` and the
   revised `claim_food_job`. Confirm `app_food_requests.meal_id` and both
   cascading ownership links. Check a new backup includes sessions and
   turns, even with no members using the planner yet.
3. If nutrition discovery uses a different OpenAI model, add
   `FOOD_LOOKUP_MEAL_MODEL=gpt-6-luna` in Production. Do not overwrite
   `FOOD_LOOKUP_MODEL`: the worker also uses it to claim existing jobs.
   If the planner-specific setting is absent, the shared model must be
   `gpt-6-luna`. No other model is accepted for planner turns. The same
   provider switch, key and spending ledger apply to both paths.
4. For write-only Vercel settings use `--build-env CERTAIN_VERIFY_OPENAI=1`
   and `--build-env CERTAIN_VERIFY_PLANNER=off` on a fresh production build.
   The second switch **checks**, not sets, the expected planner state.
   It verifies the actual provider configuration and that each monetary
   ceiling can accommodate five reads, a reply and an option request
   before other usage. It does not check remaining funds or raise a limit.
   Require both the settings and input-token success messages. No model
   response is generated. After enabling the project flag, repeat with
   `--build-env CERTAIN_VERIFY_PLANNER=on` and verify the hosted diary,
   disclosure, API authentication and service balance before TestFlight.
   Keep local-only manual logging available when AI is off.

### Hosted Luna diagnostics

Use the [local reader](../scripts/luna-diagnostics.mjs) from `certain.fit/`
on the operator Mac. Do not replay a member's request to investigate a miss.
These records are separate from section 17. An old credit receipt cannot
reconstruct a reply. There is no client or dashboard endpoint for the log.

1. In a private terminal run `node scripts/luna-diagnostics.mjs --list`.
   It uses the signed-in Supabase CLI and the local private key. It shows
   the latest 20 log IDs, UTC times, operations, results, issues, image
   decisions, durations and request IDs, without meal text or account IDs.
2. Match the time and operation. Run `node scripts/luna-diagnostics.mjs --id <log-uuid>`
   with the **first** column, not the request ID. This prints that one
   decrypted record to the terminal only. Do not redirect, screenshot or
   paste it into chat, telemetry, a ticket or a shared log. Compare `input`
   (current v2 text or lookup identity, not draft history) to `output`
   before validation. Malformed or incomplete output can be a string;
   `truncated` marks the 18,000-character cap. HTTP errors retain the status,
   not the provider error body. Check `issue.reason`, `validation`, `result`,
   `creditCharged`, `remaining`, `usage` and `responseId` when present.
3. Match `images` to `output.items` by index. `default` means Luna explicitly
   selected the generic Certain image. `missing` means null or omitted;
   `rejected` means an unsupported link; `not_applicable` is a kcal-only item.
   For `accepted`, check that an anonymous GET of **that exact approved asset**
   returns an image, decodes to at least 32 by 32 pixels and still renders
   after Save. Do not try rejected links. A missing link is not a rejected meal.
4. Expect one record per dispatched Luna `read`, `reply`, legacy `options`,
   `estimate`, `label_search` or `pack_photo`. Correlate by `mealId` or
   `jobId`. An approved legacy search and subsequent photo read are two calls;
   their shared `result` is the final job outcome. No record for typing,
   Apple preflight, a declined lookup, balance, close, cache hits or receipt
   replays. A failed write emits only a generic warning and never retries
   the paid request. A missing log alone is not evidence of a refund.

**Installation and rollback** (not required for each inspection):

1. Verify section 17, no queued or running food jobs, and `pg_cron` availability.
   Back up public tables and all private buckets and restore in isolation per
   the platform runbook. Rehearse [section 19](../supabase/luna-diagnostics.sql)
   against that restore. Never include ephemeral diagnostics in long-lived exports.
   Apply only `supabase db query --remote=xviqcnmvxxddnibnajko --yes -f supabase/luna-diagnostics.sql`
   and wait at least three seconds. Check RLS, account deletion cascade,
   no client access, a service writer with no ciphertext read privilege and
   one active `certain-luna-expiry` in `cron.job`. The reader excludes records
   at 24 hours; writes and the five-minute scheduled sweep remove expired rows.
   Check `cron.job_run_details` for a successful sweep even on idle days.
2. Only for a new installation, run `node scripts/luna-diagnostics.mjs --init`.
   It refuses to overwrite `~/.certain/luna-keys` (0700). Keep `private.pem`
   (0600) on this Mac, outside Git, Vercel and Supabase. From the linked project:
   `vercel env add LUNA_DIAGNOSTICS_PUBLIC_KEY --environment production --sensitive --yes < "$HOME/.certain/luna-keys/public.b64"`.
   Configure only the **public** key. Do not use a `VITE_` variable.
3. Release the diary, privacy notice and compatible API together from clean
   `origin/main` with `vercel --prod --yes --build-env CERTAIN_VERIFY_OPENAI=1 --build-env CERTAIN_VERIFY_PLANNER=on --build-env CERTAIN_VERIFY_LUNA_DIAGNOSTICS=1`.
   Require the public-key and non-generating provider checks. With a synthetic
   signed-in meal verify a single encrypted record, no raw answer in the
   credit ledger and no duplicate on replay. If necessary remove just the
   public-key setting and deploy fresh production to stop capture. Keep the
   expiry job and local key until the retention window has elapsed. Never
   reset credits, restore old diagnostics or enable the Mac pilot on Vercel.

### Browser pilot lookup

Use `npm run dev:food-pilot` from `certain.fit` and open **127.0.0.1**,
not a LAN address. Only Vite's `food-pilot` server installs the
[loopback middleware](../scripts/food-pilot-lookup.mjs). It injects a
`certain-food-pilot` marker into the diary page. The ordinary hosted web
preview remains local-only; it does not hold a WorkOS session. A signed-in
iPhone always uses its native bridge. Do not point the browser at the member
API with an operator credential or expose a public paid test route.

#### Private Luna diagnostics

This is a separate opt-in tool for **synthetic meals on the loopback Mac pilot**.
For signed-in app requests use [hosted diagnostics](#hosted-luna-diagnostics).

1. Stop only the pilot using the intended data directory. From `certain.fit/`
   run `FOOD_LOOKUP_LUNA_DIAGNOSTICS=1 npm run dev:food-pilot` or prefix the
   existing loopback `vite preview --mode food-pilot ...` command with the
   same setting. Preserve the launcher's `HOME`; changing it selects another
   database, cache and credit ledger. Never start a second writer on that
   directory. Diagnostics alone do not enable a provider or bypass consent.
2. Reload `/app/nutrition` at `127.0.0.1`. Check **Pilot diagnostics are on**
   before **Figure out Calories**. Only an enabled pilot and a page with that notice
   can opt a request into logging. The Mac classifier, balance checks,
   typing, manual entries and cache replays do not create response logs.
   Dispatched Luna meal turns and separate Luna food jobs do.
3. In a terminal with the same `HOME` run `open "$HOME/.certain/luna-diagnostics"`.
   Open the newest `<milliseconds>-<requestId>.json` locally. Compare `output`
   (Luna's structured answer **before** validation) with `validation` and
   `issue.reason`, `item` (1-based) and `field` when present. A
   `quantity_not_found_or_reused` points to an amount that cannot be matched
   once. `unaccounted_text` and `unaccounted_tail` mean the reading skipped
   source text. Provider errors record an HTTP status or failure category,
   not provider error bodies. A malformed model answer can appear as a string.
4. Correlate turns with `mealId` and `requestId`; inspect `durationMs`, available
   token counts and `responseId`. `result` is the final ledger decision.
   `creditReserved: true` and `creditCharged: false` on a failed first turn
   mean the held meal credit was released. Check `remaining`. A successful
   follow-up spends no additional credit. `unconfirmed` with a null charge
   means the ledger outcome is unknown: check the balance before retrying.
   Provider budget holds are separate. Do not clear the database to retry.
5. Direct requests include the submitted text. Keep them out of tickets, shared logs,
   analytics and source control. The private directory is `0700`, files
   `0600`, outside the web root and database. Records expire after 24 hours
   (swept every minute while running and at the next pilot startup if stopped).
   To erase them immediately, run `node scripts/food-pilot-diagnostics.mjs --clear`
   with the same `HOME`. Restart without the flag and reload to stop future
   capture. Neither operation resets credits or nutrition records.

**Apple Intelligence on the Mac.** Use the combined checkout, macOS 26+
with Apple Intelligence enabled and its on-device model downloaded, and
an Xcode installation selected with `xcrun --find swiftc` working.
Both Vite development and Vite preview in `food-pilot` mode compile the
[local Swift entry point](../../CertainApp/scripts/MealPreflightPilot.swift)
with the iPhone app's `MealInterpreter.swift`. Restart the pilot after
changing Swift sources or system model availability. Confirm the terminal
reports availability and the marker contains `data-apple="local"`.
The `cache` marker controls nutrition discovery, not Apple Intelligence.
No OpenAI key is needed for this check.

1. The client waits for the existing typing pause or submission. Only a
   local page advertising `data-apple="local"` can use the Mac transport.
   The server accepts same-origin JSON POSTs on `127.0.0.1` only. The
   preflight route passes text, edit labels and `extract: false` over
   stdin to a disposable local process. It never calls the nutrition RPC,
   persists the transcript or sends it to an external provider. Cancelling
   a draft cancels its request. Dictation and photo scanning are not
   provided by this adapter. A real WebKit handler always takes precedence.
2. The iPhone and Mac use Apple only for the intent check. A host with
   `mealPlanner` can request the separate Luna flow described above.
   The historical Apple extraction benchmark is not a production path.
3. Try “I had three chicks worth of meat with some sauce which was mild
   but still had the ginger taste.” Confirm the original text remains
   editable, the count needs clarification and no grams are invented.
   Try **Not included** on ginger. In developer tools look for the local
   `/__food-pilot/preflight` request, not `/resolve`, while details are
   missing. A model timeout stays local; if the Mac or native source is
   unavailable at startup, expect the ordinary typed pilot instead.

**Nutrition resolution is separate.**

1. Without a key the marker is `cache`. The server initializes isolated
   PostgreSQL in `~/.certain/food-pilot` on first lookup with the published
   snapshot and section 16 estimates. Use synthetic meals and only one
   server per directory. It never uses the production database, a member's
   IndexedDB, or their private food library. Receipts, consent and local
   budget reservations belong to the pilot's own test account.
2. To enable new lookups, leave this server running. In another terminal
   in `certain.fit/`, run `npm run pilot:openai`. At the hidden prompt enter
   a **separately authorized development key** from the
   [OpenAI dashboard](https://platform.openai.com/api-keys). Do not export
   a Vercel production secret, put a key in a `VITE_` variable, send it in
   chat or paste it into the diary. The [setup command](../scripts/setup-food-pilot.mjs)
   checks `responses/input_tokens` with synthetic text, not a meal. A
   failure creates no file. Success creates `.env.food-pilot.local` with
   owner-only permissions, never overwriting existing settings. This check
   does **not** prove there is credit for generation or permission to search.
3. Return to **Log meal**. Confirm the balance and select **Figure out Calories**
   explicitly. A previously local-only draft is not sent automatically.
   The pilot rereads settings for each request and retains the database.
   A new tab's `certain-food-pilot` marker should now say `openai`.
   The defaults use `gpt-6-luna`, `amul.com` and `blinkit.com` with a
   maximum of four discovery slots per credited meal. The ledger reserves
   $0.01 per generic estimate and $0.06 and two slots per retailer-enabled
   label job, capped at $0.12 daily and $0.50 monthly including planner turns.
   These are reservations, not invoices. The ledger does not see other
   installations or production spending. Keep a provider-side budget too.
   For custom settings use the values in rollout step 5 and the
   [source and label reservation rules](#required-web-search-for-a-new-label).
   Shell values take precedence over the file.
4. Check `50 g white bread`: 133 kcal and macros appear immediately,
   with zero discovery calls. Check `50 g sourdough bread` for a database
   hit, then try a different measured food absent from **both** stores.
   No paid discovery should start until **Allow once**. After the response,
   **Meal details** opens automatically. Change only the weight, then
   repeat in a new tab; require the same profile and no second dispatch.
   A timeout or a failed verification keeps the portions on the card.
   The API rejects non-loopback, cross-origin or non-JSON requests.
5. Try `2 boiled eggs, 54 g chicken salami, 32 g whole wheat bread,
   20 g Amul cheese`. Choose the actual cheese pack. On a cold cache,
   expect only chicken salami in the **Look up with OpenAI?** prompt.
   **No thanks** must not create a job. For a separate label miss try
   `20 g Amul cheese block`: a new branded result requires a completed
   web search and verifiable label evidence. Never count an estimate,
   unrelated pack or unsuccessful search as a verified label.
6. To stop new requests, set `FOOD_LOOKUP_PROVIDER=off` in the private
   file (remove overriding shell settings and restart if applicable).
   Open a new tab and confirm `cache`. Previously saved matches remain
   usable. Keep the database in place; deleting it resets the ledger.

### Resolving a blocked meal

On the ingredient card, name the ingredient and the problem. A missing food
profile is not a weight error. For `20 g chicken sausages, 120 g raw eggs`,
keep the sausage portion in grams and show the eggs separately. Do not ask
for a chicken cut or suggest plain raw meat. Keep explicit preparation when
given; otherwise look for the packaged product as sold.

1. Retry a temporary failure. Only after an unavailable or unsuccessful
   lookup or an explicit decline, offer **Find match** or **Enter label**.
   Manual entry needs calories per 100 g or 100 ml; leave unknown nutrients
   blank. Return to the same ingredient and tap **Log meal**. This replaces
   the unmatched row, not the meal.
2. For a [bone-in portion](#bone-in-portions), use the single weight the
   member knows. **Fix weight** is for a missing or invalid portion, not
   for a breakdown of the portion into meat and bones.
3. Verify that **Save** appears only after all issues are resolved. Run
   `ClientTabsTests/testMealLoggerResolvesMissingSausageNutritionWithoutAddingAnotherIngredient`
   with the local fixture. Its synthetic 200 kcal / 100 g label should give
   one 212 kcal entry with two ingredients. This is not a product reference.

### Diagnosing “Nutrition missing”

This message does **not** mean OpenAI failed. Identify the last step reached
before changing a credential or asking a member to retype a meal.

1. On a fresh test account, compare `bread`, `2 slices of bread` and
   `50 g multigrain bread`. The first two need a bread variety and measured
   weight. Choosing a variety preserves entered grams; a slice count is not
   a measured weight. Do not ask for a variety on breadfruit or bread pakora.
   Any unanswered question, even on a different ingredient, stops the whole
   draft before lookup. The first **Log meal** collects the ingredients;
   the next resolves the completed ingredients before opening **Meal details**.
2. Check the active `/foods/v2/catalog.json` and the payload named by its
   digest, not an unpublished local snapshot. A search suggestion such as
   Breadfruit is not an exact match for bread. White, whole wheat and
   multigrain bread have exact generic estimates even without the pilot's
   question metadata. Test typed names, choosing the variety, and a count
   with manually supplied grams. For other misses, distinguish the native
   signed-in `certainFoodResolution` bridge from the local pilot transport.
3. Check the target deployment, then run this aggregate query in a read-only
   session on the matching database. Do not export products, request IDs,
   accounts or provider responses. Counts are for retained records, not
   unique users. A cached match may need no new job.

   ```sql
   SELECT count(*) AS requests,
          count(*) FILTER (WHERE provider IS NULL) AS no_provider,
          count(*) FILTER (WHERE permission_id IS NOT NULL) AS consented,
          (SELECT count(*) FROM public.app_food_jobs
            WHERE started_at >= now() - interval '24 hours') AS jobs_started
   FROM public.app_food_requests
   WHERE created_at >= now() - interval '24 hours';
   ```

4. For an uncached, unbranded miss, `not_found` with a null provider means
   the server had no enabled service. Check **Production** variable names
   against [rollout step 5](#rollout-and-rollback). A key alone or a passing
   input-token check does not enable generation. Branded searches additionally
   need approved source domains. Configuration changes require a fresh
   production deployment.
5. After approved activation, use a synthetic, weighed, uncached food absent
   from both catalogues. Expect `needs_permission` before **Allow once**, then
   `pending` and a terminal result. A queued job may still be refused by the
   budget check. A started job is not proof of a valid answer: check for an
   accepted profile or an explicit failure. Verify **Use this estimate**
   appears for estimates, then discard without saving a diary entry.

### Bone-in portions

**Never require a second weight.** In the entry card, review and ingredient
editor, keep one editable portion. Choosing **Curry cut** must not clear it.
Sausages and other processed products never need a cut or a bone allowance.
If a member volunteers a measured portion, e.g. `350 g raw bone-in mutton
(240 g meat)`, use the 240 g directly. Do not estimate it again.

For a weight that includes bones, show **Bone-in estimate** when a supported
reference is matched. Apply the allowance to the portion once, not to the
catalogue, barcode data, personal label or any other ingredient. The scale
weight stays on screen. These are approximations; actual cuts vary.

| Reference | Assumption for the fraction used in nutrition |
| --- | --- |
| Raw mixed chicken, including curry cut | 68% (USDA NDB 05011, 32% bone). |
| Raw chicken breast, thigh, drumstick, wing | 80%, 73%, 67%, 54% respectively. Use the bone or bone/cartilage share in NDB 05057, 05075 (leg as a proxy for thigh), 05071 and 05105. Do not deduct skin and fat twice. |
| Stewed breast and drumstick | 82% and 64% (NDB 05065 and 05074). Do not use a raw reference for cooked meat. |
| Raw goat, including Indian mutton | About 66% meat, from 7.20 kg across 10.94 kg of mixed primal cuts in the study below. Not a dressing percentage. |

Sources: [USDA SR28, FOOD_DES.txt, refuse descriptions](https://www.ars.usda.gov/ARSUserFiles/80400525/Data/SR/SR28/dnload/sr28asc.zip)
and Ekambaram et al., [Mahabubnagar goat study, Tables 1 and 2](https://arccjournals.com/journal/indian-journal-of-animal-research/ARCC428).
The [portion helper](../src/client-app/nutrition/meal-input.ts) keys estimates
by the matched food reference. A missing nutrition match still needs a
compatible product or label, never a second weighing.

Ship the [private recipe validator](../lib/food-library.js) together with the
hosted diary. No database migration or new iOS binary is required. Run
`ClientTabsTests/testMealLoggerKeepsOneWeightForCurryCutThroughSaveAndEdit`
on the local fixture: `200 g raw chicken` → **Curry cut** → **Log meal**.
Expect one 200 g input, a 162 kcal estimate, and no extra confirmation.
Save and reopen. For half a serving expect 100 g displayed and 81 kcal.
Check the same portion from Home and a recipe made before this change.

## What can finish in 100 ms

Measure from each **Log meal** tap, **Apply**, or final transcript delivery to the
first painted result, and separately to the first frame where all lines
are resolved or need a member decision. Exclude time spent waiting for the
member; measure dictation-to-transcript separately. Proposed service target:
**p95 under 100 ms** on the oldest supported phone for both of these:

| Path | What must be visible within the target |
| --- | --- |
| Clear text, warm cache | Actual missing-weight prompts, preparation choices, or resolved ingredient nutrition and totals when all match. A spinner is not a local hit. |
| Complex text, cold cache or remote miss | The draft with the actual pending step indicated. Show completed local rows only after the measurement check. Measure time to final result separately. |

This is not a guarantee that every request completes in 100 ms. In a Mac
probe, the current parser, warm 383-food index and nutrition arithmetic took
0.088 ms at p95 (Node, 1,200 iterations over three three-item meals, without
UI). Eight calls to the current `MealInterpreter` on AFM 3 Core Advanced took
1,483–2,646 ms. Neither measurement is an iPhone screen timing. A mandatory
model call, network round trip or web search cannot meet a hard 100 ms bound.

Keep the index ready outside the submission path. Budget 20 ms for parsing
and validation, 20 ms for lookup and calculation, 40 ms for UI and 20 ms of
headroom. Time the entire interaction, not just these parts. If **all final
answers** must meet the deadline, limit the synchronous feature to already
parsed or simple input and warm local records. Unknown items must remain
pending or require manual entry.

Track these additional **proposed p95 targets** independently, not as a
promise that sequential stages add up to the same deadline:

| Measurement | Target |
| --- | ---: |
| Batch sent to Certain until a database-only match is painted | <500 ms |
| Apple preflight request to intent classification | <3 s |
| Authorized miss submitted to visible AI estimate, including queue time | <5 s |
| Authorized miss submitted to visible web-sourced result, including queue time | <10 s |

Separately track the share of submitted meals resolved entirely locally in
under 100 ms. Aim for 90% over time; do not count pending rows as resolved.

## On-device flow

**Ask what only the member knows before searching.** Preflight takes just
the current text, in-memory draft, explicit answers and built-in parsing
rules. No food index, personal history, database, network tools or Private
Cloud Compute. On supported devices use `SystemLanguageModel.default` for
intent only, not a model-generated `ready` flag. The app
derives questions from missing evidence, not from the model's confidence.

### Checking the handoff from words to a query

In **Nutrition → Log meal**, keep the Network panel open in the loopback
pilot. On an isolated iPhone, observe the fixture's `foods/resolve` requests
instead. Do not record a member's description. A local Apple `preflight`
is **not** a nutrition query.

1. Write `Hmm So I think I ate a few eggs and some slices of bread`.
   Tap **Log meal**. Verify two rows, **Eggs · a few** and **Bread · some
   slices**, with an editable original description and empty total weights.
   Repeat with `a few eggs and some slices of bread` and without Apple.
   Clear food names do not mean clear quantities. Never resolve, estimate
   or log a meal just because Apple returned `food` for the description.
2. Choose **2 eggs** and **2 slices**, then repeat by typing `two eggs
   and two slices` under **Answer questions** instead. Keep the two
   original rows. Show **2 eggs** and a standard 50 g each, with no size
   selection or mandatory weight field. The bread still needs a variety
   and slice basis or weight. Tap **Log meal** before answering: highlight
   egg preparation, with **zero** nutrition requests. If two different
   foods have slices, ask which one rather than updating both.
3. Reply `boiled eggs, 50 g white bread`. Continue to Meal details.
   Expect 288 kcal from the two local
   profiles, no lookup and no diary write. An estimate needs acceptance;
   only **Save** logs the meal.
4. Repeat with `a few eggs, some slices of sourdough bread`. Complete
   the eggs as above and enter 50 g for bread. On a cache miss the only
   eligible identity is `sourdough bread`, as sold, IN, g. Neither the
   sentence, `few egg`, `some slices`, a portion nor a model's proposed
   search string belongs in the request. Stop before **Allow once**.
   An alternative like `toast or bread` must be clarified, not searched.
5. Try `some slices of Amul cheese`: the shape distinguishes a slice from
   a block, but there is no count. Check that the card asks for a portion
   and does not request a pack. Compare `2 scoops of Amul whey` with no
   local label: only the next **Log meal** may check that pack. Never infer
   a conversion from a bare serving size. Add `80 g boiled broccoli` to a
   counted package with no local conversion: first match the broccoli
   locally. Check only the package. Another unresolved question on any
   row must still block dispatch.
6. Enter `Had a few eggs along with salami. Had a slice of bread with amul cheese`.
   Expect four rows in order; one slice belongs only to bread. Pick
   chicken, three pieces and 18 g each: only the salami changes, to 54 g.
   Compare `1 tbsp olive oil, 1 tbsp mustard oil`. Confirm the offered
   USDA bases (13.5 g and 14 g); the preview is 243.1 kcal. A unit without
   a number is still missing a count. Confirm the original household
   measure stays visible. Never silently use a generic slice for Moreish.

For a repeatable check use `npm run test:nutrition`, the isolated
`ClientTabsTests/testWholeMealKeepsTheBreadSliceSeparateFromCheeseAndSalami` and
`ClientTabsTests/testMealLoggerKeepsVaguePortionsUntilAnExplicitCorrection`
journey above. In WebKit the selectable counts are exposed as switches
(`aria-pressed`); check **Number of whole eggs** is 2, **Eggs (g)** is
absent and **Bread (g)** is empty before the reply, not just the wording
in the original description.

### Screening and matching

The [shared guard](../lib/meal-guard.js) checks the entire message before
Apple and checks product and brand separately on the server. The API never
accepts a client-supplied verdict as authority. The [decision policy](../src/client-app/nutrition/meal-preflight.ts)
applies to typed and dictated descriptions, answers and edits:

| Decision | Behaviour |
| --- | --- |
| `BLOCK` | Reject unrelated or unsafe requests, including mixed tasks. No draft or lookup. |
| `LOCAL_ONLY` | Ask for food-only text when personal or medical details are present. A malformed reply or timeout cannot authorize a lookup. Old lookup results and permissions cannot authorize this revision. |
| `CLARIFY` | Ask for a food name when intent is unclear, or keep valid rows and ask for the missing detail. A weight-only correction needs an unambiguous existing target. |
| `ALLOW` | Eligible for review, **not** external consent. Match locally first. Keep the signed-in resolver, single-use permission, per-member limit, global budgets and separate estimate acceptance. |

When the host reports that no on-device model is supported but a resolver
is connected, the typed path still checks the whole message. After local
matching, every unresolved row must be a literal supported food name or
an exact structured choice. A known apple must not prevent checking a
missing bread. Weight-only, unparsed, personal and calorie-only inputs
cannot become provider requests. This narrower path is not a fallback for
a timeout, malformed model output, or a non-food or sensitive verdict.

1. **Extract once, without food data.** Use [`parseMeal` and `editMeal`](../src/client-app/nutrition/meal-input.ts).
   Keep stable line IDs, original text spans, name, optional brand/product,
   cut, preparation, amount, unit and any volunteered pack context. Prewarm
   an empty session when the visible logger requests capabilities. Start
   screening after 350 ms of settled input, or immediately on submit. Reuse
   only the exact text and edit context. Cancel on change or dismissal;
   never reuse a session containing another prompt. Allow at most five
   seconds for the response. Ignore stale results and keep the same editable
   form on an unsupported phone.
2. **Validate the entire draft in code.** Reject a reading that omits
   `some oil`; a model-supplied number without an input span or
   member edit is not a measurement. Reject empty names, ambiguous assignments
   (`rice and curd 100 g`), missing units, invalid amounts and unparsed text.
   Keep the current 1–40 lines and 0.1–5,000 per line, converting explicit kg
   to g. For bone-in cuts, one measured weight is sufficient.
   Keep counts, spoons and cups independently of the nutrition basis. Use an
   explicit total, a stated weight per item, a matching printed pack fact, or a
   member-selected [food-specific reference](../src/client-app/nutrition/portion-references.ts)
   from [USDA SR Legacy food_portion.csv](https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip).
   Counted whole eggs default to the large edible portion: 50 g raw
   (171287) or hard-boiled (173424), 46 g fried (173423). Ask for unknown
   preparation before resolving. Changing it replaces the reference,
   not a member's total or stated per-egg weight. **Use my measured weight**
   switches to grams without shells. Do not apply this rule to whites,
   yolks, pieces of an egg or an unspecified count such as `a few`.
   Match the exact food, preparation, portion modifier and unit. Accept ml
   only on a compatible volume basis; never assume density. If a unit conflict is only discovered at match time,
   ask for the correct unit rather than substituting a number or calling AI.
3. **Clarify known ambiguities locally.** A small set of input rules covers
   common cases without any nutrition records: `rice`, `chawal` and `चावल`
   require the weighing state, plain chicken needs a cut when unspecified, and
   bone-in weight is not edible weight. Require evidence from the same line
   or an explicit answer. Never borrow `cooked` from the adjacent ingredient.
   Show all missing fields together. Apply a reply like `after cooking,
   30 g curd, 8 g oil` to the pending fields by line ID; ask if its target
   is unclear. Recheck the whole draft without a second model call for taps.
   Keep uncertain or omitted phrases visible for correction.
4. **Resolve only a complete draft.** The sole pre-weight exception is the
   [counted package check](#counted-packages-and-complete-labels). Ordinary
   nutrition resolution accepts measured lines, not raw prose. Do not wait
   for catalogue loading to show missing fields. Apply this boundary to
   dictation, follow-ups and the path from typed text to label scanning too.
   An amount-only edit reuses the matched profile; changing identity or
   preparation invalidates that match. Revalidate before any new lookups.
5. **Match by identity, not similarity alone.** Filter out incompatible
   preparations, variants and units before ranking. Prefer the member's exact
   saved product or explicit personal alias, then an exact published profile,
   then a still-valid private discovery with its evidence label. Use GTIN and
   market when present; otherwise match normalized brand, product, variant,
   cut, preparation and edible/unit basis. Never include portion weight in
   food identity. Keep distinct portions even if they share one lookup.
   Reuse the [Unicode-aware index](../src/client-app/nutrition/catalog.ts).
   A fuzzy hit or model search term suggests choices, not a binding.
6. **Handle ambiguity revealed by the catalogue.** Two different package
   variants may still match the validated description. Offer their names or
   a barcode scan before spending on external lookup. A database-free pass
   cannot know the list of actual products. A meal like `homemade dal` is not
   dry lentils. Prefer the member's recipe; otherwise offer an explicit
   assumption-labelled estimate or ask for ingredients. Do not publish a
   household recipe as a product. Reuse `portionNutrition` and `recipeNutrients`
   for final arithmetic. Missing nutrients stay unknown, not zero.

### Worked example: rice and chawal

Store **one rice family, many names and a separate profile for each
variant and preparation**. Store the portion on the meal line, never in
the lookup key. These are two existing USDA references for *plain long-grain
white rice*, not universal values for all rice.

| Layer | Example | What it determines |
| --- | --- | --- |
| Family | `rice` | Groups related foods for search and reporting; has no calories. |
| Alias | `rice`, `chawal`, `चावल` → `rice` | A reviewed name can point to a family without selecting a preparation. Preserve language/script and allow multiple candidates, not one global winner per string. |
| Profile | `in-white-rice-long-grain-dry` → USDA 169756; `usda-169757` → USDA 169757 | Stable IDs for dry and cooked white rice respectively. Each revision has its own source, edible basis and nutrients per 100 g. Brown rice, a branded variant or rice with oil is not an exact match to either. |
| Meal line | `lineId`, selected `foodId`, revision, `amount: 100`, `unit: g`, nutrient snapshot | Counts one measured portion. Switching language does not create a food. Switching preparation changes the profile; changing grams only rescales it. |

During preflight, extract the name and preparation independently.
For rice, `raw`, `uncooked`, `dry` and `kaccha` mean weighed before cooking;
`cooked`, `steamed` and `paka hua` mean after. Match complete words, so
`uncooked` never triggers `cooked`. An explicit weighing statement such as
`I cooked rice, weighed 100 g before cooking` describes a dry weight. Do not
apply this synonym rule to every food. Explicit wording or an inline choice
wins over model hints, previous choices, popularity and cache order. Conflicting
qualifiers require clarification.

| Input | Proposed result for the plain white rice example |
| --- | --- |
| `chawal 100g` or `rice 100g` | Ask **When did you weigh it?** `Before cooking` / `After cooking`. No lookup or calorie preview until answered. |
| `raw rice 100g` | State explicit. After preflight, select the dry profile, 365 kcal. |
| `cooked rice 100g` | State explicit. After preflight, select the cooked profile, 130 kcal. |

Show the assumed variety and state in the editable row after preflight.
Also enforce the state requirement on the family when matching, so even a
partial cache containing only dry rice cannot silently settle `chawal`.
A previous choice is not evidence for this serving. If the selected state is missing locally,
request **that state only**. A missing fact about the user's weighing cannot
be recovered by web search. Never infer cooked weight from dry grams without
the actual cooked yield.

If several mentions occur in one message, keep their line IDs distinct.
Reuse one lookup per identical resolved profile, not one portion per family.
For a possible restatement (`100 g chawal, I mean rice`), clarify if needed
rather than silently double-counting or merging two separate portions.

## One server request for the misses

If every line matches locally, make **zero meal lookup requests**. Otherwise
send one authenticated `POST /api/mobile/foods/resolve` for up to 40 distinct
unresolved identities. No separate ping, per-item HTTP call or initial
download is required on this path. Example for the corrected meal above:

```json
{
  "requestId": "a886f291-7689-4537-82b1-05d461732e4e",
  "items": [
    {
      "key": "4b2b94fa-b991-4c9e-96f6-38ab6a48fe65",
      "market": "IN",
      "brand": "Licious",
      "product": "boneless chicken breast",
      "preparation": "raw",
      "unit": "g"
    }
  ]
}
```

`key` maps back to one or more local line IDs. A cut or variant is part of
`product`. For **Allow once**, send a new request ID and only the previously
unresolved items with unchanged keys and `consent: { "requestId": "<first UUID>",
"provider": "openai" }`. The authorization is single-use for ten minutes.
No consent field is accepted in place of a prior database check. Portion weights stay on the
phone. Use a capability-gated, dynamically resolved WebKit reply handler
and the same native session, origin, frame and active-account checks as
[`certainFoodLibrary`](member-api.md#private-food-library). Swift supplies
the WorkOS token. Older clients keep local review and manual entry.

1. The [mobile router](../api/mobile/index.js) authenticates, validates and
   canonicalizes the batch. One transactional Supabase RPC checks current
   published identities, allowed private results for this member, and
   existing work. A database failure is **not** evidence of a miss. Return
   exact matches or choices before considering a provider. Never fall back to
   a generic ingredient as if it were the requested brand.
2. For a real miss with permission, create or join a durable lookup job in
   that transaction. Key retries by account + request ID + item key, reject
   reuse with a different payload, and deduplicate concurrent work by
   normalized identity and permitted scope. Public product research may be
   shared internally; never coalesce private recipes or personal labels
   across accounts. Do not hold a database lock during provider calls.
3. A server worker claims the job with a lease, rechecks for an existing
   result, and reserves a bounded spend before external work. Try permitted
   label/reference sources first. A server-side `lookupFood` adapter
   returns `matched`, `estimate`, `unavailable` or `not_found` in one
   schema. Select the adapter and model with `FOOD_LOOKUP_PROVIDER` and
   `FOOD_LOOKUP_MODEL` (e.g. OpenAI first). `off` disables new paid work,
   not cache reads. Pin the chosen configuration to the job. Provider keys,
   per-member limits and a global spending ceiling belong on the server.
   If a capability is unsupported, return `unavailable`. Web search is a
   separate, metered tool for an unresolved product, not every model request.
   No automatic paid provider cascade. Handle timeouts and rate limits with backoff; use
   provider idempotency where available, and reconcile uncertain charges
   before retrying. Cache definite misses briefly, not transport failures.
4. Verify identity, source evidence, reuse rights, serving amount, units and
   plausibility before storage. Keep source URL or label reference, checked
   date, method, model/version if applicable and review status. Normalize a
   declared serving to 100 g or 100 ml once. Do not promote a plausible AI
   answer to a verified label. Store the result and complete its job in one
   transaction **before** reporting success. Reuse a permitted, current
   discovery on a repeat miss without another paid call. Only the explicit
   reusable projections above may cross accounts. An AI estimate never
   becomes a verified match or public catalogue entry.

Return results keyed by `key`: `matched` with profile, source and revision,
`choice` with alternatives, `needs_permission`, `pending` with client backoff,
`estimate` with assumptions, `not_found` or `unavailable`. Return partial
results promptly. Use `GET /api/mobile/foods/resolutions/{requestId}` for
this account only; check pending items once per batch with backoff while
visible, never resubmit the paid lookup to poll. One initial request does
not mean one database write, one provider call, or one round trip for a
long search. If consent is missing, check Certain only; a deliberate opt-in
uses a new request ID for only the remaining misses.

**Privacy:** Obtain permission for the named external service before sending
anything to it. Recheck the grant at dispatch and on a provider change;
an `allowExternal` flag alone is not consent. Send only necessary product
fields, not a transcript, meal history, personal recipe, photo, audio, user
identifier or coach data. Keep credentials out of WebKit. Do not log raw
queries or model responses. Respect source-specific retention and publishing
terms; if reuse is prohibited, do not copy the data into the master.

## What survives a discarded meal

| Record | Ownership and lifetime |
| --- | --- |
| Draft | Local, editable, versioned in memory. Discard removes it. No diary, recipe, favourite or meal event is written. |
| Discovery | Supabase stores allowed normalized evidence independently of the draft. The phone silently upserts the returned revision into a separate account-scoped IndexedDB cache, not the member's saved-food list. Unverified results are labelled, expire or are invalidated, and never overwrite a reviewed record. |
| Published food | Supabase is authoritative. Only source-checked, reusable records approved for publication enter the shared catalogue. Publish immutable revisions and keep aliases separate from member preferences. A review can merge duplicates, correct or retire a food. |
| Personal library and diary | Explicitly confirmed labels, personal corrections and saved recipes use the existing private outbox. Only saving a meal writes a diary snapshot. Future catalogue corrections do not alter old logs. |

Persist the random request ID outside the sheet before dispatch. If a reply
is lost or the app closes, read the status by ID on resume. This GET can
recover a finished discovery but never start one. If no job was accepted,
only retry the POST for a still-active draft with the same ID and payload.
Expire account-scoped receipts after the retry window; the food record has
its own lifetime. Apply a response to the visible draft
only if account, draft version, line ID and identity still match. Discarding
the draft stops UI updates, not already accepted discovery work. An explicit
**Not my product** report invalidates that private association;
it is not the same as discarding dinner. A user correction stays private.
Clear account-scoped data on deletion and isolate it on sign-out. Never
infer public approval from a lookup, a save or popularity.

For offline label entry, a confirmed label can use the existing private
sync queue. The server already has cloud discoveries; do not upload a
second, client-edited copy as authoritative. A missing offline food stays
editable with scan, manual entry or retry. Do not start new paid searches
for an abandoned offline draft when connectivity returns.

**Supabase boundaries:** Keep published food IDs, per-100 revisions and the
change feed separate from lookup jobs and review candidates. Index the
approved barcode/market and normalized aliases plus preparation. Store
account-scoped request-to-job links separately so deleting an account can
remove private history without deleting independently sourced public facts.
Restrict writes and review to authorized server roles; phones cannot publish.
The existing `app_food_library` stays private. Before allowing a new evidence
type in saved meals, version the [client snapshot](../src/client-app/nutrition/model.ts)
and [server validator](../lib/food-library.js) together. A new AI estimate is
neither a manual label nor an existing curated `ai_upper_estimate`.

## Keeping phones in sync

**Keep sync off the critical path.** The cloud is authoritative; a phone
is a last-known-good replica, not guaranteed current while offline. On app
start, foreground or reconnect, coalesce refreshes across Nutrition and
the Home sheet. Revalidate when due (start with 15 minutes) or when a
resolution reports a newer published revision. This is independent of meal
input. Typing never starts a lookup. On submission, missing measurements
block ordinary resolution; only the named-package exception above can
retrieve a printed portion definition.

**Start with a snapshot.** The v2 seed has 437 entries, 215,151 bytes of JSON,
35,591 bytes with gzip level 6. Keep the [existing manifest and digest check](../src/client-app/nutrition/catalog-cache.ts)
for bootstrap and recovery. Generate a versioned, approved-only projection
from Supabase, not a database hash computed on every request. Serve a
conditional `GET /foods/v2/catalog.json` with `If-None-Match` using the last
ETag. `304` means no work; `200` returns the schema, published revision,
count and SHA-256. Derive `/foods/v2/india-<sha256>.json` from that digest.
The static seed can omit the publication revision before migration. Upload the snapshot before
switching the manifest. Validate digest, schema, count and unique IDs in
staging before replacing the active index. A failed refresh leaves it intact.
Keep v1's URL and preparation schema for old clients.

**Future scaling, not a current endpoint:** use a continuation token as changes grow. Record published changes
from the start. When snapshots become expensive, allow the manifest to
advertise `GET /api/mobile/foods/changes?after=120&through=147`. Return
ordered `upsert` and `remove` events (including alias changes), the last
returned revision and an opaque `next` token. Continue with `?cursor=...`.
The server binds the token to the schema, scope, fixed upper revision and
last event; cap pages by rows and bytes. Avoid offset pagination.

- Serialize publication per catalogue: increment a transactional counter per
  event under the publication lock, committing the profile, immutable event
  and head together. A plain sequence can be assigned out of commit order.
  A batch must expose its head only after all its events commit.
- Stage pages and their resume tokens together in IndexedDB. Reject gaps,
  stale responses and malformed pages. On completion, atomically swap the
  validated generation and its cursor, then notify both views. A change
  published during pagination belongs to the next refresh. Expired cursor,
  incompatible generation or lost history: fetch a compatible snapshot.
  Replay safely by food ID and revision, retaining removal revisions.
- An individual lookup may be newer than the mirror. Keep it in a local
  overlay until sync catches up; never let an old page overwrite it or let
  it advance the feed cursor. Remove stale associations on supersession or
  retirement. The private `sync/food-library` cursor is unrelated.

## Editing and deleting a logged meal

Use a fresh synthetic member for each journey. **Recipes** holds reusable
copies, not the day's log. Test the actual diary entry after **Save**:

1. **Nutrition → Diary:** Log `100 g cooked rice`, enable **Save to Recipes**
   and save. Reopen the 130 kcal entry. Choose **Edit meal**, change the weight
   to 150 g and tap **Save changes**. Reload the diary: there should be one
   195 kcal entry. Choose **Delete meal → Cancel** and check it is still there.
   Confirm **Delete meal → Delete**. The day's totals should return to their
   starting values and **Recipes** should still show the 130 kcal portion.
2. **Home → planned meal → Had something else:** Repeat the log. Reopen the
   **Swapped** meal from Home and from Nutrition. The logged portion and its
   actions must appear above the coach's ingredients, even for a long recipe.
   Edit the grams from Home and check the updated amount in Nutrition. The
   original slot, meal ID and plan versions stay attached. If there are two
   logged swaps for that meal, deleting one keeps the other **Swapped**.
   Deleting the last one returns the coach meal to **Planned**, not **Logged**.
3. **Shared storage:** With the same account's diary open in two views,
   start editing in one and save a change or delete in the other. Saving the
   older draft must report the conflict, not overwrite or recreate the entry.
   Verify that the daily summary reaches Home before its sheet closes.

## Acceptance checks

| Scenario | Required result |
| --- | --- |
| Complete description, e.g. `100 g cooked rice, 30 g curd, 8 g mustard oil` | First **Log meal** reveals all three rows in the same card without looking anything up. Next tap opens **Meal details**. Closing it preserves edited amounts and scroll position without saving. |
| `150 g dahi, 40 g oats, banana`, including an AI response omitting banana | Ask for banana grams even with a cold cache. Instrument zero draft-triggered index, disk, network and paid calls before correction. |
| `chawal 100g, curd and some mustard oil` | Show rice state and both missing weights together in the card. Partial answers and retries trigger no food lookup. After the final answer, **Log meal** opens the review dialog; **Save** alone writes the diary. |
| More than one question on an ingredient, or a missing weight below the fold | On retry, scroll to the first incomplete row and focus the control corresponding to its error. Keep **Log meal** pinned and all other answers intact. |
| Clear a weight while the lookup permission prompt is open | Name the missing amount and disable both **Allow once** and **Save**. Restoring the weight does not grant permission. |
| `350 g raw bone-in mutton, some mustard oil` | Keep 350 g. Only the oil weight is missing. Once supplied, show a bone-in estimate without requesting another weight. |
| `20 g chicken sausages, 120 g raw eggs` | No cut prompt, no bone allowance and no pack field. A missing sausage label is a nutrition issue, not a weight issue. |
| `chawal 100g`, `rice 100g`, `raw rice 100g`, `cooked rice 100g` | Ask on the first two even with only one cached state. Resolve 365 vs 130 kcal for the two explicit white rice profiles. Repeat with reversed index order, a conflicting model hint and a previous personal choice. |
| `100 g kaccha chawal`, `100 g paka hua chawal`, `100 g uncooked rice` | Resolve before, after and before respectively. `I ate 100 g rice` still needs a weighing-state question. |
| `100 g cooked rice, 50 g cooked chawal` as two confirmed portions | One profile lookup, two lines, 195 kcal total. Changing the second line to dry must not change the first. |
| Correct a recipe's weighing state after reopening it | Reopen the 219 kcal rice, curd and oil recipe. Apply `actually raw rice` to correct the original measurement. The same 100 g must use the dry profile and show 454 kcal for this copy. The saved recipe remains 219 kcal. Replacing a cooked serving with a different raw ingredient instead requires a new measurement. |
| `150 g homemade dal` | Never use dry lentils just because the model suggested `dal`. |
| Two unknown products, one repeated, plus known foods | One batch with two identities. Distinct portions kept. If all are cached on repeat, zero requests. |
| Two phones request the same shareable product, then one discards | Join the same eligible job. No duplicate active provider work, no cancelled meal saved. Only approved data becomes searchable by everyone. |
| Cancel, edit, switch account, lose a response or report a wrong result | Preserve eligible discoveries without changing stale drafts or another account. A disputed match is not automatically offered again. |
| Interrupt a page, retry it, publish mid-sync, delete a food, expire a cursor | No skipped changes, resurrected rows or lost private edits. Old diary snapshots remain unchanged. |
| Offline, no Apple model, consent declined, provider down or budget exhausted | Manual logging stays available in the loaded app. No silent third-party call, invented values or false completion. |

Record aggregate local-hit rate, incorrect-match corrections, duplicate
provider work, search cost and p50/p95/p99 time to first result and full
resolution separately. Segment warm/cold, model-assisted, network and
offline paths. Report missed deadlines as well as completed requests.
Use synthetic fixtures, not member transcripts.
