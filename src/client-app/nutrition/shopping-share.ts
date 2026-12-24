import { observe } from "../app-host";

export async function shareShoppingList(title: string, text: string, host: Navigator) {
  const flow = { surface: "shopping", action_id: crypto.randomUUID() } as const;
  observe("shopping_share_requested", flow);
  let outcome: "shared" | "copied" | "cancelled" | "failed" | "unavailable";
  try {
    if (host.share) {
      await host.share({ title, text });
      outcome = "shared";
    } else if (host.clipboard?.writeText) {
      await host.clipboard.writeText(text);
      outcome = "copied";
    } else {
      outcome = "unavailable";
    }
  } catch (error) {
    outcome = error instanceof Error && error.name === "AbortError" ? "cancelled" : "failed";
  }
  observe("shopping_share_result", { ...flow, outcome });
  return outcome;
}
