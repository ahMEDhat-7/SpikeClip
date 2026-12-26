import { useTranslations } from "next-intl";

export function ProblemSection() {
  const t = useTranslations("home.problem");

  return (
    <section className="py-section">
      <div className="container mx-auto px-4 sm:px-6">
        <div className="mx-auto max-w-3xl space-y-5 text-center">
          <p className="text-overline uppercase text-primary-text">{t("overline")}</p>
          <h2 className="text-display-l text-foreground">{t("title")}</h2>
          <p className="mx-auto max-w-2xl text-body-l text-muted-foreground">
            {t("body")}
          </p>
        </div>
      </div>
    </section>
  );
}
