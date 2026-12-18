import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { AppContent } from "./App";
export { getPageSeo, renderSeoHead, seoPages, siteOrigin } from "./lib/seo";
export { publishedEditorials } from "./lib/editorials";

export function render(path: string) {
  return renderToString(<StaticRouter location={path}><AppContent /></StaticRouter>);
}
