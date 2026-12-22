/** Facts about a page for search engines, in the vocabulary of https://schema.org */
export function StructuredData({ data }: { data: Record<string, unknown> }) {
  // "<" could end the script element.
  const json = JSON.stringify({ "@context": "https://schema.org", ...data }).replace(/</g, "\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}
