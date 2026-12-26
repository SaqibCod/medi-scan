"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { AuthSlot } from "@/components/auth/auth-slot";
import { StatusPill, Tag, ThemeToggle } from "@/components/ds";
import { useNotices } from "@/components/notices/notice-provider";
import { useAuth } from "@/lib/auth/provider";
import { pillStatus } from "@/lib/backend-status";
import { useThemeChoice } from "@/lib/use-theme-choice";
import { MobileMenu } from "./mobile-menu";
import { headerLinks } from "./nav";
import { PageContainer } from "./page-container";
import { Wordmark } from "./wordmark";

/**
 * The top bar.
 *
 * Desktop (900px and up): wordmark, nav, spacer, status pill, sign-in slot, theme toggle.
 * Phone: pinned, with the `bar` fill and its blur — wordmark, spacer, short pill, toggle,
 * menu button (design system, "Components").
 */
export function Header() {
  const { backend } = useNotices();
  const { theme, toggle } = useThemeChoice();
  const { user } = useAuth();
  const pathname = usePathname();

  const status = pillStatus(backend.state);
  const admin = user?.role === "ADMIN";
  // On `/admin` the tag beside the wordmark says where you are, so the nav link would only
  // repeat it (D1). Everywhere else the link is how an admin gets here.
  const onAdminPage = pathname === "/admin";
  const links = headerLinks(user !== null, admin && !onAdminPage);

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bar backdrop-blur-(--blur-bar)">
      <PageContainer>
        {/* The gap closes up on small phones: at 320px the wordmark, the pill and the two
            round buttons do not fit with 40px between them, and the bar pushed the whole
            page sideways. */}
        <div className="flex h-[72px] items-center gap-space-4 lg:gap-space-7">
          <Wordmark className="shrink-0 text-ink" />

          {/* Mockup `admin-dashboard--01`: the tag sits beside the wordmark and says which
              page this is, for the one person who can see it. */}
          {admin && onAdminPage && <Tag>Admin</Tag>}

          <nav aria-label="Main" className="hidden lg:block">
            <ul className="flex items-center gap-space-5">
              {links.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className="t-body-s text-ink-2 hover:text-ink">
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="flex-1" />

          <div className="flex shrink-0 items-center gap-space-2 lg:gap-space-3">
            {/* Nothing at all while the first health check is in flight, so the bar does not
                flash a state before it is true. */}
            {status && (
              <>
                <span className="hidden lg:inline">
                  <StatusPill status={status} />
                </span>
                {/*
                  Below 360px there is genuinely no room for it beside the wordmark and the
                  two round buttons. Nothing is lost: the waking banner directly underneath
                  says the same thing in full sentences.
                */}
                <span className="hidden min-[360px]:inline lg:hidden">
                  <StatusPill status={status} short />
                </span>
              </>
            )}

            {/* Guest: Google's own button. Signed in: the account pill. Still resolving: a
                neutral shape of the same size, so the bar never jumps. Phones get it in the
                menu instead — there is no room for a 220px button beside the wordmark. */}
            <span className="hidden lg:inline">
              <AuthSlot />
            </span>

            {/* Renders the same markup whatever the theme; CSS picks the icon. No
                suppressHydrationWarning needed, because nothing here can mismatch. */}
            <ThemeToggle theme={theme} onToggle={toggle} />

            <span className="lg:hidden">
              <MobileMenu />
            </span>
          </div>
        </div>
      </PageContainer>
    </header>
  );
}
