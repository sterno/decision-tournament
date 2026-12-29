"use client";
import { useEffect, useRef } from "react";

const MAX_DOTS = 3000;

/** A stable shuffled order, so survivors are scattered through the field and don't jump between previews. */
function order(n: number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  let seed = 7;
  for (let i = n - 1; i > 0; i--) {
    seed = (seed * 48271) % 2147483647;
    const j = seed % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** The field, one dot per candidate. `keep` previews how many a filter would leave. */
export function Field({ count, keep }: { count: number; keep: number | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const per = Math.max(1, Math.ceil(count / MAX_DOTS));
  const dots = Math.ceil(count / per);

  useEffect(() => {
    const canvas = ref.current!;
    const draw = () => {
      const { width: w, height: h } = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      canvas.width = w * ratio;
      canvas.height = h * ratio;
      const ctx = canvas.getContext("2d")!;
      ctx.scale(ratio, ratio);
      if (!dots || !w || !h) return;
      const cols = Math.max(1, Math.ceil(Math.sqrt((dots * w) / h)));
      const cell = Math.min(w / cols, h / Math.ceil(dots / cols));
      const r = Math.min(9, cell * 0.34);
      const kept = keep === null ? null : new Set(order(dots).slice(0, Math.max(keep ? 1 : 0, Math.round(keep / per))));
      for (let i = 0; i < dots; i++) {
        ctx.beginPath();
        ctx.arc(((i % cols) + 0.5) * (w / cols), (Math.floor(i / cols) + 0.5) * cell, r, 0, Math.PI * 2);
        ctx.fillStyle = kept === null ? "#ffffff" : kept.has(i) ? "#ffd84d" : "rgba(255,255,255,0.2)";
        ctx.fill();
      }
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(canvas);
    return () => watch.disconnect();
  }, [dots, per, keep]);

  return (
    <figure className="dots">
      <canvas ref={ref} role="img" aria-label={`About ${count.toLocaleString("en-US")} candidates${keep === null ? "" : `, ${keep.toLocaleString("en-US")} of them left by this filter`}`} />
      <figcaption>{per === 1 ? "Each dot is one candidate." : `Each dot is about ${per} candidates.`}</figcaption>
    </figure>
  );
}
