import "./Showcase.css";
import "./Home.css";
import HomeRecommendations from "@/components/HomeRecommendations";
import HomeStoryIntro from "@/components/HomeStoryIntro";

export default function Index() {
  return (
    <div className="showcase showcase-home">
      <HomeStoryIntro />
      <HomeRecommendations />
    </div>
  );
}
