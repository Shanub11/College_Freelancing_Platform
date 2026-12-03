/**
 * Motion preferences for scripted scrolling.
 *
 * CSS handles animations and transitions through the
 * `prefers-reduced-motion: reduce` block in `src/index.css`. Scroll calls made
 * from JavaScript have to consult the preference themselves, otherwise
 * `behavior: "smooth"` still animates the viewport for users who asked for
 * less motion.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** `"smooth"` by default, `"auto"` when the user asked for reduced motion. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth";
}
