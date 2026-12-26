import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/env";

/**
 * What crawlers may look at.
 *
 * `/reports/` is excluded because a report belongs to one person and is useless to anyone
 * else — a crawler would get a 404 and the URL would sit in an index for no reason. `/dev/`
 * is the component gallery, which only exists outside production.
 *
 * This is a courtesy, not a control. Ownership is enforced on the server.
 *
 * <strong>`/reports`, `/account` and `/trends` are deliberately not listed here</strong>, even
 * though all three are private. They carry `noindex` instead, and the two mechanisms do not
 * stack: a disallowed page is never fetched, so the crawler never reads the `noindex` on it,
 * and a URL that something links to can still end up indexed as a bare address. `noindex`
 * only works on a page a crawler is allowed to open. Adding them below would therefore make
 * them *more* likely to appear in a search result, not less.
 *
 * Note that `/reports/` does not cover `/reports` — prefix matching needs the trailing
 * slash to match — so the list page is reachable and its `noindex` is read, which is the
 * outcome we want. The report pages under it are the one place both mechanisms apply; that is
 * harmless only because nothing anywhere links to a report URL.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/reports/", "/dev/"],
    },
    ...(SITE_URL ? { sitemap: `${SITE_URL}/sitemap.xml` } : {}),
  };
}
