"use client";

import { usePathname } from "@/i18n/navigation";
import { Header } from "./Header";
import { Footer } from "./Footer";
import { AppShell } from "@/presentation/components/app/AppShell";

const APP_PREFIXES = ["/projects", "/organizations", "/profile"];

export function isAppRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return APP_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Picks marketing chrome or the app shell from the locale-stripped route (C6, B11, B27). */
export function SiteChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (isAppRoute(pathname)) return <AppShell>{children}</AppShell>;
  // The landing hero is full-bleed under the transparent header (§6.1), so it
  // owns its own top spacing; every other marketing page reserves the bar height.
  const isHome = pathname === "/";
  return (
    <div className="relative flex min-h-screen flex-col">
      <Header />
      <main
        id="main-content"
        className={isHome ? "flex-1" : "flex-1 pt-18 md:pt-20"}
      >
        {children}
      </main>
      <Footer />
    </div>
  );
}
