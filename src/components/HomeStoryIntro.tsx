import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Pause, Play, X } from "lucide-react";
import { conversationUrl } from "@/lib/site-pages";
import album from "@/assets/home/akshat-then-and-now.webp";
import "./HomeStoryIntro.css";

const employers = [
  { name: "Google", logo: "/company-logos/google.svg" },
  { name: "Deliveroo", logo: "/company-logos/deliveroo.svg" },
  { name: "Salesforce", logo: "/company-logos/salesforce.svg" },
  { name: "Microsoft", logo: "/company-logos/microsoft.svg" },
  { name: "DoorDash", logo: "/company-logos/doordash.svg" },
  { name: "Honeywell", logo: "/company-logos/honeywell.svg" },
];

function StoryPoster() {
  const dialog = useRef<HTMLDialogElement>(null);
  const poster = <img src={album} alt="Akshat before and after his transformation" width={1920} height={1080} />;

  // Keep the video interaction in local previews only until the film is supplied.
  if (!import.meta.env.DEV) {
    return <Link className="home-album" to="/coach">{poster}<span>Our story <ArrowUpRight size={15} aria-hidden /></span></Link>;
  }

  return (
    <>
      <button type="button" className="home-album" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        {poster}
        <Play className="home-play" fill="currentColor" aria-hidden />
        <span>Watch Akshat’s story</span>
      </button>
      <dialog className="home-story-dialog" ref={dialog} aria-labelledby="story-preview-title">
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={20} /></button>
        <h2 id="story-preview-title">Video not supplied</h2>
        <Link to="/coach">Read Akshat’s story ↗</Link>
      </dialog>
    </>
  );
}

function ClientEmployers() {
  const [paused, setPaused] = useState(false);
  return (
    <div className="home-trust">
      <h2>Better health for bigger ambitions.</h2>
      <p>Chosen by professionals across leading organisations.</p>
      <div className="home-employers" role="group" aria-label={`Client employers, not endorsers: ${employers.map(({ name }) => name).join(", ")}`}>
        <div className="home-employer-window" aria-hidden="true">
          <div className="home-employer-track" style={{ animationPlayState: paused ? "paused" : "running" }}>
            {[0, 1, 2, 3].map(copy => (
              <div key={copy}>{employers.map(({ name, logo }) => (
                <span key={name}><img src={logo} alt="" width="110" height="32" /></span>
              ))}</div>
            ))}
          </div>
        </div>
        <button type="button" aria-label={paused ? "Resume company strip" : "Pause company strip"} onClick={() => setPaused(!paused)}>
          {paused ? <Play size={15} /> : <Pause size={15} />}
        </button>
      </div>
    </div>
  );
}

export default function HomeStoryIntro() {
  return (
    <section className="home-intro" id="top" aria-labelledby="home-story-title" tabIndex={-1}>
      <div className="home-feature">
        <h1 id="home-story-title">Health &amp; Wellness Coaching <span>Designed for Technology Professionals</span></h1>
        <figure>
          <StoryPoster />
          <figcaption>
            <strong>Akshat · Nutrition &amp; Wellness Coach</strong>
            Former Senior Software Engineer at Microsoft
          </figcaption>
        </figure>
        <nav className="home-paths" aria-label="Explore Certain Health">
          <Link to="/our-process">Our process <ArrowRight size={17} aria-hidden /></Link>
          <a href={conversationUrl}>Book a Free Call <ArrowUpRight size={17} aria-hidden /></a>
        </nav>
      </div>
      <ClientEmployers />
    </section>
  );
}
