import { ArrowDown, ArrowRight, ArrowUpRight, Check } from "lucide-react";
import { Link } from "react-router-dom";
import AppDeviceFrame from "@/components/AppDeviceFrame";
import SitePhoto from "@/components/SitePhoto";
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

export default function HomeStoryIntro() {
  return (
    <section className="home-intro" id="top" aria-labelledby="home-story-title" tabIndex={-1}>
      <SitePhoto className="home-breakfast" src={breakfast} mobileSrc={mobileBreakfast} alt="Fruit, oats and nuts for breakfast." />
      <div className="home-centre">
        <div className="home-opening">
          <div className="home-pitch">
            <h1 id="home-story-title"><span>Do what you do best.</span>{" "}<em>Leave your dream body to us.</em></h1>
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
            <Link to="/editorials/why-crash-diets-backfire">Rethink weight loss</Link>
            <Link to="/our-process">Our approach</Link>
            <Link to="/how-it-works">How it works <ArrowRight size={18} aria-hidden="true" /></Link>
          </nav>
        </div>
      </div>
      <SitePhoto className="home-runner" src={runner} mobileSrc={mobileRunner} alt="A runner on a sunlit path." />
    </section>
  );
}
