import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { isEmbeddedClient, publishNativeDailySummary, publishNativeTargets, type NativeDayNutritionSummary } from "./app-host";
import { parseCoachNutritionPlan, type CoachNutritionEnvelope } from "./nutrition/coach-plan";
import "./client-app.css";
import "./nutrition/nutrition.css";

const navigation = [
  { path: "/app", label: "Home", icon: House },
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
  const location = useLocation();
  const [checked, setChecked] = useState<HabitId[]>(["walk"]);
  const [photos, setPhotos] = useState<Partial<Record<PhotoView, File>>>({});
  const { diary, storageError, change } = useDiary();
  const [coachPlan, setCoachPlan] = useState<CoachNutritionEnvelope | null>(() => {
    if (typeof window === "undefined") return null;
    const injected = (window as Window & { __certainCoachNutritionPlan?: unknown }).__certainCoachNutritionPlan;
    return parseCoachNutritionPlan(injected);
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncFromGlobal = () => {
      const injected = (window as Window & { __certainCoachNutritionPlan?: unknown }).__certainCoachNutritionPlan;
      setCoachPlan(parseCoachNutritionPlan(injected));
    };
    syncFromGlobal();
    const onPlanEvent = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      setCoachPlan(parseCoachNutritionPlan(detail));
    };
    window.addEventListener("certain:coach-nutrition-plan", onPlanEvent);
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
        change((current) => {
          const next = {
            calories: cal,
            protein: pro,
            ...(cleanFat !== undefined ? { fat: cleanFat } : (current.targets.fat !== undefined ? { fat: current.targets.fat } : {})),
            ...(cleanCarbs !== undefined ? { carbs: cleanCarbs } : (current.targets.carbs !== undefined ? { carbs: current.targets.carbs } : {})),
          };
          if (
            current.targets.calories === next.calories &&
            current.targets.protein === next.protein &&
            current.targets.fat === next.fat &&
            current.targets.carbs === next.carbs
          ) return current;
          return { ...current, targets: next };
        });
      }
    };

    const params = new URLSearchParams(location.search || window.location.search);
    const nativeCal = Number(params.get("calories") || "");
    const nativePro = Number(params.get("protein") || "");
    const rawFat = params.get("fat");
    const rawCarbs = params.get("carbs");
    const nativeFat = rawFat ? Number(rawFat) : undefined;
    const nativeCarbs = rawCarbs ? Number(rawCarbs) : undefined;
    if (nativeCal && nativePro) {
      applyTargets(nativeCal, nativePro, nativeFat, nativeCarbs);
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
  }, [change, location.search, storageError]);

  useEffect(() => {
    if (storageError) return;
    if (isEmbeddedClient) {
      const params = new URLSearchParams(window.location.search);
      const urlCal = Number(params.get("calories") || "");
      const urlPro = Number(params.get("protein") || "");
      // Avoid echoing stale localStorage targets back over native prescribed targets during initial hydration
      if (
        Number.isInteger(urlCal) && urlCal >= 800 && urlCal <= 10000 &&
        Number.isInteger(urlPro) && urlPro >= 25 && urlPro <= 1000 &&
        (diary.targets.calories !== urlCal || diary.targets.protein !== urlPro)
      ) {
        return;
      }
    }
    publishNativeTargets(diary.targets.calories, diary.targets.protein);
  }, [diary.targets.calories, diary.targets.protein, storageError]);

  useEffect(() => {
    if (storageError || !isEmbeddedClient) return;
    const today = dayKey();
    const todayEntries = diary.days[today]?.entries ?? [];
    const todayCalories = todayEntries.reduce((sum, e) => sum + (e.nutrients.calories || 0), 0);
    const todayProtein = todayEntries.reduce((sum, e) => sum + (e.nutrients.protein || 0), 0);

    const sortedDays = Object.keys(diary.days).sort().slice(-14);
    const recent: NativeDayNutritionSummary[] = sortedDays.map((dk) => {
      const entries = diary.days[dk]?.entries ?? [];
      const offplanMeals = entries.filter((e) => typeof e.plannedMeal === "string" && e.plannedMeal.startsWith("offplan:")).length;
      return {
        dayKey: dk,
        calories: Math.round(entries.reduce((s, e) => s + (e.nutrients.calories || 0), 0)),
        protein: Math.round(entries.reduce((s, e) => s + (e.nutrients.protein || 0), 0)),
        entriesCount: entries.length,
        ...(offplanMeals > 0 ? { offplanMeals } : {}),
      };
    }).filter((d) => d.entriesCount > 0);

    publishNativeDailySummary(today, todayCalories, todayProtein, recent);
  }, [diary.days, storageError]);

  function toggleHabit(id: HabitId) {
    setChecked((previous) => previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]);
  }

  function changePhoto(view: PhotoView, file?: File) {
    setPhotos((previous) => ({ ...previous, [view]: file }));
  }

  return (
    <Routes>
      <Route element={<ClientLayout storageError={storageError} />}>
        <Route index element={<Home targets={diary.targets} />} />
        <Route path="workouts" element={<Workouts />} />
        <Route
          path="programme"
          element={<Programme checked={checked} onToggleHabit={toggleHabit} photos={photos} onChangePhoto={changePhoto} diary={diary} changeDiary={change} />}
        />
        <Route path="nutrition" element={<Nutrition diary={diary} changeDiary={change} coachPlan={coachPlan} />} />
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
