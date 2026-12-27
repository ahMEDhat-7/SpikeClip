"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Link } from "lucide-react";

interface UrlSourceInputProps {
  onAddUrl: (url: string) => Promise<void>;
  disabled?: boolean;
}

const YOUTUBE_URL_PATTERN =
  /(?:youtube\.com\/watch\?.*?v=|youtu\.be\/|youtube\.com\/embed\/)[a-zA-Z0-9_-]{11}/;

export function UrlSourceInput({ onAddUrl, disabled }: UrlSourceInputProps) {
  const t = useTranslations("workspace.urlInput");
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!YOUTUBE_URL_PATTERN.test(url)) {
      setError(t("invalidUrl"));
      return;
    }

    setLoading(true);
    try {
      await onAddUrl(url);
      setUrl("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("addFailed"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Link
            className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            placeholder={t("placeholder")}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (error) setError(null);
            }}
            disabled={loading || disabled}
            aria-label={t("ariaLabel")}
            aria-invalid={Boolean(error)}
            className="ps-8 font-mono text-xs sm:text-sm"
          />
        </div>
        <Button
          type="submit"
          size="sm"
          className="h-9 shrink-0"
          disabled={loading || !url.trim() || disabled}
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            t("addSource")
          )}
        </Button>
      </div>
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
