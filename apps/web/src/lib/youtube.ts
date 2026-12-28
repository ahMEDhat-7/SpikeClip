import { parseYoutubeVideoId } from "@/domain/entities/youtube-url";

export function extractVideoId(url: string): string | null {
  return parseYoutubeVideoId(url);
}
