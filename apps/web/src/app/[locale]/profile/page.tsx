"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/application/hooks/use-auth";
import { Loader2 } from "lucide-react";
import { SUCCESS_MESSAGE_TIMEOUT_MS } from "@/lib/constants";

export default function ProfilePage() {
  const router = useRouter();
  const { user, isLoading: authLoading, updateProfile, refreshUser } = useAuth();
  const profileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [name, setName] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
    }
  }, [authLoading, user, router]);

  useEffect(() => {
    if (user) {
      setName(user.name || "");
    }
  }, [user]);

  useEffect(() => {
    return () => {
      if (profileTimerRef.current) clearTimeout(profileTimerRef.current);
    };
  }, []);

  const handleProfileSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setProfileError(null);
      setProfileSuccess(false);
      setProfileSaving(true);

      try {
        await updateProfile({ name });
        await refreshUser();
        setProfileSuccess(true);
        profileTimerRef.current = setTimeout(
          () => setProfileSuccess(false),
          SUCCESS_MESSAGE_TIMEOUT_MS
        );
      } catch (err) {
        setProfileError(err instanceof Error ? err.message : "Update failed");
      } finally {
        setProfileSaving(false);
      }
    },
    [name, updateProfile, refreshUser]
  );

  if (authLoading) {
    return (
      <div className="container mx-auto px-4 sm:px-6 py-10 sm:py-14" aria-busy="true" aria-live="polite">
        <div className="max-w-2xl mx-auto space-y-6">
          <div className="space-y-2">
            <div className="h-8 w-36 bg-surface rounded-md animate-pulse" />
            <div className="h-4 w-56 bg-surface rounded-md animate-pulse" />
          </div>
          <div className="rounded-xl border border-hairline bg-card p-6 space-y-5">
            <div className="h-5 w-40 bg-surface rounded-md animate-pulse" />
            <div className="h-10 w-full bg-surface rounded-lg animate-pulse" />
            <div className="h-10 w-full bg-surface rounded-lg animate-pulse" />
            <div className="h-10 w-32 bg-surface rounded-lg animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="container mx-auto px-4 sm:px-6 py-10 sm:py-14">
      <div className="max-w-2xl mx-auto space-y-8">
        <div className="space-y-1.5 border-b border-hairline pb-6">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">Profile</h1>
          <p className="text-sm text-muted-foreground">
            Manage your account information and monthly plan allowance.
          </p>
        </div>

        {/* Account summary row */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-px bg-hairline border border-hairline rounded-xl overflow-hidden">
          <div className="bg-card p-5 space-y-1">
            <p className="text-xs text-muted-foreground">Plan</p>
            <p className="text-base font-semibold capitalize">{user.plan}</p>
          </div>
          <div className="bg-card p-5 space-y-1">
            <p className="text-xs text-muted-foreground">Analyses used</p>
            <p className="text-base font-mono font-semibold tabular-nums">
              {user.analysesUsed} / {user.analysesLimit}
            </p>
          </div>
          <div className="bg-card p-5 space-y-1 col-span-2 sm:col-span-1">
            <p className="text-xs text-muted-foreground">Clips exported</p>
            <p className="text-base font-mono font-semibold tabular-nums">
              {user.clipsUsed} / {user.clipsLimit}
            </p>
          </div>
        </div>

        {/* Settings form */}
        <div className="rounded-xl border border-hairline bg-card p-6 sm:p-7 space-y-6">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-foreground">
              Account information
            </h2>
            <p className="text-sm text-muted-foreground">
              Update how your name appears across shared workspaces.
            </p>
          </div>

          <form onSubmit={handleProfileSubmit} className="space-y-5">
            {profileError && (
              <div
                role="alert"
                className="p-3 text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-lg"
              >
                {profileError}
              </div>
            )}
            {profileSuccess && (
              <div
                role="status"
                className="p-3 text-sm text-success bg-success/10 border border-success/20 rounded-lg"
              >
                Profile updated successfully.
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="name" className="text-xs font-medium text-foreground">
                Display name
              </label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                required
                maxLength={100}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="email-readonly" className="text-xs font-medium text-muted-foreground">
                Email address
              </label>
              <Input
                id="email-readonly"
                value={user.email}
                disabled
                className="bg-surface/60 text-muted-foreground"
              />
              <p className="text-xs text-muted-foreground">
                Email is managed by your sign-in provider.
              </p>
            </div>

            <div className="pt-2">
              <Button type="submit" disabled={profileSaving}>
                {profileSaving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save changes"
                )}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
