import { useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, X, ZoomIn } from "lucide-react";
import AppDeviceFrame from "@/components/AppDeviceFrame";
import HomeChoices from "@/components/HomeChoices";
import { certainAppPath } from "@/lib/site-pages";
import home from "@/assets/playground/screen-home-tulip.webp";
import reply from "@/assets/home/coach-reply.webp";
import health from "@/assets/home/health.webp";
import workout from "@/assets/home/workout.webp";
import evening from "@/assets/home/evening.webp";
import tulips from "@/assets/home/tulips.webp";
import grove from "@/assets/home/grove.webp";
import path from "@/assets/home/path.webp";
import gym from "@/assets/certain-360-background.webp";
import moon from "@/assets/home/moon.webp";
import "./HomeAppTour.css";

const screens = [
  {
    name: "Home",
    image: home,
    backdrop: tulips,
    alt: "Sample Certain Home screen with golden tulips, a daily check-in, a paneer rice bowl and two habits.",
    title: "Tuesday, 1 pm.",
    description: "Open Home to see today’s plan: a paneer rice bowl for lunch, an upper-body workout this evening and one habit to practise after dinner. Your coach reviews your progress and adjusts the week ahead.",
  },
  {
    name: "Coaching",
    image: reply,
    backdrop: grove,
    alt: "Example coach reply to a question about preparing lunch.",
    title: "A conversation about lunch.",
    description: "If a meal takes too long to prepare, send feedback from the app. Your coach might suggest packing it after dinner. You decide what to try.",
  },
  {
    name: "Health",
    image: health,
    backdrop: path,
    alt: "An example comparison of two blood reports using paired bars.",
    title: "More than a weigh-in.",
    description: "Compare two confirmed blood reports in Health and see which markers are in range. Your doctor explains what they mean. Your coach helps you put that advice into practice.",
  },
  {
    name: "Workouts",
    image: workout,
    backdrop: gym,
    alt: "A sample upper-body workout, with the rest timer and first set logged.",
    title: "Pick up where you left off.",
    description: "See your previous sets, log today’s weight and reps, and let the rest timer run. If the machine is taken, choose another exercise.",
  },
  {
    name: "Wind down",
    image: evening,
    backdrop: moon,
    alt: "A moonlit landscape on the completed day screen.",
    title: "An end to the day.",
    description: "Once you’ve finished your plan, Home switches to a quiet night scene. Open Today’s wins for a recap of what you managed to do.",
  },
];

export default function HomeAppTour() {
  const [active, setActive] = useState(0);
  const { title, description } = screens[active];

  return (
    <section className="home-tour" id="app" aria-labelledby="tour-title" tabIndex={-1}>
      <div className="home-tour-copy">
        <div className="home-label">The Certain App</div>
        <h2 id="tour-title">Your plan, <em>day by day.</em></h2>
        <HomeChoices label="Explore the Certain App" items={screens} active={active} onChange={setActive} />
        <div className="home-scene" aria-live="polite" aria-atomic="true">
          <h3>{title}</h3>
          <p>{description}</p>
        </div>
        <div className="home-links">
          <Link className="home-link" to={certainAppPath}>
            Explore the Certain App <ArrowUpRight size={19} aria-hidden="true" />
          </Link>
          <Link to="#top">Back to the top</Link>
        </div>
      </div>
      <AppScreenPreview {...screens[active]} />
    </section>
  );
}

type AppScreenProps = {
  name: string;
  image: string;
  backdrop: string;
  alt: string;
  width?: number;
  height?: number;
};

export function AppScreenPreview({ name, image, backdrop, alt, width = 840, height = 1826 }: AppScreenProps) {
  const viewer = useRef<HTMLDialogElement>(null);
  const caption = useId();
  const phone = <AppDeviceFrame src={image} alt={alt} width={width} height={height} loading="lazy" />;

  return (
    <>
      <figure className="home-screen">
        <img className="home-scenery" src={backdrop} alt="" loading="lazy" decoding="async" />
        <div className="home-phone">
          {phone}
          <button type="button" aria-label={`Enlarge the sample ${name} screen`} aria-haspopup="dialog" onClick={() => viewer.current?.showModal()}>
            <span><ZoomIn size={20} aria-hidden="true" /></span>
          </button>
        </div>
        <figcaption>Sample account</figcaption>
      </figure>
      <dialog
        className="home-viewer"
        ref={viewer}
        aria-labelledby={caption}
        onClick={event => { if (event.target === event.currentTarget) viewer.current?.close(); }}
      >
        <button type="button" aria-label="Close enlarged screen" onClick={() => viewer.current?.close()}>
          <X size={22} aria-hidden="true" />
        </button>
        <figure>
          {phone}
          <figcaption id={caption}>{name} · Sample account</figcaption>
        </figure>
      </dialog>
    </>
  );
}
