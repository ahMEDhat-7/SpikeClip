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
  const t = await getTranslations({ locale, namespace: "legal.privacy" });
  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
  };
}

export default async function PrivacyPage({ params }: LocalePageProps) {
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
        <h1 className="text-display-l text-foreground">{t("privacy.title")}</h1>
        <p className="text-small text-muted-foreground">
          {t("lastUpdated", { date: updated })}
        </p>
      </header>

      <div className="prose prose-sm max-w-none dark:prose-invert sm:prose-base prose-headings:font-display prose-headings:font-semibold prose-headings:tracking-tight prose-a:text-primary hover:prose-a:underline">
        <h2>{t("privacy.s1Title")}</h2>
        <p>{t("privacy.s1Intro")}</p>
        <ul>
          <li>
            <strong>{t("privacy.s1Account")}</strong> {t("privacy.s1AccountText")}
          </li>
          <li>
            <strong>{t("privacy.s1Usage")}</strong> {t("privacy.s1UsageText")}
          </li>
          <li>
            <strong>{t("privacy.s1Payment")}</strong> {t("privacy.s1PaymentText")}
          </li>
        </ul>

        <h2>{t("privacy.s2Title")}</h2>
        <ul>
          <li>{t("privacy.s2i1")}</li>
          <li>{t("privacy.s2i2")}</li>
          <li>{t("privacy.s2i3")}</li>
          <li>{t("privacy.s2i4")}</li>
        </ul>

        <h2>{t("privacy.s3Title")}</h2>
        <p>{t("privacy.s3Body")}</p>

        <h2>{t("privacy.s4Title")}</h2>
        <ul>
          <li>
            <strong>{t("privacy.s4YouTube")}</strong> {t("privacy.s4YouTubeText")}
          </li>
          <li>
            <strong>{t("privacy.s4Stripe")}</strong> {t("privacy.s4StripeText")}
          </li>
          <li>
            <strong>{t("privacy.s4Google")}</strong> {t("privacy.s4GoogleText")}
          </li>
        </ul>

        <h2>{t("privacy.s5Title")}</h2>
        <p>{t("privacy.s5Body")}</p>

        <h2>{t("privacy.s6Title")}</h2>
        <ul>
          <li>{t("privacy.s6i1")}</li>
          <li>{t("privacy.s6i2")}</li>
          <li>{t("privacy.s6i3")}</li>
          <li>{t("privacy.s6i4")}</li>
        </ul>

        <h2>{t("privacy.s7Title")}</h2>
        <p>
          {t("privacy.s7Prefix")}{" "}
          <a
            href="https://github.com/ahmedhat-7/SpikeClip"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("privacy.s7Link")}
          </a>
          {t("privacy.s7Suffix")}
        </p>
      </div>
    </article>
  );
}
