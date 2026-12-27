import { PILLARS, SITE_URL } from "@/site";
import { CopyCode } from "./CopyCode";

/** The code with which another page shows a calculator (/embed/calculators/). */
export function CalculatorEmbed({ id }: { id: string }) {
  const { label } = PILLARS.flatMap((p) => p.items).find((it) => it.href === `/engineer/${id}`)!;
  return (
    <details className="price-embed">
      <summary>Put this calculator on your own page</summary>
      <p>
        Paste this where your page or course system accepts HTML. It needs no account and sets no cookies. To start with other numbers, press <i>Copy link</i> above and add the
        part from # on to the address in <code>src</code>.
      </p>
      <CopyCode label="the code">{`<iframe src="${SITE_URL}/embed/calculators/${id}" title="${label} calculator" width="100%" height="700" style="border: 1px solid #dfe4e9" loading="lazy"></iframe>`}</CopyCode>
    </details>
  );
}
