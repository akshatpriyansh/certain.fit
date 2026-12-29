import { Link, NavLink } from "react-router-dom";
import { conversationUrl, sitePages, strategyPath } from "@/lib/site-pages";
import ConversationLink from "@/components/ConversationLink";
import MobileCTA from "@/components/MobileCTA";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";

const navigationPages = sitePages.filter((page) => page.inHeader !== false);

const Navigation = ({ home = false }: { home?: boolean }) => (
  <header className={home ? "home-header" : "site-header"} id="site-header">
    <div className={home ? "home-header-row" : "container header-inner"}>
      <Link className="brand" to="/" aria-label="CERTAIN Health, home">
        <span className="brand-script">Certain</span>
        <span className="brand-sub">HEALTH</span>
      </Link>
      {home ? (
        <>
          <nav className="home-nav" aria-label="Main">
            <Link to="#programme-introduction">The programme</Link>
            <Link to="/our-process">Our approach</Link>
            <Link to="/how-it-works">How it works</Link>
            <Link to="/coach">Our story</Link>
            <Link to="#app">The Certain App</Link>
          </nav>
          <a className="home-contact" href={conversationUrl}>Get in touch <ArrowUpRight size={15} aria-hidden="true" /></a>
        </>
      ) : <SiteNavigation />}
      <button
        className="menu-toggle"
        type="button"
        aria-expanded="false"
        aria-controls="mobile-menu"
        aria-label="Open menu"
      >
        <span></span>
        <span></span>
      </button>
    </div>
    <nav className="mobile-menu" id="mobile-menu" aria-label="Mobile" hidden>
      <div>
        <p>Explore</p>
        {navigationPages.map((page) => (
          <NavLink key={page.path} to={page.path}>
            {page.label}
          </NavLink>
        ))}
        <NavLink to="/journal">Growth Journal</NavLink>
      </div>
      <div>
        <p>Coaching</p>
        {home && <Link to="#programme-introduction">The programme</Link>}
        <NavLink to="/our-process">{home ? "Our approach" : "Our process"}</NavLink>
        <NavLink to={strategyPath}>Your strategy</NavLink>
        <Link to="/#certain-nutrition">Certain Nutrition</Link>
        <Link to="/#certain-360">Certain 360</Link>
        <NavLink to="/programme">Programme overview</NavLink>
        <NavLink to="/how-it-works">{home ? "How it works" : "How coaching works"}</NavLink>
        <NavLink to="/start-journey">Start your story</NavLink>
      </div>
      <ConversationLink className="btn-ocean-lg" />
    </nav>
  </header>
);

function SiteNavigation() {
  return (
    <>
      <nav className="main-nav" aria-label="Main">
        <ul>
          <li><NavLink to="/certain-app" className={({ isActive }) => isActive ? "is-current" : undefined}>Certain App</NavLink></li>
          <li>
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger className="nav-programme-trigger">
                Our programmes <ChevronDown aria-hidden="true" size={13} />
              </DropdownMenu.Trigger>
              <DropdownMenu.Content className="nav-programme-menu" align="start" alignOffset={-20} sideOffset={16}>
                <DropdownMenu.Item asChild><Link to="/our-process">Our process</Link></DropdownMenu.Item>
                <DropdownMenu.Item asChild><Link to={strategyPath}>Your strategy</Link></DropdownMenu.Item>
                <DropdownMenu.Item asChild><Link to="/#certain-nutrition">Certain Nutrition</Link></DropdownMenu.Item>
                <DropdownMenu.Item asChild><Link to="/#certain-360">Certain 360</Link></DropdownMenu.Item>
                <DropdownMenu.Item asChild><Link to="/programme">Programme overview</Link></DropdownMenu.Item>
                <DropdownMenu.Item asChild><Link to="/how-it-works">How coaching works</Link></DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          </li>
          <li><NavLink to="/coach" className={({ isActive }) => isActive ? "is-current" : undefined}>Our story</NavLink></li>
          <li><NavLink to="/editorials" className={({ isActive }) => isActive ? "is-current" : undefined}>Editorials</NavLink></li>
          <li><NavLink to="/timeline" className={({ isActive }) => isActive ? "is-current" : undefined}>How long will it take me?</NavLink></li>
        </ul>
      </nav>
      <NavLink className="header-help" to="/faq">FAQs</NavLink>
      <ConversationLink className="header-cta" />
      <MobileCTA />
    </>
  );
}

export default Navigation;
