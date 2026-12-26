"use client";

import { useTheme } from "next-themes";
import { useEffect, useRef, useState, useCallback } from "react";
import { useTranslations } from "next-intl";
import { Moon, Sun, Menu, X, LogOut, User, FolderKanban, Users } from "lucide-react";
import { Link, usePathname } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/application/hooks/use-auth";
import { cn } from "@/lib/utils";
import { LocaleSwitcher } from "./LocaleSwitcher";

function NavLink({
  href,
  active,
  overHero,
  children,
}: {
  href: string;
  active?: boolean;
  overHero?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative inline-flex h-16 items-center whitespace-nowrap shrink-0 text-sm font-medium transition-colors duration-150",
        overHero
          ? active
            ? "text-hero-fg"
            : "text-hero-muted hover:text-hero-fg"
          : active
            ? "text-foreground"
            : "text-muted-foreground hover:text-foreground"
      )}
    >
      <span>{children}</span>
      {active && (
        <span
          aria-hidden="true"
          className="absolute bottom-0 start-0 end-0 h-0.5 bg-primary"
        />
      )}
    </Link>
  );
}

function UserAvatar({ name, className }: { name: string; className?: string }) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  return (
    <div
      className={`flex items-center justify-center rounded-full bg-foreground text-background font-semibold ${className}`}
    >
      {initials || "U"}
    </div>
  );
}

