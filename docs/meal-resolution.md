# Meal logging: validation, food discovery and sync

**Implementation and rollout guide, not a deployment record.** The phone owns the draft.
Supabase owns reusable food records. A lookup can discover a food without
recording that somebody ate it. **Save** in Meal details is the only action that logs
the meal; **Save to Recipes** remains optional.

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
   and `npm run test:estimator`. The database suite installs section 14 twice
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
   web lookup requires `FOOD_LOOKUP_SOURCE_DOMAINS`, comma-separated exact
   hostnames with permission for reuse; no domains means no brand searches.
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
| 1. Lock down the examples | In [the nutrition suite](../scripts/test-nutrition.cjs), separate preflight expectations from post-match nutrition. Count calls at the resolver boundary. | A missing measurement anywhere, even an ingredient omitted by Apple, produces questions and **zero** draft-triggered food lookups. Partial answers still produce zero. |
| 2. Separate parsing from matching | Make the parser and edit reducer operate on text and draft lines only. Return either `needsAnswers` with questions keyed by line ID or `ready` with validated lines. Only the latter can enter resolution. | Clear input works without Apple. Model hints never invent grams, omit text or override explicit preparation. A late reply cannot replace a newer draft. |
| 3. Add inline clarification | Keep the description, extracted rows and answers inside one scrollable card. Pin **Log meal** outside its scroll area. On tap, reveal the rows, jump to an error, or open Meal details once ready. | No retyping, duplicate rows or calorie preview before validation. Corrections, undo and cancelling work from both Nutrition and the Home sheet. |
| 4. Connect the local catalogue | Add reviewed single-ingredient preparation profiles and aliases to v2. Match only compatible records and ask separately about product variants discovered during search. | `rice` and `chawal` ask; explicit dry and cooked weights resolve differently. A gram-only edit rescales locally. A missing cooked record never selects a dry one. |
| 5. Verify on phones | Exercise the examples below with Apple available, disabled or unavailable, a cold or warm index, and delayed responses. Keep the existing meal-edit and Home meal-swap journeys. | Measure the [latency targets](#what-can-finish-in-100-ms) on supported iPhones. Compare saved meals and recipes before and after the update. |

Start with one end-to-end example: `chawal 100g, curd and some mustard oil`.
Selecting **After cooking** must not start a lookup while either weight is
missing. Accept `30 g dahi, 8 g oil` against the pending lines. Tap **Log meal**
to resolve the three foods. Change rice to 150 g, undo and save once. Repeat
without Apple Intelligence and with an Apple reply that drops the oil.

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
| [Meal input](../src/client-app/nutrition/meal-input.ts) and [Apple input hook](../src/client-app/nutrition/use-meal-input.ts) | Separate extraction, whole-draft validation and lookup. Use the same gate for a new meal and follow-up edits. Do not await Apple for unambiguous measured text. |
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

**3. Native iOS and activation.** A new TestFlight build is needed for
authenticated food discovery, not for the hosted validation improvements.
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
your meal** heading, one text field, dictation and label scan. No suggested
foods or instructional copy. After the first tap, the same card expands and
scrolls down to every ingredient, even if the input is already complete.
**Edit text** scrolls back. Keep **Log meal** visible and tappable while
scrolling and with the keyboard open. An invalid retry scrolls to, labels
and focuses the first missing or invalid field. Answering the last question
does not start a lookup by itself.

> 200 g raw Licious boneless chicken breast, 100 g cooked rice, curd and mustard oil

Show **Curd [  ] g** and **Mustard oil [  ] g** together. Preserve the other
two lines. Accept `30 g curd and 8 g oil` by voice, text or inline edit.
Until the last missing measurement is fixed, do **not** search even for the
chicken or rice. On the next valid **Log meal** tap, open **Meal details**.
If only the chicken is unknown, show the other three results immediately,
request permission in that dialog and resolve just the chicken. Never show a
partial sum as a complete meal total.

```mermaid
flowchart TD
    A[Describe meal in slide-up card] -->|Log meal| B[Scroll to ingredients in the same card]
    B -->|Log meal| C{All lines measured and known ambiguities answered?}
    C -->|No| D[Scroll to and focus the first missing detail]
    D -->|Correct in place| B
    C -->|Yes| V[Open Meal details dialog]
    V --> E[Search private and published indexes in memory]
    E -->|Multiple compatible records| F[Ask which product matches]
    F --> B
    E -->|Hit| R[Editable review]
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
review editable while other rows load. Enable Save only when all lines have
valid measurements and usable profiles and the member has accepted any
estimates. Never reopen a dismissed sheet.

### Resolving a blocked meal

In **Meal details**, name the ingredient and the problem. A missing food
profile is not a weight error. For `20 g chicken sausages, 120 g raw eggs`,
keep the sausage portion in grams and show the eggs separately. Do not ask
for a chicken cut or suggest plain raw meat. Keep explicit preparation when
given; otherwise look for the packaged product as sold.

1. For a missing match, use **Find match**, **Scan label** (on supported
   iPhones) or **Enter label** on the affected row. **Add nutrition** opens
   that ingredient when it is offscreen. Manual entry needs calories per
   100 g or 100 ml; leave unknown nutrients blank. Check the portion and
   tap **Apply changes**. This replaces the unmatched row, not the meal.
2. For a [bone-in portion](#bone-in-portions), use the single weight the
   member knows. **Fix weight** is for a missing or invalid portion, not
   for a breakdown of the portion into meat and bones.
3. Verify that **Save** appears only after all issues are resolved. Run
   `ClientTabsTests/testMealLoggerResolvesMissingSausageNutritionWithoutAddingAnotherIngredient`
   with the local fixture. Its synthetic 200 kcal / 100 g label should give
   one 212 kcal entry with two ingredients. This is not a product reference.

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
| Apple interpretation request to validated extraction | <3 s |
| Authorized miss submitted to visible AI estimate, including queue time | <5 s |
| Authorized miss submitted to visible web-sourced result, including queue time | <10 s |

Separately track the share of submitted meals resolved entirely locally in
under 100 ms. Aim for 90% over time; do not count pending rows as resolved.

## On-device flow

**Ask what only the member knows before searching.** Preflight takes just
the current text, in-memory draft, explicit answers and built-in parsing
rules. No food index, personal history, database, network tools or Private
Cloud Compute. On supported devices use `SystemLanguageModel.default` for
literal extraction, not a model-generated `ready` flag. The app derives
questions from missing evidence, not from the model's confidence.

1. **Extract once, without food data.** Use [`parseMeal` and `editMeal`](../src/client-app/nutrition/meal-input.ts).
   Keep stable line IDs, original text spans, name, optional brand/product,
   cut, preparation, amount, unit and any volunteered pack context. Apple
   Intelligence can identify ingredients and missing amounts on a settled
   draft while the member types. Run it only on-device after a 400 ms pause on complex text, and discard
   stale replies. Reuse its result for the same draft revision. For simple
   fully covered clauses, parse locally without waiting for a model. For
   uncertain clauses, wait for extraction or ask the member to split them.
   An unsupported phone still gets local parsing and the same editable form.
2. **Validate the entire draft in code.** Preserve every literal clause even
   if Apple omits `some oil`; a model-supplied number without an input span or
   member edit is not a measurement. Reject empty names, ambiguous assignments
   (`rice and curd 100 g`), missing units, invalid amounts and unparsed text.
   Keep the current 1–40 lines and 0.1–5,000 per line, converting explicit kg
   to g. For bone-in cuts, one measured weight is sufficient.
   Accept explicit ml only on a compatible volume basis; no household measures
   or assumed density. If a unit conflict is only discovered at match time,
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
4. **Resolve only a complete draft.** One function accepts measured lines,
   not raw prose. It is the first place allowed to access a food index, disk,
   barcode service, database or cloud provider for this draft. Do not wait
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
   discovery on a repeat miss without another paid call. Unreviewed shared
   candidates stay internal; they do not become another member's match.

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
input. Typing or submitting an incomplete meal triggers **no** sync, local
food search or remote lookup.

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
