import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { mealInputBridge } from "../app-host";
import { interpretationSchema } from "./meal-input";

const capabilities = z.object({ interpret: z.boolean(), dictate: z.boolean() });
const unavailable = { interpret: false, dictate: false };

export function useMealInput() {
  const [support, setSupport] = useState(unavailable);
  const [state, setState] = useState<"idle" | "interpreting" | "listening" | "transcribing">("idle");
  const [notice, setNotice] = useState("");
  const active = useRef<string>();

  useEffect(() => {
    let closed = false;
    function refresh() {
      const host = mealInputBridge();
      if (!host) return;
      host.postMessage({ action: "capabilities" }).then(result => {
        if (!closed) {
          const { interpret, dictate } = capabilities.parse(result);
          setSupport({ interpret, dictate });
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
      active.current = undefined;
      if (id) mealInputBridge()?.postMessage({ action: "cancel", id }).catch(() => console.warn("Meal input cancellation failed."));
    };
  }, []);

  async function interpret(text: string, items: string[]) {
    const host = mealInputBridge();
    setNotice("");
    if (!support.interpret || !host) return { ai: undefined };
    const id = crypto.randomUUID();
    active.current = id;
    setState("interpreting");
    let timer: number;
    try {
      const result = await Promise.race([
        host.postMessage({ action: "interpret", id, text, items }),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error("Meal interpretation timed out.")), 20_000);
        }),
      ]);
      if (active.current !== id) return;
      if (typeof result !== "string") throw new Error("Unreadable meal.");
      return { ai: interpretationSchema.parse(JSON.parse(result)) };
    } catch {
      if (active.current !== id) return;
      void host.postMessage({ action: "cancel", id }).catch(() => console.warn("Meal input cancellation failed."));
      setNotice("Apple Intelligence couldn’t finish. Check the ingredients matched from your text.");
      return { ai: undefined };
    } finally {
      window.clearTimeout(timer);
      if (active.current === id) { active.current = undefined; setState("idle"); }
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
  return { state, busy: state !== "idle", notice, setNotice, support, interpret, dictate };
}
