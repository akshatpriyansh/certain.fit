import { ArrowRight, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { conversationUrl, strategyPath } from "@/lib/site-pages";
import bridge from "@/assets/hero-forest.webp";

const questions = [
  {
    question: "What if my working hours change every week?",
    answer: "Start with what you can predict. Your coach can plan around late calls, travel days and the meals you usually order. When your schedule changes, you can ask for a change from the app.",
  },
  {
    question: "Do I need an hour a day to exercise?",
    answer: "No. Tell us how much time and space you have. Your plan might include a walk after lunch, two short strength sessions at home, or time in the gym.",
  },
  {
    question: "How do I make sense of conflicting advice?",
    answer: "Bring the advice you’ve heard to your review. Your coach can help you look at the evidence and decide what applies to your routine. Your doctor is the right person for medical questions.",
  },
  {
    question: "What does the first conversation involve?",
    answer: "A chance to talk about your goals, your history and what has made change difficult. You can ask how the programme works and decide whether it feels right for you. There’s no charge for that conversation.",
  },
];

export default function ClosingSection() {
  return (
    <>
      <section className="home-wrap home-faq" id="questions" aria-labelledby="questions-title" tabIndex={-1}>
        <div>
          <div className="home-label">Questions about Certain</div>
          <h2 id="questions-title">Will it work<br /><em>with my week?</em></h2>
          <div className="home-links">
            <Link className="home-link" to={strategyPath}>How we build your strategy <ArrowRight size={19} aria-hidden="true" /></Link>
            <Link className="home-link" to="/coach">Read our story <ArrowRight size={19} aria-hidden="true" /></Link>
          </div>
        </div>
        <div className="home-questions">
          {questions.map(({ question, answer }, index) => (
            <details key={question} name="week" open={index === 0}>
              <summary>{question} <Plus size={21} aria-hidden="true" /></summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
      <section className="home-closing" aria-labelledby="closing-title">
        <img src={bridge} alt="A footbridge through the forest." width={1600} height={1000} loading="lazy" />
        <div>
          <div className="home-label">A free first conversation</div>
          <h2 id="closing-title">Tell us about<br /><em>your week.</em></h2>
          <p>What would you like to do differently? Start there, and we’ll help you explore the next step.</p>
          <a className="home-contact" href={conversationUrl}>Start a conversation <ArrowRight size={19} aria-hidden="true" /></a>
        </div>
      </section>
    </>
  );
}
