import { useState } from "react";
import { ArrowRight, ChevronDown } from "lucide-react";
import { Link } from "react-router-dom";
import HeroSection from "@/components/HeroSection";
import HomeChoices from "@/components/HomeChoices";
import SitePhoto from "@/components/SitePhoto";
import breakfast from "@/assets/certain-nutrition-background.webp";
import mobileBreakfast from "@/assets/mobile/certain-nutrition-background.webp";
import gym from "@/assets/certain-360-background.webp";
import mobileGym from "@/assets/mobile/certain-360-background.webp";
import runner from "@/assets/hero-running-background.webp";
import mobileRunner from "@/assets/mobile/hero-running-background.webp";
import moon from "@/assets/home/moon.webp";
import meal from "@/assets/playground/meal.webp";
import weight from "@/assets/playground/weight.webp";
import tea from "@/assets/home/tea.webp";
import "./HomeProgramme.css";

const topics = [
  {
    name: "Nutrition",
    image: breakfast,
    mobile: mobileBreakfast,
    alt: "A bowl of fruit, oats and nuts.",
    title: "Food you look forward to.",
    description: "Start with the meals you already enjoy. Plan portions and alternatives with your coach, from dal and rice at home to lunch near the office.",
    example: "If mornings are rushed, tomorrow’s lunch might be a portion of tonight’s dinner.",
  },
  {
    name: "Movement",
    image: gym,
    mobile: mobileGym,
    alt: "A person training with dumbbells in a gym.",
    title: "Training for the time you have.",
    description: "Choose where and when you can move. Your coach builds around your equipment and experience, with a shorter option for days that run late.",
    example: "A gym session on Tuesday could become a short home session when a meeting moves.",
  },
  {
    name: "Habits",
    image: runner,
    mobile: mobileRunner,
    className: "home-jogger",
    alt: "A person jogging on a tree-lined street.",
    title: "Give a new habit a place.",
    description: "Choose a routine you already have and attach one small change to it. Check in on the Certain App and look back at which days it felt easiest.",
    example: "A ten-minute walk after the first call might fit better than a walk at a fixed time.",
  },
  {
    name: "Recovery",
    image: moon,
    alt: "A quiet village under stars at the foot of a mountain.",
    title: "Room to switch off.",
    description: "Talk through what keeps you working late, how you sleep and when your energy dips. Together, choose an evening routine that feels like time off.",
    example: "A short break between closing the laptop and sitting down to dinner can be a place to start.",
  },
];

const activities = [
  { label: "Lunch", image: meal },
  { label: "Movement", image: weight },
  { label: "Evening", image: tea },
];

const days = [
  {
    name: "Office day",
    activities: [
      ["Paneer rice bowl", "Pack a portion after dinner, ready for the morning commute."],
      ["A session at six", "Leave the office in time for a 35-minute upper-body workout."],
      ["A little space", "Put your phone away for the last few minutes before bed."],
    ],
  },
  {
    name: "Late meeting",
    activities: [
      ["A familiar order", "Pick a meal you already like from the canteen before the call starts."],
      ["Twenty minutes at home", "Use the shorter version of your workout and move the longer session to Saturday."],
      ["A clear finish", "Write down tomorrow’s first task, close the laptop and take a few minutes for yourself."],
    ],
  },
  {
    name: "Travelling",
    activities: [
      ["Room to choose", "At the hotel buffet, start with familiar foods and use the portions you’ve practised."],
      ["A walk to dinner", "Walk part of the route with a colleague instead of looking for a gym."],
      ["One thing to keep", "Take your usual wind-down routine with you, even if bedtime shifts."],
    ],
  },
];

function SampleDay() {
  const [active, setActive] = useState(0);
  const day = days[active];
  return (
    <section className="home-day" aria-labelledby="day-title">
      <div className="home-wrap">
        <div className="home-day-intro">
          <div className="home-label">A sample day</div>
          <h2 id="day-title">How much time<br />do you <em>have today?</em></h2>
          <p>Your coach plans around your calendar. Choose a day to see how meals, movement and time to unwind can fit together.</p>
          <HomeChoices label="Try an example day" items={days} active={active} onChange={setActive} />
        </div>
        <div className="home-diary" aria-live="polite" aria-atomic="true">
          <div className="home-diary-heading"><small>Example plan</small><strong>{day.name}</strong></div>
          {day.activities.map(([title, text], index) => (
            <div className="home-activity" key={activities[index].label}>
              <img src={activities[index].image} alt="" loading="lazy" width={66} height={66} />
              <div>
                <small>{activities[index].label}</small>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default function HomeProgramme() {
  const [active, setActive] = useState(0);
  const { name, image, mobile, alt, title, description, example, className } = topics[active];

  return (
    <>
      <section className="home-programme" id="programme-introduction" aria-labelledby="programme-title" tabIndex={-1}>
        <div className="home-wrap">
          <div className="home-programme-intro">
            <div>
              <div className="home-label">Inside the programme</div>
              <h2 id="programme-title">What goes into <em>your plan?</em></h2>
            </div>
            <p>Start with your goals, your working week and your health history. Together with your coach, choose where to begin and how you’ll recognise progress.</p>
          </div>
          <HomeChoices label="What we work on" items={topics} active={active} onChange={setActive} />
          <div className="home-topic" aria-live="polite">
            <figure>
              {mobile
                ? <SitePhoto className={className} src={image} mobileSrc={mobile} alt={alt} loading="lazy" />
                : <img src={image} alt={alt} loading="lazy" />}
            </figure>
            <div>
              <div className="home-label">0{active + 1} &nbsp; / &nbsp; {name}</div>
              <h3>{title}</h3>
              <p>{description}</p>
              <div className="home-example"><small>In practice</small><p>{example}</p></div>
              <Link className="home-link" to="/our-process">Explore our approach <ArrowRight size={19} aria-hidden="true" /></Link>
            </div>
          </div>
        </div>
        <details className="home-plans">
          <summary className="home-wrap">Certain Nutrition &amp; Certain 360 <ChevronDown size={20} aria-hidden="true" /></summary>
          <HeroSection />
        </details>
      </section>
      <SampleDay />
    </>
  );
}
