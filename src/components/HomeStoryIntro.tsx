import { ArrowDown, ArrowUpRight, Check } from "lucide-react";
import { Link } from "react-router-dom";
import AppDeviceFrame from "@/components/AppDeviceFrame";
import SitePhoto from "@/components/SitePhoto";
import { conversationUrl } from "@/lib/site-pages";
import breakfast from "@/assets/certain-nutrition-background.webp";
import mobileBreakfast from "@/assets/mobile/certain-nutrition-background.webp";
import runner from "@/assets/hero-running-background.webp";
import mobileRunner from "@/assets/mobile/hero-running-background.webp";
import home from "@/assets/playground/screen-home-tulip.webp";
import album from "@/assets/home/akshat-then-and-now.webp";
import "./HomeStoryIntro.css";

const benefits = [
  { to: "/coach#qualifications", label: "Internationally certified coaching" },
  { to: "#programme-introduction", label: "Tailored meals, workouts & habits" },
  { to: "#app", label: "Technology that takes the guesswork out" },
];

function StretchArrow({ diagonal = false }: { diagonal?: boolean }) {
  return (
    <svg
      className={diagonal ? "home-path-arrow is-diagonal" : "home-path-arrow"}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={diagonal ? "M7 17L17 7" : "M5 12H19"} />
      <polyline points={diagonal ? "7,7 17,7 17,17" : "12,5 19,12 12,19"} />
    </svg>
  );
}

export default function HomeStoryIntro() {
  return (
    <section className="home-intro" id="top" aria-labelledby="home-story-title" tabIndex={-1}>
      <SitePhoto className="home-breakfast" src={breakfast} mobileSrc={mobileBreakfast} alt="Fruit, oats and nuts for breakfast." />
      <div className="home-centre">
        <div className="home-opening">
          <div className="home-pitch">
            <h1 id="home-story-title">
              <span>Do what you <br />do best.</span>{" "}
              <em>Leave your dream <br />body to us.</em>
            </h1>
            <p>1:1 fat loss &amp; <span>health management</span> <span>for working professionals.</span></p>
            <ul id="coaching-credentials" role="list">
              {benefits.map(({ to, label }) => (
                <li key={to}>
                  <Link to={to}><Check size={17} aria-hidden="true" /><span>{label}</span></Link>
                </li>
              ))}
            </ul>
          </div>
          <Link className="home-preview" to="#app" aria-label="See the sample Home screen in the Certain App">
            <div className="home-handset">
              <AppDeviceFrame src={home} alt="" width={840} height={1826} />
            </div>
            <span>Certain App <ArrowDown size={14} aria-hidden="true" /></span>
          </Link>
        </div>
        <div className="home-feature">
          <Link className="home-album" to="/coach">
            <img src={album} alt="Two printed photographs of Akshat, then and now." width={1920} height={1080} />
            <span>Our story <ArrowUpRight size={15} aria-hidden="true" /></span>
          </Link>
          <nav className="home-paths" aria-label="Explore Certain Health">
            <Link className="home-path-primary" to="/editorials/rethinking-weight-loss">
              Rethink Weight-loss <StretchArrow />
            </Link>
            <Link to="/our-process">Our approach</Link>
            <a href={conversationUrl}>Contact Us <StretchArrow diagonal /></a>
          </nav>
        </div>
      </div>
      <SitePhoto className="home-runner" src={runner} mobileSrc={mobileRunner} alt="A runner on a sunlit path." />
    </section>
  );
}
