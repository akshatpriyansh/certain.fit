import { useState } from "react";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import ExpertiseSummary from "@/components/ExpertiseSummary";
import ConversationLink from "@/components/ConversationLink";
import SitePhoto from "@/components/SitePhoto";
import akshatPortrait from "@/assets/akshat-hero-seo.webp";
import akshatBefore from "@/assets/akshat-then.jpg";
import runningBackdrop from "@/assets/hero-running-background.webp";
import mobileBackdrop from "@/assets/mobile/hero-running-background.webp";
import mobileBefore from "@/assets/mobile/akshat-then.webp";

function HomePortrait() {
  const [showEarlier, setShowEarlier] = useState(false);
  const earlier = (
    <SitePhoto src={akshatBefore} mobileSrc={mobileBefore} alt="Akshat on his 27th birthday, before his transformation" width="900" height="1200" />
  );
  const today = (
    <img src={akshatPortrait} alt="Akshat, founder of Certain Health, after his transformation" width="1086" height="1448" />
  );

  return (
    <figure className="editorial-hero-portrait">
      <div className="home-photographs">
        {showEarlier ? earlier : today}
        <button
          type="button"
          aria-label={showEarlier ? "Show Akshat today" : "Show Akshat on his 27th birthday"}
          onClick={() => setShowEarlier(earlier => !earlier)}
        >
          {showEarlier ? today : earlier}
          <span>{showEarlier ? "Now" : "Then"} <ArrowUpRight size={17} aria-hidden="true" /></span>
        </button>
      </div>
      <figcaption aria-live="polite">
        {showEarlier ? "Akshat on his 27th birthday." : "Akshat, founder - Certain Health."}
      </figcaption>
    </figure>
  );
}

const HomeStoryIntro = () => (
  <section className="editorial-home-hero" id="top" aria-labelledby="home-story-title">
    <div className="editorial-hero-scene">
      <SitePhoto className="editorial-hero-nature" src={runningBackdrop} mobileSrc={mobileBackdrop} alt="" aria-hidden="true" />
      <div className="container editorial-hero-grid">
        <div className="showcase-copy">
          <h1 id="home-story-title">Let’s rewrite your story.</h1>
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
        <HomePortrait />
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
