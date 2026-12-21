/* Tool slug → breadcrumb parent trail. Centralized here so every tool page
   gets breadcrumbs without per-page edits (the tool layout already renders
   <SeoFaq>). */
import Link from "next/link";
import { toolSeo } from "@/lib/seoTools";

const TOOL_CATEGORY: Record<string, { parent: string; parentUrl: string }> = {
  // -- Formatter tools
  "html-formatter": { parent: "Formatter & Minifier Tools", parentUrl: "/tools/formatter-tools" },
  "css-formatter": { parent: "Formatter & Minifier Tools", parentUrl: "/tools/formatter-tools" },
  "javascript-formatter": { parent: "Formatter & Minifier Tools", parentUrl: "/tools/formatter-tools" },
  "json-formatter": { parent: "Formatter & Minifier Tools", parentUrl: "/tools/formatter-tools" },
  "sql-formatter": { parent: "Formatter & Minifier Tools", parentUrl: "/tools/formatter-tools" },
  "typescript-formatter": { parent: "Formatter & Minifier Tools", parentUrl: "/tools/formatter-tools" },

  // -- Conversion tools
  "markdown-to-pdf": { parent: "Conversion Tools", parentUrl: "/tools/conversion-tools" },
  "markdown-to-html": { parent: "Conversion Tools", parentUrl: "/tools/conversion-tools" },
  "yaml-json-converter": { parent: "Conversion Tools", parentUrl: "/tools/conversion-tools" },
  "csv-json-converter": { parent: "Conversion Tools", parentUrl: "/tools/conversion-tools" },
  "excel-csv-converter": { parent: "Conversion Tools", parentUrl: "/tools/conversion-tools" },
  "color-converter": { parent: "Conversion Tools", parentUrl: "/tools/conversion-tools" },
  "regex-tester": { parent: "Conversion Tools", parentUrl: "/tools/conversion-tools" },
  "json-xml-converter": { parent: "Conversion Tools", parentUrl: "/tools/conversion-tools" },
  "image-to-base64": { parent: "Conversion Tools", parentUrl: "/tools/conversion-tools" },

  // -- Image tools
  "image-converter": { parent: "Image Tools", parentUrl: "/tools/image-tools" },
  "image-resizer-cropper": { parent: "Image Tools", parentUrl: "/tools/image-tools" },
  "image-watermark-tool": { parent: "Image Tools", parentUrl: "/tools/image-tools" },
  "background-remover": { parent: "Image Tools", parentUrl: "/tools/image-tools" },
  "favicon-generator": { parent: "Image Tools", parentUrl: "/tools/image-tools" },
  "og-image-generator": { parent: "Image Tools", parentUrl: "/tools/image-tools" },
  "image-blur": { parent: "Image Tools", parentUrl: "/tools/image-tools" },
  "image-upscaler": { parent: "Image Tools", parentUrl: "/tools/image-tools" },
  "image-placeholder": { parent: "Image Tools", parentUrl: "/tools/image-tools" },
  "ocr": { parent: "Image Tools", parentUrl: "/tools/image-tools" },

  // -- Developer tools (default fallback also maps here for safety)
  "ip-lookup": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "credit-card-generator": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "fake-address-generator": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "uuid-generator": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "password-generator": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "hash-generator": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "random-string-generator": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "base64-encoder-decoder": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "jwt-decoder": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "lorem-ipsum-generator": { parent: "Text Tools", parentUrl: "/tools/text-tools" },
  "text-counter": { parent: "Text Tools", parentUrl: "/tools/text-tools" },
  "case-converter": { parent: "Text Tools", parentUrl: "/tools/text-tools" },
  "duplicate-line-remover": { parent: "Text Tools", parentUrl: "/tools/text-tools" },
  "timestamp-converter": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "url-tools": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "text-to-speech": { parent: "Text Tools", parentUrl: "/tools/text-tools" },
  "audio-converter": { parent: "Download Tools", parentUrl: "/tools/download-tools" },
  "fb-ig-downloader": { parent: "Download Tools", parentUrl: "/tools/download-tools" },
  "domain-lookup": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "http-request-tester": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "text-compare": { parent: "Text Tools", parentUrl: "/tools/text-tools" },
  "email-phone-iban-validator": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
  "invoice-generator": { parent: "Developer Tools", parentUrl: "/tools/developer-tools" },
};

type SeoFaqProps = {
  faq: { q: string; a: string }[];
  pageUrl: string;
  crumbs?: { name: string; url: string }[];
  pageName?: string;
  heading?: string;
  subheading?: string;
};

