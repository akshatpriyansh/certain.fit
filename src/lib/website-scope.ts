export function createWebsiteScope(root: HTMLElement) {
  const controller = new AbortController();

  function $<T extends HTMLElement = HTMLElement>(
    selector: string,
    parent: ParentNode = root,
  ) {
    return parent.querySelector<T>(selector);
  }

  function $$<T extends HTMLElement = HTMLElement>(
    selector: string,
    parent: ParentNode = root,
  ) {
    return Array.from(parent.querySelectorAll<T>(selector));
  }

  function listen<K extends keyof GlobalEventHandlersEventMap>(
    target: EventTarget,
    type: K,
    handler: (event: GlobalEventHandlersEventMap[K]) => void,
    options: AddEventListenerOptions = {},
  ) {
    target.addEventListener(type, handler as EventListener, {
      ...options,
      signal: controller.signal,
    });
  }

  function bringIntoView(element: Element) {
    const top = element.getBoundingClientRect().top;
    const headerBottom = $("#site-header")?.getBoundingClientRect().bottom ?? 0;
    if (top < headerBottom || top > window.innerHeight * 0.6) {
      element.scrollIntoView({ block: "start" });
    }
  }

  return {
    $,
    $$,
    listen,
    bringIntoView,
    cleanup() {
      controller.abort();
    },
  };
}
