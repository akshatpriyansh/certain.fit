import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { foodResolutionBridge, mealInputBridge, pilotFoodBridge } from "../app-host";
import type { MealDraft, MealLine } from "./meal-input";
import { beforeModel, readScreen, type Screen } from "./meal-preflight";
import { optionName, readOptions } from "./meal-options";
import { allowanceOf, mealClauses, plannerNotice, plannerRequest, type MealAllowance } from "./meal-planner";

const capabilities = z.object({ preflight: z.boolean().default(false), mealPlanner: z.boolean().default(false),
  dictate: z.boolean(), scanLabel: z.boolean().default(false) });
const unavailable = { preflight: false, mealPlanner: false, dictate: false, scanLabel: false };

export function useMealInput(description: string, editing?: MealLine[]) {
  const items = useMemo(() => editing?.map(row => row.label) ?? [], [editing]);
  const [support, setSupport] = useState(unavailable);
  const [state, setState] = useState<"idle" | "interpreting" | "listening" | "transcribing">("idle");
  const [notice, setNotice] = useState("");
  const active = useRef<string>();
  const [credits, setCredits] = useState<MealAllowance>();
  const [mealId, setMealId] = useState<string>();
  const [checkingCredits, setCheckingCredits] = useState(false);
  const planner = support.mealPlanner || foodResolutionBridge() === pilotFoodBridge;
  const retry = useRef<{ key: string; requestId: string }>();
  const alive = useRef(true);
  const flow = useRef<string>();
  const initialFoods = useRef<string[]>([]);
  const validating = useRef(false);
  const typedOnly = useRef(false);
  const prepared = useRef<{ key: string; id: string; result: Promise<Screen> }>();

  const cancelPrepared = useCallback(() => {
    const pending = prepared.current;
    prepared.current = undefined;
    if (pending) setState(current => current === "interpreting" ? "idle" : current);
    if (pending && active.current === pending.id) {
      active.current = undefined;
      void mealInputBridge()?.postMessage({ action: "cancel", id: pending.id })
        .catch(() => console.warn("Meal interpretation cancellation failed."));
    }
  }, []);

  useEffect(() => {
    let closed = false;
    function refresh() {
      const host = mealInputBridge();
      typedOnly.current = !host;
      if (!host) return;
      host.postMessage({ action: "capabilities" }).then(result => {
        if (!closed) {
          const { preflight, mealPlanner, dictate, scanLabel } = capabilities.parse(result);
          typedOnly.current = !preflight;
          setSupport({ preflight, mealPlanner, dictate, scanLabel });
        }
      }).catch(() => {
        if (closed) return;
        setSupport(unavailable);
        setNotice("On-device AI isn’t available. Enter food names and portions.");
      });
    }
    refresh();
    window.addEventListener("certain:member-features", refresh);
    return () => {
      closed = true;
      window.removeEventListener("certain:member-features", refresh);
      const id = active.current;
      prepared.current = undefined;
      active.current = undefined;
      if (id) mealInputBridge()?.postMessage({ action: "cancel", id }).catch(() => console.warn("Meal input cancellation failed."));
    };
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const mealId = flow.current ?? retry.current?.requestId;
      if (mealId) void plannerRequest({ action: "close", mealId })
        .catch(() => console.warn("Meal session could not close; it will expire automatically."));
    };
  }, []);

  useEffect(() => {
    if (!planner) return;
    let closed = false;
    let reset: number;
    async function refresh() {
      if (validating.current || document.hidden) return;
      setCheckingCredits(true);
      try {
        const result = await plannerRequest({ action: "balance" });
        if (closed || validating.current) return;
        if (result.status === "disabled") { setCredits(undefined); return; }
        const balance = allowanceOf(result);
        if (!balance) throw new Error("Invalid meal balance.");
        setCredits(balance);
        window.clearTimeout(reset);
        reset = window.setTimeout(refresh, Math.max(60000, Date.parse(balance.resetAt) - Date.now() + 1000));
      } catch {
        if (!closed) setNotice("AI credits couldn’t be checked. Manual entry is available.");
      } finally {
        if (!closed) setCheckingCredits(false);
      }
    }
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      closed = true;
      window.clearTimeout(reset);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [planner]);

  const prepare = useCallback((text: string, labels: string[]) => {
    const key = JSON.stringify([text, labels]);
    if (prepared.current?.key === key) return prepared.current;
    cancelPrepared();
    const host = mealInputBridge();
    if (!support.preflight || !host || active.current || beforeModel(text, !!labels.length)) return;
    const id = crypto.randomUUID();
    active.current = id;
    const result = (async () => {
      let timer: number;
      try {
        const response = await Promise.race([
          host.postMessage({ action: "preflight", id, text, items: labels, extract: false }),
          new Promise<never>((_, reject) => {
            timer = window.setTimeout(() => reject(new Error("Meal check timed out.")), 5000);
          }),
        ]);
        return { intent: readScreen(response).intent };
      } catch (error) {
        if (active.current === id) {
          void host.postMessage({ action: "cancel", id }).catch(() => console.warn("Meal input cancellation failed."));
        }
        throw error;
      } finally {
        window.clearTimeout(timer);
        if (active.current === id) active.current = undefined;
      }
    })();
    prepared.current = { key, id, result };
    return prepared.current;
  }, [cancelPrepared, support.preflight]);

  useEffect(() => {
    if (!support.preflight || !description) return;
    const timer = window.setTimeout(() => {
      // The foreground submit consumes this same promise, including failures.
      prepare(description, items)?.result.catch(() => console.warn("On-device meal check unavailable."));
    }, 350);
    return () => { window.clearTimeout(timer); cancelPrepared(); };
  }, [description, items, prepare, cancelPrepared, support.preflight]);

  async function classify(text: string, labels: string[]): Promise<Screen | undefined> {
    setNotice("");
    const early = beforeModel(text, !!labels.length);
    if (early) return early;
    if (typedOnly.current && foodResolutionBridge()) return { intent: "typed" };
    const pending = prepare(text, labels);
    if (!pending) return { intent: "unavailable" };
    setState("interpreting");
    try {
      const result = await pending.result;
      if (pending === prepared.current) return result;
    } catch {
      if (pending !== prepared.current) return;
      setNotice("Apple Intelligence couldn’t finish. This meal will use local matches only.");
      return { intent: "unavailable" };
    } finally {
      if (pending === prepared.current) {
        setState("idle");
      }
    }
  }

  async function screen(text: string, labels: string[], allowLuna = !!flow.current): Promise<Screen | undefined> {
    if (validating.current) return;
    validating.current = true;
    try {
      const result = await classify(text, labels);
      if (!alive.current) return;
      if (!result || !credits || (result.intent !== "food" && result.intent !== "typed")) return result;
      if (!allowLuna) return { intent: "unavailable" };
      const key = JSON.stringify([flow.current, text, labels]);
      if (!flow.current && !credits.remaining && retry.current?.key !== key) { setNotice(plannerNotice("limit")); return; }
      setState("interpreting");
      const requestId = retry.current?.key === key ? retry.current.requestId : crypto.randomUUID();
      retry.current = { key, requestId };
      const response = await plannerRequest(flow.current ?
        { action: "reply", mealId: flow.current, requestId, text, context: labels.length ? labels : initialFoods.current } :
        { action: "read", mealId: requestId, requestId, text });
      if (!alive.current) return;
      const next = allowanceOf(response);
      if (next && response.status !== "pending") setCredits(next);
      if (response.status !== "pending") retry.current = undefined;
      if (response.status !== "ok") {
        const declined = !flow.current && ["unclear", "unavailable", "rejected"].includes(response.status);
        setNotice(plannerNotice(response.status) + (declined ? " No meal credit used." : ""));
        return;
      }
      const clauses = mealClauses(text, response);
      if (!flow.current) {
        flow.current = requestId;
        initialFoods.current = clauses.map(part => part.food).filter(Boolean);
        setMealId(requestId);
      }
      return { intent: "food", clauses };
    } catch {
      if (alive.current) setNotice("The meal response couldn’t be confirmed. Retry the same text or log manually.");
    } finally {
      validating.current = false;
      if (alive.current) setState("idle");
    }
  }

  async function postvalidate(draft: MealDraft): Promise<MealDraft | undefined> {
    const session = flow.current;
    if (!session || draft.typedOnly || draft.localOnly) return draft;
    let rows = draft.rows;
    const names = new Set(rows.map(optionName).filter(Boolean));
    for (const name of [...names].slice(0, 2)) {
      setState("interpreting");
      try {
        const result = await plannerRequest({ action: "options", mealId: session, requestId: crypto.randomUUID(), name });
        if (!alive.current || flow.current !== session) return;
        if (result.status !== "ok" || !result.choices) { setNotice(plannerNotice(result.status)); break; }
        const targets = rows.filter(row => optionName(row) === name);
        const detail = readOptions(name, JSON.stringify(result.choices));
        if (detail) rows = rows.map(row => targets.includes(row) ? { ...row, detail } : row);
      } catch {
        if (!alive.current) return;
        setNotice("Luna couldn’t confirm the options. Check the food type before continuing.");
        break;
      } finally {
        if (alive.current) setState("idle");
      }
    }
    return rows === draft.rows ? draft : { ...draft, rows };
  }

  async function dictate(field: HTMLTextAreaElement) {
    const host = mealInputBridge();
    if (!support.dictate || !host) {
      field.focus();
      setNotice("Tap the microphone on your keyboard to dictate, or type here.");
      return;
    }
    if (state === "listening") {
      setState("transcribing");
      try {
        await host.postMessage({ action: "finish", id: active.current });
      } catch {
        setNotice("Couldn’t finish dictation. Close the sheet and try again.");
      }
      return;
    }
    cancelPrepared();
    if (active.current) return;
    setNotice("");
    field.blur();
    const id = crypto.randomUUID();
    active.current = id;
    setState("listening");
    try {
      const text = await host.postMessage({ action: "dictate", id });
      if (active.current !== id) return;
      if (typeof text !== "string" || !text.trim()) throw new Error("No speech recognised.");
      return text.trim();
    } catch (error) {
      if (active.current === id) setNotice(error instanceof Error ? error.message : "Couldn’t hear that. Try keyboard dictation.");
    } finally {
      if (active.current === id) { active.current = undefined; setState("idle"); }
    }
  }
  return { state, busy: state !== "idle", notice, setNotice, support, screen, postvalidate, dictate, cancelPrepared,
    credits, mealId, checkingCredits, retryFirst: !mealId && retry.current?.key === JSON.stringify([undefined, description, []]) };
}
