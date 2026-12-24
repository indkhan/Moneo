import { useEffect, useEffectEvent } from "react";

type Events = WindowEventMap & Pick<DocumentEventMap, "visibilitychange">;
type Options = { active?: boolean; capture?: boolean };

export function useWindowEvent<K extends keyof Events>(type: K, handler: (event: Events[K]) => void, { active = true, capture = false }: Options = {}) {
  const handle = useEffectEvent(handler);
  useEffect(() => {
    if (!active) return;
    const listen = (event: Events[K]) => handle(event);
    window.addEventListener(type, listen as EventListener, capture);
    return () => window.removeEventListener(type, listen as EventListener, capture);
  }, [type, active, capture]);
}

export function useAppEvent<Detail = undefined>(type: string, handler: (detail: Detail) => void) {
  const handle = useEffectEvent(handler);
  useEffect(() => {
    const listen = (event: Event) => handle((event as CustomEvent<Detail>).detail);
    window.addEventListener(type, listen);
    return () => window.removeEventListener(type, listen);
  }, [type]);
}
