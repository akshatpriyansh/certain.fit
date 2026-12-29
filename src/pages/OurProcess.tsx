import { useState } from "react";
import { ArrowDown, ArrowRight, ArrowUpRight, Check, Compass } from "lucide-react";
import { Link } from "react-router-dom";
import ConversationLink from "@/components/ConversationLink";
import SitePhoto from "@/components/SitePhoto";
import { strategyPath } from "@/lib/site-pages";
import forest from "@/assets/process-forest.webp";
import mobileForest from "@/assets/mobile/process-forest.webp";
import "./OurProcess.css";

const stages = [
  {
    id: "clarity",
    number: "01",
    barrier: "Knowledge",
    name: "Find clarity",
    chapter: "Awareness",
    thought: "I don't know what to do.",
    recognition: "Cut carbs. Skip breakfast. Eat every two hours. You've heard so many answers that choosing a starting point feels harder than it should.",
    beginning: "We help you separate the useful from the noise and understand a few priorities that make sense for your body and your life.",
    title: "First, we find your bearings.",
    description: "You don't need to become an expert before you begin. We start with your story, your food, your health and your actual week. Then we make the next step clear enough to take.",
    practice: [
      "Understand what matters for your goal, and why.",
      "Build a starting plan around food you actually eat.",
      "Leave room for questions, not just instructions.",
    ],
    shift: "From collecting advice to understanding your next step.",
  },
  {
    id: "consistency",
    number: "02",
    barrier: "Execution",
    name: "Build a practice",
    chapter: "Practice",
    thought: "I know what to do. I just can't keep doing it.",
    recognition: "You can explain a calorie deficit. But then work runs late, you're tired, and the plan belongs to a version of your day that never happened.",
    beginning: "We make the action smaller, the environment more helpful and the plan realistic enough for an ordinary Tuesday.",
    title: "Make knowing into doing.",
    description: "Information isn't the same as a workable routine. Together, we find the point where intention meets friction, and design around it rather than asking you to try harder.",
    practice: [
      "Choose one or two actions you can repeat.",
      "Plan for rushed meals, tired evenings and busy days.",
      "Use check-ins to notice friction and adjust early.",
    ],
    shift: "From waiting for motivation to having something you can repeat.",
  },
  {
    id: "sustainability",
    number: "03",
    barrier: "Sustainability",
    name: "Learn to return",
    chapter: "Compassion",
    thought: "I do well for a few weeks. Then I'm back here.",
    recognition: "The first weeks have structure. Then a trip, a wedding or a difficult stretch happens, and one disrupted day becomes another restart.",
    beginning: "We practise a version of the plan that bends with life, including a way back after the days that don't go to plan.",
    title: "A difficult week isn't the end of the path.",
    description: "A routine that only works when life is quiet isn't finished yet. We make room for celebrations, travel and low-energy days, and practise returning without punishment or starting from zero.",
    practice: [
      "Create a simpler plan for harder weeks.",
      "Practise flexibility around eating out and travel.",
      "Return to the next helpful action, without compensating.",
    ],
    shift: "From protecting a perfect streak to knowing how to come back.",
  },
  {
    id: "progress",
    number: "04",
    barrier: "Outcomes",
    name: "Find direction",
    chapter: "Discernment",
    thought: "I'm doing the work. Why isn't it working?",
    recognition: "You're making an effort, but the scale is still, or moving in the wrong direction. It's hard to stay patient when you don't know what your effort is changing.",
    beginning: "We look at the pattern, not one weigh-in, and use your feedback to decide whether to stay the course or change the plan.",
    title: "Listen to what the evidence is saying.",
    description: "Sometimes progress needs more time. Sometimes the plan needs to change. We review what is happening with food, activity, sleep, recovery and health context, rather than automatically prescribing more restriction.",
    practice: [
      "Review trends alongside strength, energy and measurements.",
      "Check whether the plan and the goal still fit.",
      "Adjust thoughtfully; involve your doctor when needed.",
    ],
    shift: "From second-guessing every fluctuation to making informed adjustments.",
  },
  {
    id: "self-trust",
    number: "05",
    barrier: "Identity",
    name: "Grow self-trust",
    chapter: "Integration",
    thought: "Maybe I'm not someone who can keep the weight off.",
    recognition: "After enough attempts, it can stop feeling like a plan that didn't work and start feeling like something is wrong with you.",
    beginning: "We help you notice the evidence of what you can do, so maintaining your health can become a practice you own, not a role you have to perform.",
    title: "You don't have to become somebody else.",
    description: "Self-trust grows through small experiences, not a declaration on day one. As you learn what works, the aim is to need fewer external rules and feel more capable of making your own decisions.",
    practice: [
      "Recognise small promises you've kept to yourself.",
      "Build routines that feel like your life, not a temporary diet.",
      "Prepare for maintenance and greater independence.",
    ],
    shift: "From borrowing belief to building your own evidence.",
  },
];

