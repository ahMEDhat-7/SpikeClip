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
  }): Promise<Project>;
  update(id: string, data: Partial<{ name: string; description: string; status: string }>): Promise<Project>;
  delete(id: string): Promise<void>;
  /**
   * Organization deletion (FR-002): every project the organization owned
   * becomes a personal project of `userId`. Returns the number transferred.
   * Never deletes — losing a workspace must not lose its projects.
   */
  transferFromOrganization(organizationId: string, userId: string): Promise<number>;
}
