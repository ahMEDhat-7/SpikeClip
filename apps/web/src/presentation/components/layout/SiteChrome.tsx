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
  return (
    <div className="relative flex min-h-screen flex-col">
      <Header />
      <main id="main-content" className="flex-1 pt-18 md:pt-20">
        {children}
      </main>
      <Footer />
    </div>
  );
}
