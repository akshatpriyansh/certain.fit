import { useEffect, useLayoutEffect, useRef } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { initializeWebsite } from "@/lib/website";
import { initializeEstimator } from "@/lib/estimator";
import { ArrowRight } from "lucide-react";
import { certainAppPath, conversationUrl, legacySectionRoutes } from "@/lib/site-pages";
import "@/App.css";
import "@/components/estimator.css";
import "@/pages/Editorial.css";

const useScrollLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const SiteLayout = () => {
  const root = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const location = useLocation();
  const previousLocation = useRef<typeof location>();
  const navigate = useNavigate();
  const pathname = location.pathname.replace(/\/$/, "") || "/";
  const isHome = location.pathname === "/";
  const isAppShowcase = pathname === certainAppPath;
  const isShowcase = isHome || isAppShowcase;

  useEffect(() => {
    const target = isHome && legacySectionRoutes[location.hash];
    if (target) navigate(target + location.hash, { replace: true });
  }, [isHome, location.hash, navigate]);

  useScrollLayoutEffect(() => {
    const previous = previousLocation.current;
    previousLocation.current = location;
    if (previous?.pathname === location.pathname && previous.hash === location.hash && previous.search !== location.search) {
      return;
    }
    const target =
      location.hash && document.getElementById(location.hash.slice(1));
    if (target) {
      const disclosure = target.closest("details");
      if (isHome && disclosure) disclosure.open = true;
      target.scrollIntoView({ block: "start" });
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    if (isHome && target && target.hasAttribute("tabindex")) {
      target.focus({ preventScroll: true });
    } else if (previous && previous.pathname !== location.pathname) {
      main.current?.focus({ preventScroll: true });
    }
  }, [isHome, location]);

  useEffect(() => {
    if (!root.current) return;
    const cleanupWebsite = initializeWebsite(root.current);
    const cleanupEstimator = initializeEstimator(root.current, (summary) => {
      navigate("/start-journey", { state: { timelineEstimate: summary } });
    });
    return () => {
      cleanupWebsite();
      cleanupEstimator();
    };
  }, [location.pathname, navigate]);

  return (
    <div ref={root} className={isAppShowcase
      ? "certain-website showcase-site app-showcase-site"
      : `certain-website editorial-site${isHome ? " showcase-site home-site" : ""}`}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {isHome ? (
        <a className="home-notice" href={conversationUrl}>
          Our first conversation is free <ArrowRight size={15} aria-hidden="true" />
        </a>
      ) : (
        <div className="site-announcement">
          Our Remote Coaching positions are filling up fast.
        </div>
      )}
      <Navigation home={isHome} />
      <main
        ref={main}
        id="main"
        tabIndex={-1}
        className={isShowcase ? undefined : "page-main"}
      >
        <Outlet />
      </main>
      <Footer />
    </div>
  );
};

export default SiteLayout;
