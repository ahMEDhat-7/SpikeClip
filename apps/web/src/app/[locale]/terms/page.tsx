import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "SpikeClip Terms of Service",
};

export default function TermsPage() {
  return (
    <article className="container mx-auto px-4 sm:px-6 py-16 sm:py-24 max-w-2xl">
      <header className="space-y-3 pb-8 border-b border-hairline mb-10">
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">
          Terms of Service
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
        <h2>1. Acceptance of Terms</h2>
        <p>
          By accessing or using SpikeClip (&quot;the Service&quot;), you agree to be bound by
          these Terms of Service. If you do not agree, do not use the Service.
        </p>

        <h2>2. Description of Service</h2>
        <p>
          SpikeClip is a YouTube heatmap-driven clip extraction tool. It analyzes viewer
          engagement data to identify the most-replayed moments in videos and allows users to
          create short-form clips.
        </p>

        <h2>3. Account Registration</h2>
        <p>
          You must provide accurate and complete information when creating an account. You are
          responsible for maintaining the security of your account credentials.
        </p>

        <h2>4. Acceptable Use</h2>
        <ul>
          <li>Do not use the Service for any unlawful purpose</li>
          <li>Do not attempt to circumvent usage limits or quotas</li>
          <li>Do not interfere with or disrupt the Service</li>
          <li>Do not use the Service to infringe on intellectual property rights</li>
        </ul>

        <h2>5. Intellectual Property</h2>
        <p>
          The Service and its original content, features, and functionality are owned by
          SpikeClip and are protected by copyright, trademark, and other intellectual property
          laws.
        </p>

        <h2>6. Termination</h2>
        <p>
          We may terminate or suspend your account at any time for conduct that violates these
          Terms or is harmful to other users, third parties, or the business interests of
          SpikeClip.
        </p>

        <h2>7. Disclaimer</h2>
        <p>
          The Service is provided &quot;as is&quot; without warranties of any kind. SpikeClip
          does not guarantee uninterrupted or error-free operation.
        </p>

        <h2>8. Changes to Terms</h2>
        <p>
          We reserve the right to modify these Terms at any time. Continued use of the Service
          after changes constitutes acceptance of the new Terms.
        </p>

        <h2>9. Contact</h2>
        <p>
          For questions about these Terms, open an issue on our{" "}
          <a href="https://github.com/ahmedhat/SpikeClip">GitHub repository</a>.
        </p>
      </div>
    </article>
  );
}
