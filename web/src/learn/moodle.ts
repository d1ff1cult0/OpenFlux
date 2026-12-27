/**
 * Practice problems as a question bank for Moodle: a file in the format "Moodle XML" with embedded answers ("cloze"), so that one
 * problem can ask for several numbers. Moodle marks them by itself, and answers a common mistake with the hint of the website.
 */
import { SITE_URL } from "../site";
import { LAST_SET, lessonOf, problemOf, type Ask, type Kind, type Problem } from "./practice";
import { TOPICS } from "./practiceTopics";

const DEG = 180 / Math.PI;
const html = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
/** In CDATA nothing is escaped, but its end may not occur. */
const cdata = (s: string) => `<![CDATA[${s.replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
/** In a hint only these two have a meaning. Moodle reads \} as }, but shows the backslash before other characters. */
const inAnswer = (s: string) => html(s).replaceAll("}", "\\}").replaceAll("~", "&#126;");
/** A number without an exponent, which Moodle also reads in a language with a decimal comma. */
const plain = (x: number, digits = 8) => {
  const text = Number(x.toPrecision(digits));
  return Math.abs(text) < 1e-6 && text !== 0 ? text.toFixed(14).replace(/0+$/, "") : String(text);
};

/** A paragraph of a problem: formulas as MathJax of Moodle expects them. */
export function paragraph(text: string): string {
  return text
    .split(/(\$\$[^$]+\$\$)/)
    .filter((block) => block.trim())
    .map((block) =>
      block.startsWith("$$")
        ? `<p>\\[${html(block.slice(2, -2))}\\]</p>`
        : `<p>${block
            .split("$")
            .map((part, k) => (k % 2 ? `\\(${html(part)}\\)` : html(part)))
            .join("")
            .trim()}</p>`,
    )
    .join("\n");
}

/** One number to fill in. The first answer that fits counts, so the order is that of `judge`. */
export function field({ value, tolerance = 0.01, traps = [], unit }: Ask): string {
  const at = (x: number, within = tolerance) => `${plain(x)}:${plain(Math.abs(x) * within, 3)}`;
  const wrong: [number, string, number?][] = [
    ...traps.map((t): [number, string] => [t.value, t.hint]),
    [-value, "The size is right; check the sign."],
    ...(unit === "°" || unit === "degrees" ? [[value / DEG, "This is in radians; the question asks for degrees."] as [number, string]] : []),
    [value, "Close. Keep more digits on the way: rounding may be the difference.", 0.05],
    ...[10, 100, 1000, 1e6].flatMap((k) => [value * k, value / k].map((x): [number, string] => [x, `The digits are right, but it is a factor of ${k.toLocaleString("en")} off: check the units.`])),
  ];
  return `{1:NUMERICAL:=${at(value)}${wrong.map(([x, hint, within]) => `~%0%${at(x, within)}#${inAnswer(hint)}`).join("")}}`;
}

const asked = (p: Problem) => p.ask.map((a) => `<p>${html(a.label)}: ${field(a)}${a.unit ? ` ${html(a.unit)}` : ""}</p>`).join("\n");

function question(kind: Kind, set: number): string {
  const p = problemOf(kind, set);
  const lesson = `${SITE_URL}${lessonOf(p.chapter).href}`;
  return `  <question type="cloze">
    <name><text>${html(`${p.title} (set ${set})`)}</text></name>
    <questiontext format="html"><text>${cdata(`${p.text.map(paragraph).join("\n")}\n${asked(p)}`)}</text></questiontext>
    <generalfeedback format="html"><text>${cdata(`${p.solution.map(paragraph).join("\n")}\n<p><a href="${lesson}">Where this is explained</a></p>`)}</text></generalfeedback>
    <penalty>0.3333333</penalty>
    <hidden>0</hidden>
    <idnumber>openflux-${kind}-${set}</idnumber>
  </question>`;
}

/** Questions of some kinds, a category for each, from `count` sets on from `start`. */
export function moodleXml(kinds: readonly Kind[], count: number, start = 1): string {
  const sets = Array.from({ length: count }, (_, k) => ((start - 1 + k) % LAST_SET) + 1);
  const parts = TOPICS.filter((t) => kinds.includes(t.id)).map((t) =>
    [
      `  <question type="category">
    <category><text>${html(`$course$/top/OpenFlux/${t.title.replaceAll("/", "//")}`)}</text></category>
    <info format="html"><text>${cdata(`<p>${html(t.summary)} From <a href="${SITE_URL}/learn/practice/${t.id}">OpenFlux</a>.</p>`)}</text></info>
  </question>`,
      ...sets.map((set) => question(t.id, set)),
    ].join("\n"),
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<quiz>\n${parts.join("\n")}\n</quiz>\n`;
}
