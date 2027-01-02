/**
 * Zoom for a chart with a long time axis: a slider below it, and Ctrl with the mouse wheel (see
 * Chart.tsx). A finger scrolls the page: a chart that takes it holds a reader on its place.
 */
export function timeZoom() {
  const finger = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
  return [
    { type: "inside", disabled: finger },
    { type: "slider", height: 16, bottom: 6 },
  ];
}
