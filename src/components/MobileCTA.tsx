import { NavLink } from "react-router-dom";
import ConversationLink from "@/components/ConversationLink";

const MobileCTA = () => (
  <div className="mobile-actions">
    <NavLink to="/timeline" aria-label="Timeline: how long will it take me?">
      Timeline
    </NavLink>
    <ConversationLink className="header-cta" label="Free chat" />
  </div>
);

export default MobileCTA;
