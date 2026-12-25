import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { DevPreviewShell } from "@/presentation/components/dev-preview/DevPreviewShell";

export const metadata: Metadata = {
  title: "Screen Preview — SpikeClip",
  description: "Development-only UI preview hub for authenticated SpikeClip screens.",
  robots: { index: false, follow: false },
};

export default function DevPreviewPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  return <DevPreviewShell />;
}
