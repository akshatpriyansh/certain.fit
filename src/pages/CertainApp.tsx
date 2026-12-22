import { Activity, ArrowDown, ArrowUpRight, ArrowRight, CalendarDays, ClipboardList, Dumbbell, House, Music2, Timer, Utensils, Video } from "lucide-react";
import { Link } from "react-router-dom";
import AppDeviceFrame from "@/components/AppDeviceFrame";
import MusicMoodDemo from "@/components/MusicMoodDemo";
import homeScreen from "@/assets/app-screenshots/home.webp";
import activeWorkoutScreen from "@/assets/app-screenshots/workout-active.webp";
import programmeScreen from "@/assets/app-screenshots/programme.webp";
import nutritionScreen from "@/assets/app-screenshots/nutrition.webp";
import ipadNutritionScreen from "@/assets/app-screenshots/ipad-nutrition.webp";
import "./Showcase.css";
import "./AppShowcase.css";

const screens = [
  {
    to: "/app",
    title: "Home",
    detail: "See your daily targets and open your plan.",
    icon: House,
    image: homeScreen,
    imageWidth: 1206,
    imageHeight: 2622,
    alt: "Actual Certain iPhone Home screen showing daily targets and a programme shortcut",
  },
  {
    to: "/app/workouts",
    title: "Workouts",
    detail: "Follow a guided plan or build your own. Log sets and watch form demos on iOS.",
    icon: Dumbbell,
    image: activeWorkoutScreen,
    imageWidth: 1206,
    imageHeight: 2622,
    alt: "Certain iOS example workout with completed sets, logged weights and reps, the elapsed timer and a music-reactive mountain wallpaper",
  },
  {
    to: "/app/programme?view=plan",
    title: "My programme",
    detail: "See your week, open a workout and check off habits.",
    icon: ClipboardList,
    image: programmeScreen,
    imageWidth: 1206,
    imageHeight: 2622,
    alt: "Actual Certain iPhone programme screen showing an example training schedule",
  },
  {
    to: "/app/nutrition",
    title: "Nutrition",
    detail: "Log Indian foods, save recipes and scan packaged foods.",
    note: "See when your food log suggests a vitamin or mineral may be trending low.",
    icon: Utensils,
    image: nutritionScreen,
    imageWidth: 1206,
    imageHeight: 2622,
    alt: "Certain iOS example nutrition diary with logged meals, calories, protein, carbs and fats over a music-reactive mountain wallpaper",
  },
];

const capabilities = [
  {
    title: "Train your way",
    detail: "Choose a goal-based programme, build your own split, or start a saved routine. Keep your training week and everyday habits together.",
    icon: CalendarDays,
  },
  {
    title: "Make every set count",
    detail: "Log weights and reps, see your previous sets, swap exercises, and keep workout and rest timers close at hand.",
    icon: Timer,
  },
  {
    title: "Understand your food",
    detail: "Log Indian foods, scan barcodes, save recipes, and follow calories, macros and micronutrient trends.",
    icon: Utensils,
  },
  {
    title: "See your progress",
    detail: "Review workout history, lifting records, body measurements and progress photos. Keep the bigger picture in view.",
    icon: Activity,
  },
  {
    title: "Find your form",
    detail: "Open exercise demos and guides without leaving your workout, with guided camera practice for selected exercises.",
    icon: Video,
  },
  {
    title: "Bring your personality",
    detail: "Choose your colour theme, or let Adaptive Appearance follow your now-playing artwork from Apple Music and connected music sources.",
    icon: Music2,
  },
];

