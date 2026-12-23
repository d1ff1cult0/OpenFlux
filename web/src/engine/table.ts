/** Tables that people type or paste: from a book, a spreadsheet or MATLAB. What can be read in two ways is refused. */

const DECIMALS = "use a point for decimals, as in 0.02, and either spaces or commas between the numbers";

/** Minus signs as books and web pages print them. */
const plain = (text: string) => text.replace(/[\u2212\u2013]/g, "-");

/** A number with a point or a decimal comma; NaN for anything else, and for 1,234, which may be a thousand or not. */
export function toNumber(text: string): number {
  const t = plain(text).trim();
  if (!t || /^[+-]?[1-9]\d{0,2},\d{3}$/.test(t)) return NaN;
  return Number(/^[+-]?\d*,\d+(e[+-]?\d+)?$/i.test(t) ? t.replace(",", ".") : t);
}

export interface Row {
  /** Such as "Row 2", for messages. */
  at: string;
  cells: string[];
}

function split(row: string, at: string): string[] {
  const complete = (cells: string[]) => {
    const empty = cells.findIndex((c) => !c);
    if (empty >= 0) throw new Error(`${at}: column ${empty + 1} is empty. Write 0 if there is nothing.`);
    return cells;
  };
  // A comma cannot separate columns here, so it is a decimal one.
  const point = (cells: string[]) =>
    cells.map((c) => {
      if (!/^[+-]?\d*,\d+(e[+-]?\d+)?$/i.test(c)) return c;
      const x = toNumber(c);
      if (Number.isNaN(x)) throw new Error(`${at}: write ${c} without a comma, or with a point for decimals.`);
      return String(x);
    });
  if (row.includes(";")) return point(complete(row.split(";").map((c) => c.trim())));
  if (row.includes("\t")) {
    const cells = complete(row.split("\t").map((c) => c.trim()));
    if (!cells.some((c) => /\s/.test(c))) return point(cells);
  }
  if (!row.includes(",")) return row.split(/\s+/);
  const cells = complete(row.split(",").map((c) => c.trim()));
  // "1 2 0,02 0,1", "1,2,0,02" and "1,2,0,2,0,1" would silently give other numbers.
  const digits = /\d,\d/.test(row) && !row.includes(".") && cells.length > 4 && cells.length < 11;
  if (cells.some((c) => /\s/.test(c)) || cells.slice(2).some((c) => /^[+-]?0\d/.test(c)) || digits) throw new Error(`${at}: ${DECIMALS}.`);
  return cells;
}

/** Rows end at a line end, or at a ; as in MATLAB. Comments start with % or #. */
export function readTable(text: string, what: string): Row[] {
  const pieces = plain(text)
    .split(/\r\n|\r|\n/)
    .flatMap((line) => {
      const clean = line
        .replace(/[%#].*/, "")
        .replace(/^\s*[\w.]+\s*=(?=\s*\[)/, "")
        .replace(/[[\]]/g, " ")
        .replace(/[;,\s]+$/, "")
        .trim();
      const parts = clean.split(";").map((p) => p.trim());
      // A spreadsheet can have ; between columns: then there is one value between them.
      return parts.length > 1 && parts.every((p) => !/\s|,.*,/.test(p)) ? [clean] : parts;
    });
  return pieces.flatMap((row, i) => {
    const at = `${what} ${i + 1}`;
    const clean = row.replace(/[,\s]+$/, "");
    return clean ? [{ at, cells: split(clean, at) }] : [];
  });
}

/** The same with numbers only. */
export function readNumbers(text: string, what: string): { at: string; values: number[] }[] {
  return readTable(text, what).map(({ at, cells }) => ({ at, values: cells.map((c) => finite(c, at)) }));
}

export function finite(cell: string, at: string): number {
  const x = Number(cell);
  if (!cell || !Number.isFinite(x)) throw new Error(`${at}: "${cell}" is not a number.`);
  return x;
}
