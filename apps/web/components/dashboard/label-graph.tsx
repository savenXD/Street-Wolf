"use client";

import { type LabelNode, layout, pathTo } from "@street-wolf/core/labels";
import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

const NODE_H = 28;
const GAP_X = 26;
const PITCH = 34;
const PAD = 16;
const HEAD = 44;

const py = (y: number) => PAD + y * PITCH;

export function LabelGraph({
  tree,
  selected,
  anchor,
  onPick,
  onClear,
}: {
  tree: LabelNode;
  selected?: string;
  anchor: DOMRect;
  onPick: (id: string) => void;
  onClear: () => void;
}) {
  const { nodes, leaves, maxDepth } = layout(tree);
  // Each column is only as wide as its longest label (dot + padding + ~6.4px per character at text-xs).
  const colW = Array.from({ length: maxDepth + 1 }, (_, d) =>
    Math.max(76, Math.ceil(Math.max(...nodes.filter((n) => n.depth === d).map((n) => n.name.length)) * 6.4) + 38),
  );
  const px = (d: number) => PAD + colW.slice(0, d).reduce((a, w) => a + w + GAP_X, 0);
  const W = PAD * 2 + colW.reduce((a, w) => a + w, 0) + maxDepth * GAP_X;
  const H = PAD * 2 + (leaves - 1) * PITCH + NODE_H;
  const active = new Set(selected ? pathTo(tree, selected) : []);
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));

  // Clamp the anchored popover to the viewport, with scroll for large graphs.
  const position = {
    "--graph-width": `min(${W + 2}px, calc(100% - 1rem))`,
    "--graph-height": `min(${H + HEAD + 2}px, calc(100dvh - 1rem))`,
    "--graph-left": `clamp(0.5rem, ${anchor.left}px, calc(100% - var(--graph-width) - 0.5rem))`,
    "--graph-top": `clamp(0.5rem, ${anchor.bottom + 6}px, calc(100dvh - var(--graph-height) - 0.5rem))`,
  } as CSSProperties;

  return (
    <div
      role="dialog"
      aria-label="Label this lead"
      className="fixed inset-x-2 bottom-2 z-50 flex max-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-2xl border border-neutral-300 bg-neutral-50 shadow-2xl md:right-auto md:bottom-auto md:left-[var(--graph-left)] md:top-[var(--graph-top)] md:h-[var(--graph-height)] md:w-[var(--graph-width)]"
      style={position}
    >
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-neutral-200 bg-white px-3">
        <p className="text-xs">
          <span className="font-semibold">Call outcome</span>
          <span className="ml-2 text-neutral-500">Choose a label</span>
        </p>
        {selected && <button onClick={onClear} className="min-h-9 px-2 text-xs text-neutral-500 hover:text-neutral-950">Clear</button>}
      </div>

      <div className="min-h-0 overflow-auto overscroll-contain">
        <div
          className="relative flex flex-col gap-1 p-2 md:block md:h-[var(--graph-body-height)] md:w-[var(--graph-body-width)] md:p-0 md:[background-image:radial-gradient(#d4d4d4_1px,transparent_1px)] md:[background-size:14px_14px]"
          style={{ "--graph-body-width": `${W}px`, "--graph-body-height": `${H}px` } as CSSProperties}
        >
          <svg className="pointer-events-none absolute inset-0 hidden md:block" width={W} height={H} aria-hidden>
            {nodes
              .filter((n) => n.parent)
              .map((n) => {
                const p = byId[n.parent!];
                const x1 = px(p.depth) + colW[p.depth];
                const y1 = py(p.y) + NODE_H / 2;
                const x2 = px(n.depth);
                const y2 = py(n.y) + NODE_H / 2;
                const mx = (x1 + x2) / 2;
                const on = active.has(n.id);
                return (
                  <path
                    key={n.id}
                    d={`M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={on ? n.color : "#d4d4d4"}
                    strokeWidth={on ? 2.5 : 1.5}
                    strokeLinecap="round"
                  />
                );
              })}
          </svg>

          {nodes.map((n) => {
            const isSel = n.id === selected;
            return (
              <button
                key={n.id}
                onClick={() => onPick(n.id)}
                title={n.name}
                aria-pressed={isSel}
                className={cn(
                  "ms-[var(--label-indent)] flex min-h-11 items-center gap-1.5 rounded-lg border px-2.5 text-left text-sm font-medium shadow-sm transition-all hover:shadow-md md:absolute md:left-[var(--node-left)] md:top-[var(--node-top)] md:ms-0 md:h-7 md:min-h-0 md:w-[var(--node-width)] md:text-xs md:hover:-translate-y-px",
                  isSel ? "text-white" : "bg-white text-neutral-900",
                )}
                style={{
                  "--label-indent": `min(${n.depth * 14}px, 25%)`,
                  "--node-left": `${px(n.depth)}px`,
                  "--node-top": `${py(n.y)}px`,
                  "--node-width": `${colW[n.depth]}px`,
                  background: isSel ? n.color : undefined,
                  borderColor: active.has(n.id) ? n.color : "#e5e5e5",
                } as CSSProperties}
              >
                {!isSel && <span className="size-1.5 shrink-0 rounded-full" style={{ background: n.color }} />}
                <span className="min-w-0 wrap-anywhere md:truncate">{n.name}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
