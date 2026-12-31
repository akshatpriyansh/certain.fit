import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowLeft, ClipboardList, Dumbbell, House, Utensils } from "lucide-react";
import { Link, NavLink, Outlet, Route, Routes, useLocation } from "react-router-dom";
import type { HabitId } from "./content";
import Home from "./Home";
import Nutrition from "./Nutrition";
import Programme, { type PhotoView } from "./Programme";
import Workouts from "./Workouts";
import { PageHeader } from "./shared";
import { useDiary } from "./nutrition/use-diary";
import { dayKey } from "./nutrition/model";
import { closeNativeMealSheet, isEmbeddedClient, nativePlan, publishNativeDailySummary } from "./app-host";
import { parseCoachNutritionPlan, resolveCoachNutritionDay, summarizeDiaryDay } from "./nutrition/coach-plan";
import "./client-app.css";
import "./nutrition/nutrition.css";

const navigation = [
  { path: "/app", label: "Today", icon: House },
  { path: "/app/workouts", label: "Workouts", icon: Dumbbell },
  { path: "/app/programme", label: "Programme", icon: ClipboardList },
  { path: "/app/nutrition", label: "Nutrition", icon: Utensils },
];

function ClientLayout({ storageError }: { storageError: string | null }) {
  const { pathname, hash } = useLocation();
  const page = navigation.find(({ path }) => path === pathname.replace(/\/$/, ""));
  const main = useRef<HTMLElement>(null);
  const previousPath = useRef<string>();

  useLayoutEffect(() => {
    document.title = `${page?.label ?? "Page not found"} | CERTAIN Client App`;
    const target = hash && document.getElementById(hash.slice(1));
    if (target) {
      target.scrollIntoView({ block: "start", behavior: "instant" });
      target.focus({ preventScroll: true });
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
      if (previousPath.current && previousPath.current !== pathname) {
        main.current?.focus({ preventScroll: true });
      }
    }
    previousPath.current = pathname;
  }, [hash, page, pathname]);

  return (
    <div className={isEmbeddedClient ? "ca-app ca-app-native" : "ca-app"}>
      {!isEmbeddedClient && <><a className="skip-link" href="#client-main">Skip to content</a>
      <header className="ca-brand-bar">
        <Link className="ca-brand" to="/app" aria-label="CERTAIN Health, client app home">
          <span className="ca-brand-script">Certain</span>
          <span className="ca-brand-sub">HEALTH</span>
        </Link>
      </header>
      <div className="ca-sidebar">
        <nav className="ca-nav" aria-label="Client app">
          {navigation.map(({ path, label, icon: Icon }) => (
            <NavLink key={path} to={path} end>
              <Icon aria-hidden="true" size={20} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <Link className="ca-exit" to="/"><ArrowLeft aria-hidden="true" size={17} /> Coaching site</Link>
      </div></>}
      <main className="ca-main" id="client-main" ref={main} tabIndex={-1}>
        {!isEmbeddedClient && <div className="ca-topline">
          <span className="ca-preview">On this device</span>
          <Link className="ca-exit ca-mobile-exit" to="/"><ArrowLeft aria-hidden="true" size={15} /> Coaching site</Link>
        </div>}
        {storageError && <p className="ca-form-error" role="alert">{storageError}</p>}
        <Outlet />
      </main>
    </div>
  );
}

export default function ClientApp() {
  const [checked, setChecked] = useState<HabitId[]>([]);
  const [photos, setPhotos] = useState<Partial<Record<PhotoView, File>>>({});
  const { diary, storageError, activityError, change } = useDiary();
  const [coachPlan, setCoachPlan] = useState(() => parseCoachNutritionPlan(nativePlan()));
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [closingMeal, setClosingMeal] = useState(false);
  const didSeedTargets = useRef(false);

  useLayoutEffect(() => {
    if (!isEmbeddedClient) return;
    // The signed-in app already caches the plan. Never resurrect a previous account's browser copy.
    try {
      window.localStorage.removeItem("certain.coachNutritionPlan.v1");
    } catch {
      setBridgeError("Couldn't clear the old plan cache. Check device storage.");
    }
    const onPlanEvent = (event: Event) => {
      // A parked WKWebView can receive a Home command before its next render frame.
      const plan = parseCoachNutritionPlan((event as CustomEvent<unknown>).detail);
      flushSync(() => setCoachPlan(plan));
    };
    window.addEventListener("certain:coach-nutrition-plan", onPlanEvent);
    setCoachPlan(parseCoachNutritionPlan(nativePlan()));
    return () => window.removeEventListener("certain:coach-nutrition-plan", onPlanEvent);
  }, []);

  // Hydrate coach/native prescribed targets passed down via embedded URL query parameters or live native JS bridge
  useEffect(() => {
    if (!isEmbeddedClient || storageError) return;
    const applyTargets = (cal: number, pro: number, fat?: number, carbs?: number) => {
      if (
        Number.isInteger(cal) && cal >= 800 && cal <= 10000 &&
        Number.isInteger(pro) && pro >= 25 && pro <= 1000
      ) {
        const cleanFat = fat !== undefined && Number.isInteger(fat) && fat >= 15 && fat <= 600 ? fat : undefined;
        const cleanCarbs = carbs !== undefined && Number.isInteger(carbs) && carbs >= 0 && carbs <= 2000 ? carbs : undefined;
        const error = change((current) => {
          const next = {
            calories: cal,
            protein: pro,
            ...(cleanFat !== undefined ? { fat: cleanFat } : {}),
            ...(cleanCarbs !== undefined ? { carbs: cleanCarbs } : {}),
          };
          if (
            current.targets.calories === next.calories &&
            current.targets.protein === next.protein &&
            current.targets.fat === next.fat &&
            current.targets.carbs === next.carbs
          ) return current;
          return { ...current, targets: { ...next, fiber: current.targets.fiber } };
        });
        setBridgeError(error);
      }
    };

    if (!didSeedTargets.current) {
      didSeedTargets.current = true;
      const params = new URLSearchParams(window.location.search);
      applyTargets(Number(params.get("calories")), Number(params.get("protein")),
        params.has("fat") ? Number(params.get("fat")) : undefined,
        params.has("carbs") ? Number(params.get("carbs")) : undefined);
    }

    const onNativeTargets = (event: Event) => {
      const detail = (event as CustomEvent<{ calories?: number; protein?: number; fat?: number; carbs?: number }>).detail;
      if (detail && typeof detail.calories === "number" && typeof detail.protein === "number") {
        applyTargets(
          Math.round(detail.calories),
          Math.round(detail.protein),
          typeof detail.fat === "number" ? Math.round(detail.fat) : undefined,
          typeof detail.carbs === "number" ? Math.round(detail.carbs) : undefined,
        );
      }
    };
    window.addEventListener("certain:native-targets", onNativeTargets);
    return () => window.removeEventListener("certain:native-targets", onNativeTargets);
  }, [change, storageError]);

  useEffect(() => {
    if (storageError || !isEmbeddedClient) return;
    const emitSummary = () => {
      const today = dayKey();
      const recent = Object.keys(diary.days).filter(d => d <= today).sort().slice(-14)
        .map(d => summarizeDiaryDay(d, diary.days[d].entries, resolveCoachNutritionDay(coachPlan, d)));
      const logged = recent.find(d => d.dayKey === today);
      publishNativeDailySummary(today, logged?.calories ?? 0, logged?.protein ?? 0, recent);
    };

    emitSummary();
    window.addEventListener("certain:request-daily-summary", emitSummary);
    return () => window.removeEventListener("certain:request-daily-summary", emitSummary);
  }, [coachPlan, diary.days, storageError]);

  // Publish the updated day before iOS tears down the meal sheet's bridge.
  useEffect(() => {
    if (closingMeal) closeNativeMealSheet();
  }, [closingMeal]);

  function toggleHabit(id: HabitId) {
    setChecked((previous) => previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]);
  }

  function changePhoto(view: PhotoView, file?: File) {
    setPhotos((previous) => ({ ...previous, [view]: file }));
  }

  return (
    <Routes>
      <Route element={<ClientLayout storageError={storageError ?? bridgeError ?? activityError} />}>
        <Route index element={<Home diary={diary} />} />
        <Route path="workouts" element={<Workouts />} />
        <Route
          path="programme"
          element={<Programme checked={checked} onToggleHabit={toggleHabit} photos={photos} onChangePhoto={changePhoto} diary={diary} changeDiary={change} />}
        />
        <Route path="nutrition" element={<Nutrition diary={diary} changeDiary={change} coachPlan={coachPlan}
          onCloseMealSheet={() => setClosingMeal(true)} />} />
        <Route path="*" element={
          <>
            <PageHeader label="CERTAIN" title="Page not found" description="This page isn't part of the client app." />
            <Link className="ca-button" to="/app">Back to app home</Link>
          </>
        } />
      </Route>
    </Routes>
  );
}
