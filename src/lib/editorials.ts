import manifest from "@/generated/editorials.json";

export interface EditorialTocItem {
  id: string;
  text: string;
}

export interface EditorialTagSummary {
  tag: string;
  count: number;
}

export interface EditorialItem {
  slug: string;
  title: string;
  subtitle: string;
  summary: string;
  author: string;
  publishedAt: string;
  updatedAt: string;
  tags: string[];
  readingMinutes: number;
  wordCount: number;
  toc: EditorialTocItem[];
  html: string;
  ogImage: string;
}

export const publishedEditorials: EditorialItem[] = (manifest.posts || []) as EditorialItem[];
export const editorialTags: EditorialTagSummary[] = (manifest.tags || []) as EditorialTagSummary[];

export function getEditorialBySlug(slug: string | undefined): EditorialItem | undefined {
  if (!slug) return undefined;
  const clean = slug.trim().toLowerCase();
  return publishedEditorials.find(post => post.slug === clean);
}

export function formatEditorialDate(isoDate: string, monthStyle: "long" | "short" = "long"): string {
  const parts = String(isoDate || "").slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: monthStyle,
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

export interface EditorialAnalyticsPayload {
  event_uuid?: string;
  slug: string;
  session_id: string;
  event_type: "view" | "scroll" | "heartbeat" | "copy" | "share_click" | "cta_click";
  src?: string;
  referrer?: string;
  scroll_pct?: number;
  active_seconds?: number;
  copied_text?: string;
  cta_target?: string;
}

export function sendEditorialBeacon(payload: EditorialAnalyticsPayload): void {
  if (typeof window === "undefined") return;
  const body = JSON.stringify(payload);
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon("/api/editorials/event", blob)) return;
    }
    void fetch("/api/editorials/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    });
  } catch {
    // Silent non-blocking analytics
  }
}
