import { coachCredentials } from "./coach-credentials";
import { publishedEditorials } from "./editorials";
import { strategyPath } from "./site-pages";
import heroImage from "@/assets/home/akshat-then-and-now.webp";

export const siteOrigin = "https://www.certain.fit";
export const siteName = "Certain Health";
export const socialImage = `${siteOrigin}/social-preview.png`;

type Page = {
  path: string;
  label: string;
  title: string;
  description: string;
  ogImage?: string;
  ogType?: "website" | "article";
  publishedAt?: string;
  updatedAt?: string;
};

const baseSeoPages: Page[] = [
  {
    path: "/",
    label: "Home",
    title: "Health & Wellness Coaching for Technology Professionals | Certain Health",
    description: "Personalised nutrition, movement, sleep and recovery coaching for technology professionals with Akshat, a former Senior Software Engineer at Microsoft.",
  },
  {
    path: "/certain-app",
    label: "Certain App",
    title: "Workout & Nutrition Tracker App | Certain Health",
    description: "Log meals with AI. Know exactly what to lift next. See which habits are working. Compare Certain Free and Premium for iPhone.",
  },
  {
    path: "/coach",
    label: "Meet Akshat",
    title: "Meet Akshat, Your Nutrition Coach | Certain Health",
    description: "Meet Akshat, founder of Certain Health. Read his transformation story and explore his qualifications in nutrition, sleep, stress and recovery coaching.",
  },
  {
    path: "/how-it-works",
    label: "How coaching works",
    title: "How Online Coaching Works | Certain Health",
    description: "Discover Certain's personalised coaching approach: a discovery conversation, practical nutrition and movement plans, regular check-ins and habit support.",
  },
  {
    path: "/journal",
    label: "Growth Journal",
    title: "Growth Journal for Sustainable Habits | Certain Health",
    description: "Explore the Certain Growth Journal: reflect on your story, understand your patterns and build confidence through practical weekly habit reflections.",
  },
  {
    path: "/timeline",
    label: "Timeline estimator",
    title: "Weight-Loss Timeline Estimator | Certain Health",
    description: "Explore a starting timeline for your weight-loss goals with Certain's free estimator. Plan small milestones and discuss your next steps with Akshat.",
  },
  {
    path: "/programme",
    label: "Coaching programme",
    title: "Personalised Weight-Loss Programme | Certain Health",
    description: "Learn how Certain connects nutrition, movement, mindset and habits in a personalised coaching programme built around your health and everyday life.",
  },
  {
    path: "/our-process",
    label: "Our process",
    title: "Our Process for Lasting Weight Loss | Certain Health",
    description: "Find your starting point with Certain's weight-loss coaching. Explore clarity, consistency, sustainable habits, informed adjustments and self-trust.",
  },
  {
    path: strategyPath,
    label: "Your strategy",
    title: "How We Build Your Coaching Strategy | Certain Health",
    description: "Follow a sample one-page strategy from the first conversation and blood report review to AI-assisted planning, meals and coach feedback in the Certain App.",
  },
  {
    path: "/start-journey",
    label: "Start your journey",
    title: "Start Your Coaching Journey | Certain Health",
    description: "Start a free conversation with Akshat about your nutrition, fitness and weight-loss goals. Share your story and explore whether Certain is right for you.",
  },
  {
    path: "/faq",
    label: "Coaching FAQs",
    title: "Nutrition & Weight-Loss Coaching FAQs | Certain Health",
    description: "Get answers about Certain's coaching, check-ins, food plans, WhatsApp support and getting started with a personalised nutrition and fitness programme.",
  },
  {
    path: "/editorials",
    label: "Editorials",
    title: "Editorials & Essays | Certain Health",
    description: "Long-form editorials and essays by Akshat on metabolism, bloodwork, sustainable fat loss, and nutrition habits built around everyday life.",
  },
];

export const seoPages: Page[] = [
  ...baseSeoPages,
  ...publishedEditorials.map(post => ({
    path: `/editorials/${post.slug}`,
    label: post.title,
    title: `${post.title} | ${siteName}`,
    description: post.summary || post.subtitle || `An editorial by ${post.author} on Certain Health.`,
    ogImage: post.ogImage ? `${siteOrigin}${post.ogImage}` : socialImage,
    ogType: "article" as const,
    publishedAt: post.publishedAt,
    updatedAt: post.updatedAt,
  })),
];

export type PageSeo = Page & { canonical?: string; robots: string; heroImage?: string };

export function getPageSeo(pathname: string): PageSeo {
  const path = pathname.replace(/\/+$/, "") || "/";
  const page = seoPages.find(page => page.path === path);
  if (page) return { ...page, canonical: siteOrigin + path, robots: "index, follow, max-image-preview:large", ...(path === "/" ? { heroImage } : {}) };
  const isClientApp = path === "/app" || path.startsWith("/app/");
  return {
    path,
    label: isClientApp ? "Client app" : "Page not found",
    title: `${isClientApp ? "Client App" : "Page Not Found"} | ${siteName}`,
    description: isClientApp ? "The Certain coaching companion for your training, nutrition and habits." : "This page could not be found. Explore Certain Health's coaching programmes and app.",
    robots: "noindex, follow",
  };
}

