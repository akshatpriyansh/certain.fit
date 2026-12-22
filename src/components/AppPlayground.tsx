import { ArrowDown, ArrowUpRight, AudioLines, CalendarDays, CheckCheck, MoveLeft } from "lucide-react";
import AppDeviceFrame from "@/components/AppDeviceFrame";
import PlaygroundPlans from "@/components/PlaygroundPlans";
import tulipHome from "@/assets/playground/screen-home-tulip.webp";
import meal from "@/assets/playground/meal.webp";
import weight from "@/assets/playground/weight.webp";
import shoe from "@/assets/playground/shoe.webp";
import "./AppPlayground.css";

const betaUrl = "https://testflight.apple.com/join/AgQ79ShH";

const features = [
  { icon: AudioLines, name: "AI meal log", benefit: "Describe your meal. See calories and macros." },
  { icon: MoveLeft, name: "Drag to select", benefit: "Add a favourite exercise in one slide." },
  { icon: CalendarDays, name: "Workout builder", benefit: "Plan four weeks around your gym days." },
  { icon: CheckCheck, name: "Habit tracker", benefit: "See which habits stick over 28 days." },
];

function PlaygroundArtwork() {
  return (
    <div className="play-stage">
      <div className="play-art">
        <svg className="play-sun" viewBox="-100 -100 200 200" aria-hidden="true" fill="currentColor">
          {Array.from({ length: 8 }, (_, i) => <ellipse key={i} rx="99" ry="40" transform={`rotate(${i * 22.5})`} />)}
        </svg>
        <svg className="play-scribbles" viewBox="0 0 640 670" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <ellipse cx="311" cy="327" rx="313" ry="124" transform="rotate(-33 311 327)" strokeWidth="2.4" strokeDasharray="8 10" />
          <path d="M457 65Q463 41 477 29M475 80Q496 61 518 60M488 98Q504 94 519 103" strokeWidth="5" />
          <path d="M541 306Q541 349 576 349Q542 350 541 388Q537 350 504 349Q539 347 541 306ZM582 293Q582 316 602 316Q582 317 582 338Q580 317 562 316Q580 314 582 293Z" fill="currentColor" strokeWidth="2" />
        </svg>
        <div className="play-phone">
          <AppDeviceFrame
            src={tulipHome}
            alt="Certain Home with a golden tulip wallpaper, daily check-in, meal plan and habits"
            width={840}
            height={1826}
          />
        </div>
        <img className="play-sticker play-paneer" src={meal} alt="" />
        <img className="play-sticker play-coached" src={weight} alt="" />
        <img className="play-sticker play-habits" src={shoe} alt="" />
      </div>
    </div>
  );
}

function PlaygroundHero() {
  return (
    <section className="play-hero play-wrap" id="play" aria-labelledby="certain-app-title">
      <div className="play-opening">
        <div className="play-copy">
          <h1 id="certain-app-title">
            Serious goals <span className="play-title-connector">need</span>{" "}
            <span className="play-title-accent">
              Smarter tools
              <svg viewBox="0 0 450 33" aria-hidden="true">
                <path d="M6 26Q142 -1 443 8Q364 10 270 26" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="7" />
              </svg>
            </span>
          </h1>
          <p className="play-tagline">Remove the guesswork with the <span>Certain App.</span></p>
          <p className="play-intro">
            <span>Log meals with AI.</span>{" "}
            <span>Know exactly what to lift next.</span>{" "}
            <span>See which habits are working.</span>
          </p>
        </div>
        <PlaygroundArtwork />
      </div>

      <div className="play-details">
        <div className="play-actions">
          <a className="play-pill" href={betaUrl} target="_blank" rel="noopener noreferrer">
            Try Certain <ArrowUpRight aria-hidden="true" size={20} />
          </a>
          <a href="#app-plans">Compare plans <ArrowDown aria-hidden="true" size={18} /></a>
        </div>
        <ul className="play-features" aria-label="Certain app features">
          {features.map(({ icon: Icon, name, benefit }) => (
            <li key={name}>
              <span className="play-icon"><Icon aria-hidden="true" size={19} /></span>
              <strong>{name}</strong>
              <span>{benefit}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export default function AppPlayground() {
  return (
    <div className="app-playground">
      <PlaygroundHero />
      <PlaygroundPlans betaUrl={betaUrl} />
    </div>
  );
}
