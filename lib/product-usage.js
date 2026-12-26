// Every value here is a dimension, never a user-provided label or a saved record.
const words = text => new Set(text.trim().split(/\s+/));
const signals = words(`
  tab_opened agenda_shown home_action day_complete_shown day_reviewed progress_opened progress_detail
  habit_history_opened habit_wins_opened habit_feedback_shown habit_reminder_saved reminder_result reminder_opened reminder_action
  guide_opened guide_ready guide_fallback guide_action exercise_detail workout_started workout_discarded
  set_unchecked timer_action exercise_pinned routine_preview meal_requested meal_saved meal_removed meal_failed
  meal_confirmed meal_logger_opened meal_method meal_result meal_reviewed meal_corrected meal_discarded
  meal_exited meal_feedback meal_detail nutrition_section nutrient_detail shopping_item shopping_share_requested shopping_share_result programme_action
  coaching_opened coach_composed coach_queued coach_confirmed coach_failed reply_opened message_opened
  offer_shown offer_selected consultation_confirmed consultation_failed tier_changed
  setup_step setup_confirmed setup_exit tour_invited tour_step tour_practice target_reviewed report_result export_requested
  health_section biomarker_opened report_compared photos_compared photo_library bite_opened bite_completed bite_saved
`);
const dimensions = {
  surface: words(`home home_shortcut home_sheet nutrition programme workouts coaching settings profile progress active_workout
    routine library onboarding tour reminder quick_start diary shopping nutrients habit_history workout_summary
    exercise_detail calendar meal_sheet deep_link health`),
  method: words(`luna describe dictation scan barcode manual label recipe search planned quick guided routine coach personal
    edit swap keyboard camera photo local`),
  outcome: words(`completed skipped exited interrupted saved confirmed failed cancelled unavailable denied copied shared scheduled
    enabled disabled not_found invalid no_result matched ready preview planned eaten edited cleared submitted granted
    not_requested rejected unconfirmed pending limited partial empty marked_at_finish removed added`),
  action: words(`open add remove reorder check uncheck undo log edit replace swap create delete start stop adjust reset play pause
    slow normal rotate zoom path muscles phase tips voice video history charts records about next previous review expand collapse
    full_day all_habits progress settings profile updates meal workout daily_checkin weekly_checkin trial habits active_workout
    programme_updates coaching share copy save import export day week feedback view planned eaten enabled disabled tap swipe
    choice outcome reflect submitted edited cleared read reply dictate select pin unpin`),
  section: words("home nutrition workouts programme coaching diary shopping nutrients ingredients recipe history charts records about body weight measurements habits week progress training health overview biomarkers photos reports lifts"),
  kind: words("help change win meal workout habit weekly voice text first run week daily_checkin habits active_workout trial programme_updates routine quick guided coach personal announcement"),
  origin: words("personal coach starter manual onboarding health_import automatic replay first_run"),
  tier: words("free paid"),
  entry: words("tap swipe shortcut reminder deep_link home settings invitation replay today library programme coach guided quick routine review"),
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function usagePayload(eventName, input) {
  if (!eventName.startsWith("usage.") || !signals.has(eventName.slice(6)) ||
      !input || typeof input !== "object" || Array.isArray(input)) return null;
  if (input.schema !== 1 || !["web", "ios"].includes(input.producer) ||
      typeof input.action_id !== "string" || !uuid.test(input.action_id)) return null;
  const payload = { schema: 1, producer: input.producer, action_id: input.action_id.toLowerCase() };
  for (const [key, allowed] of Object.entries(dimensions)) {
    if (allowed.has(input[key])) payload[key] = input[key];
  }
  if (!payload.surface) return null;
  if (["usage.guide_opened", "usage.coach_composed", "usage.meal_removed"].includes(eventName) &&
      typeof input.parent_id === "string" && uuid.test(input.parent_id)) payload.parent_id = input.parent_id.toLowerCase();
  if (eventName === "usage.meal_saved" && Number.isInteger(input.elapsed_ms) && input.elapsed_ms >= 0 &&
      input.elapsed_ms <= 60_000) payload.elapsed_ms = input.elapsed_ms;
  if (payload.producer === "web" && typeof input.web_build === "string" && /^[a-zA-Z0-9_-]{8}$/.test(input.web_build)) {
    payload.web_build = input.web_build;
  }
  for (const [key, lo, hi] of [["guide_id", 0, 999], ["step", 1, 10], ["phase_index", 1, 3]]) {
    if (Number.isSafeInteger(input[key]) && input[key] >= lo && input[key] <= hi) payload[key] = input[key];
  }
  if (input.qa === true) payload.qa = true;
  return payload;
}
