"use client";

import { useId, useState, type ReactNode } from "react";

/** A self-test question. Multiple choice shows right or wrong per choice; open questions reveal the answer on request. */
export function Quiz({
  question,
  choices,
  answer,
  pastExam,
}: {
  question: ReactNode;
  /** `label` is the choice as plain words, the radio's accessible name (maths is not reliably named otherwise). */
  choices?: { node: ReactNode; label: string; correct: boolean }[];
  answer?: ReactNode;
  pastExam?: boolean;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const name = useId();
  const answered = picked !== null;
  const right = answered && choices?.[picked]?.correct;
  return (
    <section className="quiz">
      <p className="quiz-title">
        Self-test{pastExam && <span className="quiz-exam">past exam question</span>}
      </p>
      <div className="quiz-question">{question}</div>
      {choices && (
        <fieldset className="quiz-choices">
          <legend className="sr-only">Choose an answer</legend>
          {choices.map((c, i) => {
            const state = answered ? (c.correct ? "correct" : i === picked ? "wrong" : "") : "";
            return (
              <label key={i} className={`quiz-choice ${state}`}>
                <input type="radio" name={name} aria-label={c.label} checked={picked === i} onChange={() => setPicked(i)} />
                <span>{c.node}</span>
                {answered && c.correct && <span className="quiz-mark">correct answer</span>}
                {answered && i === picked && !c.correct && <span className="quiz-mark">not this one</span>}
              </label>
            );
          })}
        </fieldset>
      )}
      {choices && answered && (
        <p className="quiz-feedback" role="status">
          {right ? "Correct." : "Not quite: the correct answer is marked."}
        </p>
      )}
      {answer &&
        (choices ? (
          answered && <div className="quiz-answer">{answer}</div>
        ) : (
          <details className="quiz-answer">
            <summary>Show the answer</summary>
            {answer}
          </details>
        ))}
    </section>
  );
}
