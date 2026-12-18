import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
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
  const [copiedLink, setCopiedLink] = useState(false);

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
      setCopiedLink(true);
      trackShare("copy_link");
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <article className="editorial-article-page">
      <div className="container">
        <div className="editorial-back-nav">
          <Link to="/editorials" className="editorial-back-link">
            &larr; All Editorials
          </Link>
        </div>

        <header className="editorial-article-header">
          <span className="eyebrow-pill">CERTAIN HEALTH &middot; EDITORIAL</span>
          <h1 className="editorial-article-title">{post.title}</h1>
          {post.subtitle && <p className="editorial-article-subtitle">{post.subtitle}</p>}
          <div className="editorial-byline-row">
            <div>
              By <Link to="/coach">{post.author}</Link> &middot;{" "}
              <time dateTime={post.publishedAt}>{formatEditorialDate(post.publishedAt)}</time> &middot;{" "}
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

          <div className="editorial-reading-sheet" ref={articleRef}>
            <div
              className="editorial-prose"
              dangerouslySetInnerHTML={{ __html: post.html }}
            />

            <div className="editorial-share-row">
              <span className="eyebrow-pill">SHARE THIS EDITORIAL</span>
              <div className="editorial-share-btns">
                <button type="button" className="editorial-tag-btn" onClick={handleCopyLink}>
                  {copiedLink ? "Link copied" : "Copy link"}
                </button>
                <a
                  className="editorial-tag-btn"
                  href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(canonicalUrl + "?src=li")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => trackShare("linkedin")}
                  style={{ textDecoration: "none" }}
                >
                  LinkedIn
                </a>
                <a
                  className="editorial-tag-btn"
                  href={`https://x.com/intent/tweet?url=${encodeURIComponent(canonicalUrl + "?src=x")}&text=${encodeURIComponent(post.title)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => trackShare("x")}
                  style={{ textDecoration: "none" }}
                >
                  X
                </a>
                <a
                  className="editorial-tag-btn"
                  href={`https://wa.me/?text=${encodeURIComponent(post.title + " — " + canonicalUrl + "?src=wa")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => trackShare("whatsapp")}
                  style={{ textDecoration: "none" }}
                >
                  WhatsApp
                </a>
              </div>
            </div>
          </div>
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
            Start your story &rarr;
          </Link>
        </aside>
      </div>
    </article>
  );
};

export default EditorialPost;
