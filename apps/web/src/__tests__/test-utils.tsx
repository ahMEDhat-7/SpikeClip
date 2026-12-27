import type { ReactElement, ReactNode } from "react";
import { render, type RenderOptions } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";

export type TestLocale = "en" | "ar";

const CATALOGUES = { en, ar } as const;

export function IntlWrapper({
  children,
  locale = "en",
}: {
  children: ReactNode;
  locale?: TestLocale;
}) {
  return (
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]}>
      {children}
    </NextIntlClientProvider>
  );
}

/** Render a component inside the real message catalogue (English by default). */
export function renderWithIntl(
  ui: ReactElement,
  options: RenderOptions & { locale?: TestLocale } = {},
) {
  const { locale = "en", ...rest } = options;
  return render(ui, {
    wrapper: ({ children }) => <IntlWrapper locale={locale}>{children}</IntlWrapper>,
    ...rest,
  });
}
