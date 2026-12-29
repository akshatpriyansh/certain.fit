# Intelligent food clarifications: implementation plan

**22 December 2026. Shared question guide and consented Luna suggestions. Not a deployment record.**

The member should be able to type `bread`, answer what only they know and
save without rewriting the meal. OpenAI proposes reusable **choices**. Apple
Intelligence screens the message on the device. Certain decides which fields
are missing, validates the answers and calculates the nutrition. The member
chooses; a model never decides what they ate.

**First deliverable:** make bread work offline from entry through Save, then
prove the same design on 25 families. Expand to 100 and then 500 reviewed
families before general release. Do not wait for an online long-tail service
to make everyday foods useful.

### Testing the shared guide

The normal app bundle uses `createFoodGuide` with the reviewed question and
alias snapshot. The Nutrition tab and Home swap sheet both instantiate the
same `MealLogger`. Test them from a normal `npm run build` first. This
does not enable a paid provider, publish package profiles or install a
database. The standard build must contain the guide but **not** the
standalone pilot's sample makhana estimate or its four inspected pack
fixtures. Publish the [private recipe validator](member-api.md#private-food-library)
before the updated hosted diary. No table migration is required for
confirmed serving units.

### Trying the local pilot

From `certain.fit/`, run `npm run dev:food-pilot`. It opens `/app/nutrition`
on loopback. Use a fresh browser profile and synthetic meals. For a local
WebKit build, use `node_modules/.bin/vite build --mode food-pilot --outDir
dist-pilot` in an isolated source copy, serve `/app/*` from `app.html`, and
follow `CertainApp/AGENTS.md` with a disposable iPhone and a fresh coaching
fixture. Do not deploy that directory. Restart in normal mode to turn the
pilot transport off. The question set and USDA bread estimates work in both
modes. Only the pilot adds local demonstration labels and its own resolver.

On a supported Mac the local server also connects the browser to
[Apple Intelligence](meal-resolution.md#browser-pilot-lookup) for intent
classification only. Apple does not extract food quantities or suggest options.

The pilot covers the first 25 families and the additional 25 in the review.
The option index is built once, separately from nutrition. It works without
Apple Intelligence, a network response or a warm food catalogue. The
[loopback pilot](meal-resolution.md#browser-pilot-lookup) also checks its
own isolated database. To enable new **nutrition** lookups run
`npm run pilot:openai` in another terminal in `certain.fit/` with a
development key. Open **Log meal**, choose **Figure out Calories** for the description
and **Allow once** separately for missing nutrition.
The signed-in app uses
the authenticated member resolver, not the pilot database. See the
[five-credit contract](meal-resolution.md#five-ai-meal-credits).

### Whole descriptions and missing choices

Use the [field-level benchmark](meal-resolution.md#whole-entry-portion-and-nutrition-checks),
not just the intent benchmark. The earlier Apple extraction replay is
historical evidence, not a Luna evaluation. Use the meal planner tests
for consent, grounding and credits. Luna reads the whole approved text;
the server checks the quoted spans, and Certain computes the quantities.
If any number disappears, do not price the incomplete interpretation.
For a proposed meal, keep the planning language out of the ingredient
names, preserve imprecise portions and default to **Just planning**.
See the [conversational regression case](meal-resolution.md#five-ai-meal-credits)
and [private pilot diagnostic procedure](meal-resolution.md#private-luna-diagnostics).

1. Start an empty draft. Enter `Had a few eggs along with salami. Had a
   slice of bread with amul cheese`. In the overview expect four editable
   foods. Select **Salami**. After **Figure out Calories**, only `salami` goes into
   the separate option request. This uses the same credit.
   The app validates the field and up to three short modifiers, and adds
   **Other**. A salami question must distinguish meat types. If the model
   cannot propose usable options, the built-in salami choices still work.
   Nothing is selected automatically. A repeated entry reuses the in-memory
   options, never the user's previous selection. The approved 50-family
   index takes priority. Do not confuse these local suggestions with the
   proposed server-backed option store below.
2. Select chicken and three pieces, enter 18 g per piece. The row must
   show both the count and 54 g. Entering `3 pieces of chicken salami,
   18 g each` directly should produce the same amount. Try changing just
   the count. The grams per piece must be multiplied once, not once per edit.
3. Select **2 eggs** and **Hard-boiled**. Expect 100 g automatically
   without asking for an egg size or weight. Use the pack's exact unit when
   available, otherwise a member-supplied weight or an explicitly chosen
   [USDA portion](../src/client-app/nutrition/portion-references.ts).
   Keep tablespoons, cups and counts in the draft. Never assume a standard
   g/ml ratio. If there is no supported conversion, ask for one measured
   amount rather than having a model invent it.
4. Continue only after answering the questions. For an unknown name verify
   the local name check, then confirm or replace that one row. No incomplete
   or unconfirmed identity may start ordinary nutrition discovery. An exact
   counted package has the narrow exception described in the [pack guide](meal-resolution.md#counted-packages-and-complete-labels).
   Rejecting **Allow once** must never submit paid work.

### Individual food checks

1. Enter `bread` and tap **Log meal**. Select a type and give a total
   weight, or choose the slice count and type the grams per slice from the
   pack. `2 slices of multigrain bread` should ask for weight only. `50 g
   bread` should ask for type only. Never infer grams from the count.
   **Other** opens local search and manual entry for that same row.
2. Prefer the member's exact saved label. Without one, the pilot can offer
   three **generic estimates**, verified per 100 g against the [USDA SR
   Legacy April 2018 data](https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip):
   white 174924, whole wheat 172688, multigrain 168013. They are not Indian
   package labels or additions to the published catalogue. Totals appear as
   soon as the profile is available. **Use this estimate** is required
   before saving; entering a label replaces the estimate. Confirmed
   meals can show **Last used** when the family recurs. This hint is derived
   from saved meals in the current diary, never from a discarded draft, and
   never selects the answer.
3. Try `100 g chawal, 30 g dahi and 8 g mustard oil`. Choose regular white,
   cooked and whole milk. Expect 219 kcal. A named oil must not prompt again.
   `rice idli` should not become rice, and `double toned milk` should not
   become toned milk. A conditional profile needs a deliberate selection.
   For peas weighed in pods, reweigh the shelled portion. Unsupported
   preparations must not fall through to a raw or differently prepared food.
4. Try `50 g white bread, ghee 100kcal`. After accepting the bread estimate,
   expect 233 kcal in the preview. **Save measured items** saves 133 kcal
   from the bread only. See [view-only calories](./meal-resolution.md#view-only-calories).
   Repeat in **Home → Had something else**. Closing a preview must not mark
   a planned meal as swapped.
5. Enter `25 g cheese` and choose **Processed**, then compare `25 g cheese
   processed` and `processed cheese 25 g`. All three use the same generic
   processed cheese reference (USDA SR Legacy 171290, American-style,
   371 kcal per 100 g, 93 kcal displayed for 25 g). There is no second
   question, package prompt or paid call. A named pack follows the
   [exact product path](./meal-resolution.md#generic-and-named-products).
6. Enter `1 slice Amul cheese` to compare the [verified pack variants](./meal-resolution.md#counted-packages-and-complete-labels).
   A specific product such as `2 slices Amul Slice-on-Slice cheese` fills
   30 g without a weight prompt. An ordinary serving size is not evidence
   for a count. The pilot package labels are separate from the family seed.

The 170-combination review below describes catalogue coverage, not what the
pilot can do after fallback. With no personal labels and measured grams, 56
combinations now have direct references including generic processed cheese,
22 have explicitly accepted estimates (9 from the public release and 13 local
USDA estimates), and 13 offer conditional choices. The remaining 77 eligible
identities can be checked by the authenticated resolver. Pod weight and
cooked bone-in chicken are held out; an edible amount cannot be inferred.
This is not a forecast of lookup cost or successful provider responses.

Local estimates are keyed by the entire ordered tuple in
`food-clarifications.ts`. For example, the [USDA survey data](https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_survey_food_csv_2022-10-28.zip)
for 2343830 describes a plain rice-and-lentil dosa made with oil, not one made
with ghee, no fat or a filling. Milk tea with sugar (2346076) is not an
unsweetened drink. The other local estimates use SR Legacy. Validate each
retained nutrient against the source per 100 g; survey rows use nutrient
numbers (208 for kcal), whereas SR Legacy uses IDs (1008 for kcal).
Do not substitute beverage grams for ml or derive household weights here.

Run `python3 scripts/food-clarifications.py` to compare the checked-in
snapshot with the reviewed inputs in the combined workspace. `--review-dir`
overrides their directory. The compiler pins both input digests, checks the
release digest and every answer tuple, and rejects conflicting terms. After
reviewing any input change, update its digest and snapshot revision, use
`--write` to regenerate `src/client-app/nutrition/food-choices.in.json`, then
run the check again and `npm run test:nutrition`. The generated file contains
no authoring leads, review notes, nutrition values or portion conversions.
The release digest is part of the mapping: if it changes, recheck the IDs
and their bases before using that revision. Never edit the hashed catalogue.

## 1. Member experience

Use the same ingredient card in **Nutrition → Log meal** and **Home → Had
something else**. Keep the original text, line IDs, manual grams and answers.
Show missing details together, not as a sequence of pop-ups. Never preselect
an answer. Show at most three ranked options plus **Other**, added by Certain.
Keep natural two-way questions such as raw versus cooked binary.

| Input | Expected behaviour |
| --- | --- |
| `bread` | **Which bread?** White / Whole wheat / Multigrain / Other. **How much?** 1 slice / 2 slices / 3 slices / Other. Keep a grams field visible. |
| `50 g bread` | Ask variety only. Choosing a variety retains 50 g. |
| `2 slices of multigrain bread` | Skip type and count. Ask for total grams or the weight per slice printed on the pack. Never assume a standard slice. |
| `100 g multigrain bread` | No question. Resolve its exact profile; a saved matching personal label takes priority. |
| `bread pakora`, `breadfruit`, a named packaged loaf | Respect the whole identity. Do not turn it into generic sliced bread. Keep brand, preparation and market. |
| `100 g chawal, curd` | Ask when the rice was weighed and for the curd portion. A rice answer does not answer for curd. |
| `make it 150 g` | Update the unambiguous target. If several are possible, ask which line. If no meal exists, ask for the food. |

**Other** opens a short inline correction, search or label entry, not another
automatic AI request. Screen new free text again. Offer **Not sure** only
where there is a reviewed generic estimate to accept explicitly. Remember
confirmed preferences per account after Save; offer “Usual: multigrain” as a
shortcut, never as an answer. Discarding a draft does not log a meal or
change a preference.

## 2. Decision order and boundaries

1. **Screen locally.** Reuse [the existing preflight](./meal-resolution.md#on-device-flow)
   for typing, dictation and edits. `BLOCK` stops. `LOCAL_ONLY` stays on
   device. A `CLARIFY` without a safe food identity asks for a name locally.
   A food with missing details can enter the question flow. Do not use
   `ALLOW` as permission to call a provider.
2. **Ask only what matters.** Preserve explicit measurements, brands and
   preparations. Use a small, versioned family/alias index and the missing
   field, not just a substring. For an unfamiliar but plausible family,
   let the existing Apple pass suggest a bounded field such as variety, cut
   or preparation. Validate it in code. Do not ask every new product a
   variety question. A missing amount alone never needs a paid request.
3. **Read local options.** Preload the reviewed seed and cached revisions
   independently of typing. Use the newest compatible approved set, then
   a valid account-private suggestion if there is no approved set. Render
   immediately on a hit. One lookup can serve two identical lines, but
   each retains its own quantity and selection.
4. **Check Certain on a miss.** Only after explicit submission, use the
   authenticated native bridge to check the master. Return a matching set,
   an existing job, a definitive miss or an error. Cache a hit. A timeout
   or unavailable database is not a miss and never justifies paid work.
5. **Ask OpenAI only on a confirmed miss.** Show the food name and **Allow
   once**. Send only the normalized identity, missing field, locale, market
   and allowed qualifiers. Never send the transcript, eaten amount, user
   identity, photo, medical context or diary history. The server validates
   the result and saves a provisional record before replying. The phone
   caches that record and renders it only if the account, draft, line and
   identity still match. No client can write directly to the shared master.
6. **Resolve nutrition separately.** Recheck the whole meal after each
   answer. Only a complete draft may enter ordinary `/foods/resolve`; a
   screened named package can fetch its printed conversion first. A clarification
   is not a nutritional fact, and its consent does not authorize a second
   paid task. Use an exact profile, separately approved estimate, or label.
   **Save** alone writes the diary.

This adds a distinct clarification step **between** today's local preflight
and nutrition resolution. Missing details still block ordinary meal lookups.
Online generation of clarification options starts disabled.

## 3. Pre-seeding: 25 → 100 → 500

1. **Inventory.** Build a reviewed, owner-free family list for India. The
   current v2 snapshot has 437 profiles and 852 aliases. The local authoring
   inventory has 495 ingredient and 505 recipe candidates, not 1,000 approved
   families. Merge synonyms (e.g. rice/chawal/चावल), preserve distinct dishes
   and rank by common usage, ambiguity and nutritional impact. Never package
   the authoring database or use member transcripts as prompts.
2. **Propose.** Add an operator-only `scripts/food-clarifications.mjs` with
   `inventory`, `propose`, `validate`, `approve`, `snapshot` and `retire`
   commands. Default to dry-run. For each new family and field, use OpenAI
   structured output to propose the three most useful distinct variants or
   `no_question`. Batch only public seed inputs. Record model, prompt version
   and input digest so interrupted jobs can resume without regenerating
   completed rows. Start with synthetic provider fixtures.
3. **Review.** A coach checks relevance, Indian terminology and confusing
   near-matches. Engineering validates stable option IDs, supported units,
   localization, duplicate aliases and mappings to nutrition profiles. The
   model cannot supply executable rules, links, calorie values or gram
   conversions. Omit unnecessary questions rather than inventing three options.
4. **Close nutrition gaps.** Treat the three generic breads as a launch
   blocker: they are absent from the 437-profile release. Review USDA
   FoodData Central 174924 (white), 172688 (whole wheat) and 168013
   (multigrain) for applicability. Check serving sizes separately against
   Indian labels or suitable references. Multiple slice sizes exist. Prefer
   the member's label; without a reliable basis ask for grams. Explicitly
   review the current bread exclusion in the exporter. Publish approved
   profiles through the master and versioned projection, never by editing a
   hashed file or reclassifying a prepared dish as a raw ingredient.
5. **Release waves.** Pilot candidates: bread, roti, paratha, rice, poha,
   oats, idli, dosa, dal, rajma, chana, paneer, curd, milk, cheese, egg,
   chicken, mutton, fish, oil, banana, apple, tea, coffee and biscuits.
   Review the first 25 end to end. Expand the next 75 using observed misses,
   then the remaining 400 by frequency and region. Track reviewed families,
   families needing no question, usable option sets and nutrition coverage
   separately. The target is not 500 forced questions.

**Cost gate.** At the suggested $0.01 reservation per call, 500 separate
calls would reserve the entire $5 monthly allowance. At $0.16 per day only
16 such calls fit per day across members. These are reservation examples,
not invoices. Before a paid pilot, estimate the worst-case cost of the
actual structured batch, set an explicit seed allocation within the overall
ceiling and leave capacity for members. Require an operator confirmation
and stop at that allocation. Do not bypass limits using member accounts.

### First India review (offline, approved for the prototype only)

The supplied `food-clarifications-india-50.json` is input, not a release.
The internal handoff in the CRM's `exports/food-clarifications-india-50/`
contains the searchable `-review.html`, provisional `-reviewed.json` and
`-coverage.csv`. Keep the three files together, outside the public bundle.
The HTML footer identifies both input digests. No provider or member data is
needed to repeat this review.

1. **Freeze the inputs.** Preserve the original. Check the SHA-256, count
   and revision in `public/foods/v2/catalog.json` against the asset named
   by its digest, using `decodeCatalog` in `catalog-cache.ts`. Do not use a
   different hashed file found nearby or a row from `data/foods/india.csv`
   as evidence of publication. Recheck mappings if either input changes.
2. **Check the actual matching vocabulary.** Use `normalize` in `catalog.ts`
   on family aliases, option aliases, resolved names and exclusions. Reject
   duplicate owners and a name excluded by its own family. Check nested
   phrases separately: the original had no exact alias collisions but 115
   unprotected family/phrase pairs, not 115 demonstrated misclassifications.
   Prefer the most specific whole phrase (`double toned milk` over `toned
   milk`, `rice idli` over `rice`). Exclusions suppress a generic rule, not
   the food. Route named products, preparations and recipes intact. Never
   strip remaining qualifiers to manufacture a match.
3. **Count complete answers.** For each family take the Cartesian product of
   the listed answers in field order. Count a family without questions once.
   Exclude **Other**, free text and quantities. Record the entire field/ID
   tuple in `answers`, not just the final selection. Require one row per
   tuple, including gaps. The submission had 57 questions, 148 options and
   185 combinations. The editorial candidate has 50, 132 and 170 respectively.
   Fifteen families have no default type question; that does not guarantee
   nutrition is available.
4. **Verify each profile and its restrictions.** Match the exact food,
   preparation, edible portion, method, units and carbohydrate basis. Only
   `reference` and `estimate` rows get a `profile_id`. `confirm` IDs are
   alternatives to check, never defaults. `gap` means no compatible profile
   was identified in this release. Keep `unpublished_lead` separate; one dish
   candidate can appear against several different fat or preparation options
   without actually covering them. Never use a lead to calculate nutrition.
5. **Rehearse the actual entry path.** Separately test explicit selections
   by ID and typed meals through `parseMeal` → `questions` → `resolveMeal`
   with an empty personal library and no provider. A profile match in the
   spreadsheet is not evidence of automatic resolution. For example,
   the older unassisted parser mapped `100 g milk` to whole milk and `100 g dry
   chana` to Kabuli. The shared guide asks before those generic defaults, without
   overriding a specific product or confirmed personal match. Each bread
   choice must retain `100 g`; `2 slices` must retain its unit and prompt
   for weight unless a verified serving basis exists. Test **Other**, a
   compound dish, a named product and a non-English alias before approval.

**Revision 437 baseline:** 55 reference combinations, 9 estimates (5 AI upper
and 4 secondary), 14 conditional (2 exact labels and 12 other details) and
92 gaps. Of the gaps, 39 have an unpublished lead and 53 do not. One
conditional row also has a lead. The 40 lead occurrences represent 24
distinct candidates, not 40 new profiles. These counts do not predict how
often members will encounter any option.

In the [recipe-only picker](../src/client-app/nutrition/FoodPicker.tsx),
49 of the 55 references pass without a label. Five report available rather
than total carbs; [the diary](../src/client-app/nutrition/model.ts) does not
add them to total carbs. Generic regular paneer is flagged
`excludeFromRecipes`: a meal can be logged, but saving a reusable recipe
requires a label. Across all 50 families, 17 have references for every
listed combination and 16 also pass the recipe check throughout. Start the
measured-grams checks for the first 25 with rice, plain dahi, cooking oil,
banana and apple. Bread remains a separate release gate, not a reason to
assume a slice weight or skip the label path.

## 4. Storage, API and sync

| Layer | Implementation contract |
| --- | --- |
| Canonical key | `(market, locale, family_id, missing_field, relevant_qualifiers, schema_version)`. Preserve identity-changing qualifiers; exclude quantity, raw text and member ID from the public key. Keep personal records in a separate account namespace. |
| Supabase master | Add a separate migration after section 14 in `supabase/schema.sql`. `food_clarifications` holds approved sets, revisions, provenance, timestamps and retirement markers. Owner-scoped proposals, request receipts and leased jobs are separate. Enable RLS, revoke public access and use service-only RPCs. A public revision never contains an account or private label. |
| Seed and cache | Publish an immutable, validated seed plus digest and revision manifest. Bundle the baseline with the logger; refresh in the background using the [catalogue cache pattern](../src/client-app/nutrition/catalog-cache.ts). Apply newer revisions and tombstones atomically to a separate IndexedDB store. Keep the last valid snapshot on failure. Version rules independently from nutrient profiles. |
| Native and hosted UI | Add a versioned clarification capability to `ClientFoodWebView.swift`, `ClientOnboardingService.swift` and `src/client-app/app-host.ts`. Use the same account, origin and main-frame checks as food resolution. Keep `meal-input.ts` deterministic; replace hard-coded variety lists in `MealLogger.tsx` with an option-set renderer and preserve built-in fallbacks. |
| Operator review | Queue AI proposals and frequent **Other** selections. Approve, edit, merge, reject or retire explicitly. Show aggregate counts with minimum cohort thresholds, never private answers. Re-rank from confirmed choices only after review. Do not automatically promote a popular answer. |

**Example approved record** (illustrative IDs; not seed data):

```json
{
  "family": "bread", "field": "variety", "market": "IN", "locale": "en-IN",
  "schemaVersion": 1, "revision": 12, "status": "approved",
  "question": "Which bread?",
  "options": [
    { "id": "white", "label": "White", "target": "bread.white" },
    { "id": "whole_wheat", "label": "Whole wheat", "target": "bread.whole_wheat" },
    { "id": "multigrain", "label": "Multigrain", "target": "bread.multigrain" }
  ]
}
```

Proposed routes under `/api/mobile`, separate from [nutrition discovery](./member-api.md):

- `POST /foods/clarifications` accepts a UUID and a bounded list of distinct
  supported keys. First request checks Certain only. Results per key:
  `matched`, `no_question`, `needs_permission`, `pending` or `unavailable`.
  A consented retry uses a new UUID tied to the exact previous misses,
  account and provider. Permit one use within ten minutes.
- `GET /foods/clarifications/{requestId}` reads only the caller's receipt.
  Poll with backoff. Never restart paid work from a status check or a
  lost response. On resume, reconcile by the original ID.
- `POST /foods/clarifications/feedback` accepts only a revision, set ID,
  selected option ID or `other`, and a deduplication ID. Queue offline
  after confirmation. Free-text corrections and personal rankings stay local.

Check the master again before reserving cost. Coalesce concurrent work for
the same eligible identity and scope; do not share private suggestions across
accounts. Extend the existing atomic budget check so **both** job types count
toward per-member, daily and monthly ceilings. Bound payload sizes, reject
unknown fields, rate-limit requests and feedback, and never auto-retry a
possibly billed job. Reject malformed or redundant choices and expire private
proposals. Retire a bad shared set at a higher revision. On sign-out isolate
the account store; on account deletion remove private records and receipts.

## 5. Delivery order and release gates

| Order | Deliverable | Exit condition |
| --- | --- | --- |
| 1 | Interactive ingredient-card mock and typed contract | Review bread, specific bread, **Other**, missing grams, offline and unavailable Apple states on both phone sizes. Agree on portion evidence and the paid seed budget. |
| 2 | Local seed tooling and 25-family prototype | Dry-run validation and human review. A fresh offline diary can complete the bread path without a provider; editing or cancelling preserves other rows. |
| 3 | Master, authenticated API and native capability | Rehearse backup and restore, migration, isolation and deletion first. Deploy server support with paid clarification off. Verify database hits, concurrent requests, stale responses and old clients. |
| 4 | Internal pilot, then 100 families | Test the hosted diary and Home swap with loopback fixtures, then Founders on physical iPhones. Enable consented misses only after confirming budget enforcement and exactly one job for repeated submissions. |
| 5 | 500-family release | Publish reviewed revisions, verify a second account can reuse an approved set and expand to Early Access only after the quality and latency checks below. |

**Measure before expanding.** Establish a baseline and compare the same
held-out meal set at each wave. Report completion without retyping, extra
questions on already-specific entries, top-three coverage, **Other** rate,
subsequent corrections, local hits, paid calls per saved meal and reserved
cost. Proposed gates: at least 90% top-three coverage on eligible ambiguous
cases, under 5% unnecessary questions, and p95 under 100 ms from an **already
screened** local hit to visible choices. Measure full tap-to-result time
separately on cold and warm phones. The [Apple benchmark](./meal-resolution.md#apple-intelligence-preflight)
did not measure option quality or cloud latency.

Require zero unauthorized paid calls, duplicate charges in retry tests,
cross-account suggestions, silent portion assumptions or diary mutations
before Save. Include Hindi, Hinglish, multi-item meals, conflicting units,
offline resumes, declined permission and exhausted budgets. Roll back by
disabling generation first; keep approved offline choices and manual entry.
If needed disable dynamic sets and revert to built-in questions. Preserve
saved meal snapshots and receipts. Follow the [platform runbook](../.github/skills/deploy-certain-platform/SKILL.md)
for the actual release.
