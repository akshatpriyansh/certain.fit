export const conversationUrl = "https://wa.me/917488644426";
export const certainAppPath = "/certain-app";
export const strategyPath = "/your-strategy";

export const sitePages = [
  { path: certainAppPath, label: "Certain App", title: "Certain App" },
  { path: "/coach", label: "Before and after", title: "Before and after · Akshat’s story" },
  { path: "/editorials", label: "Editorials", title: "Editorials & Essays" },
  { path: "/how-it-works", label: "How it works", title: "How CERTAIN works", inHeader: false },
  { path: "/journal", label: "Journal", title: "The Growth Journal", inHeader: false },
  { path: "/timeline", label: "How long will it take me?", title: "How long will it take me?" },
  { path: "/programme", label: "Programme", title: "The CERTAIN programme", inHeader: false },
  { path: "/our-process", label: "Our process", title: "Our process", inHeader: false },
  { path: strategyPath, label: "Your strategy", title: "How we build your strategy", inHeader: false },
  { path: "/faq", label: "FAQs", title: "Your questions answered" },
];

export const legacySectionRoutes: Record<string, string> = {
  "#coach": "/coach",
  "#how-it-works": "/how-it-works",
  "#work-on": "/how-it-works",
  "#journal": "/journal",
  "#life-happens": "/programme",
  "#progress": "/how-it-works",
  "#timeline-estimator": "/timeline",
  "#programme": "/programme",
  "#start-journey": "/start-journey",
  "#faq": "/faq",
};

export function getTimelineEstimate(state: unknown): string {
  return state !== null &&
    typeof state === "object" &&
    "timelineEstimate" in state &&
    typeof state.timelineEstimate === "string"
    ? state.timelineEstimate
    : "";
}
