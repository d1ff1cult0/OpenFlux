import { Fragment } from "react";
import Link from "next/link";
import { TOPICS, topicPath } from "./practiceTopics";

/** The practice problems that a calculator can check, as a sentence. */
export function PracticeFor({ href }: { href: string }) {
  const topics = TOPICS.filter((t) => t.tool?.href === href);
  if (!topics.length) throw new Error(`no practice problems for ${href}`);
  return (
    <>
      Practise it, with new numbers every time:{" "}
      {topics.map((t, i) => (
        <Fragment key={t.id}>
          {i > 0 && (i === topics.length - 1 ? " and " : ", ")}
          <Link href={topicPath(t.id)}>{t.title.replace(/^(?!DC|Newton)./, (c) => c.toLowerCase())}</Link>
        </Fragment>
      ))}
      .
    </>
  );
}
