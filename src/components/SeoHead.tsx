import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { getPageSeo, serializeStructuredData, siteName, siteOrigin, socialImage, structuredData } from "@/lib/seo";

export default function SeoHead() {
  const { pathname } = useLocation();
  useEffect(() => {
    const page = getPageSeo(pathname);
    document.title = page.title;
    const meta = (attribute: "name" | "property", key: string, content: string) => {
      let element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
      if (!element) {
        element = document.createElement("meta");
        element.setAttribute(attribute, key);
        document.head.append(element);
      }
      element.content = content;
    };
    const ogImg = page.ogImage || socialImage;
    const ogType = page.ogType || "website";
    meta("name", "description", page.description);
    meta("name", "robots", page.robots);
    meta("property", "og:site_name", siteName);
    meta("property", "og:type", ogType);
    meta("property", "og:title", page.title);
    meta("property", "og:description", page.description);
    meta("property", "og:url", siteOrigin + page.path);
    meta("property", "og:image", ogImg);
    meta("property", "og:image:width", "1200");
    meta("property", "og:image:height", "630");
    meta("property", "og:image:alt", page.title);
    meta("name", "twitter:card", "summary_large_image");
    meta("name", "twitter:title", page.title);
    meta("name", "twitter:description", page.description);
    meta("name", "twitter:image", ogImg);
    meta("name", "twitter:image:alt", page.title);

    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (page.canonical) {
      if (!canonical) {
        canonical = document.createElement("link");
        canonical.rel = "canonical";
        document.head.append(canonical);
      }
      canonical.href = page.canonical;
    } else canonical?.remove();

    let preload = document.head.querySelector<HTMLLinkElement>("#seo-hero-preload");
    if (page.heroImage) {
      if (!preload) {
        preload = document.createElement("link");
        preload.id = "seo-hero-preload";
        preload.rel = "preload";
        preload.as = "image";
        preload.setAttribute("fetchpriority", "high");
        document.head.append(preload);
      }
      preload.href = page.heroImage;
    } else preload?.remove();

    let script = document.getElementById("seo-structured-data");
    const data = serializeStructuredData(structuredData(page));
    if (data) {
      if (!script) {
        script = document.createElement("script");
        script.id = "seo-structured-data";
        script.setAttribute("type", "application/ld+json");
        document.head.append(script);
      }
      script.textContent = data;
    } else script?.remove();
  }, [pathname]);
  return null;
}
