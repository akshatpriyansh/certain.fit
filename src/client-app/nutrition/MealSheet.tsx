import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Drawer } from "vaul";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { setDiarySheetVisible } from "../app-host";

type Props = {
  nativeSheet?: boolean;
  caption: string;
  children: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
};

export function MealSheet({ nativeSheet, caption, children, actions, onClose }: Props) {
  const [open, setOpen] = useState(true);
  const scroll = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (nativeSheet) return;
    // Hiding the iOS tab bar enlarges the viewport. Keep enough space below the
    // last meal that WebKit cannot clamp the diary's scroll offset during that resize.
    const app = document.querySelector<HTMLElement>(".ca-app-native");
    const height = window.innerHeight;
    if (app && window.scrollY > 0) app.style.minHeight = `calc(100dvh + ${window.scrollY}px)`;
    setDiarySheetVisible(true);
    return () => {
      setDiarySheetVisible(false);
      if (!app?.style.minHeight) return;
      const release = () => {
        window.removeEventListener("resize", release);
        if (!document.querySelector("[data-vaul-drawer][data-state=open]")) app.style.removeProperty("min-height");
      };
      if (window.innerHeight > height) {
        window.addEventListener("resize", release, { once: true });
        // A navigation or rotation can replace the host before another resize arrives.
        window.setTimeout(release, 600);
      } else {
        app.style.removeProperty("min-height");
      }
    };
  }, [nativeSheet]);

  useEffect(() => {
    const area = scroll.current;
    if (!area) return;
    // At a boundary, older WebKit versions can hand the pull to the containing diary.
    let lastY = 0;
    const start = (event: TouchEvent) => { lastY = event.touches[0].clientY; };
    const move = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const y = event.touches[0].clientY;
      const delta = y - lastY;
      lastY = y;
      if (event.cancelable && ((delta > 0 && area.scrollTop <= 0) ||
        (delta < 0 && area.scrollHeight - area.scrollTop <= area.clientHeight + 1))) {
        event.preventDefault();
      }
    };
    area.addEventListener("touchstart", start, { passive: true });
    area.addEventListener("touchmove", move, { passive: false });
    return () => {
      area.removeEventListener("touchstart", start);
      area.removeEventListener("touchmove", move);
    };
  }, []);

  const content = <>
    <div className="nt-sheet-top">
      {!nativeSheet && <Drawer.Handle preventCycle aria-hidden="true" />}
      <span>{caption}</span>
      {!nativeSheet && <Drawer.Close aria-label="Close"><X size={18} aria-hidden="true" /></Drawer.Close>}
    </div>
    <div className="nt-sheet-scroll" ref={scroll} tabIndex={0} role="region" aria-label="Meal details">
      {children}
    </div>
    {actions && <div className="nt-sheet-footer">{actions}</div>}
  </>;

  // Home already owns a native presentation. Never place a second drawer inside it.
  if (nativeSheet) return (
    <Dialog open onOpenChange={visible => { if (!visible) onClose(); }}>
      <DialogContent className="nt-dialog nt-meal-modal">{content}</DialogContent>
    </Dialog>
  );

  return (
    <Drawer.Root open={open} onOpenChange={setOpen} handleOnly shouldScaleBackground={false}
      noBodyStyles repositionInputs={false} onAnimationEnd={visible => { if (!visible) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Overlay className="nt-sheet-shade" />
        <Drawer.Content className="nt-dialog nt-meal-modal" onOpenAutoFocus={event => {
          event.preventDefault();
          scroll.current?.focus({ preventScroll: true });
        }}>
          {content}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
