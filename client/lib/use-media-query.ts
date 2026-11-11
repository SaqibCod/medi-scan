"use client";

import { useEffect, useState } from "react";

/**
 * A CSS media query, as a boolean, for the cases CSS cannot handle alone.
 *
 * Hiding something with CSS still builds it: the landing page mounted both of its helixes
 * and hid one with `lg:hidden`, so a phone paid for 688 absolutely-positioned spans to look
 * at 264 of them. Where the difference is a few hundred DOM nodes rather than a margin, the
 * component has to know the breakpoint, not just the stylesheet.
 *
 * Starts `false` and settles in an effect, so server and client agree on the first render.
 * Only use it for decoration or for things that do not move the layout when they appear.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);

    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);

  return matches;
}

/** The design system's `lg` breakpoint, where the desktop layout starts. */
export const DESKTOP = "(min-width: 1024px)";

/** Where the admin dashboard and the charts switch to their phone layout. */
export const COMPACT = "(max-width: 900px)";
