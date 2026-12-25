import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Noto_Sans_Arabic } from "next/font/google";
import { Toaster } from "sonner";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";
import { ThemeProvider } from "@/presentation/providers/ThemeProvider";
import { SiteChrome } from "@/presentation/components/layout/SiteChrome";
import { Providers } from "@/application/providers/providers";

const inter = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-inter", display: "swap" });
// Arabic captions and UI text (B33) — applied via :lang(ar), [dir=rtl], .font-arabic.
const notoArabic = Noto_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-noto-arabic",
  display: "swap",
});
const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://spikeclip.app";
const DESCRIPTION =
  "Turn long videos into ready-to-post vertical clips with Arabic and English captions. SpikeClip finds the moments viewers actually rewatch, then frames, captions and packages them for Shorts, Reels and TikTok.";

// Real <script type="application/ld+json"> (B31) — metadata.other renders a <meta> tag.
const JSON_LD = [
  { "@context": "https://schema.org", "@type": "Organization", name: "SpikeClip", url: SITE_URL, logo: `${SITE_URL}/logo.svg` },
  { "@context": "https://schema.org", "@type": "WebSite", name: "SpikeClip", url: SITE_URL, description: DESCRIPTION },
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "SpikeClip",
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Web",
    description: DESCRIPTION,
    inLanguage: ["en", "ar"],
  },
];

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "SpikeClip — Find what viewers actually rewatch",
    template: "%s | SpikeClip",
  },
  description: DESCRIPTION,
  openGraph: {
    type: "website",
    locale: "en_US",
    siteName: "SpikeClip",
    title: "SpikeClip — Find what viewers actually rewatch",
    description: DESCRIPTION,
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "SpikeClip — heat-guided vertical clips" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "SpikeClip — Find what viewers actually rewatch",
    description: DESCRIPTION,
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

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${inter.variable} ${jetbrains.variable} ${notoArabic.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD).replace(/</g, "\\u003c") }}
        />
      </head>
      <body className="antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <Providers>
            <a
              href="#main-content"
              className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[9999] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground focus:outline-none"
            >
              Skip to content
            </a>
            <SiteChrome>{children}</SiteChrome>
          </Providers>
          <Toaster
            richColors
            position="top-right"
            duration={5000}
            closeButton
            toastOptions={{ className: "max-w-md" }}
          />
        </ThemeProvider>
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
