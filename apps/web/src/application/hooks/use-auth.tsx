"use client";

import { useState, useCallback, useEffect, useMemo, createContext, useContext, ReactNode } from "react";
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
    try {
      const profile = await authApi.getProfile();
      if (profile) {
        setUserFromProfile(profile);
      } else {
        setUser(null);
      }
    } catch (err) {
      const isNetworkError = err instanceof TypeError && err.message.includes("fetch");
      if (isNetworkError) {
        toastWarning("Connection issue. Please check your network.");
      }
      setUser(null);
    }
  }, [setUserFromProfile]);

  useEffect(() => {
    authApi
      .getProfile()
      .then((profile) => {
        if (profile) {
          setUserFromProfile(profile);
        } else {
          setUser(null);
        }
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setIsLoading(false));
  }, [setUserFromProfile]);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // proceed with client-side logout even if API call fails
    }
    setUser(null);
    window.location.href = "/login";
  }, []);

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
