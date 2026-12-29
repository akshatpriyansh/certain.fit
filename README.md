# Welcome to your Lovable project

## Project info

**URL**: https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID

## How can I edit this code?

There are several ways of editing your application.

**Use Lovable**

Simply visit the [Lovable Project](https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID) and start prompting.

Changes made via Lovable will be committed automatically to this repo.

**Use your preferred IDE**

If you want to work locally using your own IDE, you can clone this repo and push changes. Pushed changes will also be reflected in Lovable.

The only requirement is having Node.js & npm installed - [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating)

Follow these steps:

```sh
# Step 1: Clone the repository using the project's Git URL.
git clone <YOUR_GIT_URL>

# Step 2: Navigate to the project directory.
cd <YOUR_PROJECT_NAME>

# Step 3: Install the necessary dependencies.
npm i

# Step 4: Start the development server with auto-reloading and an instant preview.
npm run dev
```

**Edit a file directly in GitHub**

- Navigate to the desired file(s).
- Click the "Edit" button (pencil icon) at the top right of the file view.
- Make your changes and commit the changes.

**Use GitHub Codespaces**

- Navigate to the main page of your repository.
- Click on the "Code" button (green button) near the top right.
- Select the "Codespaces" tab.
- Click on "New codespace" to launch a new Codespace environment.
- Edit files directly within the Codespace and commit and push your changes once you're done.

## What technologies are used for this project?

This project is built with:

- Vite
- TypeScript
- React
- shadcn-ui
- Tailwind CSS

## How can I deploy this project?

The GitHub repository's `main` branch is connected to Vercel. Pushing a commit
to `main` triggers a production deployment. Confirm that the Vercel commit
status is successful before checking the public website.

### Product design

**Certain's default is minimal and visually polished.** Lead with the next
decision, keep the main action easy to find, and move setup questions and
secondary details to their own screens instead of crowding the landing page.
Keep tap targets and the bottom navigation stable as content changes.

### Client app preview

Run `npm run dev`, then open **Certain App** from the coaching site's header or
footer. The public `/certain-app` page introduces the features; **Explore app
preview** opens `/app`, which has its own navigation. Nutrition and the weekly
planner save entries locally. The coaching offer remains at `/programme`.

| URL | Preview |
|---|---|
| `/app` | Welcome, compact daily targets, and a programme shortcut |
| `/app/workouts` | Opens Certain's native Workouts tab; an optional `?routine=push`, `pull`, or `legs` shows a selected routine |
| `/app/programme` | Get Certain coaching or open My programme; `?view=plan` opens the weekly planner, habits, body and lifts |
| `/app/nutrition` | Daily food log, Indian food lookup, reusable recipes, barcode scan, macro/micronutrients and food-log trends |

### Certain native workout tracker

The SwiftUI iOS project is a sibling of this website in the combined workspace:
`../CertainApp/Certain.xcodeproj`. Open it in Xcode and run the **Certain**
scheme on an iPhone or iOS simulator. The installed app is named **Certain**.
After editing `../CertainApp/project.yml` or adding or removing Swift files,
run `xcodegen generate --spec project.yml` from `../CertainApp` before building
so the generated Xcode project includes the current files. Keep the bundle ID
used by the installed app so it keeps the same workout data container.

The native app has Home, Workouts, Programme, Nutrition, and Coaching tabs, and
supports swiping left or right across root tab screens (including the embedded
Nutrition diary) without unmounting open tabs.
Home shows the latest completed workout for the local day below the greeting;
tap the compact card for details. Programme opens directly into **My programme**
(Week, Habits, Body, Lifts) with a top-right **Get Certain** pill that switches
to the **Coaching** tab. Workouts uses
the existing `WorkoutStore`, active logger, routines, history, and exercise
library, and publishes a **Dynamic Island & Lock Screen Live Activity**
(`CertainWorkoutWidgets`) showing live workout elapsed time in warm Ember Orange
and rest countdowns in cool Ice Cyan (tapping opens `certainfitness://workouts/active`
straight into the active logger). When a rest timer is running, Certain also
schedules a local notification (`rest_bell.wav` cast-brass bell "tong") so rest
completion alerts sound even when the app is in the background or locked. Open
a built-in exercise's **About** page from the library or by
tapping its name during a workout to see its written cues and form video or guide.
Open the gear on **Home**, then **Settings → Appearance**, to choose Ember,
Glacier, Orchid, or Grove. The choice is applied immediately and saved on this
installation. The native app uses the same palette for the hosted Nutrition and
Programme views without reloading open forms. The browser preview and public
site keep their default look.

**Adaptive Theme** is an opt-in switch in the same Appearance screen that uses
the currently playing **Apple Music** song's album cover (via
`MPMusicPlayerController` and `SystemMusicPlayer`, with tokenless
`itunes.apple.com/lookup` fallback) as wallpaper.

Certain shows the cover behind its main screens with a translucent gradient rather
than blur, without changing your selected base theme. It asks for up to
2,048 pixels on the longest edge when artwork is available at that size.
The outgoing cover stays visible while its replacement loads, then the new
cover fades in and settles. Reduce Motion applies it immediately. The workout
logger dims the cover further and keeps set rows opaque. The app follows track
changes while open and refreshes when you return. It does not store covers on
disk, send them to the hosted pages, record listening history, or change playback.
If playback stops, artwork is unavailable, or no source is active, the app uses
your selected Ember, Glacier, Orchid, or Grove theme.

