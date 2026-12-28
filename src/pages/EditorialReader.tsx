import { ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, ChevronDown, List, Share, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import type { EditorialItem } from "@/lib/editorials";
import guitar from "@/assets/keepsake-guitar.webp";
import "./EditorialReader.css";

type Gallery = { images: HTMLImageElement[]; index: number };
type ReaderPanel = "contents" | "share" | Gallery;

interface ReaderProps {
  post: EditorialItem;
  articleRef: RefObject<HTMLDivElement>;
  children: ReactNode;
  share: ReactNode;
}

// The CMS owns captions and order. Key the art direction to image URLs, not positions.
const media = "/editorials-media/rethinking-weight-loss/";
const guitarPhoto = media + "whatsapp-image-2026-12-26-at-09-41-41-5e22b9.jpg";
const photoSizes: Record<string, [number, number]> = {
  [media + "e179ebae-70d6-4d0b-b37e-1042d7f7bac0-fe3b41.jpg"]: [739, 921],
  [media + "dad-face-blurred-288c02.jpg"]: [960, 1280],
  [media + "whatsapp-image-2026-12-26-at-09-39-59-dbca1e.jpg"]: [1039, 1280],
  [media + "akshat-bartender-face-preserved-9916eb.png"]: [1086, 1448],
  [guitarPhoto]: [720, 1280],
};

function prepareStory(post: EditorialItem) {
  const photos: string[] = [];
  let html = post.html.replace(/<figure class="ed-figure">(<img src="([^"]+)"[^>]*>)/g, (_, img: string, src: string) => {
    const index = photos.push(src) - 1;
    const dimensions = photoSizes[src];
    let image = index === 0 ? img.replace('loading="lazy"', 'loading="eager"') : img;
    if (dimensions) image = image.replace("<img ", `<img width="${dimensions[0]}" height="${dimensions[1]}" `);
    const ratio = dimensions ? ` style="--photo-ratio:${dimensions[0] / dimensions[1]}"` : "";
    return `<figure class="ed-figure"${ratio}><div class="reader-print">${image}<button type="button" data-reader-photo="${index}" aria-label="Enlarge photograph ${index + 1}" aria-haspopup="dialog"></button></div>`;
  });
  if (post.slug === "rethinking-weight-loss") {
    html = html
      .replace('<p>For years, I was concerned', '<p class="reader-quote">For years, I was concerned')
      .replace(/<p>(Explore our unique approach[^<]* →)<\/p>/, '<p class="reader-approach"><a href="/our-process">$1</a></p>')
      .replace('<p>References: https://www.precisionnutrition.com/deep-health</p>',
        '<p class="reader-reference"><a href="https://www.precisionnutrition.com/deep-health" target="_blank" rel="noopener noreferrer">Reference: Precision Nutrition, Deep Health ↗</a></p>');
  }
  return { html, photos };
}

function Keepsake({ photos, onOpen }: { photos: string[]; onOpen: () => void }) {
  if (!photos.length) return null;
  return (
    <button type="button" className="reader-keepsake" aria-haspopup="dialog" onClick={onOpen}>
      <span aria-hidden="true">
        {photos.includes(guitarPhoto) ? <img src={guitar} width="44" height="46" alt="" /> : <i />}
      </span>
      <span>{photos.length} {photos.length === 1 ? "photo" : "photos"} in this story</span>
      <ArrowUpRight size={18} aria-hidden="true" />
    </button>
  );
}

