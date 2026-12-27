import { useLocation } from "react-router-dom";
import "./Showcase.css";
import "./Home.css";
import ClosingSection from "@/components/ClosingSection";
import HomeAppTour from "@/components/HomeAppTour";
import HomeProgramme from "@/components/HomeProgramme";
import HomeStoryIntro from "@/components/HomeStoryIntro";

export default function Index() {
  const { key } = useLocation();
  return (
    <div className="showcase showcase-home">
      <HomeStoryIntro />
      <HomeAppTour key={key} />
      <HomeProgramme />
      <ClosingSection />
    </div>
  );
}
