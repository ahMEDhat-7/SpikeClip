"use client";

import { usePathname } from "next/navigation";
import { Header } from "./Header";
import { Footer } from "./Footer";
import { CursorCircle } from "./CursorCircle";
import { AppShell } from "@/presentation/components/app/AppShell";

const APP_PREFIXES = ["/projects", "/organizations", "/profile"];

export function isAppRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return APP_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Picks marketing chrome or the app shell from the route (C6, B11, B27). */
export function SiteChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (isAppRoute(pathname)) return <AppShell>{children}</AppShell>;
  return (
    <div className="relative flex min-h-screen flex-col">
      <CursorCircle />
      <Header />
      <main id="main-content" className="flex-1 pt-24">
        {children}
      </main>
      <Footer />
    </div>
  );
}
