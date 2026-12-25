import type { Metadata } from "next";
import { Plus_Jakarta_Sans, DM_Sans, JetBrains_Mono } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";
import { ThemeProvider } from "@/presentation/providers/ThemeProvider";
import { Header } from "@/presentation/components/layout/Header";
import { Footer } from "@/presentation/components/layout/Footer";
import { Providers } from "@/application/providers/providers";

const displayFont = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-display",
});

const bodyFont = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-body",
});

const monoFont = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains",
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL || "https://spikeclip.app"
  ),
  title: {
    default: "SpikeClip — Find what viewers actually rewatch",
    template: "%s | SpikeClip",
  },
  description:
    "Extract the most-replayed moments from YouTube videos using real audience heatmap data. No AI guesses — just actual viewer behavior.",
  openGraph: {
    type: "website",
    locale: "en_US",
    siteName: "SpikeClip",
    title: "SpikeClip — Find what viewers actually rewatch",
    description:
      "Extract the most-replayed moments from YouTube videos using real audience heatmap data.",
    images: [{ url: "/og-image.png", width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: "SpikeClip — Find what viewers actually rewatch",
    description:
      "Extract the most-replayed moments from YouTube videos using real audience heatmap data.",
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
  other: {
    "application/ld+json": JSON.stringify([
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        name: "SpikeClip",
        url: process.env.NEXT_PUBLIC_SITE_URL || "https://spikeclip.app",
        logo: `${process.env.NEXT_PUBLIC_SITE_URL || "https://spikeclip.app"}/logo.svg`,
      },
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: "SpikeClip",
        url: process.env.NEXT_PUBLIC_SITE_URL || "https://spikeclip.app",
        description:
          "Extract the most-replayed moments from YouTube videos using real audience heatmap data.",
      },
    ]),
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
      className={`${displayFont.variable} ${bodyFont.variable} ${monoFont.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('theme');if(t==='dark'||(!t||t==='system')&&window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.classList.add('dark')}}catch(e){}`,
          }}
        />
      </head>
      <body className="antialiased bg-background text-foreground selection:bg-primary/15 selection:text-foreground">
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
            <div className="relative flex min-h-screen flex-col">
              <Header />
              <main id="main-content" className="flex-1 pt-16">
                {children}
              </main>
              <Footer />
            </div>
          </Providers>
          <Toaster
            richColors
            position="top-right"
            duration={4500}
            closeButton
            toastOptions={{ className: "max-w-md rounded-lg border border-hairline" }}
          />
        </ThemeProvider>
      </body>
    </html>
  );
}