export default function SeoFaq({ faq, pageUrl, crumbs, pageName, heading, subheading }: SeoFaqProps) {
  // BreadcrumbList schema — tool pages get "Home > Tools > {parent} > {tool}".
  // Uses the passed trail, or derives one from the tool-slug mapping above.
  // Tools not listed in a category page get a 2-level "Home > Tools > {tool}".
  const withSlash = (url: string) => (url.endsWith("/") ? url : `${url}/`);
  const normalizedPageUrl = pageUrl ? withSlash(pageUrl) : "";

  const CORE_RELATED = [
    "file-share",
    "paste",
    "url-shortener",
    "image-host",
    "qr-generator",
    "image-compressor",
    "json-formatter",
    "ocr",
  ];

  const segments = pageUrl
    .replace("https://toolversee.site/", "")
    .replace("https://toolversee.site", "")
    .split("/")
    .filter(Boolean);
  const currentSlug = segments[0] || "";
  const isBlog = currentSlug === "blog";
  const currentCategory = TOOL_CATEGORY[currentSlug];

  // Build crawlable sibling <a href> links so Googlebot can discover related tools
  const relatedSlugs = isBlog
    ? []
    : (
        currentCategory
          ? Object.entries(TOOL_CATEGORY)
              .filter(([, meta]) => meta.parentUrl === currentCategory.parentUrl)
              .map(([slug]) => slug)
          : CORE_RELATED
      )
        .filter((slug) => slug !== currentSlug && Boolean(toolSeo[slug]))
        .slice(0, 6);

  const relatedTools = relatedSlugs.map((slug) => ({
    slug,
    name: toolSeo[slug].title.split(" - ")[0],
    href: `/${slug}/`,
  }));

  const trail =
    crumbs?.map((crumb) => ({ ...crumb, url: withSlash(crumb.url) })) ??
    (() => {
      const slug = currentSlug;
      const category = currentCategory;

      const base: { name: string; url: string }[] = category
        ? [
            { name: "Home", url: "https://toolversee.site/" },
            { name: "Tools", url: "https://toolversee.site/tools/" },
            {
              name: category.parent,
              url: withSlash(`https://toolversee.site${category.parentUrl}`),
            },
          ]
        : [
            { name: "Home", url: "https://toolversee.site/" },
            { name: "Tools", url: "https://toolversee.site/tools/" },
          ];

      return [
        ...base,
        {
          name:
            pageName ||
            (slug ? toolSeo[slug]?.title?.split(" - ")[0] : undefined) ||
            segments[segments.length - 1],
          url: normalizedPageUrl,
        },
      ];
    })();

  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };

  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": normalizedPageUrl ? `${normalizedPageUrl}#faq` : undefined,
    mainEntity: faq.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.a,
      },
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
      {faq && faq.length > 0 ? (
        <section
          id="faq"
          aria-labelledby="tool-faq-heading"
          className="mx-auto -mt-4 sm:-mt-6 lg:-mt-8 w-full max-w-6xl scroll-mt-24 px-4 pb-8 sm:pb-14 sm:px-6 lg:px-8"
        >
          <div className="text-center">
            <p className="text-xs font-mono font-medium tracking-[0.28em] text-slate-500 light:text-slate-500">
              FAQ
            </p>
            <h2
              id="tool-faq-heading"
              className="mt-1.5 sm:mt-2 text-2xl font-bold tracking-tight text-white sm:text-4xl light:text-slate-900"
            >
              {heading || `Frequently asked questions`}
            </h2>
            {subheading ? (
              <p className="mx-auto mt-2 sm:mt-3 max-w-2xl text-xs sm:text-base leading-5 sm:leading-6 text-slate-400 light:text-slate-600">
                {subheading}
              </p>
            ) : null}
          </div>

          <div className="mx-auto mt-4 sm:mt-8 max-w-3xl space-y-2.5 sm:space-y-3">
            {faq.map((item, index) => (
              <details
                key={`${item.q}-${index}`}
                className="apple-glass group relative overflow-hidden rounded-2xl transition-all duration-200 open:border-sky-400/40 open:bg-white/[0.07] light:open:bg-slate-50"
              >
                <div className="apple-specular opacity-40" />
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 sm:px-5 py-3.5 sm:py-4 text-left text-sm font-semibold text-white marker:hidden light:text-slate-900 [&::-webkit-details-marker]:hidden">
                  <span>{item.q}</span>
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 text-base sm:text-lg font-medium leading-none text-slate-300 transition group-open:rotate-45 group-open:border-sky-400/40 group-open:text-sky-300 light:border-slate-900/10 light:text-slate-500 light:group-open:text-sky-600"
                  >
                    +
                  </span>
                </summary>
                <div className="px-4 sm:px-5 pb-4 sm:pb-5">
                  <p className="text-xs sm:text-sm leading-5 sm:leading-6 text-slate-400 light:text-slate-600">
                    {item.a}
                  </p>
                </div>
              </details>
            ))}
          </div>
        </section>
      ) : null}

      {relatedTools.length > 0 ? (
        <nav
          aria-label="Related tools"
          className="mx-auto w-full max-w-6xl px-4 pb-12 sm:px-6 lg:px-8"
        >
          <div className="mx-auto max-w-3xl border-t border-white/[0.08] pt-8 light:border-slate-900/10">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-white light:text-slate-900">
                {currentCategory
                  ? `More ${currentCategory.parent}`
                  : "Explore more tools"}
              </h2>
              <Link
                href={currentCategory ? `${currentCategory.parentUrl}/` : "/tools/"}
                className="text-xs font-semibold text-sky-400 hover:text-sky-300 light:text-sky-600 light:hover:text-sky-700"
              >
                View all →
              </Link>
            </div>
            <div className="flex flex-wrap gap-2">
              {relatedTools.map((tool) => (
                <Link
                  key={tool.slug}
                  href={tool.href}
                  className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:border-sky-400/40 hover:bg-white/[0.07] hover:text-white light:border-slate-900/10 light:bg-white light:text-slate-700 light:hover:border-sky-500/40 light:hover:text-slate-900"
                >
                  {tool.name}
                </Link>
              ))}
            </div>
          </div>
        </nav>
      ) : null}
    </>
  );
}