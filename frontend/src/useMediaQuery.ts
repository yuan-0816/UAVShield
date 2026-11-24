import { useEffect, useState } from "react";

/** Subscribes to a CSS media query so layout branches follow the real viewport.

  The workbench picks its panel mode from the available width (never from the
  device name), so this hook only reports what the stylesheet would also use. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);

  useEffect(() => {
    const mediaQuery = window.matchMedia(query);
    const update = (event: MediaQueryListEvent) => setMatches(event.matches);
    mediaQuery.addEventListener("change", update);
    return () => mediaQuery.removeEventListener("change", update);
  }, [query]);

  return matches;
}