export default function CertainApp() {
  return (
    <div className="showcase app-showcase">
      <section className="showcase-hero showcase-app-hero container" aria-labelledby="certain-app-title">
        <div className="showcase-copy">
          <p className="showcase-eyebrow">Your coaching companion</p>
          <h1 id="certain-app-title">Certain <em>App.</em></h1>
          <p>Your training week, daily habits and nutrition targets in one place.</p>
          <div className="showcase-actions">
            <Link className="showcase-primary" to="/app">Explore app preview <ArrowRight aria-hidden="true" size={17} /></Link>
            <a className="showcase-secondary" href="#app-features">See the screens <ArrowDown aria-hidden="true" size={16} /></a>
          </div>
          <p className="app-preview-note">Actual app screens, populated with example data and a music-reactive wallpaper.</p>
          <a className="app-music-jump" href="#app-music">
            <Music2 aria-hidden="true" size={17} /> Discover music-reactive appearance
            <ArrowDown aria-hidden="true" size={15} />
          </a>
        </div>
        <div className="app-screenshot-stack">
          <figure className="app-hero-screen app-hero-screen-secondary">
            <AppDeviceFrame src={nutritionScreen} alt="Certain's iPhone nutrition diary with example meals and populated calorie and macro totals" width={1206} height={2622} loading="lazy" />
            <figcaption><span>iPhone</span>Your food, understood.</figcaption>
          </figure>
          <figure className="app-hero-screen">
            <AppDeviceFrame src={activeWorkoutScreen} alt="Certain's iPhone workout with example weights and reps, the running timer and a music-reactive wallpaper" width={1206} height={2622} />
            <figcaption><span>iPhone</span>Your workout, in motion.</figcaption>
          </figure>
        </div>
      </section>

      <section className="app-music-section container" id="app-music" aria-labelledby="app-music-title">
        <div className="app-music-intro">
          <p className="showcase-eyebrow">Music-reactive appearance</p>
          <h2 id="app-music-title">Your mood changes.<br /><em>Your app follows.</em></h2>
          <p>Disco energy, a metal workout, or Hindi favourites. Change what you're listening to and Certain changes with you: artwork, colours and the feel of your screens.</p>
        </div>
        <MusicMoodDemo />
        <div className="app-music-details">
          <ul className="app-music-points">
            <li>
              <h3>Disco. Metal. Hindi.</h3>
              <p>Explore three music moods and see how each one changes your workout or food diary.</p>
            </li>
            <li>
              <h3>More than a background.</h3>
              <p>Artwork and music-inspired colours change together across workout and nutrition screens.</p>
            </li>
            <li>
              <h3>Always your choice.</h3>
              <p>Use Adaptive Appearance, or stick with your preferred colour theme.</p>
            </li>
          </ul>
          <p className="app-music-note">Appearance preview with free-use stock photography and example data, not actual album artwork. Actual iOS screenshots are shown below.</p>
          <p className="app-music-stock-credit">
            Photos: <a href="https://www.pexels.com/photo/a-disco-mirror-ball-8132441/" target="_blank" rel="noreferrer">Anna Pou</a>,{" "}
            <a href="https://www.pexels.com/photo/musician-with-an-electric-guitar-standing-on-stage-in-red-lighting-14665870/" target="_blank" rel="noreferrer">Caique Nascimento</a>,{" "}
            <a href="https://www.pexels.com/photo/acoustic-guitar-with-warm-background-lighting-30326465/" target="_blank" rel="noreferrer">Lucas Andrade</a>{" "}
            / Pexels &middot; <a href="https://www.pexels.com/license/" target="_blank" rel="noreferrer">Free-use licence</a>.
          </p>
        </div>
      </section>

      <section className="app-capabilities-section container" aria-labelledby="app-capabilities-title">
        <div className="app-capabilities-intro">
          <p className="showcase-eyebrow">The everyday essentials</p>
          <h2 id="app-capabilities-title">More than a <em>workout log.</em></h2>
          <p>A little structure for your health. More room for the rest of your life.</p>
        </div>
        <div className="app-capabilities-grid">
          {capabilities.map(({ title, detail, icon: Icon }) => (
            <article className="app-capability" key={title}>
              <Icon aria-hidden="true" size={21} strokeWidth={1.5} />
              <h3>{title}</h3>
              <p>{detail}</p>
            </article>
          ))}
        </div>
        <p className="app-capabilities-note">The web preview covers your plan and food diary. Workout logging, camera practice and music-reactive appearance are iOS features.</p>
      </section>

      <section className="app-tablet-section container" aria-labelledby="app-tablet-title">
        <figure className="app-tablet-preview">
          <AppDeviceFrame
            device="ipad"
            src={ipadNutritionScreen}
            alt="Actual Certain iPad nutrition diary in landscape, showing example meals, calories and macros with the music-reactive wallpaper"
            width={2420}
            height={1668}
            loading="lazy"
          />
          <figcaption>iPad &middot; Nutrition &middot; Landscape view</figcaption>
        </figure>
        <div className="app-tablet-copy">
          <p className="showcase-eyebrow">Certain on iPad</p>
          <h2 id="app-tablet-title">A little <em>more room.</em></h2>
          <p>Your food diary on a larger screen. See daily energy, macros and meal entries together, with the same personal touch.</p>
          <Link className="showcase-secondary" to="/app/nutrition">Explore nutrition <ArrowUpRight aria-hidden="true" size={16} /></Link>
        </div>
      </section>

      <section className="showcase-section app-screen-section" id="app-features" aria-labelledby="app-features-title">
        <div className="container">
          <p className="showcase-eyebrow">A look inside</p>
          <h2 id="app-features-title">Made for your <em>real life.</em></h2>
          <p className="app-screen-intro">Four iPhone screens. One place to keep moving forward.</p>
          <p className="app-screen-hint">Swipe to browse the screens <ArrowRight aria-hidden="true" size={16} /></p>
          <div className="app-screen-grid">
            {screens.map(({ to, title, detail, note, icon: Icon, image, imageWidth, imageHeight, alt }) => (
              <Link className="app-screen-card" to={to} key={to}>
                <div className="app-screen-image">
                  <AppDeviceFrame src={image} alt={alt} width={imageWidth} height={imageHeight} loading="lazy" />
                </div>
                <span className="app-screen-device">iPhone</span>
                <div className="app-screen-heading">
                  <Icon aria-hidden="true" size={18} />
                  <h3>{title}</h3>
                  <ArrowUpRight aria-hidden="true" size={18} />
                </div>
                <p>{detail}</p>
                {note && <p>{note}</p>}
              </Link>
            ))}
          </div>
          <p className="app-screen-disclaimer">
            Actual Certain iPhone and iPad screenshots, using example data.
            The wallpaper demonstrates how Adaptive Appearance responds to music; it is not actual album artwork.
          </p>
          <p className="app-screen-credit" id="app-wallpaper-credit">
            Example wallpaper: <a href="https://www.pexels.com/photo/mountain-ranges-during-orange-sunset-904269/" target="_blank" rel="noreferrer">Rohit Gangwar / Pexels</a>
            {" "}&middot; <a href="https://www.pexels.com/license/" target="_blank" rel="noreferrer">Free-use licence</a>.
          </p>
        </div>
      </section>
    </div>
  );
}
