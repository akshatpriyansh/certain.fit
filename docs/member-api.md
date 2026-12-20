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
| `POST` or `PATCH /sync/telemetry` | `summary`, `workouts` (up to 40), `measurements` (120), `nutrition_days` (30), optional string `backup_snapshot` (2,000,000 UTF-8 bytes). At least one section. | Check `synced`, `partial_updates`, `activity_version`, `backup_saved`, `updated_at`. Acknowledge a pending backup only when it was actually saved. |
| `POST /sync/habits` | `habits`, `entries`, integer `cursor` starting at 0. At most 300 registrations and edits combined. | `habits`, `entries`, `accepted`, `cursor`, `more`. Apply winning edits, persist the returned cursor and repeat while `more`. |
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

Habit registrations contain `key`, `title`, `category`, `started_on` and
`removed`. Entries contain `key`, `day`, `kind`, `value` and millisecond
`stamp`. Day values are `done` or `undone`; Monday review values are
`worked`, `timing`, `simplify` or `clear`. Retain the original `starter:`,
`personal:` or `coach:` identity. Never join by title.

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
| `POST /checkins/photo-upload-url` | `pose`, `size_bytes`, `content_type`, optional dates and stable `photo_uuid`. Use PNG/JPEG up to 2 MiB. Upload bytes before registering the path. |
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

## Retry and change policy

Mobile errors use `{"error":"…"}`. Correct invalid input (400), refresh
authentication (401), check eligibility (403), refresh a missing resource
(404) or reconcile current state (409). Treat timeouts and 5xx responses as
unconfirmed. Retain mutation identities, pending bytes and offline edits;
read back state before retrying non-idempotent operations. There is no
universal exactly-once guarantee for all POSTs.

Source: [mobile router](../api/mobile/index.js), [coaching](../lib/coaching.js),
[habits](../lib/habits.js), [routing](../vercel.json) and
[database schema](../supabase/schema.sql). Update the corresponding contract
and fixture together. Run `node --test scripts/test-coaching.mjs` and
`npm run test:nutrition` before releasing a member sync change.
