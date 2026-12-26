import { Fragment } from "react";
import Link from "next/link";
import { lessonOf, problemOf } from "./practice";
import { TOPICS, topicPath } from "./practiceTopics";

/** The practice problems that a calculator can check, or that a chapter explains, as a sentence. Nothing if there are none. */
export function PracticeFor({ href }: { href: string }) {
  const topics = TOPICS.filter((t) => t.tool?.href === href || lessonOf(problemOf(t.id, 1).chapter).href === href);
  if (!topics.length) return null;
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
