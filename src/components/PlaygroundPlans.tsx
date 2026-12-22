import { Link } from "react-router-dom";
import {
  ArrowUpRight, AudioLines, CalendarDays, Camera, Check, CheckCheck, Dumbbell,
  HeartHandshake, MoveLeft, Music2, Utensils,
} from "lucide-react";
import map from "@/assets/playground/map.webp";
import medal from "@/assets/playground/medal.webp";

const themes = ["#ff6b1a", "#6fe1f5", "#c8a6ff", "#a8e48a", "#ff6476", "#f6c453", "#6ca8ff", "#ff85c8"];

function ThemeSwatches({ premium = false }: { premium?: boolean }) {
  return (
    <span className="play-swatches" aria-hidden="true">
      {(premium ? themes : themes.slice(0, 1)).map(color => <i key={color} style={{ background: color }} />)}
    </span>
  );
}

const plans = [
  { icon: HeartHandshake, label: "Coaching", free: "Self-guided", premium: "1:1 coaching, voice notes and weekly check-ins" },
  { icon: Utensils, label: "Nutrition", free: "Set your own macro targets", premium: "Your coach sets targets and plans your meals" },
  { icon: Dumbbell, label: "Custom routines", free: <>Save up to <b>3</b></>, premium: <><b>Unlimited</b> routines and folders</> },
  { icon: Camera, label: "Body progress", free: "Track your weight", premium: <><b>16</b> metrics, progress photos and weight forecasts</> },
  {
    icon: Music2,
    label: "Themes",
    free: <><ThemeSwatches /> Ember</>,
    premium: <><ThemeSwatches premium /> <b>8</b> themes + colours that adapt to Apple Music</>,
  },
];

const shared = [
  { icon: AudioLines, label: "AI meal log & recipes" },
  { icon: CalendarDays, label: "4-week workout builder" },
  { icon: MoveLeft, label: "Drag to select exercises" },
  { icon: CheckCheck, label: "Habit tracker & 28-day history" },
];

function Included() {
  return (
    <td>
      <span className="play-included"><Check size={16} strokeWidth={3} aria-hidden="true" /><span className="sr-only">Included</span></span>
    </td>
  );
}

export default function PlaygroundPlans({ betaUrl }: { betaUrl: string }) {
  return (
    <section className="play-plans" id="app-plans" aria-labelledby="app-plans-title">
      <div className="play-wrap">
        <div className="play-plans-heading">
          <p className="play-tag">Free vs Premium</p>
          <h2 id="app-plans-title">Solo or <span>with a pro?</span></h2>
        </div>
        <div className="play-comparison">
          <table aria-label="Compare Certain Free and Premium">
            <colgroup><col /><col /><col /></colgroup>
            <thead>
              <tr>
                <th scope="col">What you get</th>
                <th scope="col">
                  <div className="play-plan-name"><img src={map} alt="" loading="lazy" />Free</div>
                  <span>You set the pace.</span>
                </th>
                <th scope="col">
                  <div className="play-plan-name"><img src={medal} alt="" loading="lazy" />Premium</div>
                  <span>Everything in Free, plus a coach.</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {plans.map(({ icon: Icon, label, free, premium }) => (
                <tr key={label}>
                  <th scope="row"><span><Icon aria-hidden="true" size={21} />{label}</span></th>
                  <td>{free}</td>
                  <td>{premium}</td>
                </tr>
              ))}
            </tbody>
            <tbody>
              {shared.map(({ icon: Icon, label }) => (
                <tr key={label}>
                  <th scope="row"><span><Icon aria-hidden="true" size={21} />{label}</span></th>
                  <Included />
                  <Included />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">
                  <span>Your move!
                    <svg viewBox="0 0 88 38" aria-hidden="true">
                      <path d="M4 5Q43 46 81 10M59 7L82 8L77 30" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" />
                    </svg>
                  </span>
                </th>
                <td><a className="play-pill" href={betaUrl} target="_blank" rel="noopener noreferrer">Start free <ArrowUpRight aria-hidden="true" size={18} /></a></td>
                <td><Link className="play-pill" to="/start-journey">Explore coaching <ArrowUpRight aria-hidden="true" size={18} /></Link></td>
              </tr>
            </tfoot>
          </table>
        </div>
        <a className="play-web-link" href="/app">Open the web preview <ArrowUpRight aria-hidden="true" size={18} /></a>
      </div>
    </section>
  );
}