function Photograph({ images, index, step, locate }: Gallery & {
  step: (direction: number) => void;
  locate: () => void;
}) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const image = images[index];
  const caption = image.closest("figure")?.querySelector("figcaption")?.textContent || image.alt;
  return (
    <div className="reader-gallery">
      <img
        className="reader-photograph"
        src={image.src}
        alt={image.alt}
        draggable={false}
        onTouchStart={event => {
          const { clientX, clientY } = event.touches[0];
          start.current = event.touches.length === 1 ? { x: clientX, y: clientY } : null;
        }}
        onTouchEnd={event => {
          if (!start.current) return;
          const delta = event.changedTouches[0].clientX - start.current.x;
          const vertical = event.changedTouches[0].clientY - start.current.y;
          start.current = null;
          if (Math.abs(delta) > 52 && Math.abs(delta) > Math.abs(vertical)) {
            step(delta > 0 ? -1 : 1);
          }
        }}
      />
      <div className="reader-gallery-nav">
        {images.length > 1 && <button type="button" aria-label="Previous photo" onClick={() => step(-1)}><ArrowLeft size={20} /></button>}
        <span aria-live="polite">{caption}</span>
        {images.length > 1 && <button type="button" aria-label="Next photo" onClick={() => step(1)}><ArrowRight size={20} /></button>}
      </div>
      <button type="button" className="reader-locate" onClick={locate}>
        See in story <ChevronDown size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export default function EditorialReader({ post, articleRef, children, share }: ReaderProps) {
  const { html, photos } = useMemo(() => prepareStory(post), [post]);
  const dialog = useRef<HTMLDialogElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const [panel, setPanel] = useState<ReaderPanel | null>(null);
  const [active, setActive] = useState(0);
  const [size, setSize] = useState("Standard");

  useEffect(() => {
    const article = articleRef.current;
    const headings = post.toc.map(item => document.getElementById(item.id));
    const meter = progress.current;
    const update = () => {
      const top = meter.getBoundingClientRect().bottom;
      const height = article.getBoundingClientRect().bottom + window.scrollY - window.innerHeight;
      meter.style.transform = `scaleX(${Math.min(1, Math.max(0, window.scrollY / Math.max(1, height)))})`;
      let current = 0;
      headings.forEach((heading, i) => {
        if (heading && heading.getBoundingClientRect().top <= top + 40) current = i;
      });
      setActive(current);
    };
    const observer = new ResizeObserver(update);
    observer.observe(article);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [articleRef, post]);

  useEffect(() => {
    if (panel !== null && !dialog.current.open) dialog.current.showModal();
  }, [panel]);

  const close = () => dialog.current.close();
  const gallery = typeof panel === "object" ? panel : null;
  const openPhoto = (index: number) => {
    const images = Array.from(articleRef.current.querySelectorAll<HTMLImageElement>(".reader-print img"));
    setPanel({ images, index });
  };
  const step = (direction: number) => {
    if (!gallery) return;
    const { index, images } = gallery;
    setPanel({ images, index: (index + images.length + direction) % images.length });
  };
  const locate = () => {
    if (!gallery) return;
    const figure = gallery.images[gallery.index].closest("figure");
    close();
    const previous = figure.previousElementSibling;
    const room = window.innerHeight - progress.current.getBoundingClientRect().bottom;
    const fits = previous?.matches("p") && figure.getBoundingClientRect().bottom - previous.getBoundingClientRect().top + 36 <= room;
    (fits ? previous : figure).scrollIntoView({ block: "start", behavior: "instant" });
    figure.querySelector("button").focus({ preventScroll: true });
  };
  const resizeText = (value: string) => {
    const article = articleRef.current;
    const headerBottom = progress.current.getBoundingClientRect().bottom;
    const anchor = Array.from(article.querySelectorAll(".editorial-prose > *"))
      .find(node => node.getBoundingClientRect().bottom > headerBottom);
    const top = anchor?.getBoundingClientRect().top;
    article.dataset.textSize = value;
    setSize(value);
    if (anchor) window.scrollBy({ top: anchor.getBoundingClientRect().top - top, behavior: "instant" });
  };
  return (
    <div className="editorial-reading-sheet" ref={articleRef}>
      <nav className="reader-bar" aria-label="Editorial reader">
        <Link to="/editorials"><ArrowLeft size={18} aria-hidden="true" /> Editorials</Link>
        <Link className="reader-brand" to="/" aria-label="Certain Health, home">
          Certain<small>Health</small>
        </Link>
        <div>
          <button type="button" onClick={() => setPanel("contents")} aria-haspopup="dialog" aria-label="Contents and text size">
            <List size={20} aria-hidden="true" /><span>Contents</span>
          </button>
          <button type="button" onClick={() => setPanel("share")} aria-haspopup="dialog" aria-label="Share editorial">
            <Share size={20} aria-hidden="true" /><span>Share</span>
          </button>
        </div>
        <span ref={progress} aria-hidden="true" />
      </nav>
      <div className="reader-opening">
        <header className="editorial-article-header">{children}</header>
        <Keepsake photos={photos} onOpen={() => openPhoto(0)} />
      </div>
      <div
        className="editorial-prose"
        dangerouslySetInnerHTML={{ __html: html }}
        onClick={event => {
          if (event.target instanceof HTMLButtonElement && event.target.hasAttribute("data-reader-photo")) {
            openPhoto(Number(event.target.dataset.readerPhoto));
          }
        }}
      />
      <dialog
        className={gallery ? "reader-modal reader-viewer" : "reader-modal"}
        aria-labelledby="reader-dialog-title"
        ref={dialog}
        onClose={() => setPanel(null)}
        onKeyDown={event => {
          if (!gallery) return;
          if (event.key === "ArrowLeft") step(-1);
          if (event.key === "ArrowRight") step(1);
        }}
        onClick={event => { if (event.target === event.currentTarget) close(); }}
      >
        <header>
          <h2 id="reader-dialog-title" aria-live="polite">
            {gallery ? `Photograph ${gallery.index + 1} of ${photos.length}` : panel === "share" ? "Share this story" : "In this story"}
          </h2>
          <button type="button" onClick={close} aria-label="Close"><X size={24} /></button>
        </header>
        {gallery && <Photograph {...gallery} step={step} locate={locate} />}
        {!gallery && panel !== "share" && (
          <>
            <div className="reader-sizes">
              <span>Text size</span>
              {["Small", "Standard", "Large"].map(value => (
                <button type="button" key={value} aria-label={`${value} text`} aria-pressed={value === size}
                  onClick={() => resizeText(value)}>A</button>
              ))}
            </div>
            <nav className="reader-sections" aria-label="Chapters">
              {post.toc.map(({ id, text }, i) => (
                <a key={id} href={`#${id}`} aria-current={active === i ? "location" : undefined} onClick={close}>
                  <span>{String(i + 1).padStart(2, "0")}</span>{text}<ArrowRight size={20} aria-hidden="true" />
                </a>
              ))}
            </nav>
          </>
        )}
        {panel === "share" && share}
      </dialog>
      <div className="reader-actions">
        <button type="button" aria-haspopup="dialog" onClick={() => setPanel("share")}><Share size={17} aria-hidden="true" /> Share this story</button>
        <button type="button" onClick={() => window.scrollTo({ top: 0 })}>Back to top <ArrowUp size={17} aria-hidden="true" /></button>
      </div>
    </div>
  );
}
