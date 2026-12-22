import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import ExpertiseSummary from "@/components/ExpertiseSummary";
import ConversationLink from "@/components/ConversationLink";
import SitePhoto from "@/components/SitePhoto";
import akshatPortrait from "@/assets/akshat-hero-seo.webp";
import akshatBefore from "@/assets/akshat-then.jpg";
import runningBackdrop from "@/assets/hero-running-background.webp";
import mobileBackdrop from "@/assets/mobile/hero-running-background.webp";
import mobileBefore from "@/assets/mobile/akshat-then.webp";

const HomeStoryIntro = () => (
  <section className="editorial-home-hero" id="top" aria-labelledby="home-story-title">
    <div className="editorial-hero-scene">
      <SitePhoto className="editorial-hero-nature" src={runningBackdrop} mobileSrc={mobileBackdrop} alt="" aria-hidden="true" />
      <div className="container editorial-hero-grid">
        <div className="showcase-copy">
          <h1 id="home-story-title">
            Become the Best Version of Yourself
          </h1>
          <div className="showcase-body">
            <p>
              I help people in stressful jobs like tech transform into their best
              selves. Having lost 40+ kg myself, I truly believe obesity is more
              than a diet problem.
            </p>
          </div>
          <div className="showcase-actions">
            <ConversationLink className="showcase-primary" label="Get in touch" />
            <Link className="showcase-secondary" to="/coach">Read my story <ArrowRight aria-hidden="true" size={16} /></Link>
          </div>
        </div>
        <div className="editorial-hero-transition" role="group" aria-label="Akshat's before and now transformation">
          <figure className="editorial-hero-portrait editorial-hero-portrait-before">
            <SitePhoto src={akshatBefore} mobileSrc={mobileBefore} alt="Akshat on his 27th birthday, before his transformation" width="900" height="1200" />
          </figure>
          <svg className="editorial-hero-transition-arrow" viewBox="0 0 180 110" fill="none" aria-hidden="true" focusable="false">
            <path d="M14 18C82 0 145 36 154 100M142 88l12 12 8-16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <figure className="editorial-hero-portrait editorial-hero-portrait-after">
            <img src={akshatPortrait} alt="Akshat, founder of Certain Health, after his transformation" width="1086" height="1448" />
            <figcaption>Akshat, founder - Certain Health.</figcaption>
          </figure>
        </div>
      </div>
    </div>
    <div className="container editorial-story" id="coaching-credentials" aria-labelledby="lived-experience-title">
      <div className="editorial-story-copy">
        <h2 id="lived-experience-title">Built on lived experience, Built by lifelong learners.</h2>
        <div className="showcase-body">
          <p>
            We help people restore their health, strengthen their physical
            capabilities, and regain confidence and independence through
            guidance grounded in science and informed by evidence.
          </p>
        </div>
      </div>
      <ExpertiseSummary />
    </div>
  </section>
);

export default HomeStoryIntro;
