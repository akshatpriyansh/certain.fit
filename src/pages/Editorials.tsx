import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { editorialTags, formatEditorialDate, publishedEditorials } from "@/lib/editorials";
import "./Editorials.css";

const Editorials = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTag = searchParams.get("tag") || "";
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return publishedEditorials.filter(post => {
      if (activeTag && !post.tags.some(t => t.toLowerCase() === activeTag.toLowerCase())) {
        return false;
      }
      if (!q) return true;
      return (
        post.title.toLowerCase().includes(q) ||
        post.subtitle.toLowerCase().includes(q) ||
        post.summary.toLowerCase().includes(q) ||
        post.tags.some(t => t.toLowerCase().includes(q))
      );
    });
  }, [activeTag, query]);

  const selectTag = (tag: string) => {
    const next = new URLSearchParams(searchParams);
    if (!tag || tag.toLowerCase() === activeTag.toLowerCase()) {
      next.delete("tag");
    } else {
      next.set("tag", tag);
    }
    setSearchParams(next, { replace: true });
  };

  return (
    <section className="editorials-page" id="editorials">
      <div className="container">
        <header className="editorials-masthead">
          <span className="eyebrow-pill">CERTAIN HEALTH &middot; WRITING</span>
          <h1 className="section-title left">
            Editorials <span className="serif-italic">&amp; Essays</span>
          </h1>
          <p className="section-lead">
            Long-form notes by Akshat on metabolism, bloodwork, strength, and
            building nutrition habits that hold up inside a real household.
          </p>
        </header>

        <div className="editorials-controls">
          <div className="editorials-tags" role="group" aria-label="Filter by topic">
            <button
              type="button"
              className="editorial-tag-btn"
              aria-pressed={activeTag === ""}
              onClick={() => selectTag("")}
            >
              All ({publishedEditorials.length})
            </button>
            {editorialTags.map(item => (
              <button
                key={item.tag}
                type="button"
                className="editorial-tag-btn"
                aria-pressed={activeTag.toLowerCase() === item.tag.toLowerCase()}
                onClick={() => selectTag(item.tag)}
              >
                {item.tag} ({item.count})
              </button>
            ))}
          </div>
          <div className="editorials-search-wrap">
            <input
              type="search"
              className="editorials-search-input"
              placeholder="Search editorials or tags..."
              aria-label="Search editorials or tags"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="section-lead">No editorials match that filter yet.</p>
        ) : (
          <div className="editorials-list">
            {filtered.map((post, idx) => (
              <Link
                key={post.slug}
                to={`/editorials/${post.slug}`}
                className={`editorial-card${idx === 0 && !activeTag && !query ? " is-featured" : ""}`}
              >
                <div className="editorial-card-meta">
                  <time dateTime={post.publishedAt}>{formatEditorialDate(post.publishedAt)}</time>
                  <span>&middot;</span>
                  <span>{post.readingMinutes} min read</span>
                  {post.tags.length > 0 && (
                    <span className="editorial-card-tags">
                      {post.tags.map(tag => (
                        <span key={tag} className="editorial-tag-chip">{tag}</span>
                      ))}
                    </span>
                  )}
                </div>
                <h2>{post.title}</h2>
                {post.subtitle && <p className="editorial-card-sub">{post.subtitle}</p>}
                <span className="editorial-read-cta">Read editorial &rarr;</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

export default Editorials;
