import katex from "katex";
import { mathPieces } from "./mathPieces";

/**
 * LaTeX maths rendered to HTML on the server with KaTeX (no client script).
 * Invalid input renders as the raw source in the error colour instead of
 * throwing; the content tests (learn/*.test.ts) assert that every formula in
 * the shipped courses parses.
 */
export function renderMath(tex: string, display: boolean): string {
  return katex.renderToString(tex, { displayMode: display, throwOnError: false, errorColor: "#b3261e", output: "htmlAndMathml", strict: "ignore" });
}

export function TeX({ math, display = false, id }: { math: string; display?: boolean; id?: string }) {
  if (!display) return <span dangerouslySetInnerHTML={{ __html: renderMath(math, false) }} />;
  const formulas = mathPieces(math);
  if (formulas.flat().length < 2) return <div className="math-display" id={id} dangerouslySetInnerHTML={{ __html: renderMath(math, true) }} />;
  // On one line where there is room, and otherwise one below the other.
  return (
    <div className="math-pieces" id={id}>
      {formulas.map((steps, i) => (
        <div key={i}>
          {steps.map((step, k) => (
            <div key={k} className="math-display" dangerouslySetInnerHTML={{ __html: renderMath(step, true) }} />
          ))}
        </div>
      ))}
    </div>
  );
}
