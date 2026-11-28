import { Suspense } from "react";
import type { Metadata } from "next";

import { PageContainer } from "@/components/shell/page-container";
import { TrendsSkeleton, TrendsView } from "@/components/trends/trends-view";

/**
 * Trends.
 *
 * `noindex`, like every page that belongs to one person. The Suspense boundary is required:
 * `TrendsView` reads the chosen marker from `useSearchParams`, and a client component that
 * does so must sit inside one or the production build fails.
 */
export const metadata: Metadata = {
  title: "Your trends",
  description: "How a value has moved across your saved reports.",
  robots: { index: false, follow: false },
};

export default function TrendsPage() {
  return (
    <PageContainer>
      <Suspense fallback={<TrendsSkeleton />}>
        <TrendsView />
      </Suspense>
    </PageContainer>
  );
}
