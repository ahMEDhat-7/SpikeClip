"use client";

import { useTheme } from "next-themes";
import { useEffect, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Moon,
  Sun,
  Menu,
  X,
  LogOut,
  User,
  FolderKanban,
  Users,
} from "lucide-react";
import { useAuth } from "@/application/hooks/use-auth";

function NavLink({
  href,
  active,
  children,
}: {
  href: string;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`relative inline-flex h-16 items-center whitespace-nowrap shrink-0 text-sm font-medium transition-colors duration-150 ${
        active
          ? "text-foreground"
          : "text-muted-foreground hover:text-foreground"
      }`}
    >
      <span>{children}</span>
      {active && (
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-0 right-0 h-[1.5px] bg-primary"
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
  const { resolvedTheme, setTheme } = useTheme();
  const { user, logout, isLoading } = useAuth();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const mobileNavRef = useRef<HTMLElement>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);
  const dropdownMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);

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
    <header className="fixed top-0 left-0 right-0 z-50 editorial-header">
      <div className="container mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
        {/* Zone 1: Brand mark */}
        <Link
          href="/"
          className="flex items-center gap-2.5 font-display text-base font-semibold tracking-tight whitespace-nowrap shrink-0"
        >
          <img src="/logo.svg" alt="SpikeClip" className="h-5 w-5" />
          <span>
            <span className="text-foreground">Spike</span>
            <span className="text-primary">Clip</span>
          </span>
        </Link>

        {/* Zone 2: Clean typographic navigation */}
        <nav className="hidden md:flex items-center gap-7" aria-label="Main navigation">
          <NavLink href="/features" active={isActive("/features")}>
            Features
          </NavLink>
          <NavLink href="/pricing" active={isActive("/pricing")}>
            Pricing
          </NavLink>
          <NavLink href="/about" active={isActive("/about")}>
            About
          </NavLink>
          {!isLoading && user && (
            <NavLink href="/projects" active={pathname?.startsWith("/projects")}>
              Projects
            </NavLink>
          )}
        </nav>

        {/* Zone 3: Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {!isLoading && user && (
            <div className="relative" ref={dropdownRef}>
              <button
                onClick={() => setDropdownOpen(!dropdownOpen)}
                aria-expanded={dropdownOpen}
                aria-haspopup="true"
                aria-label="User menu"
                className="flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <UserAvatar name={user.name || user.email} className="h-8 w-8 text-xs" />
              </button>

              {dropdownOpen && (
                <div
                  ref={dropdownMenuRef}
                  role="menu"
                  onKeyDown={handleDropdownKeyDown}
                  className="absolute right-0 top-full mt-2 w-60 rounded-[10px] border border-hairline bg-card p-1.5 shadow-sm"
                >
                  <div className="px-3 py-2.5 border-b border-hairline mb-1">
                    <p className="text-sm font-medium truncate">{user.name}</p>
                    <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                    <p className="text-[11px] font-mono tabular-nums text-muted-foreground mt-1.5 capitalize">
                      {user.plan === "free"
                        ? `Free · ${user.analysesUsed}/${user.analysesLimit} analyses`
                        : user.plan}
                    </p>
                  </div>

                  <Link
                    href="/projects"
                    role="menuitem"
                    onClick={() => setDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-2 text-sm rounded-md hover:bg-surface-hover transition-colors"
                  >
                    <FolderKanban className="h-4 w-4 text-muted-foreground" />
                    Projects
                  </Link>
                  <Link
                    href="/organizations"
                    role="menuitem"
                    onClick={() => setDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-2 text-sm rounded-md hover:bg-surface-hover transition-colors"
                  >
                    <Users className="h-4 w-4 text-muted-foreground" />
                    Organizations
                  </Link>
                  <Link
                    href="/profile"
                    role="menuitem"
                    onClick={() => setDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-2 text-sm rounded-md hover:bg-surface-hover transition-colors"
                  >
                    <User className="h-4 w-4 text-muted-foreground" />
                    Profile
                  </Link>
                  {user.plan === "free" && (
                    <Link
                      href="/pricing"
                      role="menuitem"
                      onClick={() => setDropdownOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2 text-sm rounded-md hover:bg-surface-hover transition-colors text-primary font-medium"
                    >
                      Upgrade Plan
                    </Link>
                  )}

                  <div className="h-px bg-hairline my-1" />

                  <button
                    role="menuitem"
                    onClick={() => {
                      setDropdownOpen(false);
                      logout();
                    }}
                    className="flex items-center gap-2.5 w-full px-3 py-2 text-sm rounded-md hover:bg-surface-hover transition-colors text-destructive cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          )}

          {!user && (
            <div className="hidden sm:flex items-center gap-2">
              <Button asChild variant="ghost" size="sm">
                <Link href="/login">Sign In</Link>
              </Button>
              <Button asChild size="sm">
                <Link href="/login">Sign Up</Link>
              </Button>
            </div>
          )}

          {mounted && (
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9"
              onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
              aria-label="Toggle theme"
            >
              {resolvedTheme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </Button>
          )}

          <Button
            ref={mobileMenuBtnRef}
            variant="ghost"
            size="icon"
            className="md:hidden h-10 w-10"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Toggle menu"
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? (
              <X className="h-4 w-4" />
            ) : (
              <Menu className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>

      {/* Mobile slide-down drawer */}
      {mobileOpen && (
        <nav
          ref={mobileNavRef}
          className="md:hidden border-t border-hairline bg-background px-4 py-4 space-y-1 max-h-[calc(100vh-4rem)] overflow-y-auto"
          aria-label="Mobile navigation"
        >
          {[
            { href: "/features", label: "Features" },
            { href: "/pricing", label: "Pricing" },
            { href: "/about", label: "About" },
          ].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex min-h-[44px] items-center px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                isActive(item.href)
                  ? "text-foreground bg-surface-hover"
                  : "text-muted-foreground hover:text-foreground hover:bg-surface-hover"
              }`}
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
                className="flex min-h-[44px] items-center gap-2.5 px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-surface-hover rounded-md transition-colors"
              >
                <FolderKanban className="h-4 w-4" />
                Projects
              </Link>
              <Link
                href="/organizations"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-[44px] items-center gap-2.5 px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-surface-hover rounded-md transition-colors"
              >
                <Users className="h-4 w-4" />
                Organizations
              </Link>
              <Link
                href="/profile"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-[44px] items-center gap-2.5 px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-surface-hover rounded-md transition-colors"
              >
                <User className="h-4 w-4" />
                Profile
              </Link>
              <button
                onClick={() => {
                  logout();
                  setMobileOpen(false);
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 px-3 py-2 text-sm font-medium text-destructive hover:bg-surface-hover rounded-md transition-colors cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          )}

          {!user && (
            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-hairline mt-3">
              <Button asChild variant="outline" className="min-h-[44px]">
                <Link href="/login" onClick={() => setMobileOpen(false)}>
                  Sign In
                </Link>
              </Button>
              <Button asChild className="min-h-[44px]">
                <Link href="/login" onClick={() => setMobileOpen(false)}>
                  Sign Up
                </Link>
              </Button>
            </div>
          )}
        </nav>
      )}
    </header>
  );
}
