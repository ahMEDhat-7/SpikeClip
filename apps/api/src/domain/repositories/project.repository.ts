import type { Project } from "../entities/project.entity";

export const PROJECT_REPOSITORY = "PROJECT_REPOSITORY";

export interface ProjectRepository {
  findById(id: string): Promise<Project | null>;
  findByUserId(userId: string): Promise<Project[]>;
  /** Org-owned projects (B5): the second half of "what may this user see". */
  findByOrganizationIds(organizationIds: string[]): Promise<Project[]>;
  create(data: {
    userId: string;
    name: string;
    description?: string;
    youtubeConnectionId?: string;
    organizationId?: string;
    /** Validated `ProjectSettings` (B2) — persisted as `settingsJson`. */
    settingsJson?: unknown;
  }): Promise<Project>;
  update(
    id: string,
    data: Partial<{ name: string; description: string; status: string; settingsJson: unknown }>,
  ): Promise<Project>;
  /**
   * C3b: deletes the project with ALL child rows in one FK-safe transaction
   * and snapshots its object keys into `RetentionRecord` for the daily
   * retention sweep (PRD §16 windows). Never a bare `project.delete` —
   * RenderJob/EditRevision reference GeneratedClip with `onDelete: Restrict`.
   */
  delete(id: string): Promise<void>;
  /**
   * Organization deletion (FR-002): every project the organization owned
   * becomes a personal project of `userId`. Returns the number transferred.
   * Never deletes — losing a workspace must not lose its projects.
   */
  transferFromOrganization(organizationId: string, userId: string): Promise<number>;
}
