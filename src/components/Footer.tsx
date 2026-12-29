import { Link } from "react-router-dom";
import ConversationLink from "@/components/ConversationLink";
import { certainAppPath, strategyPath } from "@/lib/site-pages";

const Footer = () => (
  <footer className="site-footer">
    <div className="container footer-grid">
      <div className="footer-brand">
        <Link className="brand light" to="/" aria-label="CERTAIN Health, home">
          <span className="brand-script">Certain</span>
          <span className="brand-sub">HEALTH</span>
        </Link>
        <p>Someone in your corner, throughout your transformation.</p>
      </div>
      <nav className="footer-links" aria-label="Footer">
        <div>
          <h2>Explore</h2>
          <Link to="/our-process">Our process</Link>
          <Link to={strategyPath}>Your strategy</Link>
          <Link to="/coach">Before and after</Link>
          <Link to="/editorials">Editorials</Link>
          <Link to="/how-it-works">How coaching works</Link>
          <Link to="/journal">Growth Journal</Link>
          <Link to={certainAppPath}>Certain App</Link>
        </div>
        <div>
          <h2>Get started</h2>
          <Link to="/start-journey">Start your story</Link>
          <Link to="/timeline">How long will it take me?</Link>
          <Link to="/programme">Programme</Link>
          <ConversationLink />
          <Link to="/faq">Questions</Link>
        </div>
      </nav>
    </div>
    <div className="container footer-base">
      <p>
        CERTAIN is a lifestyle and behaviour-change programme. It isn’t medical
        advice, and individual results vary. If you have a health condition,
        please talk to your doctor before starting any weight-loss programme.
      </p>
      <p className="footer-meta">
        <span>
          © <span data-year="">2026</span> Certain Health
        </span>
        <span className="footer-legal">
          <a className="team-login" href="/privacy">
            Privacy
          </a>
          <a className="team-login" href="/terms">
            Terms
          </a>
        </span>
      </p>
    </div>
  </footer>
);

export default Footer;
