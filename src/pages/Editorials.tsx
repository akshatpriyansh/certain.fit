import { SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { editorialTags, formatEditorialDate, publishedEditorials } from "@/lib/editorials";
import "./Editorials.css";

type ViewMode = "index" | "topics";
type LengthFilter = "all" | "short" | "deep";

const Editorials = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTag = searchParams.get("tag") || "";
  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("index");
  const [lengthFilter, setLengthFilter] = useState<LengthFilter>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (
        ev.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        ev.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return publishedEditorials.filter(post => {
      if (activeTag && !post.tags.some(t => t.toLowerCase() === activeTag.toLowerCase())) {
        return false;
      }
      if (lengthFilter === "short" && post.readingMinutes > 5) return false;
      if (lengthFilter === "deep" && post.readingMinutes <= 5) return false;
      if (!q) return true;
      return (
        post.title.toLowerCase().includes(q) ||
        post.subtitle.toLowerCase().includes(q) ||
        post.summary.toLowerCase().includes(q) ||
        post.tags.some(t => t.toLowerCase().includes(q))
      );
    });
  }, [activeTag, query, lengthFilter]);

  const groupedByTopic = useMemo(() => {
    const groups = new Map<string, typeof filtered>();
    for (const tagItem of editorialTags) {
      const matching = filtered.filter(p =>
        p.tags.some(t => t.toLowerCase() === tagItem.tag.toLowerCase())
      );
      if (matching.length > 0) {
        groups.set(tagItem.tag, matching);
      }
    }
    const untagged = filtered.filter(p => p.tags.length === 0);
    if (untagged.length > 0) {
      groups.set("General", untagged);
    }
    return [...groups.entries()];
  }, [filtered]);

  const selectTag = (tag: string) => {
    const next = new URLSearchParams(searchParams);
    if (!tag || tag.toLowerCase() === activeTag.toLowerCase()) {
      next.delete("tag");
    } else {
      next.set("tag", tag);
    }
    setSearchParams(next, { replace: true });
    if (tag && viewMode === "topics") {
      setViewMode("index");
    }
  };

  return (
    <section className="editorials-page" id="editorials">
      <div className="container">
        <header className="editorials-topbar">
          <div className="editorials-topbar-copy">
            <span className="eyebrow-pill">CERTAIN HEALTH &middot; WRITING</span>
            <h1 className="editorials-main-heading">
              Editorials <span className="serif-italic">&amp; Essays</span>
            </h1>
            <p className="editorials-subcopy">
              Notes on metabolism, bloodwork, strength, and sustainable home nutrition.
            </p>
          </div>

          <div className="editorials-topbar-tools">
            <div className="editorials-search-wrap">
              <input
                ref={searchRef}
                type="search"
                className="editorials-search-input"
                placeholder="Jump to topic or title... (/)"
                aria-label="Search editorials or topics"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </div>
            <div className="editorials-view-toggle" role="group" aria-label="Directory layout">
              <button
                type="button"
                className="editorial-view-btn"
                aria-pressed={viewMode === "index"}
                onClick={() => setViewMode("index")}
              >
                Compact Index
              </button>
              <button
                type="button"
                className="editorial-view-btn"
                aria-pressed={viewMode === "topics"}
                onClick={() => setViewMode("topics")}
              >
                By Topic
              </button>
            </div>
            <button
              type="button"
              className="editorials-filter-toggle"
              aria-expanded={filtersOpen}
              aria-controls="editorial-filters"
              onClick={() => setFiltersOpen(open => !open)}
            >
              <SlidersHorizontal aria-hidden="true" size={16} /> Filters
            </button>
          </div>
        </header>

        <div className="editorials-directory-shell">
          <aside id="editorial-filters" className="editorials-rail" data-open={filtersOpen} aria-label="Filter editorials">
            <div className="editorials-rail-block">
              <p className="editorials-rail-heading">Topics</p>
              <div className="editorials-rail-list" role="group" aria-label="Filter by topic">
                <button
                  type="button"
                  className="editorial-rail-item"
                  aria-pressed={activeTag === ""}
                  onClick={() => selectTag("")}
                >
                  <span>All writings</span>
                  <span className="editorial-rail-count">{publishedEditorials.length}</span>
                </button>
                {editorialTags.map(item => {
                  const isOn = activeTag.toLowerCase() === item.tag.toLowerCase();
                  return (
                    <button
                      key={item.tag}
                      type="button"
                      className="editorial-rail-item"
                      aria-pressed={isOn}
                      onClick={() => selectTag(item.tag)}
                    >
                      <span>{item.tag}</span>
                      <span className="editorial-rail-count">{item.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="editorials-rail-block">
              <p className="editorials-rail-heading">Read time</p>
              <div className="editorials-length-pills" role="group" aria-label="Filter by reading time">
                {([
                  ["all", "Any"],
                  ["short", "≤ 5m"],
                  ["deep", "6m+"],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className="editorial-len-btn"
                    aria-pressed={lengthFilter === key}
                    onClick={() => setLengthFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </aside>

          <div className="editorials-main-column">
            {(activeTag || query || lengthFilter !== "all") && (
              <div className="editorials-active-bar">
                <span>
                  Showing <strong>{filtered.length}</strong>{" "}
                  {filtered.length === 1 ? "editorial" : "editorials"}
                  {activeTag ? ` in "${activeTag}"` : ""}
                </span>
                <button
                  type="button"
                  className="editorial-reset-btn"
                  onClick={() => {
                    selectTag("");
                    setQuery("");
                    setLengthFilter("all");
                  }}
                >
                  Clear filters
                </button>
              </div>
            )}

            {filtered.length === 0 ? (
              <div className="editorials-empty-box">
                <p>No editorials match those filters yet.</p>
                <button
                  type="button"
                  className="editorial-tag-btn"
                  onClick={() => {
                    selectTag("");
                    setQuery("");
                    setLengthFilter("all");
                  }}
                >
                  Show all editorials
                </button>
              </div>
            ) : viewMode === "topics" ? (
              <div className="editorials-topic-matrix">
                {groupedByTopic.map(([topicName, items]) => (
                  <section key={topicName} className="editorial-topic-shelf">
                    <header className="editorial-shelf-head">
                      <h2>{topicName}</h2>
                      <span>{items.length}</span>
                    </header>
                    <ul className="editorial-shelf-list">
                      {items.map(post => (
                        <li key={post.slug}>
                          <Link to={`/editorials/${post.slug}`} className="editorial-shelf-link">
                            <span className="editorial-shelf-title">{post.title}</span>
                            <span className="editorial-shelf-meta">{post.readingMinutes}m &rarr;</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            ) : (
              <div className="editorials-compact-grid">
                {filtered.map((post, idx) => (
                  <Link
                    key={post.slug}
                    to={`/editorials/${post.slug}`}
                    className={`editorial-compact-card${idx === 0 && !activeTag && !query && lengthFilter === "all" && filtered.length > 1 ? " is-lead" : ""}`}
                  >
                    <div className="editorial-compact-top">
                      <time dateTime={post.publishedAt}>{formatEditorialDate(post.publishedAt)}</time>
                      <span>&middot;</span>
                      <span>{post.readingMinutes} min read</span>
                    </div>
                    <h2>{post.title}</h2>
                    {post.subtitle && <p className="editorial-compact-sub">{post.subtitle}</p>}
                    <div className="editorial-compact-foot">
                      <div className="editorial-card-tags">
                        {post.tags.map(tag => (
                          <span key={tag} className="editorial-tag-chip">{tag}</span>
                        ))}
                      </div>
                      <span className="editorial-read-cta">Read &rarr;</span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

export default Editorials;
