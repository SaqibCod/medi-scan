import { Suspense } from "react";
import type { Metadata } from "next";

import { AdminHeadSkeleton, AdminView } from "@/components/admin/admin-view";
import { PageContainer } from "@/components/shell/page-container";

/**
 * The admin dashboard.
 *
 * `noindex`, like every page that is not for the public — and this one more than most: the
 * title alone tells a crawler the site has an admin page. The Suspense boundary is required
 * because `AdminView` reads `?days=` through `useSearchParams`.
 *
 * <strong>Its fallback is a skeleton, not `null`.</strong> The boundary is not only used on
 * the first render: when the view swaps from resolving to resolved, something in the new
 * subtree suspends and React falls back here. `null` meant the page emptied itself —
 * `main` went from 990px to 518px of bare padding and back — for 0.3134 CLS on every cold
 * load. The same placeholder the view uses while resolving keeps the frame still.
 */
export const metadata: Metadata = {
  title: "Usage dashboard",
  description: "Aggregated usage counts for Medi-Scan administrators.",
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return (
    <PageContainer>
      <Suspense fallback={<AdminHeadSkeleton />}>
        <AdminView />
      </Suspense>
    </PageContainer>
  );
}
