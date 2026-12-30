/**
 * Handwriting: a ruled page written on with a pen, a stylus, a finger or the mouse, and the same page shown as it was
 * written. The strokes are kept as they are.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { INK_STROKE_NUMBERS, type InkPage } from "@hetal/core";
import { cn } from "@hetal/ui";

/** The space between two ruled lines, and how near the eraser has to come to a stroke. */
const RULE = 48;
const REACH = 14;

/** Curves through the middles of the points, so quick writing does not come out angular. */
function path(s: number[]): string {
  const n = Math.floor(s.length / 2);
  let d = `M${s[0]} ${s[1]}`;
  if (n === 1) return `${d}h0.1`;
  for (let i = 1; i < n - 1; i++) d += `Q${s[2 * i]} ${s[2 * i + 1]} ${(s[2 * i]! + s[2 * i + 2]!) / 2} ${(s[2 * i + 1]! + s[2 * i + 3]!) / 2}`;
  return `${d}L${s[2 * n - 2]} ${s[2 * n - 1]}`;
}

function touches(s: number[], x: number, y: number): boolean {
  for (let i = 0; i + 1 < s.length; i += 2) {
    const ax = s[i]!;
    const ay = s[i + 1]!;
    const dx = (s[i + 2] ?? ax) - ax;
    const dy = (s[i + 3] ?? ay) - ay;
    const t = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
    if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= REACH) return true;
  }
  return false;
}

const Rules = ({ w, h }: { w: number; h: number }) => (
  <path d={Array.from({ length: Math.floor(h / RULE) }, (_, i) => `M0 ${(i + 1) * RULE}H${w}`).join("")} className="stroke-slate-200" strokeWidth={1} fill="none" />
);

const Strokes = memo(function Strokes({ strokes }: { strokes: number[][] }) {
  return strokes.map((s, i) => <path key={i} d={path(s)} />);
});

const pen = { fill: "none", stroke: "currentColor", strokeWidth: 2.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** A written page to read, cut off a line below the last of the writing. */
export function InkSheet({ page, className }: { page: InkPage; className?: string }) {
  const lowest = page.strokes.reduce((max, s) => s.reduce((m, v, i) => (i % 2 && v > m ? v : m), max), 0);
  const height = Math.min(page.h, Math.max(RULE * 3, lowest + RULE));
  return (
    <svg viewBox={`0 0 ${page.w} ${height}`} preserveAspectRatio="xMinYMin meet" role="img" aria-label="Written order" className={cn("block w-full rounded-control border border-border bg-white text-ink", className)}>
      <Rules w={page.w} h={height} />
      <g {...pen}>
        <Strokes strokes={page.strokes} />
      </g>
    </svg>
  );
}

interface Mark {
  id: number;
  type: string;
  erase: boolean;
  points: number[];
  strokes: number[][];
}

export function InkPad({ page, eraser, onChange }: { page: InkPage; eraser: boolean; onChange: (page: InkPage) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [measured, setMeasured] = useState({ w: 800, h: 500 });
  const mark = useRef<Mark | null>(null);
  /** Once a pen has written, a touch is the hand resting on the screen. */
  const penUsed = useRef(false);
  const [drawing, setDrawing] = useState<number[] | null>(null);
  const [rubbed, setRubbed] = useState<number[][] | null>(null);
  // A blank page takes the size of the pad; a written one keeps its own and is scaled to fit.
  const size = page.strokes.length ? page : measured;

  useLayoutEffect(() => {
    const element = box.current!;
    const measure = () => element.clientWidth && setMeasured({ w: element.clientWidth, h: element.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  // Some tablets take quick pen strokes for a scroll or for handwriting into a text box, and drop them.
  useEffect(() => {
    const element = svg.current!;
    const stop = (e: Event) => e.preventDefault();
    element.addEventListener("touchmove", stop, { passive: false });
    return () => element.removeEventListener("touchmove", stop);
  }, []);

  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const m = svg.current!.getScreenCTM()!.inverse();
    return [Math.round(e.clientX * m.a + e.clientY * m.c + m.e), Math.round(e.clientX * m.b + e.clientY * m.d + m.f)];
  };
  const keep = (strokes: number[][]) => onChange({ w: size.w, h: size.h, strokes });
  const rub = (current: Mark, x: number, y: number) => {
    const left = current.strokes.filter((s) => !touches(s, x, y));
    if (left.length !== current.strokes.length) setRubbed((current.strokes = left));
  };

  const down = (e: ReactPointerEvent) => {
    // The eraser end of a stylus reports itself as button 32.
    const flipped = Boolean(e.buttons & 32);
    if (e.button !== 0 && !flipped) return;
    if (e.pointerType === "pen") penUsed.current = true;
    else if (e.pointerType === "touch" && penUsed.current) return;
    // One mark at a time, though a pen takes over from a hand that landed first.
    if (mark.current && !(e.pointerType === "pen" && mark.current.type === "touch")) return;
    e.preventDefault();
    svg.current!.setPointerCapture(e.pointerId);
    const [x, y] = at(e);
    const current: Mark = { id: e.pointerId, type: e.pointerType, erase: eraser || flipped, points: [x, y], strokes: page.strokes };
    mark.current = current;
    if (current.erase) rub(current, x, y);
    else setDrawing([x, y]);
  };

  const move = (e: ReactPointerEvent) => {
    const current = mark.current;
    if (!current || e.pointerId !== current.id) return;
    const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const event of coalesced.length ? coalesced : [e.nativeEvent]) {
      const [x, y] = at(event);
      if (current.erase) rub(current, x, y);
      else if (Math.hypot(x - current.points.at(-2)!, y - current.points.at(-1)!) >= 2) {
        current.points.push(x, y);
        if (current.points.length >= INK_STROKE_NUMBERS) {
          current.strokes = [...current.strokes, current.points];
          current.points = [x, y];
          keep(current.strokes);
        }
      }
    }
    if (!current.erase) setDrawing([...current.points]);
  };

  const up = (e: ReactPointerEvent) => {
    const current = mark.current;
    if (!current || e.pointerId !== current.id) return;
    mark.current = null;
    if (!current.erase) keep([...current.strokes, current.points]);
    else if (current.strokes !== page.strokes) keep(current.strokes);
    setDrawing(null);
    setRubbed(null);
  };

  return (
    <div ref={box} className="size-full">
      <svg
        ref={svg}
        viewBox={`0 0 ${size.w} ${size.h}`}
        preserveAspectRatio="xMinYMin meet"
        role="application"
        aria-label="Writing page"
        className={cn("block size-full touch-none text-ink select-none [-webkit-touch-callout:none]", eraser ? "cursor-cell" : "cursor-crosshair")}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Rules w={size.w} h={size.h} />
        <g {...pen}>
          <Strokes strokes={rubbed ?? page.strokes} />
          {drawing ? <path d={path(drawing)} /> : null}
        </g>
      </svg>
    </div>
  );
}
