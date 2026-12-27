"use client";

import { Suspense, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { Flame, FolderOpen, Loader2, Plus, Trash2, Youtube } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useProjects } from "@/application/hooks/use-projects";
import { useYoutubeConnection } from "@/application/hooks/use-youtube-connection";
import { formatDate } from "@/i18n/format";
import {
  ProjectSettingsFields,
  DEFAULT_SETTINGS_VALUES,
  type ProjectSettingsValues,
} from "@/presentation/components/projects/ProjectSettingsFields";
import { toastError, toastSuccess } from "@/lib/toast";

function ProjectsSkeleton() {
  const t = useTranslations("workspace.projects");
  return (
    <div className="mx-auto w-full max-w-7xl space-y-8 px-4 py-6 sm:px-6 lg:py-8" role="status" aria-busy="true">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-10 w-32 rounded-lg" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-40 w-full rounded-2xl" />
        ))}
      </div>
      <span className="sr-only">{t("loading")}</span>
    </div>
  );
}

function ProjectsContent() {
  const router = useRouter();
  const locale = useLocale() as AppLocale;
  const t = useTranslations("workspace.projects");
  const tCommon = useTranslations("common");
  const { projects, loading, error, create, remove } = useProjects();
  const { connected, channel, connect } = useYoutubeConnection();
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectSettings, setNewProjectSettings] = useState<ProjectSettingsValues>(DEFAULT_SETTINGS_VALUES);
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const closeNewProject = () => {
    setShowNewProject(false);
    setNewProjectName("");
    setNewProjectSettings(DEFAULT_SETTINGS_VALUES);
  };

  const handleCreateProject = async () => {
    if (!newProjectName.trim()) return;
    setCreating(true);
    try {
      const project = await create({ name: newProjectName.trim(), settings: { ...newProjectSettings } });
      closeNewProject();
      router.push(`/projects/${project.id}`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastCreateFailed"));
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async () => {
    if (pendingDelete === null) return;
    setDeleting(true);
    try {
      await remove(pendingDelete.id);
      toastSuccess(t("toastDeleted"));
      setPendingDelete(null);
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("toastDeleteFailed"));
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return <ProjectsSkeleton />;
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-8 px-4 py-6 sm:px-6 lg:py-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {connected ? (
            <span className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-hairline px-3 text-sm text-muted-foreground">
              <Youtube className="h-4 w-4 text-primary-text" aria-hidden="true" />
              {channel?.title ?? t("connectedYouTube")}
            </span>
          ) : (
            <Button variant="outline" className="h-10" onClick={connect}>
              <Youtube className="me-1.5 h-4 w-4" aria-hidden="true" />
              {t("connectYouTube")}
            </Button>
          )}
          <Button className="h-10" onClick={() => setShowNewProject(true)}>
            <Plus className="me-1.5 h-4 w-4" aria-hidden="true" />
            {t("newProject")}
          </Button>
        </div>
      </div>

      {error && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      {projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-hairline">
          <EmptyState
            icon={FolderOpen}
            title={t("emptyTitle")}
            description={t("emptyBody")}
            className="py-16"
            action={
              <Button className="h-10" onClick={() => setShowNewProject(true)}>
                <Plus className="me-1.5 h-4 w-4" aria-hidden="true" />
                {t("createProject")}
              </Button>
            }
          />
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {projects.map((project) => (
            <li
              key={project.id}
              className="group relative flex flex-col overflow-hidden rounded-2xl border border-hairline bg-surface/60 transition-[border-color,transform] hover:-translate-y-0.5 hover:border-foreground/20"
            >
              <div className="relative h-24 overflow-hidden bg-gradient-to-br from-primary/15 via-heat-3/10 to-transparent" aria-hidden="true">
                <svg viewBox="0 0 200 40" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-12 w-full opacity-70">
                  <path
                    d="M0 36 C20 36 30 30 45 30 S65 12 75 12 S95 32 110 32 S130 6 145 6 S165 30 180 30 S195 34 200 34"
                    fill="none"
                    stroke="var(--color-primary)"
                    strokeWidth="1.6"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                <Flame className="absolute start-4 top-4 h-5 w-5 text-primary-text" />
              </div>
              <div className="flex flex-1 items-start gap-2 p-4">
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-medium">
                    <Link
                      href={`/projects/${project.id}`}
                      className="rounded-sm after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {project.name}
                    </Link>
                  </h2>
                  {project.description && (
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{project.description}</p>
                  )}
                  <p className="mt-2 text-xs text-muted-foreground">
                    {t("createdOn", {
                      date: formatDate(locale, new Date(project.createdAt), {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      }),
                    })}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative z-10 h-10 w-10 shrink-0 text-muted-foreground hover:text-danger"
                  aria-label={t("deleteAria", { name: project.name })}
                  onClick={() => setPendingDelete({ id: project.id, name: project.name })}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Sheet
        open={showNewProject}
        title={t("sheetTitle")}
        description={t("sheetDescription")}
        onClose={closeNewProject}
        closeLabel={tCommon("close")}
      >
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void handleCreateProject();
          }}
        >
          <div className="space-y-1.5">
            <label htmlFor="new-project-name" className="text-sm font-medium">
              {t("nameLabel")}
            </label>
            <Input
              id="new-project-name"
              placeholder={t("namePlaceholder")}
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              autoFocus
            />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("productionSettings")}</p>
            <ProjectSettingsFields
              values={newProjectSettings}
              onChange={setNewProjectSettings}
              idPrefix="new-project"
              disabled={creating}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={closeNewProject}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={!newProjectName.trim() || creating}>
              {creating ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {creating ? t("creating") : t("createProject")}
            </Button>
          </div>
        </form>
      </Sheet>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={t("deleteTitle")}
        description={t.rich("deleteDescription", {
          name: pendingDelete?.name ?? "",
          strong: (chunks) => <strong className="text-foreground">{chunks}</strong>,
        })}
        confirmLabel={t("deleteConfirm")}
        tone="danger"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}

export default function ProjectsPage() {
  return (
    <Suspense fallback={<ProjectsSkeleton />}>
      <ProjectsContent />
    </Suspense>
  );
}