export function Header() {
  const t = useTranslations("common");
  const tNav = useTranslations("nav");
  const { resolvedTheme, setTheme } = useTheme();
  const { user, logout, isLoading } = useAuth();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [overHero, setOverHero] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const mobileNavRef = useRef<HTMLElement>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);
  const dropdownMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);

  // Hairline appears after 8px of scroll; the blurred background is always
  // present so page content can never scroll visibly under the nav (D1).
  useEffect(() => {
    function onScroll() {
      setScrolled(window.scrollY > 8);
    }
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Over the dark full-bleed hero the header goes transparent with hero text
  // until the hero scrolls out of the viewport (§5.12).
  useEffect(() => {
    const hero = document.querySelector<HTMLElement>('[data-hero="dark"]');
    if (!hero || typeof IntersectionObserver === "undefined") {
      setOverHero(false);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => setOverHero(Boolean(entries[0]?.isIntersecting)),
      { rootMargin: "-64px 0px 0px 0px", threshold: 0 }
    );
    observer.observe(hero);
    return () => observer.disconnect();
  }, [pathname]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    if (dropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [dropdownOpen]);

  useEffect(() => {
    if (!mobileOpen) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMobileOpen(false);
        mobileMenuBtnRef.current?.focus();
        return;
      }
      if (e.key === "Tab" && mobileNavRef.current) {
        const focusable = mobileNavRef.current.querySelectorAll<HTMLElement>(
          'a, button, [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    const timer = setTimeout(() => {
      const firstLink = mobileNavRef.current?.querySelector<HTMLElement>("a, button");
      firstLink?.focus();
    }, 50);

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      clearTimeout(timer);
    };
  }, [mobileOpen]);

  const handleDropdownKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (!dropdownMenuRef.current) return;
    const items = dropdownMenuRef.current.querySelectorAll<HTMLElement>(
      "a, button:not([disabled])"
    );
    const currentIndex = Array.from(items).indexOf(document.activeElement as HTMLElement);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = currentIndex < items.length - 1 ? currentIndex + 1 : 0;
      items[next]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = currentIndex > 0 ? currentIndex - 1 : items.length - 1;
      items[prev]?.focus();
    } else if (e.key === "Escape") {
      setDropdownOpen(false);
    }
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const isActive = (path: string) => pathname === path;

  return (
    <header
      data-over-hero={overHero ? "true" : "false"}
      data-scrolled={scrolled ? "true" : "false"}
      className={cn(
        "fixed inset-x-0 top-0 z-50 border-b transition-colors duration-200",
        overHero
          ? "border-transparent bg-transparent text-hero-fg"
          : cn(
              "bg-background/80 backdrop-blur-[16px] backdrop-saturate-[1.8]",
              scrolled ? "border-hairline" : "border-transparent"
            )
      )}
    >
      <div className="container mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-6">
        {/* Zone 1: Brand mark */}
        <Link
          href="/"
          className={cn(
            "flex min-h-11 items-center gap-2.5 font-display text-base font-semibold tracking-tight whitespace-nowrap shrink-0",
            overHero && "text-hero-fg"
          )}
        >
          <img src="/logo.svg" alt="SpikeClip" className="h-5 w-5" />
          <span>
            <span className={overHero ? "text-hero-fg" : "text-foreground"}>Spike</span>
            <span className="text-primary">Clip</span>
          </span>
        </Link>

        {/* Zone 2: Clean typographic navigation */}
        <nav className="hidden md:flex items-center gap-6" aria-label={tNav("label")}>
          <NavLink href="/features" active={isActive("/features")} overHero={overHero}>
            {tNav("features")}
          </NavLink>
          <NavLink href="/pricing" active={isActive("/pricing")} overHero={overHero}>
            {tNav("pricing")}
          </NavLink>
          <NavLink href="/about" active={isActive("/about")} overHero={overHero}>
            {tNav("about")}
          </NavLink>
          {!isLoading && user && (
            <NavLink href="/projects" active={pathname?.startsWith("/projects")} overHero={overHero}>
              {tNav("projects")}
            </NavLink>
          )}
        </nav>

        {/* Zone 3: Actions */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {!isLoading && user && (
            <div className="relative" ref={dropdownRef}>
              <button
                onClick={() => setDropdownOpen(!dropdownOpen)}
                aria-expanded={dropdownOpen}
                aria-haspopup="true"
                aria-label={t("userMenu")}
                className="flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <UserAvatar name={user.name || user.email} className="h-8 w-8 text-xs" />
              </button>

              {dropdownOpen && (
                <div
                  ref={dropdownMenuRef}
                  role="menu"
                  onKeyDown={handleDropdownKeyDown}
                  className="absolute end-0 top-full mt-2 w-60 rounded-md border border-hairline bg-card p-1.5 shadow-e2"
                >
                  <div className="px-3 py-2.5 border-b border-hairline mb-1">
                    <p className="text-sm font-medium truncate">{user.name}</p>
                    <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                    <p className="text-caption font-mono tabular-nums text-muted-foreground mt-1.5 capitalize">
                      {user.plan === "free"
                        ? t("planFreeUsage", { used: user.analysesUsed, limit: user.analysesLimit })
                        : user.plan}
                    </p>
                  </div>

                  <Link
                    href="/projects"
                    role="menuitem"
                    onClick={() => setDropdownOpen(false)}
                    className="flex min-h-11 items-center gap-2.5 px-3 py-2 text-sm rounded-sm hover:bg-surface-hover transition-colors"
                  >
                    <FolderKanban className="h-4 w-4 text-muted-foreground" />
                    {t("projects")}
                  </Link>
                  <Link
                    href="/organizations"
                    role="menuitem"
                    onClick={() => setDropdownOpen(false)}
                    className="flex min-h-11 items-center gap-2.5 px-3 py-2 text-sm rounded-sm hover:bg-surface-hover transition-colors"
                  >
                    <Users className="h-4 w-4 text-muted-foreground" />
                    {t("organizations")}
                  </Link>
                  <Link
                    href="/profile"
                    role="menuitem"
                    onClick={() => setDropdownOpen(false)}
                    className="flex min-h-11 items-center gap-2.5 px-3 py-2 text-sm rounded-sm hover:bg-surface-hover transition-colors"
                  >
                    <User className="h-4 w-4 text-muted-foreground" />
                    {t("profile")}
                  </Link>
                  {user.plan === "free" && (
                    <Link
                      href="/pricing"
                      role="menuitem"
                      onClick={() => setDropdownOpen(false)}
                      className="flex min-h-11 items-center gap-2.5 px-3 py-2 text-sm rounded-sm hover:bg-surface-hover transition-colors text-primary font-medium"
                    >
                      {t("upgradePlan")}
                    </Link>
                  )}

                  <div className="h-px bg-hairline my-1" />

                  <button
                    role="menuitem"
                    onClick={() => {
                      setDropdownOpen(false);
                      logout();
                    }}
                    className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-sm rounded-sm hover:bg-surface-hover transition-colors text-destructive cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    {t("signOut")}
                  </button>
                </div>
              )}
            </div>
          )}

          {!user && (
            <div className="hidden sm:flex items-center gap-2">
              <Button
                asChild
                variant="ghost"
                className={cn(overHero && "text-hero-fg hover:bg-white/10 hover:text-hero-fg")}
              >
                <Link href="/login">{t("signIn")}</Link>
              </Button>
              <Button asChild>
                <Link href="/login">{t("signUp")}</Link>
              </Button>
            </div>
          )}

          <LocaleSwitcher overHero={overHero} />

          {mounted && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
              aria-label={t("toggleTheme")}
              className={cn(overHero && "text-hero-fg hover:bg-white/10 hover:text-hero-fg")}
            >
              {resolvedTheme === "dark" ? (
                <Sun className="h-[18px] w-[18px]" />
              ) : (
                <Moon className="h-[18px] w-[18px]" />
              )}
            </Button>
          )}

          <Button
            ref={mobileMenuBtnRef}
            variant="ghost"
            size="icon"
            className={cn("md:hidden", overHero && "text-hero-fg hover:bg-white/10 hover:text-hero-fg")}
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label={t("toggleMenu")}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? (
              <X className="h-[18px] w-[18px]" />
            ) : (
              <Menu className="h-[18px] w-[18px]" />
            )}
          </Button>
        </div>
      </div>

      {/* Mobile full-height sheet */}
      {mobileOpen && (
        <nav
          ref={mobileNavRef}
          className="md:hidden fixed inset-x-0 top-14 bottom-0 z-40 overflow-y-auto border-t border-hairline bg-background px-4 py-4 space-y-1"
          aria-label={tNav("mobileLabel")}
        >
          {[
            { href: "/features", label: tNav("features") },
            { href: "/pricing", label: tNav("pricing") },
            { href: "/about", label: tNav("about") },
          ].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={cn(
                "flex min-h-14 items-center px-3 py-2 text-sm font-medium rounded-md transition-colors",
                isActive(item.href)
                  ? "text-foreground bg-surface-hover"
                  : "text-muted-foreground hover:text-foreground hover:bg-surface-hover"
              )}
            >
              {item.label}
            </Link>
          ))}

          {!isLoading && user && (
            <div className="space-y-1 pt-3 border-t border-hairline mt-3">
              <div className="flex items-center gap-3 px-3 py-2">
                <UserAvatar name={user.name || user.email} className="h-8 w-8 text-xs" />
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{user.name}</p>
                  <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                </div>
              </div>
              <Link
                href="/projects"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-14 items-center gap-2.5 px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-surface-hover rounded-md transition-colors"
              >
                <FolderKanban className="h-4 w-4" />
                {t("projects")}
              </Link>
              <Link
                href="/organizations"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-14 items-center gap-2.5 px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-surface-hover rounded-md transition-colors"
              >
                <Users className="h-4 w-4" />
                {t("organizations")}
              </Link>
              <Link
                href="/profile"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-14 items-center gap-2.5 px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-surface-hover rounded-md transition-colors"
              >
                <User className="h-4 w-4" />
                {t("profile")}
              </Link>
              <button
                onClick={() => {
                  logout();
                  setMobileOpen(false);
                }}
                className="flex min-h-14 w-full items-center gap-2.5 px-3 py-2 text-sm font-medium text-destructive hover:bg-surface-hover rounded-md transition-colors cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                {t("signOut")}
              </button>
            </div>
          )}

          {!user && (
            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-hairline mt-3">
              <Button asChild variant="outline">
                <Link href="/login" onClick={() => setMobileOpen(false)}>
                  {t("signIn")}
                </Link>
              </Button>
              <Button asChild>
                <Link href="/login" onClick={() => setMobileOpen(false)}>
                  {t("signUp")}
                </Link>
              </Button>
            </div>
          )}
        </nav>
      )}
    </header>
  );
}
