import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";

interface Viewport {
  x: number;
  y: number;
  scale: number;
}
const normal = { x: 16, y: 16, scale: 1 };
const clamp = (scale: number) => Math.max(0.35, Math.min(1.7, scale));

function restore(key: string): Viewport | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (saved && [saved.x, saved.y, saved.scale].every(Number.isFinite)) {
      return { x: saved.x, y: saved.y, scale: clamp(saved.scale) };
    }
  } catch {
    // The board still works when browser storage is unavailable.
  }
}

export function Canvas({
  children,
  storageKey,
  width,
}: {
  children: ReactNode;
  storageKey: string;
  width: number;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: Viewport } | null>(null);
  const [view, setView] = useState(() => restore(storageKey) ?? normal);
  const current = useRef(view);

  const update = useCallback(
    (value: Viewport, save = true) => {
      current.current = value;
      setView(value);
      if (save) {
        try {
          localStorage.setItem(storageKey, JSON.stringify(value));
        } catch {}
      }
    },
    [storageKey],
  );

  const fit = useCallback(() => {
    const available = surface.current?.clientWidth ?? width;
    update({ ...normal, scale: clamp((available - 32) / width) });
  }, [update, width]);

  useLayoutEffect(() => {
    if (!restore(storageKey)) fit();
  }, [fit, storageKey]);

  const start = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest("article,button,a")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      start: current.current,
    };
  }, []);

  const move = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const active = drag.current;
      if (active?.id !== event.pointerId) return;
      update(
        {
          ...active.start,
          x: active.start.x + event.clientX - active.x,
          y: active.start.y + event.clientY - active.y,
        },
        false,
      );
    },
    [update],
  );

  const end = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (drag.current?.id !== event.pointerId) return;
      drag.current = null;
      update(current.current);
    },
    [update],
  );

  const zoomIn = useCallback(
    () => update({ ...view, scale: clamp(view.scale * 1.15) }),
    [update, view],
  );
  const zoomOut = useCallback(
    () => update({ ...view, scale: clamp(view.scale / 1.15) }),
    [update, view],
  );
  const canvasStyle = useMemo(
    () => ({ width, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }),
    [view, width],
  );

  const moveByKey = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) return;
      const direction = {
        ArrowLeft: [60, 0],
        ArrowRight: [-60, 0],
        ArrowUp: [0, 60],
        ArrowDown: [0, -60],
      }[event.key];
      if (!direction) return;
      event.preventDefault();
      update({ ...view, x: view.x + direction[0], y: view.y + direction[1] });
    },
    [update, view],
  );

  return (
    <section className="wp-board-body" aria-label="Parcours et aperçus">
      <div className="wp-board-tools">
        <button type="button" aria-label="Réduire le zoom" onClick={zoomOut}>
          −
        </button>
        <span>{Math.round(view.scale * 100)} %</span>
        <button type="button" aria-label="Agrandir le zoom" onClick={zoomIn}>
          +
        </button>
        <button type="button" onClick={fit}>
          Vue d’ensemble
        </button>
      </div>
      <div
        className="wp-board-surface"
        ref={surface}
        tabIndex={0}
        aria-label="Déplacer le tableau"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyDown={moveByKey}
      >
        <div className="wp-board-canvas" style={canvasStyle}>
          {children}
        </div>
      </div>
    </section>
  );
}
