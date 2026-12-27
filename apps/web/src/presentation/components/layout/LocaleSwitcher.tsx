"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { locales, type AppLocale } from "@/i18n/routing";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Language switch (§5.12): a 44px icon button with a menu listing the
 * supported interface locales. Keeps the current path and query string
 * (`/projects/42/editor?clipId=7` ⇄ `/ar/projects/42/editor?clipId=7`).
 */
export function LocaleSwitcher({ overHero = false }: { overHero?: boolean }) {
  const t = useTranslations("common");
  const locale = useLocale() as AppLocale;
  const pathname = usePathname();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSearch(window.location.search);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const href = `${pathname}${search}`;

  return (
    <div className="relative" ref={rootRef}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => setOpen((value) => !value)}
        aria-label={t("language")}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(
          "text-xs font-semibold",
          overHero && "text-hero-fg hover:bg-white/10 hover:text-hero-fg"
        )}
      >
        {locale === "ar" ? "ع" : "EN"}
      </Button>
      {open ? (
        <div
          role="menu"
          aria-label={t("language")}
          className="absolute end-0 top-full z-50 mt-2 min-w-40 rounded-lg border border-hairline bg-popover p-1 text-popover-foreground shadow-e2"
        >
          {locales.map((target) => (
            <Link
              key={target}
              href={href}
              locale={target}
              hrefLang={target}
              role="menuitemradio"
              aria-checked={target === locale}
              onClick={() => {
                document.cookie = `NEXT_LOCALE=${target}; path=/; max-age=31536000; samesite=lax`;
                setOpen(false);
              }}
              className="flex min-h-11 items-center justify-between gap-3 rounded-sm px-3 text-sm text-foreground transition-colors hover:bg-surface-hover"
            >
              <span dir={target === "ar" ? "rtl" : "ltr"}>
                {target === "ar" ? t("arabic") : t("english")}
              </span>
              {target === locale ? <Check className="h-4 w-4" aria-hidden="true" /> : null}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