For a device check, keep the `NSAppleMusicUsageDescription` from
`../CertainApp/project.yml` when building the **Certain** scheme. Enable
the [MusicKit App Service](https://developer.apple.com/documentation/musickit/using-automatic-token-generation-for-apple-music-api)
for the signed App ID in the Apple developer portal when available; if the
local provisioning profile lacks a MusicKit developer token
(`.developerTokenRequestFailed`), Certain automatically falls back to Apple's
first-party `https://itunes.apple.com/lookup?id=<catalogID>` endpoint using only
the numeric catalog ID and upsizes the returned `*.mzstatic.com` cover URL.

Architecture invariants to preserve when touching `AdaptiveThemeController`:
- `MPMediaItemArtwork.bounds` and `image(at:)` use **points** (multiplied by
  display scale by MediaPlayer), whereas `MusicKit.Artwork` uses **pixels**.
  Convert `coverPixelLimit` (`2048` px) by display scale (`~683` pt at `3x`) so
  MediaPlayer never rasterizes `6144×6144` px (`151 MB`) bitmaps, and check the
  decoded `UIImage` pixel dimensions rather than `bounds` points.
- `MusicKit.Artwork.url(width:height:)` can return internal `musicKit://` URLs
  for library items; filter with `isAppleArtworkURL` (`https` + `*.mzstatic.com`)
  before selecting `.url(...)` so library tracks fall back cleanly to local
  `MPMediaItemArtwork` or `PlayParameters` catalog IDs instead of failing.
- Keep observation active while `scenePhase != .background` (not just `.active`)
  so Control Center and Dynamic Island skips (`scenePhase == .inactive`) do not
  cancel in-flight downloads or miss notifications.
- `PlaybackArtworkTracks` tracks bounded `leftBehind` history across multi-song
  skips so a lagging player catching up one or two tracks behind cannot reclaim
  selection from the leading player.

Physical-iPhone verification checklist (simulator tests use generated covers,
not live Apple Music IPC):
1. On a signed iPhone build, turn on Adaptive Theme and queue at least five
   songs with visibly contrasting covers mixing downloaded library tracks,
   streamed library tracks (`i.*` IDs), and non-library Apple Music tracks.
2. Leave Certain on Home and skip forward across all five songs via Control
   Center or Dynamic Island (`scenePhase == .inactive`). Verify every song
   settles smoothly with no solid-canvas flash and does not stall after the
   third skip. Tap Previous to return to an earlier track, then skip twice
   quickly; only the final track's cover should settle on screen.
3. Switch songs while Certain is in the background and return to it. Verify the
   current cover on Home, Workouts, Programme, and Nutrition. With a Nutrition
   form open, pause Music or turn off Adaptive Theme; the cover should dissolve
   back to the base theme without closing or reloading the form. Verify Reduce
   Motion skips the animation and Reduce Transparency keeps a solid background.

The native app keeps its existing workout, habits and measurement stores.
Nutrition and the **Coach's week** view show the hosted Certain diary and planner
inside the app. They share the app's local web storage, which is separate from
Safari or Chrome. An internet connection is needed to load these views.
The self-guided training schedule works offline. Photo previews aren't saved.

Open **Programme → View my programme → Week** and choose a date. If a
self-guided schedule is active, tap **Coach's week** to see the hosted plan.
**Exercise**, **Nutrition** and **Coach directive** are collapsible. Tap **Edit day plan** to choose a saved
workout, add other movement, assign a saved recipe to a meal with its serving
count, and write instructions. In the example planner, unedited days show
Push, Pull and Legs on Monday, Wednesday and Friday. With self-guided training
active, **Coach's week** only shows workouts explicitly planned for that date.
For another routine, select **Another saved workout** and enter its library
name; that routine must already exist in the client's Certain workout library.
Selecting a workout opens its details; only **Start workout** starts a
session. If a workout is already active, the same routine offers **Resume
workout**; a different routine waits until the current one has ended.
Press **Log meal** on a planned meal to add its assigned servings to that
date's diary and open Nutrition. The same item then shows **View in diary**
instead of adding it twice.

On iOS, **Open Certain Workouts** on `/app/workouts` sends
`certainfitness://workouts` to the installed Certain app and opens the Workouts
root. **Open Programmes in Certain** sends `certainfitness://workouts/programmes`
to the native self-guided training library. Selecting a day in the web preview sends
`certainfitness://workouts/push`, `/pull`, or `/legs` from the associated
Workouts detail page. The native app resolves these names against saved routines;
it does not recreate a removed routine. Accept iOS's **Open** prompt if it appears.
With the app installed on a booted simulator, the equivalent library check is
`xcrun simctl openurl booted certainfitness://workouts`. No third-party workout
tracker, template, or API is used, and the website doesn't store workout logs.

#### Coached and self-guided programmes

1. The native **Programme** tab offers **Get Certain** and **View my programme**.
   The former opens the existing coaching enquiry at `/start-journey`. It
   does not activate coaching; after arranging onboarding, the client can
   import a coach's week. A successful import labels the plan **Coach plan
   imported** without claiming to verify a membership. The hosted planner
   sends only the imported Monday date to native through `coachWeek`.
2. **View my programme → Create your own training** opens the same builder as
   **Workouts → Programmes**. Choose **The Comeback** (consistency and learning),
   **The Sculptor** (muscle), **The Standard** (strength), **The Hybrid**
   (strength and conditioning), or **Design your own** (Full Body, Upper /
   Lower, Push / Pull / Legs, Bro Split or From Scratch). The goals reflect
   common fitness-centre motivations such as physical condition, appearance
   and mastery, not demographic categories or promises of a physique.
   See the [fitness-centre motivation study](https://doi.org/10.3390/sports14050170)
   and [ACSM resistance training guidance](https://www.acsm.org/resistance-training-guidelines-update-2026/).
3. Pick available days, age and lifting experience. On **Readiness**, choose
   the option that matches the advice you've received. Selecting specific
   restrictions opens **Movements to avoid**. If the restriction isn't covered
   or you need advice first, Certain won't recommend exercises. Intake answers
   are used on-device and aren't written to the programme or sent anywhere.
   See [CDC activity guidance for older adults](https://www.cdc.gov/physical-activity-basics/guidelines/older-adults.html)
   and [for people with chronic conditions and disabilities](https://www.cdc.gov/physical-activity-basics/guidelines/chronic-health-conditions-and-disabilities.html).
4. Review the exercises and edit the day's focus or make it a rest day, then
   **Save programme**. The chosen name appears in **My programme**, and the
   planned sessions appear directly under **Workouts → Routines**. The week
   repeats by weekday; selecting a date highlights its muscles. **View workout**
   opens the details, and only **Start workout** starts the logger. Saved coach
   plans, history, habits, body and lifts remain available.
5. To remove self-guided training, open **View my programme → … → Delete
   programme** and confirm. This removes its schedule and planned sessions
   from Workouts; workout history and the coach's plan are unchanged.

#### Certain's progressive-overload standard

| Programme | Working prescription |
|---|---|
| The Comeback | Two full-body sessions on available days, usually two sets of 8–12 reps per lift; keep the staple lifts consistent. |
| The Sculptor | Start with two sets of 8–12 for new or returning lifters. The third is earned after two controlled exposures with enough reps in reserve. The regular track uses three sets and an upper/lower, mixed, or full-body week depending on availability. |
| The Standard | Repeated strength lifts. The regular track uses three sets of 5–8; the introductory track uses two controlled sets of 8–12. |
| The Hybrid / custom | Strength work uses rep ranges and feedback; conditioning remains timed and is not included in lift progression. |

1. Keep the movement and range of motion consistent. End a set with roughly
   **2–3 clean reps in reserve** (RIR) on the standard track, at least **3**
   when starting, and **4 or more** with a conservative plan. Record RIR from
   the set-number menu or the workout keyboard. It's an estimate, not a test
   of maximal strength. Older or cleared users start conservatively; adapted
   plans follow clinician-set limits and do not recommend load or rep increases.
2. Log the work actually done. If every planned set was controlled at a
   consistent weight, the next session can suggest one more rep per set up to
   the ceiling. At the top of the range, an optional **Try …** button offers
   a small load increase (at most about five percent) and returns to the
   bottom of the range. If that increment isn't available, repeat the load.
   Missing feedback or partial sets never trigger an increase. Hard sets can
   signal reducing weight, taking more assistance, or using an easier
   variation. Warm-ups, practice, and logs in another weight unit do not
   advance the plan.
3. Use **Help me start** before a new programme workout or **Starting weight
   help** in a lift's menu. The guide asks about readiness and uses the
   programme's pace (or asks for an age range outside a programme). Try up to
   **five or six easy reps**. A dumbbell or kettlebell can start with a light,
   optional reference; for a machine use a controllable minimum and for a
   barbell use a light technique bar or no added load. Enter what you actually
   used and how many clean reps you did. Estimate how many more you could do
   without testing them. The practice set is never logged. If you have new
   pain, symptoms, known limits, or aren't sure, the guide does not prescribe
   another test or a heavier load.
4. The native store upgrades older one-set resistance templates to two
   working sets without changing completed workouts. Those older plans don't
   get automatic increases because the earlier template didn't store which
   training limits applied. Rebuilding the plan uses the new readiness rules. New
   programme sessions only use logged sets from the same programme and unit.
   The intake questions are not stored; the programme saves only its exercise
   prescriptions and conservative progression settings.

The progression design draws on standard linear 5×5 progression principles,
[RP Hypertrophy's volume and effort feedback](https://help.rpstrength.com/hc/en-us/articles/43864744488599-Hypertrophy-App-Progressions),
and [Fitbod's logged performance and RIR](https://help.fitbod.me/hc/en-us/articles/43489869175063-How-does-Fitbod-decide-my-sets-reps-and-weight).
Certain uses a rep-first progression and no max-effort testing. The
[ACSM position stand](https://pubmed.ncbi.nlm.nih.gov/41843416/) finds higher
weekly volume can improve hypertrophy, not that every beginner needs ten
sets per muscle immediately. [RIR estimates vary](https://pubmed.ncbi.nlm.nih.gov/34542869/);
when one is unclear, repeating or lightening the work is better than assuming
the person can do more.

### Nutrition diary and coach handoff

1. In **Nutrition**, select a day and tap **Log meal** above the app tabs.
   Type a whole meal or use **Dictate**. Use the units you know: counts,
   pieces, spoons, weights or volumes. For example, `2 boiled eggs and
   1 tbsp olive oil` keeps both portions. Two boiled eggs use a standard
   100 g without shells unless you supply a different weight. For the oil,
   choose a supported reference, give the weight per spoon, or enter a measured total.
   For example, `350 g raw bone-in mutton, 40 g curd, 10 g mustard oil`.
   Tap **Log meal** inside the card to see every ingredient. Answer the
   highlighted questions or dictate a correction. Tap **Log meal** again
   to jump to the first missing detail or open **Meal details** when ready.
   Closing that dialog returns to the same draft. Tap a name in the review
   to correct a match or enter a label. Use the one weight you know. For
   supported cuts, Certain shows a [bone-in estimate](docs/meal-resolution.md#bone-in-portions).
   Do not use a generic ingredient as an exact brand match or convert ml to g.
   Say or type a correction such as `oil to 8 g`, then **Apply**. Tap the
   calorie total to override it; changing an ingredient recalculates it.
   Edit the suggested name or leave it as is. **Save** logs the portion
   once; **Save to Recipes** optionally keeps a reusable copy. Open a logged
   meal and choose **Edit meal** to change that entry rather than add another.
2. **Recipes → New recipe** saves ingredients and yield. Paste a YouTube video
   URL for a thumbnail link; the video is a reference, not a source of
   nutritional values. **Add ingredient** opens a separate search step
   without discarding the recipe. **Enter label** keeps the ingredient name
   but requires the package values when a reference is unsuitable for recipe
   calculations. Search by name or ingredient. Choose today's servings and
   adjust the amounts on the review screen without changing the original.
3. **Scan** uses the camera on supported HTTPS devices, an uploaded barcode
   photo or a typed EAN/UPC. Only the barcode goes to Open Food Facts for lookup;
   the camera frame or photo is decoded on the device. Match the result to the
   package. On iOS builds with **Log meal → Scan label**, photograph the
   nutrition table or choose a photo. Check the amount, unit, calories and
   nutrients against one printed column before confirming. Then enter the
   amount eaten, not the size of the package. To replace an ingredient, tap
   its name and **Scan label instead**. Older builds still offer **Enter label**.
4. Finish the full day's log and select **Mark day complete**. The trend looks
   back seven days and needs at least four complete days with values for each
   nutrient. Missing values are not zero. An average under 75% of the FDA
   Daily Value shows an in-app alert with an NIH fact-sheet link. This is a
   food-intake signal, not a diagnosis or a personalised nutrient requirement.
5. To give a client their plan, select the week in **Programme**, fill in the
   days, then **Export week**. Share that JSON file with the client, who can
   choose **Import week** and confirm. Only the selected week is replaced;
   the file includes its meals and notes but not what the coach logged or ate.

The diary remains local. In the signed-in iOS app, the
[private food library](docs/member-api.md#private-food-library) also syncs
newly saved labels, scanned products and recipes to the same member's account.
Existing saved recipes sync on first use of a compatible app version.
The browser preview and older iOS builds without the
library bridge remain local-only. Recipe illustrations are chosen locally
from the dish and ingredients, without uploading images or generating them
on every view. The web preview's habit checks, progress photos and example
measurement chart are separate. The static Home step target is not a pedometer.

**On-device meal input.** The signed-in iOS app exposes `certainMealInput`
only to the Nutrition main frame in the active account's WebKit store. It
uses Apple’s on-device Foundation Models on compatible iOS 26+ devices when
available. This path does not automatically escalate to
[Private Cloud Compute](docs/member-api.md#private-cloud-compute-preflight).
Apple Intelligence only classifies intent. The phone can start after a
350 ms pause and reuse that classification on submit. A changed
description cancels the old check. The diary never auto-saves a model result.
The [50-family question guide](docs/food-clarifications.md) is shared by
Nutrition and **Home → Had something else**, even without the model. Counts
and selected per-item weights belong to the saved meal, not the public food.
Direct dictation requires permission and an
available on-device speech recognizer. Otherwise use keyboard dictation.
No microphone recording is sent to the API. In the
[five-credit planner](docs/meal-resolution.md#five-ai-meal-credits), **Figure out Calories**
explicitly sends the submitted text and same-meal corrections to OpenAI via Certain.
Luna resolves spelling and returns the complete editable meal with estimated
nutrition per 100 g or ml. The diary scales those values without requiring a
catalogue match, probing a second service or making a call for weight edits.
Typing, manual logging,
structured edits and recipe reuse do not spend a meal credit.

**Local and legacy lookup paths.** The ingredient card checks exact private labels,
published foods and known generic estimates before asking the resolver.
`50 g white bread` shows 133 kcal without a nutrition discovery call. For a real miss
the signed-in app checks Certain, then asks **Allow once** before sending
only the unresolved food identities to the configured provider. Totals
appear before accepting an estimate, not before resolving the food.
The [loopback browser pilot](docs/meal-resolution.md#browser-pilot-lookup)
uses its own local database and optional server-side developer key.

**Diagnosing a missing food.** Check the personal library and the active
ingredient catalogue before troubleshooting Apple Intelligence. For example,
`cooked rice 100g` needs the v2 catalogue or a personal cooked rice label.
The first release's snapshot did not contain cooked ingredients.
Do not substitute dry rice: USDA long-grain white rice is
130 kcal/100 g cooked without salt (169757) versus 365 dry (169756). Changing
the model or enabling cloud inference would not change this lookup. To reuse
a known value, tap the unmatched ingredient, choose **Enter label instead**,
keep the exact name and enter its per-100-g values. Apply the change and
save the meal. Reopen **Log meal** and repeat the phrase to check the match.

**Before changing meal matching or AI providers**, check interpretation and
food selection separately. Replay `100 g dry rice`, `100 g cooked rice` and
`100 g chawal` in a clean diary. The first two must never share a profile.
If both states are offered, do not resolve the third by name length or
catalogue order: `rice`, `chawal` and `चावल` occur on both records in the
authoring data. Also check `150 g homemade dal` with the model search term
`dal`: a dry lentil match would count 537 kcal without knowing the recipe.
Test replacements, missing oil and bone-in weights with and without AI.
For a nutrition estimate comparison, use public or synthetic examples, hide
reference values from the prompt, and compare per-100-g energy and protein
against the **same preparation**. Count large errors, omitted ingredients
and incorrect matches separately from requests for clarification.

**Food catalogue delivery.** Nutrition and the embedded Home meal sheet use
`public/foods/v2/catalog.json` and its immutable `india-<sha256>.json` file.
Keep v1 and its URL intact for older readers. The v2 manifest must have
`scope: "ingredients"` and uses the separate `ingredients-v2` cache key.
The last valid v1 ingredients can bootstrap offline upgrades. Each item must
be tagged `kind: "ingredient"`. In addition to raw, dry or as-sold foods,
v2 accepts 54 reviewed cooked or boiled single-ingredient USDA references
with total carbohydrate. The exporter still excludes breads, blends
and prepared pantry products. Keep the broader diary schema for old entries
and saved recipes; never remove a member's history to refresh the catalogue.
After the first download, IndexedDB stores the last valid public catalogue
separately from the personal diary. A fresh copy needs no network request.
On opening or resuming after 15 minutes, the saved copy remains usable while
the manifest is checked. A changed payload replaces it only after digest,
schema, count and unique-ID checks. Web Locks coordinate downloads between
views where supported. With storage disabled, the page uses memory only.
This cache does not install an offline app shell. The running page indexes
names and aliases once; searches and gram calculations are local.

The picker distinguishes composition-table references, provisional estimates,
AI upper estimates and named package labels. An AI
upper estimate describes a higher-calorie preparation, not a guaranteed
maximum. No runtime model calculates catalogue nutrients. Only total
carbohydrate contributes to the diary's total; other carb figures are shown
separately when weighing.
Each new entry snapshots its grams, release digest, method and scaled values.
Subsequent catalogue updates never recalculate historical entries.

To build a v2 seed, run `python3 scripts/export-foods.py /path/to/reviewed/india.sqlite --version 2`
from the repository root with a reviewed authoring snapshot. Review the
manifest and generated file together. Only publish the public projection;
never upload the authoring database, source archives or private review notes.
Keep prior hashed files available. Run `npm run test:nutrition` and the
hosted release checks, then deploy the exact pushed revision. To revert
the data, restore a prior ingredient manifest and matching file together and
make a fresh production deployment. A rollback to the mixed catalogue also
requires its matching client. Devices refresh on their next eligible check.

**Data credits** (selected, normalized and reformatted for gram logging):
[USDA FoodData Central](https://fdc.nal.usda.gov/), including named branded
items; [The Makhana's product panel](https://www.themakhana.in/products/raw-phool-makhana);
and [UK CoFID 2021](https://www.gov.uk/government/publications/composition-of-foods-integrated-dataset-cofid)
© Crown copyright. Contains public sector information licensed under the
[Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
Adapted from [MEXT Japan's 2023 tables](https://www.mext.go.jp/a_menu/syokuhinseibun/mext_00001.html),
not an official MEXT product. Under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/):
[AUSNUT 2023](https://www.foodstandards.gov.au/science-data/food-nutrient-databases/ausnut/data-files)
© Food Standards Australia New Zealand; Data: Katori Indian food nutrition
dataset, [getkatori.com/data](https://getkatori.com/data) (Shivam Verma,
2026.11.17); and [Surya Challa / TheBarbellCrew v2](https://doi.org/10.5281/zenodo.24242844).
None of these sources endorses Certain.

The **legacy** starter catalogue in `public/foods/indian-foods.json` remains
available for older clients. It uses generic,
public-domain [USDA FoodData Central](https://fdc.nal.usda.gov/) records
(FNDDS 2021–2023 dishes and SR Legacy staples). Values are per 100 g;
home recipes and portions vary. To refresh it, download the **October 2024
FNDDS JSON ZIP** and the **April 2018 SR Legacy CSV ZIP** from the
[USDA downloads page](https://fdc.nal.usda.gov/download-datasets/) and run
`python3 scripts/build-indian-foods.py FNDDS.zip SR_LEGACY.zip public/foods/indian-foods.json`.
Barcode labels come from [Open Food Facts](https://world.openfoodfacts.org/)
under the ODbL and remain distinct from the bundled catalogue. No package
images or inferred micronutrient values are imported. See the [FDA Daily
Values](https://www.fda.gov/food/nutrition-facts-label/daily-value-nutrition-and-supplement-facts-labels)
for the reference amounts used by the trend model.

Run `npm run test:nutrition` after data or calculation changes. To check the
native shell against local Vite, set `CERTAIN_APP_ORIGIN=http://127.0.0.1:4217`
on the Debug iOS Simulator scheme. The release build uses the production site.
The embedded views get their palette from the `--certain-ios-*` CSS properties
that `ClientFoodWebView.swift` sets on the document. Keep the fallback colors
in the web stylesheets for clients opening the preview directly. The native
view sets `data-certain-ios-wallpaper` only to make the embedded canvas
transparent. It draws the artwork underneath in SwiftUI; the hosted page
doesn't receive the image, its URL, or any track data.
The website's Vercel deployment does not distribute a new iOS binary.

### Client app design references

The default client theme, its web preview, and the public Home and Certain App
landing pages use black, charcoal, and orange (`#FF6A12`). The in-depth coaching pages
retain their own styling. Use dark text on filled orange buttons and reserve orange fills for
the current tab and the primary action.

| Public reference | Pattern used in Certain |
|---|---|
| [Kinobody app website, Inside the app](https://app.kinobody.com/) | In-session timer, previous set numbers, and a bottom finish action |
| [Google Play listing and screenshot gallery](https://play.google.com/store/apps/details?id=com.ios.kinobody&hl=en) | Floating four-tab navigation, daily target tiles at the top of Home, a searchable workout library, and separate body and lifting views |
| [Apple App Store listing](https://apps.apple.com/id/app/kinobody-fitness/id6503604444) | Short path from a routine to logging and progress instead of a separate tracker |
| [ScreensDesign public showcase](https://screensdesign.com/showcase/kinobody-fitness) | High-contrast black and orange, charcoal cards, and one obvious primary action per view |

Certain keeps its own copy, icons, and coaching model. No reference images,
training templates, sign-up flow, or paywall are bundled. **Programme**
groups the daily plan under **Week**, beside **Habits**, **Body**, and **Lifts**. **Workouts**
offers searchable **Routines** and **Quick start**. Each exercise has one row
per set. Tap weight, reps, time, or distance to edit the value, then tap the
checkmark to log that set. **Previous** shows history without changing your
edits; use **Copy previous values** in the set-number menu to replace them.
Use **Add Set**
below the current sets, or swipe a row left and tap **Delete** to remove it.
The central clock shows workout time and switches to the countdown during
rest; tap the countdown to adjust or skip it. **Exercises**, **Add Exercise**,
and **Replace Exercise** all open the illustrated body-part
grid. History, notes, and calculators stay in the workout or exercise menus.
The web preview hands off logging to the native app rather than maintaining a
second log.

### Website pages

The homepage keeps the black-and-orange showcase layout with Akshat’s original
introduction and transformation photos, the CERTAIN System, the founder-led
offer, and the closing invitation. The app and founder’s story remain linked
from the Explore cards.
Certain App has a matching hero with an illustrative phone, a preview CTA, and
four feature links. React Router updates the header's current-page state without
reloading the application.

| URL | Content | Page component |
|---|---|---|
| `/` | Akshat’s story, the CERTAIN System, the coaching offer, and links to Certain App and the timeline | `src/pages/Index.tsx` |
| `/certain-app` | App overview, illustrated weekly plan, and links to the four preview screens | `src/pages/CertainApp.tsx` |
| `/coach` | Akshat’s story and why he founded CERTAIN | `src/pages/Coach.tsx` |
| `/how-it-works` | Legacy direct link to the coaching philosophy, six coaching areas, and discovery call | `src/pages/HowItWorks.tsx` |
| `/journal` | The Growth Journal chapters and examples | `src/pages/Journal.tsx` |
| `/timeline` | Personal timeline estimator | `src/pages/Timeline.tsx` |
| `/programme` | Six coaching areas, included support, and learning as you progress | `src/pages/Programme.tsx` |
| `/start-journey` | Private starting-point form, welcome card, and booking link | `src/pages/Journey.tsx` |
| `/faq` | Frequently asked questions | `src/pages/FAQ.tsx` |

`src/components/SiteLayout.tsx` owns the shared header, footer, page scroll
behavior, and initialization/cleanup of interactive sections.
Desktop and mobile navigation include an explicit Home link. Its exact-match
active state applies only at `/`. Pages do not display a separate Home / page
breadcrumb row; browsing and return navigation belong in the top navigation.
`src/lib/site-pages.ts` defines navigation labels and redirects old homepage
section links such as `/#journal` to the corresponding page.

`src/components/ProgrammeSection.tsx` owns the offering copy on Home and the
standalone Programme page. Home sets `appearance="showcase"` for the dark
buttons and includes a link to the standalone page. Change the shared content
in one place.
`src/components/WorkAreasSection.tsx` owns the six coaching areas and the
learning promise. It appears after the feedback loop on How it works
and after the offer on the standalone Programme page, not on the homepage.
Old `/#work-on` links redirect to `/how-it-works#work-on` and scroll to the
moved section. Keep those six areas in
this shared component rather than duplicating them inside the offer card.
The old Honest by design section has been removed from both locations.
Diet and movement lead the coaching cards; cravings, stress/sleep, habits,
and blood markers follow in that order.

### How it works: whole-person philosophy

`src/components/CoachingLoop.tsx` owns the page's only `h1`, original philosophy
copy and large six-node diagram. `src/pages/HowItWorks.css` controls its centered
hero layout, animated connections, and existing three-pose transformation figure.
Keep this diagram full-width below the introduction, not a small side illustration.
The six practical areas are nutrition, sleep, stress, energy, movement and health
context; these are CERTAIN's coaching areas, not PN's six Deep Health dimensions.

Research informing the copy:
- PN Deep Health: https://www.precisionnutrition.com/deep-health
- PN public assessment article: https://www.precisionnutrition.com/deep-health-guide
- PN sleep/stress/recovery curriculum and coaching scope:
  https://www.precisionnutrition.com/precision-nutrition-sleep-stress-management-recovery-coaching-certification-faq
- Weight contributors:
  https://www.niddk.nih.gov/health-information/weight-management/adult-overweight-obesity/factors-affecting-weight-health

The intent is to connect lifestyle, wider circumstances and self-awareness,
not claim obesity is caused only by a hidden issue, dismiss nutrition/activity,
or promise a cure. Blood markers and medical concerns remain clinician-led.
The page links to the public sources. Its practical coaching areas must not be
labelled as PN's six dimensions or imply a PN partnership or endorsement.
Preserve the six work-area cards and discovery call. The page ends after
discovery: the "Then we put it into practice" timeline, daily-support banner,
journal bridge and two-kinds-of-progress section have intentionally been removed.
Verify all six node labels/descriptions, no node/hub overlap at 320px and above,
visible content without scrolling to reveal it, one `h1`, working section links,
animated data/figure under normal motion, and a complete static final pose with
reduced motion. No pause buttons should be introduced.

The programme route remains available directly and in the footer, but is
intentionally excluded from both desktop and mobile header navigation.
The Growth Journal is also excluded from the header; its route and footer link
remain available.
The estimator's navigation and entry actions are labelled **How long will it take?**;
keep the existing `/timeline` route so shared links continue working.

### Timeline calculation

The calculator is a **phased target-based planner**, not a metabolic or fat-loss
prediction. `src/lib/estimator-config.ts` defines an early `programWeeks: 12`
phase at up to `targetWeeklyKg: 1` kg/week in normal conditions, followed by
`laterPace: 0.75` times that adjusted early pace. `quickWinWeeks: 3` provides
a smaller early milestone. These are explicit planning assumptions, not a
validated biological curve or a claim that everyone slows at week 12.

The 100 kg to 70 kg example, age 34, 5'10", without profile/health reductions,
splits into **12 kg in the first 12 weeks, then 18 kg over the next 24 weeks**:
36 weeks, displayed as About 8 months. At 1 kg/week the three-week milestone
is 3 kg, never 10–15 kg. An unadjusted 100 kg to 96 kg goal takes 4 weeks and
has no later phase; an 80 kg to 70 kg goal takes 10 weeks.

Retain under-18, low-BMI, pregnancy and other health gates; health/profile
adjustments; preparation phases; and health-specific weekly caps. A selected
0.5 kg/week cap must still apply, and a preparation phase still uses half the
adjusted planning pace. No path may exceed 1 kg/week, including high-activity
profiles. Explain adjusted plans with the adjusted planning note, not the
unqualified normal-conditions 1 kg/week note.

The early headline, three-week milestone, phase totals, full duration, dates
and private form summary all use the same single path. Phase losses must sum to
the total requested loss and never exceed it. Round short durations up to whole weeks and longer
ones to approximate months or years; never round small goals to zero. A goal
not reached within the simulation horizon must be marked "More than", not given
a fabricated completion date.

General reference: the [NHS weight-loss guidance](https://www.nhs.uk/live-well/healthy-weight/managing-your-weight/tips-to-help-you-lose-weight/)
lists 0.5–1 kg/week as a target range. Using its upper end is an explicit planning
assumption, not evidence that every client will achieve that pace or that this
model predicts their individual response.

The [NIDDK discussion of dynamic weight change](https://www.niddk.nih.gov/health-information/professionals/diabetes-discoveries-practice/nih-body-weight-planner)
explains why weight loss can slow over time. It does not validate our fixed
12-week transition or 0.75 factor. Do not market these planning assumptions as
scientifically predicted fat loss or add an assumed rapid water-loss bonus.

The result leads with **planned early weight loss**, followed by two sequential
phases and a smaller full-goal timeframe. Short goals truncate the early phase
at the goal; do not show a zero-loss later phase. Tiny goals must not round to zero.
There are no graphs, starting-point-versus-CERTAIN comparisons, or numeric
"a week to start" stats. Keep the target-planning assumptions and health safeguards;
do not treat 1 kg/week as a guaranteed minimum. The estimate assumes the selected
lifestyle options with a configured `better.to` replacement are already in place.
List those planned habits beside the coaching support and keep the concise
estimate/assumptions note visible. The private form handoff uses the same full-goal
duration, explicitly marked as an estimate rather than a guaranteed deadline.
Keep unfinished plans open-ended and omit the milestones panel when no milestone
is reached within the simulation horizon.

Run `npm run test:estimator` for phase boundaries, phase-total consistency,
the exact 100-to-70 kg example, absence of comparisons, private summary
consistency, health safeguards and unfinished/small-goal cases.
For UI changes, build and preview, complete all three quiz steps at 320, 375, 768
and 1440 px, and check: a prominent early-loss milestone and sequential phase cards,
the full timeline shown secondarily, no graphs or comparison
labels, no horizontal overflow,
no starting-weekly-rate stat, editing preserves the answers, and the CTA passes
only the estimate summary via browser history state (no query parameters or
external health-data handoff).

All booking links use `src/components/ConversationLink.tsx`, normally labelled
**Start a free conversation**; the homepage hero uses **Get in touch**. Update `conversationUrl` in
`src/lib/site-pages.ts` to change the WhatsApp destination everywhere. The
current destination is a direct `wa.me` chat link to the same account verified
from the supplied WhatsApp Business short link. Keep one shared destination,
not separate hard-coded URLs in each button. Verify the landing page shows the
intended contact and the correct app/Web chat destination on desktop and mobile;
an HTTP 200 alone does not prove a chat link works. These are normal external links;
they do not append estimator answers, form entries, or prefilled health data.
Styled conversation buttons display a WhatsApp icon; text-only footer links
and the narrow sticky action remain compact. To verify a change, check the
homepage hero, standalone programme's booking action, desktop/mobile navigation, and the story
page's conversation link, then open the destination without sending a message.

The current offering is personally delivered by Akshat. Keep programme,
contact-form, FAQ, estimator, and navigation copy founder-led rather than
suggesting an assigned coach or a pool of coaches. The founder’s story still
refers to his previous coaches; those historical references are intentional.

### Landing pages and story assets

`src/pages/Showcase.css` scopes the dark header and landing-page styles to
Home and Certain App. Keep the homepage story, system, offer, and closing in
separate sections rather than merging their copy into one block. The system’s
daily-plan preview links to Certain App, and the journal preview links to
`/journal`; neither reintroduces How it works into the homepage or navigation.
The Certain App hero uses a CSS phone illustration, not a client screenshot
or a download link. Keep the primary action before the artwork on narrow screens.
The detailed story, programme offering, FAQ and Growth Journal remain on their
own routes. The home cards and shared navigation still reach them.

`src/components/TransformationPhotos.tsx` owns the story's photo pair,
descriptive alt text, intrinsic dimensions, and compact ~40 kg marker.
Preserve `/coach#qualifications` and the existing coaching credentials.

The story's `founder-photo-pair` is a three-column grid: before photo, compact
~40 kg marker, after photo. Keep the marker inside the gap at all widths;
it must not add another row below the photographs or obscure either image.

The current story uses the selected IMG_9672 photograph for the transformation's
after image (`akshat-transformation-after.webp`, 1200 by 1600) and IMG_9669 for the
later coach portrait (`akshat-coach-portrait.webp`, 1050 by 1400). Both are
non-generative crops with modest colour/exposure correction and sharpening,
exported as sRGB WebP without source EXIF metadata. Preserve real facial detail,
skin texture, and body proportions; do not reshape the transformation images.
Keep the existing before photograph, other story memories, and the permanently
blurred face in `akshat-earlier-standing.webp` unchanged. Do not regenerate that
asset from its original. Verify the actual photographs, correct intrinsic image
dimensions, loaded assets, and the between-photo marker on desktop and mobile.

`ConversationLink` supplies the shared `conversation-link` class. Styled
conversation buttons on the in-depth pages have a blue halo with a gentle
glow cycle. The glow never fades to zero, has no delayed start or finite run,
and remains visible in hover/focus states. Reduced motion retains the steady
halo without the cycle. Text-only conversation links use a static text glow.
The non-interactive pseudo-element does not move or obstruct the label.
The two dark landing pages instead use a solid orange CTA. Verify header links
on desktop and mobile, that the menu closes on selection and Escape, and that
the app preview and WhatsApp links still point to the intended destinations.

### Initial page visibility

Content is visible on initial render, including sections below the viewport.
`src/lib/website.ts` marks all `[data-reveal]` elements as visible immediately
for existing decorative hooks; no scroll observer or opacity rule hides them.
The hero has no text-entry fade, and journal handwriting and example messages
do not wait for reveal animations. Keep deliberate `[hidden]` states for inactive
tabs, form steps, and menus; those are interaction controls, not scroll reveals.
Verify both landing pages and their primary links at 320px and desktop widths.
The `/coach` route still shows the transformation photos and the qualifications.
Coaching-card motion, WhatsApp glow, and sticky actions on the in-depth pages
remain independent.

### Coaching cadence and feedback-loop animation

`src/pages/HowItWorks.tsx` explains the philosophy, coaching areas and discovery agenda;
its page-specific styles live in `src/pages/HowItWorks.css`.

The discovery agenda totals 45 minutes (5 + 15 + 10 + 10 + 5). It is presented
as the fuller discovery session after a free 30-minute introductory call. The initial
conversation action now opens WhatsApp, where the introductory call is arranged;
it must not imply that clicking the button books a calendar appointment.
Service details elsewhere: the programme begins a couple of days after discovery, with daily check-ins
for 14 days, then weekly video calls informed by the weekly journal. WhatsApp
support is 9 AM–9 PM IST daily, including weekends. Keep the programme card,
FAQ, and estimator support copy consistent when these service details change.

`src/components/CoachingLoop.tsx` opens How it works with the page's primary
heading and a single nutrition/sleep/stress/energy/movement/health-context diagram. The six areas
are informational, not buttons; do not restore the removed example panel or
selection controls. The six work-area cards and discovery call follow the diagram;
no programme cadence, journal bridge or progress section follows discovery.
SVG data-flow animation is decorative; all meaning remains available in text.
The centre shows an SVG person moving through resting, building, and celebratory
poses on a nine-second loop, with a filling progress ring. This illustrates the
person's transformation as feedback adapts the plan, not a measured weight-loss
forecast. Keep the static accessible description and explanatory caption.
Reduced motion shows the final pose and complete ring without animation.
There is no pause/play control; reduced-motion preferences
disable it. When editing, check the section order, single `h1`, continuous motion,
reduced motion, 320px mobile layout, and the Growth Journal and conversation links.

The Life Happens page has been removed from navigation and the footer.
Existing `/life-happens` and `/#life-happens` links redirect to Programme,
so previously shared links remain usable without restoring the removed content.

The estimator passes its summary to the starting-point form through browser history
state, not a query string or persistent storage. Answers still remain in the
browser: this page split does not introduce a backend or submit the form.

### Direct links and reloads on Vercel

Keep the rewrite in `vercel.json`. This serves the Vite application's
`index.html` for page URLs so React Router can resolve them. Without the SPA
fallback, clicking an in-app link may work while opening or refreshing the
same page directly fails.

When adding a page:

1. Add its React component under `src/pages` and its route in `src/App.tsx`.
2. Add it to `src/lib/site-pages.ts` if it belongs in the main navigation.
3. Use React Router `Link` or `NavLink` for internal page links. Reserve hash
   links for elements on the current page.
4. Run `npm run build` and `npx tsc --noEmit -p tsconfig.app.json`.
5. Run `npm run preview`, open the new URL directly, reload it, and check
   navigation in both desktop and mobile layouts.
6. After pushing, wait for Vercel's successful deployment status. Open and
   reload the public page directly, and check that JS, CSS, and favicon assets
   still load rather than receiving the HTML fallback.

## Can I connect a custom domain to my Lovable project?

Yes, you can!

To connect a domain, navigate to Project > Settings > Domains and click Connect Domain.

Read more here: [Setting up a custom domain](https://docs.lovable.dev/features/custom-domain#custom-domain)
