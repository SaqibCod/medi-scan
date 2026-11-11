import { Suspense } from "react";
import type { Metadata } from "next";

import { AdminView } from "@/components/admin/admin-view";
import { PageContainer } from "@/components/shell/page-container";

/**
 * The admin dashboard.
 *
 * `noindex`, like every page that is not for the public — and this one more than most: the
 * title alone tells a crawler the site has an admin page. The Suspense boundary is required
 * because `AdminView` reads `?days=` through `useSearchParams`.
 */
export const metadata: Metadata = {
  title: "Usage dashboard",
  description: "Aggregated usage counts for Medi-Scan administrators.",
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return (
    <PageContainer>
      <Suspense fallback={null}>
        <AdminView />
      </Suspense>
    </PageContainer>
  );
}
