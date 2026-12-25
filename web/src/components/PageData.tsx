import { PILLARS, SITE_URL } from "@/site";
import { StructuredData } from "./StructuredData";

/** The way to a page, as search engines show it above the title. */
export function breadcrumbs(...steps: { name: string; path: string }[]) {
  return { "@type": "BreadcrumbList", itemListElement: steps.map(({ name, path }, i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE_URL}${path}` })) };
}

/** What a tool or page of the site map is, for search engines; everything comes from the site map. */
export function PageData({ href, type = "WebApplication", ...more }: { href: string; type?: "WebApplication" | "LearningResource" } & Record<string, unknown>) {
  const pillar = PILLARS.find((p) => p.items.some((i) => i.href === href));
  const page = pillar?.items.find((i) => i.href === href);
  if (!pillar || !page) throw new Error(`no page ${href} in the site map`);
  const parent = pillar.items.find((i) => i.href === page.within);
  const steps = [{ name: pillar.label, path: pillar.href }, ...(parent ? [{ name: parent.label, path: parent.href }] : []), { name: page.label, path: href }];
  const app = {
    applicationCategory: "EducationalApplication",
    operatingSystem: "Any",
    browserRequirements: "Requires JavaScript",
    offers: { "@type": "Offer", price: 0, priceCurrency: "EUR" },
  };
  return (
    <StructuredData
      data={{
        "@graph": [
          breadcrumbs(...steps),
          { "@type": type, name: page.label, description: page.summary, url: `${SITE_URL}${href}`, inLanguage: "en", isAccessibleForFree: true, ...(type === "WebApplication" && app), ...more },
        ],
      }}
    />
  );
}
