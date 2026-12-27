"use client";

/**
 * App shell for signed-in work routes (C6, Phase 3). Marketing chrome stays
 * on marketing routes only; here a slim sidebar (desktop) or top bar +
 * drawer (mobile) keeps the work area full-height and puts navigation where
 * users expect it. All copy is bilingual and links use locale-aware routing.
 */
import { Link, usePathname } from "@/i18n/navigation";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { useTranslations } from "next-intl";
import { FolderKanban, LogOut, Menu, Moon, Sun, User, Users, X, Sparkles } from "lucide-react";
import { useAuth } from "@/application/hooks/use-auth";
import { LocaleSwitcher } from "@/presentation/components/layout/LocaleSwitcher";
import { cn } from "@/lib/utils";

function Logo() {
  return (
    <Link href="/projects" className="flex items-center gap-2 rounded-lg font-semibold tracking-tight">
      <span aria-hidden className="relative flex h-7 w-7 items-center justify-center overflow-hidden rounded-lg bg-primary">
        <svg viewBox="0 0 24 24" className="h-4 w-4 text-primary-foreground" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 17 L7 14 L10 16 L13 6 L16 15 L19 12 L22 13" />
        </svg>
      </span>
      <span>
        Spike<span className="text-primary-text">Clip</span>
      </span>
    </Link>
  );
}

function NavItems({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname() ?? "";
  const t = useTranslations("common");
  const nav = [
    { href: "/projects", label: t("projects"), icon: FolderKanban },
    { href: "/organizations", label: t("organizations"), icon: Users },
    { href: "/profile", label: t("profile"), icon: User },
  ] as const;
  return (
    <ul className="space-y-1">
      {nav.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <li key={href}>
            <Link
              href={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
                active
                  ? "bg-surface-hover text-foreground"
                  : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function AccountFooter() {
  const { user, logout } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();
  const t = useTranslations("workspace.shell");
  const tCommon = useTranslations("common");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const isDark = mounted && resolvedTheme === "dark";
  const usagePct =
    user && user.analysesLimit > 0 ? Math.min(100, Math.round((user.analysesUsed / user.analysesLimit) * 100)) : 0;

  return (
    <div className="space-y-3">
      {user?.plan === "free" && (
        <div className="rounded-xl border border-hairline bg-surface p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium">{t("freePlan")}</span>
            <span className="tabular font-mono text-muted-foreground">
              {user.analysesUsed}/{user.analysesLimit}
            </span>
          </div>
          <div
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-active"
            role="meter"
            aria-label={t("analysesUsed")}
            aria-valuemin={0}
            aria-valuemax={user.analysesLimit}
            aria-valuenow={user.analysesUsed}
          >
            <div className="h-full rounded-full heat-gradient" style={{ width: `${usagePct}%` }} />
          </div>
          <Link href="/pricing" className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary-text hover:underline">
            <Sparkles className="h-3 w-3" aria-hidden /> {t("upgrade")}
          </Link>
        </div>
      )}
      <div className="flex items-center gap-1">
        <LocaleSwitcher />
        <button
          type="button"
          onClick={() => setTheme(isDark ? "light" : "dark")}
          className="flex min-h-11 flex-1 items-center gap-3 rounded-xl px-3 text-sm text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
          aria-label={isDark ? t("switchToLight") : t("switchToDark")}
        >
          {isDark ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
          {isDark ? t("lightMode") : t("darkMode")}
        </button>
        {user && (
          <button
            type="button"
            onClick={() => logout()}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-surface-hover hover:text-danger"
            aria-label={tCommon("signOut")}
            title={tCommon("signOut")}
          >
            <LogOut className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
      {user && (
        <p className="truncate px-3 text-xs text-muted-foreground" title={user.email}>
          {user.name || user.email}
        </p>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const closeRef = useRef<HTMLButtonElement>(null);
  const t = useTranslations("workspace.shell");
  const tCommon = useTranslations("common");

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <div className="min-h-screen bg-background lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-screen flex-col justify-between border-e border-hairline px-3 py-5 lg:flex">
        <div className="space-y-8">
          <div className="px-2">
            <Logo />
          </div>
          <nav aria-label={t("navLabel")}>
            <NavItems />
          </nav>
        </div>
        <AccountFooter />
      </aside>

      <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-hairline bg-background/85 px-4 backdrop-blur lg:hidden">
        <Logo />
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-surface-hover"
          aria-label={tCommon("openMenu")}
          aria-expanded={open}
        >
          <Menu className="h-5 w-5" aria-hidden />
        </button>
      </header>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={tCommon("toggleMenu")}>
          <button type="button" aria-label={tCommon("closeMenu")} className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} tabIndex={-1} />
          <div className="absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col justify-between border-e border-hairline bg-background p-4 shadow-2xl">
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <Logo />
                <button
                  ref={closeRef}
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-surface-hover"
                  aria-label={tCommon("closeMenu")}
                >
                  <X className="h-5 w-5" aria-hidden />
                </button>
              </div>
              <nav aria-label={t("navLabel")}>
                <NavItems onNavigate={() => setOpen(false)} />
              </nav>
            </div>
            <AccountFooter />
          </div>
        </div>
      )}

      <main id="main-content" className="min-w-0">
        {children}
      </main>
    </div>
  );
}
