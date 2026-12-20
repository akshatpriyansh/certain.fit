import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { mealInputBridge } from "../app-host";
import { interpretationSchema, needsInterpretation, type Interpretation } from "./meal-input";

const capabilities = z.object({ interpret: z.boolean(), dictate: z.boolean(), scanLabel: z.boolean().default(false) });
const unavailable = { interpret: false, dictate: false, scanLabel: false };

export function useMealInput(description: string) {
  const [support, setSupport] = useState(unavailable);
  const [state, setState] = useState<"idle" | "interpreting" | "listening" | "transcribing">("idle");
  const [notice, setNotice] = useState("");
  const active = useRef<string>();
  const prepared = useRef<{ text: string; id: string; result: Promise<Interpretation> }>();

  const cancelPrepared = useCallback(() => {
    const pending = prepared.current;
    prepared.current = undefined;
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
      if (!host) return;
      host.postMessage({ action: "capabilities" }).then(result => {
        if (!closed) {
          const { interpret, dictate, scanLabel } = capabilities.parse(result);
          setSupport({ interpret, dictate, scanLabel });
        }
      }).catch(() => {
        if (closed) return;
        setSupport(unavailable);
        setNotice("On-device AI isn’t available. Enter ingredient names and weights in grams.");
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

  const prepare = useCallback((text: string, items: string[]) => {
    if (!items.length && prepared.current?.text === text) return prepared.current;
    cancelPrepared();
    const host = mealInputBridge();
    if (!support.interpret || !host || active.current || !needsInterpretation(text)) return;
    const id = crypto.randomUUID();
    active.current = id;
    const result = (async () => {
      let timer: number;
      try {
        const response = await Promise.race([
          host.postMessage({ action: "interpret", id, text, items }),
          new Promise<never>((_, reject) => {
            timer = window.setTimeout(() => reject(new Error("Meal interpretation timed out.")), 5000);
          }),
        ]);
        if (typeof response !== "string") throw new Error("Unreadable meal.");
        return interpretationSchema.parse(JSON.parse(response));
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
    prepared.current = { text, id, result };
    return prepared.current;
  }, [cancelPrepared, support.interpret]);

  useEffect(() => {
    if (!support.interpret || !description || !needsInterpretation(description)) return;
    const timer = window.setTimeout(() => {
      // The foreground submit consumes this same promise, including failures.
      prepare(description, [])?.result.catch(() => console.warn("On-device meal extraction unavailable."));
    }, 400);
    return () => { window.clearTimeout(timer); cancelPrepared(); };
  }, [description, prepare, cancelPrepared, support.interpret]);

  async function interpret(text: string, items: string[]) {
    setNotice("");
    const pending = prepare(text, items);
    if (!pending) return { ai: undefined };
    setState("interpreting");
    try {
      const ai = await pending.result;
      if (pending === prepared.current) return { ai };
    } catch {
      if (pending !== prepared.current) return;
      setNotice("Apple Intelligence couldn’t finish. Check the ingredients from your text.");
      return { ai: undefined };
    } finally {
      if (pending === prepared.current) {
        prepared.current = undefined;
        setState("idle");
      }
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
  return { state, busy: state !== "idle", notice, setNotice, support, interpret, dictate, cancelPrepared };
}