export function structuredData(page: PageSeo) {
  if (!page.canonical) return undefined;
  const organization = `${siteOrigin}/#organization`;
  const website = `${siteOrigin}/#website`;
  const founder = `${siteOrigin}/coach#akshat`;
  const graph: Record<string, unknown>[] = [
    {
      "@type": "Organization",
      "@id": organization,
      name: siteName,
      alternateName: ["CERTAIN", "Certain Fitness"],
      url: `${siteOrigin}/`,
      logo: { "@type": "ImageObject", url: `${siteOrigin}/favicon.png`, width: 512, height: 512 },
      founder: { "@id": founder },
    },
    { "@type": "WebSite", "@id": website, url: `${siteOrigin}/`, name: siteName, alternateName: "CERTAIN", publisher: { "@id": organization }, inLanguage: "en" },
    {
      "@type": page.path === "/coach" ? "ProfilePage" : "WebPage",
      "@id": `${page.canonical}#webpage`,
      url: page.canonical,
      name: page.title,
      description: page.description,
      isPartOf: { "@id": website },
      about: { "@id": organization },
      inLanguage: "en",
      ...(page.path === "/coach" ? { mainEntity: { "@id": founder } } : {}),
    },
  ];
  if (page.path === "/" || page.path === "/coach") {
    graph.push({
      "@type": "Person",
      "@id": founder,
      name: "Akshat",
      url: `${siteOrigin}/coach`,
      jobTitle: "Founder and nutrition coach",
      worksFor: { "@id": organization },
      hasCredential: coachCredentials.map(credential => ({
        "@type": "EducationalOccupationalCredential",
        name: credential.title,
        recognizedBy: { "@type": "Organization", name: credential.provider },
      })),
    });
  }
  if (page.path === "/") {
    graph.push(
      { "@type": "Service", "@id": `${siteOrigin}/#certain-nutrition`, name: "Certain Nutrition", serviceType: "Personalised nutrition coaching", url: `${siteOrigin}/#certain-nutrition`, provider: { "@id": organization } },
      { "@type": "Service", "@id": `${siteOrigin}/#certain-360`, name: "Certain 360", serviceType: "Nutrition, movement, sleep, stress and recovery coaching", url: `${siteOrigin}/#certain-360`, provider: { "@id": organization } },
    );
  } else if (page.path.startsWith("/editorials/")) {
    graph.push(
      {
        "@type": "BlogPosting",
        "@id": `${page.canonical}#editorial`,
        headline: page.label,
        description: page.description,
        url: page.canonical,
        image: page.ogImage || socialImage,
        datePublished: page.publishedAt,
        dateModified: page.updatedAt || page.publishedAt,
        author: { "@type": "Person", "@id": founder, name: "Akshat", url: `${siteOrigin}/coach` },
        publisher: { "@id": organization },
        mainEntityOfPage: { "@id": `${page.canonical}#webpage` },
        inLanguage: "en",
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${siteOrigin}/` },
          { "@type": "ListItem", position: 2, name: "Editorials", item: `${siteOrigin}/editorials` },
          { "@type": "ListItem", position: 3, name: page.label, item: page.canonical },
        ],
      },
    );
  } else {
    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${siteOrigin}/` },
        { "@type": "ListItem", position: 2, name: page.label, item: page.canonical },
      ],
    });
  }
  return { "@context": "https://schema.org", "@graph": graph };
}

export function serializeStructuredData(data: ReturnType<typeof structuredData>) {
  return JSON.stringify(data)?.replace(/</g, "\\u003c");
}

export function renderSeoHead(page: PageSeo) {
  const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
  const ogImg = page.ogImage || socialImage;
  const ogType = page.ogType || "website";
  const metadata = [
    `<title>${escape(page.title)}</title>`,
    `<meta name="description" content="${escape(page.description)}" />`,
    `<meta name="robots" content="${escape(page.robots)}" />`,
    ...(page.canonical ? [`<link rel="canonical" href="${escape(page.canonical)}" />`] : []),
    ...(page.heroImage ? [`<link id="seo-hero-preload" rel="preload" as="image" href="${escape(page.heroImage)}" fetchpriority="high" />`] : []),
    `<link rel="alternate" type="application/rss+xml" title="Certain Health Editorials" href="${siteOrigin}/rss.xml" />`,
    `<meta property="og:site_name" content="${siteName}" />`,
    `<meta property="og:type" content="${ogType}" />`,
    `<meta property="og:title" content="${escape(page.title)}" />`,
    `<meta property="og:description" content="${escape(page.description)}" />`,
    `<meta property="og:url" content="${escape(siteOrigin + page.path)}" />`,
    `<meta property="og:image" content="${escape(ogImg)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${escape(page.title)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escape(page.title)}" />`,
    `<meta name="twitter:description" content="${escape(page.description)}" />`,
    `<meta name="twitter:image" content="${escape(ogImg)}" />`,
    `<meta name="twitter:image:alt" content="${escape(page.title)}" />`,
  ];
  const data = serializeStructuredData(structuredData(page));
  if (data) metadata.push(`<script id="seo-structured-data" type="application/ld+json">${data}</script>`);
  return metadata.join("\n    ");
}
