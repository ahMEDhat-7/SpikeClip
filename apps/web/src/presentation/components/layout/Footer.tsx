"use client";

import Link from "next/link";

export function Footer() {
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
              Find the moments viewers actually rewatch using YouTube heatmap data.
            </p>
          </div>

          {/* Product */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-foreground">Product</h4>
            <ul className="space-y-1">
              <li>
                <Link
                  href="/features"
                  className="inline-flex min-h-10 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Features
                </Link>
              </li>
              <li>
                <Link
                  href="/pricing"
                  className="inline-flex min-h-10 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Pricing
                </Link>
              </li>
              <li>
                <Link
                  href="/projects"
                  className="inline-flex min-h-10 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Projects
                </Link>
              </li>
            </ul>
          </div>

          {/* Company */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-foreground">Company</h4>
            <ul className="space-y-1">
              <li>
                <Link
                  href="/about"
                  className="inline-flex min-h-10 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  About
                </Link>
              </li>
              <li>
                <Link
                  href="/login"
                  className="inline-flex min-h-10 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Sign In
                </Link>
              </li>
              <li>
                <a
                  href="mailto:hello@spikeclip.app"
                  className="inline-flex min-h-10 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Contact
                </a>
              </li>
            </ul>
          </div>

          {/* Legal */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-foreground">Legal</h4>
            <ul className="space-y-1">
              <li>
                <Link
                  href="/terms"
                  className="inline-flex min-h-10 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Terms
                </Link>
              </li>
              <li>
                <Link
                  href="/privacy"
                  className="inline-flex min-h-10 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Privacy
                </Link>
              </li>
              <li>
                <a
                  href="https://github.com/ahmedhat/SpikeClip"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  GitHub
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-hairline flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-muted-foreground">
          <p>&copy; {new Date().getFullYear()} SpikeClip. All rights reserved.</p>
          <p>Data-driven vertical clip extraction</p>
        </div>
      </div>
    </footer>
  );
}
