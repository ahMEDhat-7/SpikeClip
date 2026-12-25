"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Loader2,
  Plus,
  FolderOpen,
  Trash2,
  SlidersHorizontal,
  Search,
  LayoutGrid,
  List,
  ArrowUpRight,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useProjects } from "@/application/hooks/use-projects";
import { useYoutubeConnection } from "@/application/hooks/use-youtube-connection";
import {
  ProjectSettingsFields,
  DEFAULT_SETTINGS_VALUES,
  type ProjectSettingsValues,
} from "@/presentation/components/projects/ProjectSettingsFields";
import { toastError } from "@/lib/toast";

type ViewMode = "grid" | "list";
type SortOrder = "newest" | "oldest" | "name";

function ProjectsContent() {
  const router = useRouter();
  const { projects, loading, error, create, remove } = useProjects();
  const { connected, channel, connect } = useYoutubeConnection();
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectSettings, setNewProjectSettings] =
    useState<ProjectSettingsValues>(DEFAULT_SETTINGS_VALUES);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [sortOrder, setSortOrder] = useState<SortOrder>("newest");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const handleCreateProject = async () => {
    if (!newProjectName.trim()) return;
    setCreating(true);
    try {
      const project = await create({
        name: newProjectName.trim(),
        settings: { ...newProjectSettings },
      });
      setNewProjectName("");
      setNewProjectSettings(DEFAULT_SETTINGS_VALUES);
      setShowNewProject(false);
      router.push(`/projects/${project.id}`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to create project");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (projectId: string) => {
    try {
      await remove(projectId);
      setConfirmDeleteId(null);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to delete project");
    }
  };

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = q
      ? projects.filter(
          (project) =>
            project.name.toLowerCase().includes(q) ||
            (project.description ?? "").toLowerCase().includes(q),
        )
      : [...projects];

    if (sortOrder === "name") {
      return matched.sort((a, b) => a.name.localeCompare(b.name));
    }
    if (sortOrder === "oldest") {
      return matched.sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
    }
    return matched.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [projects, query, sortOrder]);

  if (loading) {
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-background">
        <div className="mx-auto max-w-6xl space-y-8 px-4 sm:px-6 py-10 sm:py-14">
          <div className="flex items-end justify-between border-b border-hairline pb-6">
            <div className="space-y-2">
              <div className="h-7 w-32 rounded-md bg-surface animate-pulse" />
              <div className="h-4 w-56 rounded-md bg-surface animate-pulse" />
            </div>
            <div className="h-9 w-28 rounded-md bg-surface animate-pulse" />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-36 rounded-[10px] border border-hairline bg-card animate-pulse" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-background">
      <div className="mx-auto max-w-6xl space-y-7 px-4 sm:px-6 py-10 sm:py-12">
        {/* Header */}
        <div className="flex flex-col gap-4 border-b border-hairline pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
              Projects
            </h1>
            <p className="text-sm text-muted-foreground">
              Manage sources, ranked scenes, and vertical clip exports.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {connected ? (
              <span className="inline-flex h-8 items-center rounded-md border border-hairline bg-surface-2 px-2.5 text-xs text-muted-foreground">
                {channel?.title ?? "YouTube connected"}
              </span>
            ) : (
              <Button variant="outline" size="sm" onClick={connect}>
                Connect YouTube
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => setShowNewProject((open) => !open)}
            >
              {showNewProject ? (
                <>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Close
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Project
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Hairline summary strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-px overflow-hidden rounded-[8px] border border-hairline bg-hairline">
          <div className="bg-card px-4 py-3.5 space-y-1">
            <p className="text-xs text-muted-foreground">Total projects</p>
            <p className="font-mono text-xl font-semibold leading-none tabular-nums">
              {projects.length}
            </p>
          </div>
          <div className="bg-card px-4 py-3.5 space-y-1">
            <p className="text-xs text-muted-foreground">Showing</p>
            <p className="font-mono text-xl font-semibold leading-none tabular-nums">
              {filteredProjects.length}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1 bg-card px-4 py-3.5 space-y-1">
            <p className="text-xs text-muted-foreground">Channel source</p>
            <p className="text-sm font-medium leading-tight truncate">
              {connected ? (channel?.title ?? "YouTube connected") : "Paste URL or connect"}
            </p>
          </div>
        </div>

        {/* Create Project drawer panel */}
        {showNewProject && (
          <Card>
            <CardHeader className="border-b border-hairline pb-4">
              <CardTitle className="text-base">Create new project</CardTitle>
              <CardDescription className="text-xs">
                Set default language, clip count, and output ratio for this workspace.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-5 space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="new-project-name"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Project name
                </label>
                <Input
                  id="new-project-name"
                  placeholder="e.g. Tech Podcast Ep. 15"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleCreateProject();
                    if (e.key === "Escape") setShowNewProject(false);
                  }}
                />
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Production settings</p>
                <ProjectSettingsFields
                  values={newProjectSettings}
                  onChange={setNewProjectSettings}
                  idPrefix="new-project"
                  disabled={creating}
                />
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-hairline">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setShowNewProject(false);
                    setNewProjectName("");
                    setNewProjectSettings(DEFAULT_SETTINGS_VALUES);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={() => void handleCreateProject()}
                  disabled={!newProjectName.trim() || creating}
                >
                  {creating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  Create project
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            {error}
          </div>
        )}

        {/* Toolbar */}
        {projects.length > 0 && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search projects..."
                className="pl-8"
                aria-label="Search projects"
              />
            </div>

            <div className="flex items-center gap-2 self-end sm:self-auto">
              <label htmlFor="projects-sort" className="sr-only">
                Sort projects
              </label>
              <select
                id="projects-sort"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as SortOrder)}
                className="h-9 rounded-md border border-input bg-card px-2.5 text-xs font-medium text-foreground focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/20"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="name">Name (A–Z)</option>
              </select>

              <div
                className="inline-flex rounded-md border border-hairline bg-surface-2 p-0.5"
                role="group"
                aria-label="View mode"
              >
                <button
                  type="button"
                  onClick={() => setViewMode("grid")}
                  aria-pressed={viewMode === "grid"}
                  aria-label="Grid view"
                  className={`flex h-7 w-7 items-center justify-center rounded-[5px] transition-colors cursor-pointer ${
                    viewMode === "grid"
                      ? "bg-card text-foreground border border-hairline"
                      : "text-muted-foreground hover:text-foreground border border-transparent"
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  aria-pressed={viewMode === "list"}
                  aria-label="List view"
                  className={`flex h-7 w-7 items-center justify-center rounded-[5px] transition-colors cursor-pointer ${
                    viewMode === "list"
                      ? "bg-card text-foreground border border-hairline"
                      : "text-muted-foreground hover:text-foreground border border-transparent"
                  }`}
                >
                  <List className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Empty state */}
        {projects.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-hairline py-20 text-center px-4">
            <FolderOpen className="h-8 w-8 text-muted-foreground/70" aria-hidden="true" />
            <p className="mt-4 text-sm font-medium">No projects yet</p>
            <p className="mt-1 text-xs text-muted-foreground max-w-sm">
              Create a project to import a source video, analyze replay intensity, and generate vertical clips.
            </p>
            <Button
              size="sm"
              className="mt-5"
              onClick={() => setShowNewProject(true)}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Create Your First Project
            </Button>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-hairline py-14 text-center px-4">
            <p className="text-sm font-medium">No matching projects</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Try a different search term or clear the filter.
            </p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => setQuery("")}>
              Clear search
            </Button>
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredProjects.map((project) => {
              const confirmingDelete = confirmDeleteId === project.id;
              return (
                <Card
                  key={project.id}
                  className="flex flex-col justify-between transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover/40"
                >
                  <CardContent className="p-5 flex-1 flex flex-col justify-between gap-5">
                    <div className="min-w-0 space-y-1.5">
                      <Link
                        href={`/projects/${project.id}`}
                        className="group inline-flex max-w-full items-center gap-1.5 text-sm font-semibold tracking-tight text-foreground hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                      >
                        <span className="truncate">{project.name}</span>
                        <ArrowUpRight
                          className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary"
                          aria-hidden="true"
                        />
                      </Link>
                      {project.description ? (
                        <p className="line-clamp-2 text-xs text-muted-foreground leading-relaxed">
                          {project.description}
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground/70">
                          Ready for source analysis and clip exports.
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-hairline">
                      <span className="text-xs font-mono tabular-nums text-muted-foreground">
                        {new Date(project.createdAt).toLocaleDateString()}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {confirmingDelete ? (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </Button>
                            <Button
                              variant="destructive"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              onClick={() => void handleDelete(project.id)}
                            >
                              Delete
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              asChild
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              aria-label="Open editor"
                            >
                              <Link href={`/projects/${project.id}/editor`}>
                                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                              </Link>
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive"
                              aria-label="Delete project"
                              onClick={() => setConfirmDeleteId(project.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        ) : (
          <div className="divide-y divide-hairline rounded-[10px] border border-hairline bg-card overflow-hidden">
            {filteredProjects.map((project) => {
              const confirmingDelete = confirmDeleteId === project.id;
              return (
                <div
                  key={project.id}
                  className="flex flex-col gap-3 px-4 sm:px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between hover:bg-surface-hover/50 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <Link
                      href={`/projects/${project.id}`}
                      className="inline-flex max-w-full items-center gap-1.5 text-sm font-medium text-foreground hover:text-primary transition-colors"
                    >
                      <span className="truncate">{project.name}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </Link>
                    {project.description && (
                      <p className="truncate text-xs text-muted-foreground">{project.description}</p>
                    )}
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <span className="text-xs font-mono tabular-nums text-muted-foreground">
                      {new Date(project.createdAt).toLocaleDateString()}
                    </span>
                    <div className="flex items-center gap-1">
                      {confirmingDelete ? (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            onClick={() => void handleDelete(project.id)}
                          >
                            Delete
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/projects/${project.id}/editor`}>Editor</Link>
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            aria-label="Delete project"
                            onClick={() => setConfirmDeleteId(project.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ProjectsPage() {
  return (
    <Suspense
      fallback={
        <div className="fixed inset-0 flex items-center justify-center bg-background">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <ProjectsContent />
    </Suspense>
  );
}
