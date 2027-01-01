import { useState } from "react";
import { Instagram, Plus } from "lucide-react";
import precisionNutrition from "@/assets/precision-nutrition-logo.png";
import nfna from "@/assets/nfna-logo.png";
import "./HomeRecommendations.css";

// The design study contains fictional profiles, not publishable client endorsements.
const recommendations = import.meta.env.DEV ? [
  {
    name: "Maya R.", role: "Product Designer", photo: "/src/assets/home/demo-profile-2.jpg",
    paragraphs: [
      "I kept missing lunch on Tuesdays. In our first session, we opened my calendar and made a plan for that day.",
      "We found twenty minutes before design review. That became my lunch break, even on days with back-to-back calls.",
    ],
  },
  {
    name: "Arjun S.", role: "Software Engineer", photo: "/src/assets/home/demo-profile-3.jpg",
    paragraphs: [
      "I’m on call every few weeks. We worked out which parts of my routine to keep after a late incident and which to skip.",
      "I liked having two versions of my plan. After a night on call, I knew exactly what a lighter day could look like.",
    ],
  },
  {
    name: "Daniel K.", role: "Engineering Manager", photo: "/src/assets/home/demo-profile-1.jpg",
    paragraphs: [
      "My team works across three time zones. The hard part was finding a way to end the workday when a new set of messages kept coming in.",
      "We chose a short walk after my last call as the signal to switch off for the evening.",
    ],
  },
] : [];

export default function HomeRecommendations() {
  const [open, setOpen] = useState(0);
  return (
    <>
      <section className="home-recommendations" aria-labelledby="recommendations-title">
          <h2 id="recommendations-title">Recommendations</h2>
          {!import.meta.env.DEV && <p className="home-recommendations-empty">Client recommendations will appear here once they’re approved for publication.</p>}
          {import.meta.env.DEV && recommendations.map(({ name, role, photo, paragraphs }, index) => {
            const expanded = open === index;
            const id = `recommendation-${index}`;
            return (
              <article key={name} className={expanded ? "home-review is-open" : "home-review"}>
                <button type="button" aria-expanded={expanded} aria-controls={id} onClick={() => setOpen(expanded ? -1 : index)}>
                  <img src={photo} alt="" width={47} height={47} loading="lazy" />
                  <span>
                    <strong>{name}</strong>
                    {role}<small>{!expanded && " · "}Illustrative profile</small>
                  </span>
                  {expanded ? <span className="home-review-icon" aria-hidden>in</span> : <Plus size={20} aria-hidden />}
                </button>
                <div id={id} hidden={!expanded}>
                  {paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
                </div>
              </article>
            );
          })}
        </section>
      <div className="home-qualifications" id="coaching-credentials">
        <div>
          <span className="home-certified-by">Certified by</span>
          <div className="home-provider">
            <a className="home-provider-logo" aria-label="Precision Nutrition certifications" href="https://www.precisionnutrition.com/nutrition-certification" target="_blank" rel="noreferrer">
              <img src={precisionNutrition} alt="Precision Nutrition" width={122} height={18} />
            </a>
            <span>Precision Nutrition, Canada</span>
            <a className="home-provider-instagram" href="https://www.instagram.com/precisionnutrition/" target="_blank" rel="noreferrer">
              <Instagram size={13} aria-hidden="true" /><span>@precisionnutrition</span>
            </a>
          </div>
          <div className="home-provider">
            <a className="home-provider-logo" aria-label="National Fitness & Nutrition Academy diploma" href="https://www.nfna.in/diploma-nutrition-course/" target="_blank" rel="noreferrer">
              <img src={nfna} alt="NFNA" width={72} height={30} />
            </a>
            <span>National Fitness &amp; Nutrition Academy</span>
            <a className="home-provider-instagram" href="https://www.instagram.com/nfna.education/" target="_blank" rel="noreferrer">
              <Instagram size={13} aria-hidden="true" /><span>@nfna.education</span>
            </a>
          </div>
        </div>
      </div>
    </>
  );
}
