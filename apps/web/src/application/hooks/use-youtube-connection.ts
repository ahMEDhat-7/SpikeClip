"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useYoutubeApi } from "@/application/providers/api-provider";
import type { YoutubeConnection, YoutubeChannel } from "@/domain/ports/youtube-api.port";

interface UseYoutubeConnectionReturn {
  connected: boolean;
  connections: YoutubeConnection[];
  channel: YoutubeChannel | null;
  loading: boolean;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: (connectionId: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useYoutubeConnection(): UseYoutubeConnectionReturn {
  const youtubeApi = useYoutubeApi();
  const [connected, setConnected] = useState(false);
  const [connections, setConnections] = useState<YoutubeConnection[]>([]);
  const [channel, setChannel] = useState<YoutubeChannel | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSequenceRef = useRef(0);

  const loadStatus = useCallback(async () => {
    const requestId = ++requestSequenceRef.current;
    try {
      const status = await youtubeApi.getStatus();
      if (requestId !== requestSequenceRef.current) return;
      setConnected(status.connected);
      setConnections(status.connections);
      setError(null);

      if (status.connected) {
        const ch = await youtubeApi.getChannel();
        if (requestId === requestSequenceRef.current) setChannel(ch);
      } else {
        setChannel(null);
      }
    } catch (err) {
      if (requestId === requestSequenceRef.current) {
        setError(err instanceof Error ? err.message : "Failed to load YouTube status");
      }
    }
  }, [youtubeApi]);

  useEffect(() => {
    void loadStatus().finally(() => {
      if (requestSequenceRef.current > 0) setLoading(false);
    });
    return () => {
      requestSequenceRef.current += 1;
    };
  }, [loadStatus]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("youtube");
    if (outcome === "error") {
      setError(url.searchParams.get("reason") || "YouTube authorization was not completed.");
    }
    if (outcome) {
      url.searchParams.delete("youtube");
      url.searchParams.delete("reason");
      window.history.replaceState({}, "", url.toString());
    }
  }, []);

  const connect = useCallback(async () => {
    setError(null);
    try {
      await youtubeApi.connect();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to connect YouTube");
      throw err;
    }
  }, [youtubeApi]);

  const disconnect = useCallback(async (connectionId: string) => {
    setError(null);
    try {
      await youtubeApi.disconnect(connectionId);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to disconnect YouTube");
      throw err;
    }
  }, [youtubeApi, loadStatus]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await loadStatus();
    } finally {
      setLoading(false);
    }
  }, [loadStatus]);

  return { connected, connections, channel, loading, error, connect, disconnect, refresh };
}
