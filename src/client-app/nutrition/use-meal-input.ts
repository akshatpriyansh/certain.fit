import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { foodResolutionBridge, mealInputBridge, observe, pilotFoodBridge, type MealFlow } from "../app-host";
import type { MealDraft, MealLine } from "./meal-input";
import { beforeModel, readScreen, type Screen } from "./meal-preflight";
import { allowanceOf, newTurn, nutritionContext, nutritionDraft, plannerNotice, plannerRequest, type MealAllowance } from "./meal-planner";

const capabilities = z.object({ preflight: z.boolean().default(false), mealPlanner: z.boolean().default(false),
  dictate: z.boolean(), scanLabel: z.boolean().default(false) });
const unavailable = { preflight: false, mealPlanner: false, dictate: false, scanLabel: false };
const preflightNotice = "Apple Intelligence couldn’t read this. Try the full product name or log without AI. No credit used for this check.";

export function useMealInput(description: string, editing: MealLine[] | undefined, observation: MealFlow) {
  const items = useMemo(() => editing?.map(row => row.label) ?? [], [editing]);
  const [support, setSupport] = useState(unavailable);
  const [state, setState] = useState<"idle" | "interpreting" | "listening" | "transcribing">("idle");
  const [notice, setNotice] = useState("");
  const active = useRef<string>();
  const [credits, setCredits] = useState<MealAllowance>();
  const [mealId, setMealId] = useState<string>();
  const [checkingCredits, setCheckingCredits] = useState(false);
  const planner = support.mealPlanner || foodResolutionBridge() === pilotFoodBridge;
  const retry = useRef<{ key: string; requestId: string; retryKey: string }>();
  const alive = useRef(true);
  const flow = useRef<string>();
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

  const finishMeal = useCallback(() => {
    const mealId = flow.current ?? retry.current?.requestId;
    flow.current = undefined;
    retry.current = undefined;
    if (mealId) void plannerRequest({ action: "close", mealId })
      .catch(() => console.warn("Meal session could not close; it will expire automatically."));
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      finishMeal();
    };
  }, [finishMeal]);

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
    if (!support.preflight || !host || active.current || (!planner && beforeModel(text, !!labels.length))) return;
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
  }, [cancelPrepared, support.preflight, planner]);

  useEffect(() => {
    if (!support.preflight || !description) return;
    const timer = window.setTimeout(() => {
      // The foreground submit consumes this same promise, including failures.
      prepare(description, items)?.result.catch(() => console.warn("On-device meal check unavailable."));
    }, 350);
    return () => { window.clearTimeout(timer); cancelPrepared(); };
  }, [description, items, prepare, cancelPrepared, support.preflight]);

  async function classify(text: string, labels: string[], direct: boolean): Promise<Screen | undefined> {
    setNotice("");
    const early = !direct && beforeModel(text, !!labels.length);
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
      prepared.current = undefined;
      setState("idle");
      setNotice(preflightNotice);
      return { intent: "unavailable" };
    } finally {
      if (pending === prepared.current) {
        setState("idle");
      }
    }
  }

  async function screen(text: string, draft?: MealDraft, allowLuna = !!flow.current && !!draft?.lunaIntent, replace = false):
    Promise<Screen | { intent: "nutrition"; draft: MealDraft } | undefined> {
    if (validating.current) return;
    validating.current = true;
    try {
      const labels = draft?.rows.map(row => row.label) ?? [];
      const result = await classify(text, labels, allowLuna);
      if (!alive.current) return;
      if (!result) return;
      if (!allowLuna) return credits && (result.intent === "food" || result.intent === "typed") ? { intent: "unavailable" } : result;
      if (result.intent !== "food" && result.intent !== "typed") {
        observe("meal_result", { ...observation, method: "luna", outcome: result.intent === "unavailable" ? "unavailable" : "invalid" });
        setNotice(result.intent === "unavailable" ? preflightNotice :
          result.intent === "sensitive" ? "Leave out personal or medical details. Enter just the foods and portions." :
            result.intent === "unclear" ? "Which food or drink? Include its name and portion." :
              "Use this field only to log food or change your meal.");
        return;
      }
      if (!credits) {
        observe("meal_result", { ...observation, method: "luna", outcome: "unavailable" });
        setNotice("AI credits couldn’t be checked. Retry or log without AI."); return;
      }
      const context = flow.current && draft ? nutritionContext(draft) : undefined;
      if (flow.current && !context) { setNotice("Reopen this meal before making a change."); return; }
      const key = JSON.stringify([flow.current, text, context, replace]);
      if (!flow.current && !credits.remaining && retry.current?.key !== key) {
        observe("meal_result", { ...observation, method: "luna", outcome: "limited" });
        setNotice(plannerNotice("limit")); return;
      }
      setState("interpreting");
      const { requestId, retryKey } = retry.current?.key === key ? retry.current : newTurn();
      retry.current = { key, requestId, retryKey };
      const response = await plannerRequest(flow.current && context ?
        { action: "reply", mealId: flow.current, requestId, retryKey, text, context, replace } :
        { action: "read", mealId: requestId, requestId, retryKey, text });
      if (!alive.current) return;
      const next = allowanceOf(response);
      if (next && response.status !== "pending") setCredits(next);
      if (response.status !== "pending") retry.current = undefined;
      if (response.status !== "ok") {
        observe("meal_result", { ...observation, method: "luna", outcome: response.status === "pending" ? "pending" :
          response.status === "limit" ? "limited" : response.status === "unavailable" ? "unavailable" : "no_result" });
        const declined = !flow.current && ["unclear", "unavailable", "rejected"].includes(response.status);
        setNotice(plannerNotice(response.status) + (declined ? " No meal credit used." : ""));
        return;
      }
      if (!response.nutrition) throw new Error("Missing meal nutrition.");
      const nextDraft = nutritionDraft(response.nutrition, response.imageUrls);
      if (!flow.current) {
        flow.current = requestId;
        setMealId(requestId);
      }
      return { intent: "nutrition", draft: nextDraft };
    } catch {
      if (alive.current) {
        observe("meal_result", { ...observation, method: "luna", outcome: "failed" });
        setNotice("The meal response couldn’t be confirmed. Retry the same text or log manually.");
      }
    } finally {
      validating.current = false;
      if (alive.current) setState("idle");
    }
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
  return { state, busy: state !== "idle", notice, setNotice, support, screen, dictate, cancelPrepared, finishMeal,
    credits, mealId, checkingCredits,
    retryFirst: !mealId && retry.current?.key === JSON.stringify([undefined, description, undefined, false]) };
}
