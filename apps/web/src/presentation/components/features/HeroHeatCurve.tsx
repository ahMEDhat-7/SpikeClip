import { useTranslations } from "next-intl";

/**
 * Signature full-bleed "screening room" replay curve (§6.1).
 *
 * Deterministic, server-rendered SVG with a CSS draw animation that collapses
 * under `prefers-reduced-motion`. Heat colours are data-only: the gradient and
 * peak markers use the `heat-*` ramp, while the three selectable moments use
 * chip-safe heat fills with white text.
 */
const POINTS = 96;
const TOTAL_SECONDS = 754; // 12:34 source

function seeded(index: number): number {
  const raw = Math.sin(index * 12.9898 + 4.1414) * 43758.5453;
  return raw - Math.floor(raw);
}

function buildCurve(): Array<{ x: number; y: number }> {
  const peaks = [
    { center: 0.13, height: 0.74, width: 0.055 },
    { center: 0.37, height: 0.92, width: 0.08 },
    { center: 0.62, height: 0.83, width: 0.07 },
    { center: 0.84, height: 0.95, width: 0.06 },
  ];

  return Array.from({ length: POINTS }, (_, index) => {
    const t = index / (POINTS - 1);
    let value = 0.12 + seeded(index) * 0.06;
    for (const peak of peaks) {
      const distance = (t - peak.center) / peak.width;
      value = Math.max(value, peak.height * Math.exp(-(distance * distance) * 1.35));
    }
    // Gentle intro / outro fades keep the curve anchored to the baseline.
    const edgeFade = Math.min(1, t / 0.04) * Math.min(1, (1 - t) / 0.06);
    value *= 0.45 + 0.55 * edgeFade;
    const x = 24 + t * (1200 - 48);
    const y = 312 - Math.min(1, value) * 252;
    return { x, y };
  });
}

const CURVE = buildCurve();

function linePath(points: Array<{ x: number; y: number }>): string {
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(" ");
}

function areaPath(points: Array<{ x: number; y: number }>): string {
  const first = points[0];
  const last = points[points.length - 1];
  return `${linePath(points)} L${last.x.toFixed(1)} 312 L${first.x.toFixed(1)} 312 Z`;
}

const MOMENTS = [
  { key: "momentOne", x: 13, pointIndex: 13 },
  { key: "momentTwo", x: 37, pointIndex: 37 },
  { key: "momentThree", x: 84, pointIndex: 84 },
] as const;

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function HeroHeatCurve() {
  const t = useTranslations("home.hero");

  return (
    <div className="relative mx-auto w-full max-w-[1200px]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-caption tabular-nums text-hero-muted">
        <span>{t("sourceLabel", { from: formatTime(0), to: formatTime(TOTAL_SECONDS) })}</span>
        <span className="inline-flex items-center gap-2 text-hero-fg">
          <span className="h-2 w-2 rounded-full bg-heat-4" aria-hidden="true" />
          {t("peakLabel", { score: "0.95" })}
        </span>
      </div>

      <div className="relative overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] shadow-e3">
        <svg
          viewBox="0 0 1200 340"
          className="h-auto w-full"
          role="img"
          aria-label={t("chartLabel")}
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="hero-heat-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-heat-4)" stopOpacity="0.42" />
              <stop offset="55%" stopColor="var(--color-heat-3)" stopOpacity="0.14" />
              <stop offset="100%" stopColor="var(--color-heat-1)" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="hero-heat-stroke" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="var(--color-heat-1)" />
              <stop offset="38%" stopColor="var(--color-heat-2)" />
              <stop offset="72%" stopColor="var(--color-heat-3)" />
              <stop offset="100%" stopColor="var(--color-heat-4)" />
            </linearGradient>
          </defs>

          {/* Timeline baseline */}
          <line x1="24" y1="312" x2="1176" y2="312" stroke="currentColor" strokeOpacity="0.14" strokeWidth="1" />

          {MOMENTS.map((moment) => {
            const point = CURVE[moment.pointIndex];
            return (
              <g key={moment.key}>
                <line
                  x1={point.x}
                  x2={point.x}
                  y1={point.y + 8}
                  y2="312"
                  stroke="currentColor"
                  strokeOpacity="0.22"
                  strokeDasharray="4 6"
                />
                <circle cx={point.x} cy={point.y} r="5.5" fill="var(--color-heat-4)" stroke="var(--color-hero-bg)" strokeWidth="2.5" />
              </g>
            );
          })}

          <path d={areaPath(CURVE)} fill="url(#hero-heat-fill)" />
          <path
            d={linePath(CURVE)}
            fill="none"
            stroke="url(#hero-heat-stroke)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={1}
            className="heat-draw"
          />
        </svg>

        {/* Moment chips overlay the curve (hidden on narrow screens where they would collide) */}
        <div className="pointer-events-none absolute inset-0 hidden lg:block" aria-hidden="true">
          {MOMENTS.map((moment) => (
            <span
              key={moment.key}
              className="absolute -translate-x-1/2 -translate-y-full rounded-sm bg-heat-chip-2 px-2 py-1 text-caption font-medium text-white shadow-e1"
              style={{ left: `${moment.x}%`, top: "56%" }}
            >
              {t(moment.key)}
            </span>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-white/10 px-4 py-2.5 font-mono text-caption tabular-nums text-hero-muted">
          <span>{formatTime(0)}</span>
          <span className="hidden sm:inline">{t("clipReady")}</span>
          <span>{formatTime(TOTAL_SECONDS)}</span>
        </div>
      </div>
    </div>
  );
}
