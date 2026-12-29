"use client";

import { useState, useCallback, useEffect, useMemo, createContext, useContext, useRef, ReactNode } from "react";
import { useAuthApi } from "@/application/providers/api-provider";
import { toastWarning } from "@/lib/toast";
import { type PlanTierValue } from "@spikeclip/shared";

interface User {
  id: string;
  email: string;
  name: string;
  plan: PlanTierValue;
  analysesUsed: number;
  analysesLimit: number;
  scenesLimit: number;
  clipsUsed: number;
  clipsLimit: number;
  preferredLocale?: "en" | "ar";
  createdAt?: string;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  logout: () => Promise<void>;
  updateProfile: (data: { name?: string; preferredLocale?: "en" | "ar" }) => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return context;
}

function useAuthProvider(): AuthContextType {
  const authApi = useAuthApi();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const profileRequestRef = useRef(0);
  const profileControllerRef = useRef<AbortController | null>(null);

  const setUserFromProfile = useCallback((profile: { id: string; email: string; name: string; plan: PlanTierValue; analysesUsed: number; analysesLimit: number; scenesLimit: number; clipsUsed: number; clipsLimit: number; preferredLocale?: "en" | "ar"; createdAt?: string }) => {
    setUser({
      id: profile.id,
      email: profile.email,
      name: profile.name,
      plan: profile.plan,
      analysesUsed: profile.analysesUsed,
      analysesLimit: profile.analysesLimit,
      scenesLimit: profile.scenesLimit,
      clipsUsed: profile.clipsUsed,
      clipsLimit: profile.clipsLimit,
      preferredLocale: profile.preferredLocale,
      createdAt: profile.createdAt,
    });
    // A saved profile preference seeds the locale cookie on a fresh browser
    // without overriding an explicit switch made on this device.
    if (
      profile.preferredLocale &&
      typeof document !== "undefined" &&
      !document.cookie.split("; ").some((entry) => entry.startsWith("NEXT_LOCALE="))
    ) {
      document.cookie = `NEXT_LOCALE=${profile.preferredLocale}; path=/; max-age=31536000; samesite=lax`;
    }
  }, []);

  const refreshUser = useCallback(async () => {
    profileControllerRef.current?.abort();
    const controller = new AbortController();
    profileControllerRef.current = controller;
    const requestId = ++profileRequestRef.current;
    try {
      const profile = await authApi.getProfile(controller.signal);
      if (requestId !== profileRequestRef.current || controller.signal.aborted) return;
      if (profile) setUserFromProfile(profile);
      else setUser(null);
    } catch (err) {
      if (requestId !== profileRequestRef.current || controller.signal.aborted) return;
      // A transient API failure must not turn a valid local session into a
      // signed-out state. A confirmed 401 is represented by a null profile.
      const isNetworkError = err instanceof TypeError && err.message.includes("fetch");
      if (isNetworkError) toastWarning("Connection issue. Please check your network.");
    } finally {
      if (profileControllerRef.current === controller) profileControllerRef.current = null;
    }
  }, [authApi, setUserFromProfile]);

  useEffect(() => {
    let active = true;
    void refreshUser().finally(() => {
      if (active) setIsLoading(false);
    });
    return () => {
      active = false;
      profileRequestRef.current += 1;
      profileControllerRef.current?.abort();
      profileControllerRef.current = null;
    };
  }, [refreshUser]);

  const logout = useCallback(async () => {
    profileRequestRef.current += 1;
    profileControllerRef.current?.abort();
    profileControllerRef.current = null;
    try {
      await authApi.logout();
    } catch {
      // proceed with client-side logout even if API call fails
    }
    setUser(null);
    window.location.href = "/login";
  }, [authApi]);

  const updateProfile = useCallback(async (data: { name?: string; preferredLocale?: "en" | "ar" }) => {
    const updated = await authApi.updateProfile(data);
    setUserFromProfile(updated);
  }, [setUserFromProfile]);

  return useMemo(() => ({ user, isLoading, logout, updateProfile, refreshUser }), [user, isLoading, logout, updateProfile, refreshUser]);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const auth = useAuthProvider();
  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}
