import { useCallback, useEffect, useState } from "react";
import { diaryActivityBridge, foodLibraryBridge, isEmbeddedClient, observe, type MealFlow } from "../app-host";
import { confirmDiary, diaryBatch, stageDiaryChanges, stageDiaryImport, type MealMutation } from "./diary-activity";
import { libraryBatch, mergeLibrary, queueSavedRecipes } from "./food-library";
import { diarySchema, emptyDiary, type Diary } from "./model";

const storageKey = "certain:nutrition:v1";
const libraryChanged = "certain:food-library-changed";
const entriesChanged = "certain:diary-entries-changed";
type Result = { diary: Diary; error: string | null };

function restore(): Result {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored === null) return { diary: emptyDiary, error: null };
    const parsed = diarySchema.safeParse(JSON.parse(stored));
    if (parsed.success) return { diary: parsed.data, error: null };
    return { diary: emptyDiary, error: "Saved nutrition data couldn't be read. It hasn't been changed." };
  } catch {
    return { diary: emptyDiary, error: "Nutrition storage is unavailable or unreadable. Saved data hasn't been changed." };
  }
}

export function useDiary() {
  const [saved, setSaved] = useState(restore);

  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setSaved(restore());
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);

  const change = useCallback<ChangeDiary>((update, mutation) => {
    const failed = (error: string) => {
      if (mutation) observe("meal_failed", mutation.flow);
      return error;
    };
    const started = mutation && performance.now();
    const latest = restore();
    const next = latest.error ?? update(latest.diary);
    if (next === latest.diary && mutation?.flow.surface === "home_shortcut") return null;
    if (mutation) observe("meal_requested", mutation.flow);
    if (typeof next === "string") return failed(next);
    if (next === latest.diary) return null;
    const staged = diaryActivityBridge() ? stageDiaryChanges(latest.diary, next, mutation) : next;
    const result = diarySchema.safeParse(staged);
    if (!result.success) return failed("This change exceeds the diary's limits. Check the portions and the number of items.");
    try {
      const serialized = JSON.stringify(result.data);
      if (serialized === JSON.stringify(latest.diary)) return null;
      localStorage.setItem(storageKey, serialized);
      setSaved({ diary: result.data, error: null });
      if (staged.activity !== next.activity) window.dispatchEvent(new Event(entriesChanged));
      if (next.foodLibrary !== latest.diary.foodLibrary && next.foodLibrary?.pending.length) {
        window.dispatchEvent(new Event(libraryChanged));
      }
    } catch {
      return failed("Couldn't save to this browser. Check storage permissions or available space.");
    }
    if (mutation) {
      const removing = mutation.flow.action === "undo" || mutation.flow.action === "remove";
      if (removing) observe("meal_removed", mutation.flow);
      else observe("meal_saved", { ...mutation.flow, elapsed_ms: Math.round(performance.now() - started) });
    }
    return null;
  }, []);

  const activityError = useAccountSync(change, entriesChanged);
  return { diary: saved.diary, storageError: saved.error, activityError, change };
}

export type ChangeDiary = (update: (current: Diary) => Diary | string, mutation?: MealMutation) => string | null;

function useAccountSync(change: ChangeDiary, eventName: typeof entriesChanged | typeof libraryChanged) {
  const [issue, setIssue] = useState("");
  useEffect(() => {
    if (!isEmbeddedClient) return;
    const entries = eventName === entriesChanged;
    const bridge = entries ? diaryActivityBridge : foodLibraryBridge;
    const lock = entries ? "certain-diary-activity" : "certain-food-library-sync";
    let stopped = false, running = false, retryMs = 10_000;
    let timer: number;
    async function drain() {
      while (!stopped) {
        const host = bridge();
        if (!host) return;
        const { diary, error } = restore();
        if (error) throw new Error(error);
        if (entries) {
          if (!diary.activity?.pending.length) {
            if (diary.activity?.through === null && diary.activity.plansThrough === null) return;
            const failure = change(stageDiaryImport);
            if (failure) throw new Error(failure);
            continue;
          }
          const sent = diaryBatch(diary);
          const receipt: unknown = JSON.parse(await host.postMessage(JSON.stringify(sent)));
          if (stopped) return;
          const confirmed: Pick<MealFlow, "action_id" | "surface">[] = [];
          const failure = change(current => confirmDiary(current, sent, receipt, confirmed));
          if (failure) throw new Error(failure);
          for (const flow of confirmed) observe("meal_confirmed", flow);
          continue;
        }
        const state = diary.foodLibrary;
        if (!state?.savedRecipesQueued) {
          const failure = change(queueSavedRecipes);
          if (failure) throw new Error(failure);
          continue;
        }
        const age = Date.now() - (state?.refreshedAt ?? 0);
        if (!state?.pending.length && age >= 0 && age < 15 * 60_000) return;
        const sent = libraryBatch(diary);
        const receipt = await host.postMessage(JSON.stringify(sent));
        if (stopped) return;
        const result: unknown = JSON.parse(receipt);
        const failure = change(latest => mergeLibrary(latest, sent, result));
        if (failure) throw new Error(failure);
      }
    }
    async function sync() {
      if (stopped || running || !bridge()) return;
      running = true;
      try {
        if (navigator.locks) await navigator.locks.request(lock, drain);
        else await drain();
        if (!stopped) setIssue("");
        retryMs = 10_000;
      } catch {
        if (stopped) return;
        setIssue(entries ? "Couldn’t confirm diary sync. We’ll retry automatically." :
          "Couldn’t sync your foods and recipes. We’ll retry automatically.");
        window.clearTimeout(timer);
        timer = window.setTimeout(sync, retryMs);
        retryMs = Math.min(300_000, retryMs * 2);
      } finally {
        running = false;
      }
    }
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(sync, 300);
    }
    function storage(event: StorageEvent) {
      if (event.key === storageKey) schedule();
    }
    schedule();
    window.addEventListener(eventName, schedule);
    window.addEventListener("storage", storage);
    window.addEventListener("online", schedule);
    window.addEventListener("certain:member-features", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener(eventName, schedule);
      window.removeEventListener("storage", storage);
      window.removeEventListener("online", schedule);
      window.removeEventListener("certain:member-features", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [change, eventName]);
  return issue;
}

export function useFoodLibrarySync(change: ChangeDiary) {
  const issue = useAccountSync(change, libraryChanged);
  const retry = useCallback(() => window.dispatchEvent(new Event(libraryChanged)), []);
  return { issue, retry };
}
