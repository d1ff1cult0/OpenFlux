/**
 * The formulas next to each other in a displayed one (\qquad, \quad), each in its
 * steps: every "=" after the first begins one. When the screen is narrow, each can
 * be on a line of its own. Nothing is cut inside braces, \left…\right or an environment.
 */
export function mathPieces(tex: string): string[][] {
  const formulas: string[][] = [[]];
  let piece = "";
  let depth = 0;
  let equals = 0;
  const cut = () => {
    if (piece.trim()) formulas.at(-1)!.push(piece.trim());
    piece = "";
  };
  for (const [token] of tex.matchAll(/\\[a-zA-Z]+|\\.|[\s\S]/g)) {
    if (token === "{" || token === "\\left" || token === "\\begin") depth++;
    if (token === "}" || token === "\\right" || token === "\\end") depth--;
    if (depth === 0 && (token === "\\qquad" || token === "\\quad")) {
      cut();
      formulas.push([]);
      equals = 0;
      continue;
    }
    if (depth === 0 && token === "=" && ++equals > 1) {
      cut();
      piece = "{}"; // so that "=" keeps its space on both sides
    }
    piece += token;
  }
  cut();
  return formulas.filter((f) => f.length);
}
