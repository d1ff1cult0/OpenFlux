import katex from "katex";

/**
 * LaTeX maths rendered to HTML on the server with KaTeX (no client script).
 * Invalid input renders as the raw source in the error colour instead of
 * throwing; the content tests (learn/*.test.ts) assert that every formula in
 * the shipped courses parses.
 */
export function renderMath(tex: string, display: boolean): string {
  return katex.renderToString(tex, { displayMode: display, throwOnError: false, errorColor: "#b3261e", output: "htmlAndMathml", strict: "ignore" });
}

export function TeX({ math, display = false }: { math: string; display?: boolean }) {
  const html = renderMath(math, display);
  return display ? <div className="math-display" dangerouslySetInnerHTML={{ __html: html }} /> : <span dangerouslySetInnerHTML={{ __html: html }} />;
}
