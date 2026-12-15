// Inline script that applies the saved theme before first paint.
// Shared by __root.tsx (rendered into the page) and server.ts (its SHA-256 goes
// into the Content-Security-Policy). Keep this file free of server-only imports:
// it is bundled for the browser too.
export const THEME_SCRIPT = `(function() {
              try {
                var theme = localStorage.getItem('theme');
                var isDark = theme === 'dark' || (!theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
                if (isDark) document.documentElement.classList.add('dark');
                else document.documentElement.classList.remove('dark');
              } catch (e) {}
            })();`;
