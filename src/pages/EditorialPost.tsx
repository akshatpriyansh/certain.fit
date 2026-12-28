import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Link2 } from "lucide-react";
import avatar from "@/assets/akshat-avatar.webp";
import EditorialReader from "./EditorialReader";
import NotFound from "./NotFound";
import { formatEditorialDate, getEditorialBySlug, sendEditorialBeacon } from "@/lib/editorials";
import { siteOrigin } from "@/lib/seo";
import "./Editorials.css";

function randomSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const EditorialPost = () => {
  const { slug } = useParams<{ slug: string }>();
  const location = useLocation();
  const post = getEditorialBySlug(slug);
  const articleRef = useRef<HTMLDivElement>(null);
  const [copyStatus, setCopyStatus] = useState<"copied" | "manual" | null>(null);

  useEffect(() => {
    if (copyStatus !== "copied") return;
    const timer = window.setTimeout(() => setCopyStatus(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  useEffect(() => {
    if (!post || typeof window === "undefined") return;
    const sessionId = randomSessionId();
    const params = new URLSearchParams(location.search);
    const src = params.get("src") || params.get("utm_source") || "";
    const referrer = document.referrer || "";

    try {
      sessionStorage.setItem("certain:last_editorial", post.slug);
    } catch {
      // Ignore storage restrictions
    }

    sendEditorialBeacon({
      slug: post.slug,
      session_id: sessionId,
      event_type: "view",
      src,
      referrer,
    });

    const firedMilestones = new Set<number>();
    const checkScroll = () => {
      const el = articleRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const total = Math.max(1, el.offsetHeight);
      const viewed = Math.min(total, Math.max(0, window.innerHeight - rect.top));
      const pct = Math.round((viewed / total) * 100);
      for (const milestone of [25, 50, 75, 100]) {
        if (pct >= milestone && !firedMilestones.has(milestone)) {
          firedMilestones.add(milestone);
          sendEditorialBeacon({
            slug: post.slug,
            session_id: sessionId,
            event_type: "scroll",
            src,
            scroll_pct: milestone,
          });
        }
      }
    };

    let activeSeconds = 0;
    let lastInteraction = Date.now();
    const touchActivity = () => {
      lastInteraction = Date.now();
    };
    const heartbeatUUID = randomSessionId();

    const flushHeartbeat = () => {
      if (activeSeconds <= 0) return;
      sendEditorialBeacon({
        event_uuid: heartbeatUUID,
        slug: post.slug,
        session_id: sessionId,
        event_type: "heartbeat",
        src,
        active_seconds: activeSeconds,
      });
    };

    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - lastInteraction < 90_000) {
        activeSeconds += 1;
        if (activeSeconds % 15 === 0) flushHeartbeat();
      }
    }, 1000);

    const onScroll = () => {
      touchActivity();
      checkScroll();
    };

    const onCopy = () => {
      const sel = window.getSelection()?.toString().trim() || "";
      if (sel.length >= 12) {
        sendEditorialBeacon({
          slug: post.slug,
          session_id: sessionId,
          event_type: "copy",
          src,
          copied_text: sel.slice(0, 220),
        });
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushHeartbeat();
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointerdown", touchActivity, { passive: true });
    window.addEventListener("keydown", touchActivity, { passive: true });
    window.addEventListener("pagehide", flushHeartbeat);
    document.addEventListener("visibilitychange", onVisibilityChange);
    const articleEl = articleRef.current;
    articleEl?.addEventListener("copy", onCopy);
    checkScroll();

    return () => {
      flushHeartbeat();
      window.clearInterval(tick);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointerdown", touchActivity);
      window.removeEventListener("keydown", touchActivity);
      window.removeEventListener("pagehide", flushHeartbeat);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      articleEl?.removeEventListener("copy", onCopy);
    };
  }, [post, location.search]);

  if (!post) {
    return <NotFound />;
  }

  const canonicalUrl = `${siteOrigin}/editorials/${post.slug}`;
  const hasToc = post.toc.length >= 2;

  const trackShare = (target: string) => {
    sendEditorialBeacon({
      slug: post.slug,
      session_id: randomSessionId(),
      event_type: "share_click",
      cta_target: target,
    });
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(canonicalUrl);
      setCopyStatus("copied");
      trackShare("copy_link");
    } catch {
      setCopyStatus("manual");
    }
  };

  const share = (
    <div className="editorial-share-btns">
      <div className="reader-share-link">
        <p>{post.title}</p>
        <input readOnly value={canonicalUrl} aria-label="Published link" onFocus={event => event.target.select()} />
      </div>
      <button type="button" className="editorial-tag-btn" onClick={handleCopyLink} aria-live="polite">
        <Link2 size={20} aria-hidden="true" />{copyStatus === "copied" ? "Link copied" : "Copy link"}
      </button>
      <a className="editorial-tag-btn" href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(canonicalUrl + "?src=li")}`}
        target="_blank" rel="noopener noreferrer" onClick={() => trackShare("linkedin")}>LinkedIn <ArrowUpRight size={16} aria-hidden="true" /></a>
      <a className="editorial-tag-btn" href={`https://x.com/intent/tweet?url=${encodeURIComponent(canonicalUrl + "?src=x")}&text=${encodeURIComponent(post.title)}`}
        target="_blank" rel="noopener noreferrer" onClick={() => trackShare("x")}>X <ArrowUpRight size={16} aria-hidden="true" /></a>
      <a className="editorial-tag-btn" href={`https://wa.me/?text=${encodeURIComponent(post.title + " — " + canonicalUrl + "?src=wa")}`}
        target="_blank" rel="noopener noreferrer" onClick={() => trackShare("whatsapp")}>WhatsApp <ArrowUpRight size={16} aria-hidden="true" /></a>
      {copyStatus === "manual" && <span role="status">Couldn’t copy automatically. Select the published link to copy it.</span>}
    </div>
  );

  return (
    <article className="editorial-article-page" key={post.slug}>
      <div className="container" data-copy={copyStatus}>
        <div className="editorial-back-nav">
          <Link to="/editorials" className="editorial-back-link">
            &larr; All Editorials
          </Link>
        </div>

        <header className="editorial-article-header">
          <span className="eyebrow-pill">CERTAIN HEALTH &middot; EDITORIAL</span>
          <h1 className="editorial-article-title">
            {post.title === "Rethinking Weight Loss" ? <>Rethinking <em>Weight Loss</em></> : post.title}
          </h1>
          {post.subtitle && <p className="editorial-article-subtitle">{post.subtitle}</p>}
          <div className="editorial-byline-row">
            <div className="editorial-desktop-byline">
              By <Link to="/coach">{post.author}</Link> &middot;{" "}
              <time dateTime={post.publishedAt}>{formatEditorialDate(post.publishedAt)}</time> &middot;{" "}
              <span>{post.readingMinutes} min read</span>
            </div>
            <div className="reader-byline">
              <Link to="/coach">{post.author === "Akshat" && <img src={avatar} width="30" height="30" alt="" />}{post.author}</Link>
              <time dateTime={post.publishedAt}>{formatEditorialDate(post.publishedAt, "short")}</time>
              <span>{post.readingMinutes} min read</span>
            </div>
            {post.tags.length > 0 && (
              <div className="editorial-card-tags">
                {post.tags.map(tag => (
                  <Link
                    key={tag}
                    to={`/editorials?tag=${encodeURIComponent(tag)}`}
                    className="editorial-tag-chip"
                    style={{ textDecoration: "none" }}
                  >
                    {tag}
                  </Link>
                ))}
              </div>
            )}
          </div>
        </header>

        <div className={`editorial-article-grid${hasToc ? "" : " no-toc"}`}>
          {hasToc && (
            <aside className="editorial-toc" aria-label="In this editorial">
              <p className="editorial-toc-label">Contents</p>
              <ol>
                {post.toc.map(item => (
                  <li key={item.id}>
                    <a href={`#${item.id}`}>{item.text}</a>
                  </li>
                ))}
              </ol>
            </aside>
          )}

          <EditorialReader post={post} articleRef={articleRef} share={share} />
        </div>

        <aside className="editorial-closing-panel">
          <div>
            <h2>Built around your real life.</h2>
            <p>
              Explore how Certain connects bloodwork, home-cooked nutrition, and
              strength training into one calm coaching system.
            </p>
          </div>
          <Link
            to={`/start-journey?from_editorial=${encodeURIComponent(post.slug)}`}
            className="editorial-closing-cta"
            onClick={() =>
              sendEditorialBeacon({
                slug: post.slug,
                session_id: randomSessionId(),
                event_type: "cta_click",
                cta_target: "/start-journey",
              })
            }
          >
            Start your story <ArrowRight className="reader-cta-arrow" size={20} aria-hidden="true" /><span className="editorial-desktop-arrow">&rarr;</span>
          </Link>
        </aside>
        <div className="reader-end">
          <Link className="reader-brand" to="/" aria-label="Certain Health, home">
            Certain<small>Health</small>
          </Link>
          <Link to="/editorials">All editorials <ArrowRight size={20} aria-hidden="true" /></Link>
        </div>
      </div>
    </article>
  );
};

export default EditorialPost;
