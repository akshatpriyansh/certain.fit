import { useCallback, useEffect, useState } from "react";
import { diarySchema, emptyDiary, type Diary } from "./model";

const storageKey = "certain:nutrition:v1";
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

  const change = useCallback((update: (current: Diary) => Diary): string | null => {
    const latest = restore();
    if (latest.error) return latest.error;
    const next = update(latest.diary);
    if (next === latest.diary) return null;
    const result = diarySchema.safeParse(next);
    if (!result.success) return "This change exceeds the diary's limits. Check the portions and the number of items.";
    try {
      const serialized = JSON.stringify(result.data);
      if (serialized === JSON.stringify(latest.diary)) return null;
      localStorage.setItem(storageKey, serialized);
      setSaved({ diary: result.data, error: null });
      return null;
    } catch {
      return "Couldn't save to this browser. Check storage permissions or available space.";
    }
  }, []);

  return { diary: saved.diary, storageError: saved.error, change };
}

export type ChangeDiary = ReturnType<typeof useDiary>["change"];
