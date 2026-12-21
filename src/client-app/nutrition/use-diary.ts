import { useCallback, useEffect, useState } from "react";
import { foodLibraryBridge, isEmbeddedClient } from "../app-host";
import { libraryBatch, mergeLibrary, queueSavedRecipes } from "./food-library";
import { diarySchema, emptyDiary, type Diary } from "./model";

const storageKey = "certain:nutrition:v1";
const libraryChanged = "certain:food-library-changed";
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

  const change = useCallback((update: (current: Diary) => Diary | string): string | null => {
    const latest = restore();
    if (latest.error) return latest.error;
    const next = update(latest.diary);
    if (typeof next === "string") return next;
    if (next === latest.diary) return null;
    const result = diarySchema.safeParse(next);
    if (!result.success) return "This change exceeds the diary's limits. Check the portions and the number of items.";
    try {
      const serialized = JSON.stringify(result.data);
      if (serialized === JSON.stringify(latest.diary)) return null;
      localStorage.setItem(storageKey, serialized);
      setSaved({ diary: result.data, error: null });
      if (next.foodLibrary !== latest.diary.foodLibrary && next.foodLibrary?.pending.length) {
        window.dispatchEvent(new Event(libraryChanged));
      }
      return null;
    } catch {
      return "Couldn't save to this browser. Check storage permissions or available space.";
    }
  }, []);

  return { diary: saved.diary, storageError: saved.error, change };
}

export type ChangeDiary = ReturnType<typeof useDiary>["change"];

export function useFoodLibrarySync(change: ChangeDiary) {
  const [issue, setIssue] = useState("");
  const retry = useCallback(() => window.dispatchEvent(new Event(libraryChanged)), []);
  useEffect(() => {
    if (!isEmbeddedClient) return;
    let stopped = false;
    let running = false;
    let timer: number;
    let retryMs = 10_000;

    async function drain() {
      while (!stopped) {
        const host = foodLibraryBridge();
        if (!host) return;
        const { diary, error } = restore();
        if (error) throw new Error(error);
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
      if (stopped || running || !foodLibraryBridge()) return;
      running = true;
      try {
        if (navigator.locks) await navigator.locks.request("certain-food-library-sync", drain);
        else await drain();
        if (!stopped) setIssue("");
        retryMs = 10_000;
      } catch {
        if (stopped) return;
        setIssue("Couldn’t sync your foods and recipes. We’ll retry automatically.");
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
    window.addEventListener(libraryChanged, schedule);
    window.addEventListener("storage", storage);
    window.addEventListener("online", schedule);
    window.addEventListener("certain:member-features", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener(libraryChanged, schedule);
      window.removeEventListener("storage", storage);
      window.removeEventListener("online", schedule);
      window.removeEventListener("certain:member-features", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [change]);
  return { issue, retry };
}
