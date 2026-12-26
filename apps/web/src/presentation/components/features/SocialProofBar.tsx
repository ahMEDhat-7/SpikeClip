import { useTranslations } from "next-intl";

const PLATFORMS = ["YouTube", "YouTube Shorts", "TikTok", "Instagram Reels"] as const;

function PlatformMark({ name }: { name: (typeof PLATFORMS)[number] }) {
  const initials = name
    .split(" ")
    .map((word) => word[0])
    .join("")
    .slice(0, 2);

  return (
    <span
      aria-hidden="true"
      className="flex h-6 w-6 items-center justify-center rounded-sm border border-hairline bg-card font-mono text-caption font-semibold text-muted-foreground"
    >
      {initials}
    </span>
  );
}

export function SocialProofBar() {
  const t = useTranslations("home.social");

  return (
    <section className="border-b border-hairline bg-surface/40 py-8">
      <div className="container mx-auto px-4 sm:px-6">
        <div className="flex flex-col items-center justify-between gap-6 sm:flex-row">
          <p className="text-small font-medium text-muted-foreground">
            {t("lead")}
          </p>
          <ul className="flex flex-wrap items-center justify-center gap-x-7 gap-y-4">
            {PLATFORMS.map((platform) => (
              <li
                key={platform}
                className="flex items-center gap-2 text-muted-foreground"
              >
                <PlatformMark name={platform} />
                <span className="text-small font-medium">{platform}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
