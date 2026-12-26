"use client";

import { useEffect } from "react";

/**
 * Browsers in English leave the comma of "0,12" out of a number field, which makes it 12, and any browser leaves out
 * the minus sign of a book. Both become what the field understands, so that the value is what was typed.
 */
export function DecimalComma() {
  useEffect(() => {
    const change = (e: InputEvent) => {
      const field = e.target;
      if (!(field instanceof HTMLInputElement) || field.type !== "number" || !e.data || !/[,\u2212\u2013]/.test(e.data)) return;
      // 1,234 may be a thousand: it stays as it is, for the browser to judge.
      if (/\d,\d{3}\b/.test(e.data) && !/^\D*0,/.test(e.data)) return;
      const text = e.data.trim();
      // 1.234,5 can only be a thousand with a decimal comma.
      const plain = /^\D?\d{1,3}(\.\d{3})+,\d+$/.test(text) ? text.replaceAll(".", "") : text;
      e.preventDefault();
      document.execCommand("insertText", false, plain.replace(",", ".").replace(/[\u2212\u2013]/g, "-"));
    };
    document.addEventListener("beforeinput", change);
    return () => document.removeEventListener("beforeinput", change);
  }, []);
  return null;
}
