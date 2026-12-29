import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import { AppScreenPreview } from "@/components/HomeAppTour";
import ConversationLink from "@/components/ConversationLink";
import { certainAppPath } from "@/lib/site-pages";
import lunch from "@/assets/playground/screen-paneer.webp";
import mealLog from "@/assets/playground/screen-review.webp";
import reply from "@/assets/home/coach-reply.webp";
import grove from "@/assets/home/grove.webp";
import "./YourStrategy.css";

type Note = { kind: "note"; label: string; detail: ReactNode; summary?: string };
type Screen = { kind: "screen"; name: string; image: string; width: number; height: number; alt: string; caption: string };
type Step = {
  id: string;
  label: string;
  title: ReactNode;
  story: ReactNode;
  visual: Note | { kind: "document" } | Screen;
};

const lunchDecision = "Take a paneer rice bowl to work.";

const steps: Step[] = [
  {
    id: "strategy-conversation",
    label: "The first call",
    title: <>What does Mira want <em>to keep?</em></>,
    story: <>
      <p>Mira shares her name and WhatsApp number to arrange a call. Akshat asks what she’s tried before. The last time she tried to lose fat, she was too tired to finish her workouts.</p>
      <p>They agree to track how she feels in the gym alongside her weight. First, they need to understand what happens before she gets there.</p>
    </>,
    visual: {
      kind: "note", label: "Mira’s goal", summary: "Lose fat and keep my strength.",
      detail: "“I’d like to lose fat and still feel strong at the gym.”",
    },
  },
  {
    id: "strategy-routine",
    label: "A day in her life",
    title: <>The clue is the <em>7:40 train.</em></>,
    story: <>
      <p>Akshat asks Mira to walk him through yesterday. She caught the early train without packing lunch. By her 6 pm workout, she’d had breakfast and a cup of tea.</p>
      <p>They talk through her vegetarian meals, allergies, who cooks, her budget and the days she trains. The first thing to work on is the long gap without food.</p>
    </>,
    visual: {
      kind: "note", label: "Office days", summary: "Early train. Lunch often missed.",
      detail: <span className="strategy-day">
        <span>7:40 am<small>Train</small></span>
        <span>1 pm<small><mark>No lunch</mark></small></span>
        <span>6 pm<small>Training</small></span>
      </span>,
    },
  },
  {
    id: "strategy-health",
    label: "Health and baseline",
    title: <>What else needs <em>to fit?</em></>,
    story: <>
      <p>Mira’s doctor has advised more fibre. Akshat asks about her health history, medicines, supplements and any limits on movement. Her age, height, weight and activity help him estimate a starting intake.</p>
      <p>The conversation can start while results are pending. Before coaching begins, Akshat checks the values, units and ranges against the original blood report. Her doctor interprets the results.</p>
    </>,
    visual: {
      kind: "note", label: "Doctor’s guidance", summary: "Include more fibre.",
      detail: "“My doctor suggested more fibre. Can we keep our family dinners?”",
    },
  },
  {
    id: "strategy-example",
    label: "AI-assisted draft",
    title: <>Could lunch <em>travel with her?</em></>,
    story: <>
      <p>AI helps Akshat organise the consultation notes and draft meal ideas. The early train, vegetarian meals and evening workout point to a lunch Mira can take with her.</p>
      <p>Akshat checks the draft against her restrictions and her doctor’s advice. Before he suggests a meal, he needs to confirm one more detail.</p>
    </>,
    visual: { kind: "note", label: "AI suggestion · For review", detail: <>A packed vegetarian lunch.<br /><em>Check storage at work.</em></> },
  },
  {
    id: "strategy-coach",
    label: "Coach review",
    title: <>“Is there a fridge <em>at work?”</em></>,
    story: <>
      <p>There is. Mira already has paneer and rice at home, so they choose a bowl she can pack, refrigerate and eat before training.</p>
      <p>For fibre, they agree on extra sabzi with the family’s usual dal and rice. Her training time, sleep and recovery make two strength sessions a realistic start.</p>
    </>,
    visual: { kind: "note", label: "Confirmed with Mira", detail: <>A fridge at work.<br />Rice and paneer at home.</> },
  },
  {
    id: "strategy-document",
    label: "The strategy document",
    title: <>Now it fits <em>on one page.</em></>,
    story: <>
      <p>Akshat writes the strategy and walks Mira through it. They agree on starting targets, when to review her progress and when to move to maintenance.</p>
      <p>The page includes relevant blood results and questions for her doctor. One line connects the morning train to the evening workout:</p>
      <p className="strategy-takeaway"><mark>{lunchDecision}</mark></p>
    </>,
    visual: { kind: "document" },
  },
  {
    id: "strategy-app",
    label: "The Certain App",
    title: <>That line becomes <em>lunch at 1 pm.</em></>,
    story: <>
      <p>Akshat shares the agreed meals, workouts and habits in the Certain App. When Mira opens lunch, the paneer rice bowl is there with her portions, ingredients and recipe.</p>
      <p>She can mark it as eaten or log what she had instead.</p>
    </>,
    visual: {
      kind: "screen", name: "Meal plan", caption: "Paneer rice bowl", image: lunch, width: 815, height: 1766,
      alt: "The planned paneer rice bowl, with portions and options to log this meal or something else.",
    },
  },
  {
    id: "strategy-meal-log",
    label: "A change of plan",
    title: <>The next morning, <em>she’s running late.</em></>,
    story: <>
      <p>Mira makes the train, but the bowl stays home. At lunchtime she orders curd rice from the canteen.</p>
      <p>She can log it herself or describe it to Luna, the app’s optional AI meal logger. She checks the estimated portions and nutrition, makes a correction and saves the meal.</p>
    </>,
    visual: {
      kind: "screen", name: "AI meal log", caption: "Curd rice instead", image: mealLog, width: 840, height: 1826,
      alt: "A curd rice estimate with editable ingredients and amounts before saving.",
    },
  },
  {
    id: "strategy-review",
    label: "The check-in",
    title: <>Same lunch. <em>A different time to pack it.</em></>,
    story: <>
      <p>Mira tells Akshat the bowl works, but mornings don’t. He suggests setting a portion aside while clearing up dinner. Now lunch is ready before the rush for the 7:40.</p>
      <p>They check in daily for the first 14 days, then talk each week. The next review comes back to Mira’s goal: is she eating lunch on workdays, and does she feel stronger at 6 pm?</p>
    </>,
    visual: {
      kind: "screen", name: "Coach reply", caption: "Pack lunch after dinner", image: reply, width: 720, height: 1565,
      alt: "Akshat suggests packing lunch after dinner. Mira can try the change or tell him it won’t work.",
    },
  },
];

