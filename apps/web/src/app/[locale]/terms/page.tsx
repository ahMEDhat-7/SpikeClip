import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { resolveAppLocale } from "@/i18n/routing";
import { formatDate } from "@/i18n/format";

type LocalePageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({
  params,
}: LocalePageProps): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = resolveAppLocale(raw);
  const t = await getTranslations({ locale, namespace: "legal.terms" });
  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
  };
}

export default async function TermsPage({ params }: LocalePageProps) {
  const { locale: raw } = await params;
  const locale = resolveAppLocale(raw);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "legal" });
  const updated = formatDate(locale, new Date(), {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return (
    <article className="container mx-auto max-w-2xl px-4 py-12 sm:px-6 sm:py-16">
      <header className="mb-10 space-y-3 border-b border-hairline pb-8">
        <h1 className="text-display-l text-foreground">{t("terms.title")}</h1>
        <p className="text-small text-muted-foreground">
          {t("lastUpdated", { date: updated })}
        </p>
      </header>

      <div className="prose prose-sm max-w-none dark:prose-invert sm:prose-base prose-headings:font-display prose-headings:font-semibold prose-headings:tracking-tight prose-a:text-primary hover:prose-a:underline">
        <h2>{t("terms.s1Title")}</h2>
        <p>{t("terms.s1Body")}</p>

        <h2>{t("terms.s2Title")}</h2>
        <p>{t("terms.s2Body")}</p>

        <h2>{t("terms.s3Title")}</h2>
        <p>{t("terms.s3Body")}</p>

        <h2>{t("terms.s4Title")}</h2>
        <ul>
          <li>{t("terms.s4i1")}</li>
          <li>{t("terms.s4i2")}</li>
          <li>{t("terms.s4i3")}</li>
          <li>{t("terms.s4i4")}</li>
        </ul>

        <h2>{t("terms.s5Title")}</h2>
        <p>{t("terms.s5Body")}</p>

        <h2>{t("terms.s6Title")}</h2>
        <p>{t("terms.s6Body")}</p>

        <h2>{t("terms.s7Title")}</h2>
        <p>{t("terms.s7Body")}</p>

        <h2>{t("terms.s8Title")}</h2>
        <p>{t("terms.s8Body")}</p>

        <h2>{t("terms.s9Title")}</h2>
        <p>
          {t("terms.s9Prefix")}{" "}
          <a
            href="https://github.com/ahmedhat-7/SpikeClip"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("terms.s9Link")}
          </a>
          {t("terms.s9Suffix")}
        </p>
      </div>
    </article>
  );
}