const cadence = [
  {
    when: "Before we begin",
    title: "Your story comes first.",
    detail: "Your routine, goals, health history and blood reports inform the starting plan. We agree on what we're working towards, together.",
  },
  {
    when: "Your first 14 days",
    title: "Find your footing.",
    detail: "Daily check-ins help us understand what fits, what feels difficult and what needs to change before it becomes another abandoned plan.",
  },
  {
    when: "Week by week",
    title: "Reflect. Practise. Adjust.",
    detail: "After that, weekly video calls, guided by your Growth Journal, give us space to work through the week rather than just score it.",
  },
  {
    when: "Every 4 weeks",
    title: "Look at the wider picture.",
    detail: "We review your progress, not just your weight. Your energy, strength, habits and experience help shape the next steps.",
  },
];

export default function OurProcess() {
  const [selected, setSelected] = useState(0);
  const current = stages[selected];

  return (
    <div className="process-page">
      <section className="process-hero" aria-labelledby="process-title">
        <div className="container process-hero-grid">
          <div className="process-hero-copy">
            <p className="process-kicker">Our process <span aria-hidden="true">/</span> Weight-loss coaching</p>
            <h1 id="process-title">There is a way<br /><em>through this.</em></h1>
            <p className="process-hero-lead">
              Not knowing where to start. Starting, then stopping. Doing the work
              and wondering why nothing changes.
            </p>
            <p className="process-hero-body">
              Weight loss can ask different things of us at different times.
              We work with what is actually keeping you stuck, and help you
              build a way forward that feels like your own.
            </p>
            <div className="process-hero-actions">
              <a className="process-primary" href="#process-start">
                Find your starting point <ArrowDown size={16} aria-hidden="true" />
              </a>
              <Link className="process-text-link" to={strategyPath}>
                How we build your strategy <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            </div>
            <div className="process-hero-note">
              <span aria-hidden="true" />
              One-to-one coaching. Built around a real life. Yours.
            </div>
          </div>
          <figure className="process-hero-image">
            <SitePhoto src={forest} mobileSrc={mobileForest} alt="Sunlight through trees beside a quiet riverside path" width="1100" height="1956" />
            <div className="process-image-mark" aria-hidden="true"><Compass size={28} strokeWidth={1} /></div>
            <figcaption>
              <span>The journey begins here</span>
              Begin where you are.
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="process-recognition" id="process-start" aria-labelledby="process-start-title">
        <div className="container">
          <div className="process-section-intro">
            <p className="process-kicker">A moment of recognition</p>
            <h2 id="process-start-title">Where does it feel difficult?</h2>
            <p>Pick what sounds familiar. This isn't a test, and you may recognise more than one.</p>
          </div>
          <div className="process-choices" role="group" aria-label="Choose a weight-loss experience that feels familiar">
            {stages.map((stage, index) => (
              <button
                type="button"
                className="process-choice"
                key={stage.id}
                aria-pressed={selected === index}
                aria-controls="process-recognition-detail"
                onClick={() => setSelected(index)}
              >
                <span className="process-choice-meta">
                  <span>{stage.number} / {stage.barrier}</span>
                  {selected === index ? <Check size={15} aria-hidden="true" /> : <ArrowUpRight size={15} aria-hidden="true" />}
                </span>
                <span className="process-choice-thought">“{stage.thought}”</span>
                <span className="process-choice-name">{stage.name}</span>
              </button>
            ))}
          </div>
          <div className="process-recognition-detail" id="process-recognition-detail" aria-live="polite" aria-atomic="true">
            <div>
              <p className="process-kicker">{current.barrier} / What this can feel like</p>
              <p className="process-recognition-story">{current.recognition}</p>
            </div>
            <div className="process-recognition-response">
              <h3>Where we begin</h3>
              <p>{current.beginning}</p>
              <a className="process-text-link" href={`#process-${current.id}`}>
                Explore this part of the journey <ArrowRight size={15} aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </section>

      <section className="process-journey" id="process-journey" aria-labelledby="process-journey-title">
        <div className="container process-journey-grid">
          <div className="process-journey-aside">
            <p className="process-kicker">The path we walk together</p>
            <h2 id="process-journey-title">Five shifts.<br /><em>One human journey.</em></h2>
            <p>
              These aren't levels to pass. We return to whichever part needs
              attention. Sometimes more than one at a time.
            </p>
            <nav className="process-path" aria-label="The five parts of our process">
              <ol>
                {stages.map(stage => (
                  <li key={stage.id}>
                    <a href={`#process-${stage.id}`}><span>{stage.number}</span>{stage.name}</a>
                  </li>
                ))}
              </ol>
            </nav>
          </div>
          <div className="process-chapters">
            {stages.map(stage => (
              <article className="process-chapter" id={`process-${stage.id}`} key={stage.id} aria-labelledby={`process-${stage.id}-title`}>
                <p className="process-kicker"><span>{stage.number}</span> {stage.chapter} <span aria-hidden="true">/</span> {stage.barrier}</p>
                <h3 id={`process-${stage.id}-title`}>{stage.title}</h3>
                <p className="process-chapter-description">{stage.description}</p>
                <div className="process-practice">
                  <h4>In practice</h4>
                  <ul>
                    {stage.practice.map(item => <li key={item}><Check size={14} aria-hidden="true" /><span>{item}</span></li>)}
                  </ul>
                </div>
                <p className="process-shift">{stage.shift}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="process-cadence" aria-labelledby="process-cadence-title">
        <div className="container">
          <div className="process-cadence-intro">
            <div>
              <p className="process-kicker">What the programme feels like</p>
              <h2 id="process-cadence-title">A real week.<br /><em>Not a perfect one.</em></h2>
            </div>
            <p>
              There is a practical structure underneath the inner work.
              Food, movement, reflection and regular conversations with your
              coach. You aren't handed a plan and left to figure it out alone.
            </p>
          </div>
          <ol className="process-cadence-grid">
            {cadence.map(item => (
              <li key={item.when}>
                <p className="process-kicker">{item.when}</p>
                <h3>{item.title}</h3>
                <p>{item.detail}</p>
              </li>
            ))}
          </ol>
          <div className="process-cadence-foot">
            <span>Personally guided by Akshat, with support between our conversations.</span>
            <Link to="/how-it-works">See how coaching works <ArrowUpRight size={15} aria-hidden="true" /></Link>
          </div>
        </div>
      </section>

      <section className="process-closing" aria-labelledby="process-closing-title">
        <div className="container">
          <p className="process-kicker">Your next step doesn't have to be a leap</p>
          <h2 id="process-closing-title">You don't need to have<br /><em>it all figured out.</em></h2>
          <p>
            Tell us where you are. We can start with a conversation about
            what has felt difficult, and whether working together makes sense.
          </p>
          <ConversationLink className="btn-ocean-lg" label="Let's find your starting point" />
          <p className="process-closing-note">A free conversation with Akshat. No obligation to join.</p>
        </div>
      </section>
    </div>
  );
}