const number = (n: number) => String(n).padStart(2, "0");

function StrategyPaper({ index }: { index: number }) {
  const { visual } = steps[index];
  const final = visual.kind === "document";
  return (
    <div className="strategy-sheet">
      <div className="strategy-masthead">
        <span className="brand"><span className="brand-script">Certain</span><span className="brand-sub">Health</span></span>
        <span>{final ? "Client assessment and plan" : "Working notes"}</span>
      </div>
      <div className="strategy-paper-body">
        <p className="strategy-name">Mira’s {final ? "strategy" : "notes"}</p>
        {final && (
          <dl className="strategy-document">
            <dt>Client objectives</dt>
            <dd>Lose fat without losing strength.</dd>
            <dt>Strategy at a glance</dt>
            <dd><ul>
              <li><mark>{lunchDecision}</mark></li>
              <li>Add sabzi to the family dinner.</li>
              <li>Keep two strength sessions a week.</li>
            </ul></dd>
            <dt>What to review</dt>
            <dd>Office lunches, energy in the gym and the weekly weight trend.</dd>
          </dl>
        )}
        {visual.kind === "note" && (
          <>
            <div className="strategy-collected">
              {steps.map(({ id, visual: note }, position) => note.kind === "note" && note.summary && (
                <div key={id} aria-hidden={position >= index}>
                  <dl><dt>{note.label}</dt><dd>{note.summary}</dd></dl>
                </div>
              ))}
            </div>
            <div key={index} className="strategy-entry">
              <span className="strategy-label">{visual.label}</span>
              <p>{visual.detail}</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Companion({ index, progress }: { index: number; progress: Ref<HTMLSpanElement> }) {
  const { id, label, visual } = steps[index];
  return (
    <aside className="strategy-pin" aria-label="Mira’s example" data-scene={id}>
      <div className="strategy-meter strategy-label" aria-hidden="true">
        <span>{label}</span>
        <span className="strategy-track"><span ref={progress} /></span>
        <span>{number(index + 1)} / {number(steps.length)}</span>
      </div>
      <div className="strategy-stage">
        {visual.kind === "screen" ? (
          <div className="strategy-device">
            <div className="strategy-caption" key={id}>
              <span className="strategy-label">{visual.name}</span>
              <p>{visual.caption}</p>
            </div>
            <AppScreenPreview {...visual} backdrop={grove} />
          </div>
        ) : <StrategyPaper index={index} />}
      </div>
    </aside>
  );
}

export default function YourStrategy() {
  const timeline = useRef<HTMLOListElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const list = timeline.current;
    const chapters = Array.from(list.children);
    const meter = progress.current;
    let readingLine = 0;
    function update() {
      let index = 0;
      while (index + 1 < chapters.length && chapters[index + 1].getBoundingClientRect().top <= readingLine) index++;
      const { top, height } = chapters[index].getBoundingClientRect();
      // The panel starts to leave the screen when the last chapter is centred.
      const position = index + (readingLine - top) / height;
      const fraction = Math.max(0, Math.min(1, position / (chapters.length - 0.5)));
      meter.style.transform = `scaleX(${fraction})`;
      setActive(index);
    }
    function measure() {
      // The anchor inset accounts for the pinned example above the text on phones.
      const inset = parseFloat(getComputedStyle(chapters[0]).scrollMarginTop);
      readingLine = (inset + window.innerHeight) / 2;
      update();
    }
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", update, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", update);
    };
  }, []);

  return (
    <div className="strategy-page">
      <div className="container strategy-story">
        <header className="strategy-opening">
          <p className="strategy-label"><Link to="/our-process">Our process</Link> / Fictional example</p>
          <h1>How we build <em>your strategy.</em></h1>
          <p>Follow Mira from her first call to a one-page strategy, then see how it changes in the Certain App.</p>
          <a className="strategy-scroll" href="#strategy-conversation"><ArrowDown size={16} aria-hidden="true" /> Scroll through her story</a>
        </header>
        <Companion index={active} progress={progress} />
        <ol ref={timeline} className="strategy-timeline" aria-label="How Mira’s strategy takes shape">
          {steps.map(({ id, label, title, story }, index) => (
            <li key={id} id={id} aria-current={index === active ? "step" : undefined}>
              <div>
                <p className="strategy-label">{number(index + 1)} / {label}</p>
                <h2>{title}</h2>
                {story}
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="strategy-close">
        <div className="container">
          <h2>What would you like <em>to keep?</em></h2>
          <ConversationLink className="btn-ocean-lg" />
          <Link to={certainAppPath}>Explore the Certain App <ArrowUpRight size={17} aria-hidden="true" /></Link>
        </div>
      </div>
    </div>
  );
}
