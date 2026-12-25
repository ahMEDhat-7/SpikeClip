import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "SpikeClip Privacy Policy",
};

export default function PrivacyPage() {
  return (
    <article className="container mx-auto px-4 sm:px-6 py-16 sm:py-24 max-w-2xl">
      <header className="space-y-3 pb-8 border-b border-hairline mb-10">
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">
          Privacy Policy
        </h1>
        <p className="text-sm text-muted-foreground">
          Last updated{" "}
          {new Date().toLocaleDateString("en-US", {
            year: "numeric",
            month: "long",
            day: "numeric",
          })}
        </p>
      </header>

      <div className="prose prose-sm sm:prose-base dark:prose-invert max-w-none prose-headings:font-display prose-headings:font-semibold prose-headings:tracking-tight prose-a:text-primary prose-a:no-underline hover:prose-a:underline">
        <h2>1. Information We Collect</h2>
        <p>We collect the following information when you use SpikeClip:</p>
        <ul>
          <li>
            <strong>Account information:</strong> Email address and display name
          </li>
          <li>
            <strong>Usage data:</strong> YouTube URLs analyzed, clips created, and usage quotas
          </li>
          <li>
            <strong>Payment information:</strong> Processed by Stripe (we do not store card details)
          </li>
        </ul>

        <h2>2. How We Use Your Information</h2>
        <ul>
          <li>Provide and maintain the Service</li>
          <li>Process your video analyses and clip exports</li>
          <li>Manage your account and subscription</li>
          <li>Communicate with you about the Service</li>
        </ul>

        <h2>3. Data Storage</h2>
        <p>
          Your data is stored securely on our infrastructure. Video analyses and clips are
          stored temporarily and may be deleted after a period of inactivity.
        </p>

        <h2>4. Third-Party Services</h2>
        <ul>
          <li>
            <strong>YouTube (yt-dlp):</strong> To fetch video metadata and heatmap data
          </li>
          <li>
            <strong>Stripe:</strong> To process payments for premium plans
          </li>
          <li>
            <strong>Google OAuth:</strong> For optional social sign-in
          </li>
        </ul>

        <h2>5. Data Retention</h2>
        <p>
          We retain your account information for as long as your account is active. Video
          analysis data and clips may be automatically deleted after 30 days of inactivity.
        </p>

        <h2>6. Your Rights</h2>
        <ul>
          <li>Access your personal data</li>
          <li>Correct inaccurate data</li>
          <li>Delete your account and associated data</li>
          <li>Export your data</li>
        </ul>

        <h2>7. Contact</h2>
        <p>
          For privacy-related inquiries, open an issue on our{" "}
          <a href="https://github.com/ahmedhat/SpikeClip">GitHub repository</a>.
        </p>
      </div>
    </article>
  );
}
