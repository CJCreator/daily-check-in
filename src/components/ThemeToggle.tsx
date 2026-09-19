import { Moon, Sun, Monitor } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

export type Theme = "light" | "dark" | "system";

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    const saved = (localStorage.getItem("theme") as Theme) || "system";
    setTheme(saved);
    applyTheme(saved);
  }, []);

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
      size="sm"
      className="h-11 w-11 min-h-[44px] min-w-[44px] px-0 text-muted-foreground hover:text-foreground flex items-center justify-center"
      onClick={cycleTheme}
      title={`Theme: ${theme} (Click to change)`}
      aria-label="Toggle color theme"
    >
      {theme === "dark" && <Moon className="size-4" />}
      {theme === "light" && <Sun className="size-4" />}
      {theme === "system" && <Monitor className="size-4" />}
    </Button>
  );
}
