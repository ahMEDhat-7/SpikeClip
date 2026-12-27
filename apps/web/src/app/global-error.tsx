"use client";

import { useEffect, useState } from "react";
import * as Sentry from "@sentry/nextjs";
import { Button } from "@/components/ui/button";

const COPY = {
  en: {
    lang: "en",
    dir: "ltr" as const,
    title: "Something went wrong",
    body: "A critical error occurred. Please try again.",
    action: "Try Again",
  },
  ar: {
    lang: "ar",
    dir: "rtl" as const,
    title: "حدث خطأ ما",
    body: "حدث خطأ جسيم. يرجى المحاولة مرة أخرى.",
    action: "أعد المحاولة",
  },
};

function prefersArabic(): boolean {
  if (typeof window === "undefined") return false;
  const path = window.location.pathname;
  return (
    path === "/ar" ||
    path.startsWith("/ar/") ||
    document.documentElement.lang === "ar" ||
    document.cookie.split("; ").includes("NEXT_LOCALE=ar")
  );
}

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [arabic, setArabic] = useState(false);

  useEffect(() => {
    setArabic(prefersArabic());
  }, []);

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  const copy = arabic ? COPY.ar : COPY.en;

  return (
    <html lang={copy.lang} dir={copy.dir} className="dark">
      <body className="bg-background text-foreground">
        <div className="flex min-h-screen flex-col items-center justify-center p-6">
          <div className="max-w-md text-center space-y-4">
            <h2 className="text-2xl font-normal">{copy.title}</h2>
            <p className="text-muted-foreground">{copy.body}</p>
            <Button onClick={reset}>{copy.action}</Button>
          </div>
        </div>
      </body>
    </html>
  );
}
