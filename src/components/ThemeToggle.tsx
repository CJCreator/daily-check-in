import { Moon, Sun, Monitor } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export type Theme = "light" | "dark" | "system";

function getInitialTheme(): Theme {
  if (typeof document === "undefined") return "system";
  try {
    const saved = localStorage.getItem("theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    return document.documentElement.classList.contains("dark")
      ? "dark"
      : "system";
  }
  return "system";
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  function applyTheme(next: Theme) {
    if (next === "system") {
      localStorage.removeItem("theme");
      const isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      document.documentElement.classList.toggle("dark", isDark);
    } else {
      localStorage.setItem("theme", next);
      document.documentElement.classList.toggle("dark", next === "dark");
    }
  }

  function cycleTheme() {
    const sequence: Theme[] = ["system", "light", "dark"];
    const nextIndex = (sequence.indexOf(theme) + 1) % sequence.length;
    const nextTheme = sequence[nextIndex] ?? "system";
    setTheme(nextTheme);
    applyTheme(nextTheme);
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      className="text-muted-foreground hover:text-foreground"
      onClick={cycleTheme}
      title={`Theme: ${theme} (select to change)`}
      aria-label="Toggle color theme"
    >
      {theme === "dark" && <Moon className="size-4" />}
      {theme === "light" && <Sun className="size-4" />}
      {theme === "system" && <Monitor className="size-4" />}
    </Button>
  );
}
