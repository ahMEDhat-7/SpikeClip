import type { Metadata } from "next";
import localFont from "next/font/local";
import { notFound } from "next/navigation";
import { Toaster } from "sonner";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import "../globals.css";
import { ThemeProvider } from "@/presentation/providers/ThemeProvider";
import { SiteChrome } from "@/presentation/components/layout/SiteChrome";
import { Providers } from "@/application/providers/providers";
import { routing, type AppLocale } from "@/i18n/routing";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";

const inter = localFont({ src: "../../../../api/assets/fonts/InterVariable.ttf", variable: "--font-inter", display: "swap", weight: "100 900" });
// Arabic captions and UI text (B33) — applied via :lang(ar), [dir=rtl], .font-arabic.
const notoArabic = localFont({ src: "../../../../api/assets/fonts/NotoSansArabic.ttf", variable: "--font-noto-arabic", display: "swap", weight: "100 900" });
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://spikeclip.app";

const catalogues: Record<AppLocale, typeof en> = { en, ar };

type LocaleLayoutProps = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

function resolveLocale(raw: string): AppLocale {
  return hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = resolveLocale(raw);
  const meta = catalogues[locale].meta;

  return {
    metadataBase: new URL(SITE_URL),
    title: {
      default: meta.title,
      template: "%s | SpikeClip",
    },
    description: meta.description,
    alternates: {
      canonical: locale === "ar" ? "/ar" : "/",
      languages: {
        en: "/",
        ar: "/ar",
        "x-default": "/",
      },
    },
    openGraph: {
      type: "website",
      locale: locale === "ar" ? "ar_AR" : "en_US",
      siteName: "SpikeClip",
      title: meta.title,
      description: meta.description,
      images: [{ url: "/og-image.png", width: 1200, height: 630, alt: meta.ogAlt }],
    },
    twitter: {
      card: "summary_large_image",
      title: meta.title,
      description: meta.description,
      images: ["/og-image.png"],
    },
    icons: {
      icon: "/icon.svg",
      apple: "/apple-icon.svg",
    },
    robots: {
      index: true,
      follow: true,
    },
  };
}

export default async function LocaleLayout({ children, params }: LocaleLayoutProps) {
  const { locale: raw } = await params;
  if (!hasLocale(routing.locales, raw)) notFound();
  const locale: AppLocale = raw;
  const messages = catalogues[locale];
  const dir = locale === "ar" ? "rtl" : "ltr";

  // Enables static rendering for pages under this locale.
  setRequestLocale(locale);

  // Real <script type="application/ld+json"> (B31) — metadata.other renders a <meta> tag.
  const jsonLd = [
    { "@context": "https://schema.org", "@type": "Organization", name: "SpikeClip", url: SITE_URL, logo: `${SITE_URL}/logo.svg` },
    { "@context": "https://schema.org", "@type": "WebSite", name: "SpikeClip", url: SITE_URL, description: messages.meta.description, inLanguage: ["en", "ar"] },
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "SpikeClip",
      applicationCategory: "MultimediaApplication",
      operatingSystem: "Web",
      description: messages.meta.description,
      inLanguage: ["en", "ar"],
    },
  ];

  return (
    <html
      lang={locale}
      dir={dir}
      data-scroll-behavior="smooth"
      className={`${inter.variable} ${notoArabic.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
        />
      </head>
      <body className="antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <NextIntlClientProvider locale={locale} messages={messages}>
            <Providers>
              <a
                href="#main-content"
                className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[9999] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground focus:outline-none"
              >
                {messages.common.skipToContent}
              </a>
              <SiteChrome>{children}</SiteChrome>
            </Providers>
            <Toaster
              richColors
              position={locale === "ar" ? "top-left" : "top-right"}
              duration={5000}
              closeButton
              toastOptions={{ className: "max-w-md" }}
            />
          </NextIntlClientProvider>
        </ThemeProvider>
        {/* Vercel-only telemetry: on self-hosted builds these fetch
            Vercel script endpoints from our own origin and 404. */}
        {process.env.VERCEL === "1" && (
          <>
            <Analytics />
            <SpeedInsights />
          </>
        )}
      </body>
    </html>
  );
}
