"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

export function Footer() {
  const t = useTranslations("footer");
  const navT = useTranslations("common");

  return (
    <footer className="border-t border-hairline bg-background">
      <div className="container mx-auto px-4 sm:px-6 py-16">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-10">
          {/* Brand */}
          <div className="col-span-2 md:col-span-1 space-y-3">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <img src="/logo.svg" alt="SpikeClip logo" className="h-5 w-5" />
              <span className="font-display text-sm font-semibold tracking-tight text-foreground">
                SpikeClip
              </span>
            </Link>
            <p className="text-sm text-muted-foreground leading-relaxed max-w-[240px]">
              {t("tagline")}
            </p>
          </div>

          {/* Product */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-foreground">{t("product")}</h4>
            <ul className="space-y-1">
              <li>
                <Link
                  href="/features"
                  className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t("features")}
                </Link>
              </li>
              <li>
                <Link
                  href="/pricing"
                  className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t("pricing")}
                </Link>
              </li>
              <li>
                <Link
                  href="/projects"
                  className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t("projects")}
                </Link>
              </li>
            </ul>
          </div>

          {/* Company */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-foreground">{t("company")}</h4>
            <ul className="space-y-1">
              <li>
                <Link
                  href="/about"
                  className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t("about")}
                </Link>
              </li>
              <li>
                <Link
                  href="/login"
                  className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t("signIn")}
                </Link>
              </li>
              <li>
                <a
                  href="mailto:hello@spikeclip.app"
                  className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t("contact")}
                </a>
              </li>
            </ul>
          </div>

          {/* Legal */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-foreground">{t("legal")}</h4>
            <ul className="space-y-1">
              <li>
                <Link
                  href="/terms"
                  className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t("terms")}
                </Link>
              </li>
              <li>
                <Link
                  href="/privacy"
                  className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t("privacy")}
                </Link>
              </li>
              <li>
                <a
                  href="https://github.com/ahmedhat-7/SpikeClip"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t("github")}
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-hairline flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-muted-foreground">
          <p>{t("rights", { year: new Date().getFullYear() })}</p>
          <p>{t("taglineMeta")}</p>
        </div>
      </div>
    </footer>
  );
}
