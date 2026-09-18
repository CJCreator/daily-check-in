import { ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";

export interface VariantDefinition {
  id: string;
  name: string;
  description: string;
}

interface PrototypeSwitcherProps {
  variants: VariantDefinition[];
  currentVariant: string;
  onVariantChange: (variantId: string) => void;
}

export function PrototypeSwitcher({
  variants,
  currentVariant,
  onVariantChange,
}: PrototypeSwitcherProps) {
  const currentIndex = Math.max(
    0,
    variants.findIndex((v) => v.id.toLowerCase() === currentVariant.toLowerCase()),
  );

  const prevVariant = () => {
    const nextIndex = (currentIndex - 1 + variants.length) % variants.length;
    onVariantChange(variants[nextIndex]!.id);
  };

  const nextVariant = () => {
    const nextIndex = (currentIndex + 1) % variants.length;
    onVariantChange(variants[nextIndex]!.id);
  };

  // Keyboard navigation: Left/Right arrows cycle variants unless inside an input field
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      const isEditable =
        activeTag === "input" ||
        activeTag === "textarea" ||
        (document.activeElement as HTMLElement)?.isContentEditable;

      if (isEditable) return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        prevVariant();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        nextVariant();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentIndex, variants]);

  const activeDef = variants[currentIndex] ?? variants[0];

  return (
    <div
      role="region"
      aria-label="UI Prototype Switcher"
      className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-1 pointer-events-auto"
    >
      <div className="flex items-center gap-1.5 rounded-full border border-primary/30 bg-background/95 px-2.5 py-1.5 shadow-2xl backdrop-blur-md ring-1 ring-black/10 dark:ring-white/10">
        <div className="flex items-center gap-1.5 pl-1.5 pr-1 border-r border-border/80 text-[11px] font-semibold text-primary">
          <Sparkles className="size-3 text-amber-500 animate-pulse" />
          <span className="hidden sm:inline">Prototype Mode</span>
        </div>

        <button
          type="button"
          onClick={prevVariant}
          aria-label="Previous variant"
          className="flex size-7 items-center justify-center rounded-full hover:bg-muted text-foreground transition-colors"
          title="Previous variant (Left Arrow)"
        >
          <ChevronLeft className="size-4" />
        </button>

        <div className="flex items-center gap-1 px-1">
          {variants.map((v, i) => {
            const isSelected = i === currentIndex;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => onVariantChange(v.id)}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-all ${
                  isSelected
                    ? "bg-primary text-primary-foreground font-semibold shadow-sm"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span className="tabular-nums uppercase">{v.id}</span>
                <span className="hidden md:inline text-[11px] opacity-90">• {v.name}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={nextVariant}
          aria-label="Next variant"
          className="flex size-7 items-center justify-center rounded-full hover:bg-muted text-foreground transition-colors"
          title="Next variant (Right Arrow)"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>

      {activeDef?.description && (
        <div className="rounded-full bg-background/85 px-3 py-0.5 text-[10px] text-muted-foreground shadow-sm backdrop-blur border border-border/60">
          <span className="font-semibold text-foreground">{activeDef.name}:</span>{" "}
          {activeDef.description}
        </div>
      )}
    </div>
  );
}
