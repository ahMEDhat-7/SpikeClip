import { Injectable, Inject, ForbiddenException, NotFoundException } from "@nestjs/common";
import {
  hasCapability,
  type OrganizationCapability,
  type OrganizationRole,
} from "@spikeclip/shared";
import { PROJECT_REPOSITORY, type ProjectRepository } from "../../domain/repositories/project.repository";
import {
  ORGANIZATION_REPOSITORY,
  type OrganizationRepository,
} from "../../domain/repositories/organization.repository";
import type { Project } from "../../domain/entities/project.entity";

/**
 * The single authorization decision for project-scoped resources (FR-002,
 * DOMAIN-MODEL.md §7).
 *
 * Rules, in order:
 * 1. A personal project (`organizationId === null`) is visible only to its
 *    creator, who holds every capability on it.
 * 2. An organization project is governed by the caller's membership role in
 *    the owning organization — including for its creator, so demoting or
 *    removing someone really does revoke their access to work they created.
 * 3. A caller who is neither gets 404, never 403: a project that exists but
 *    is not yours must be indistinguishable from one that does not exist.
 *
 * Capability failures for callers who ARE members are 403 — they are
 * entitled to know the project exists, just not to touch it.
 */
export interface ProjectGrant {
  project: Project;
  /** Role in the owning organization; null for a personal project. */
  role: OrganizationRole | null;
  isProjectCreator: boolean;
}

@Injectable()
export class ProjectAccessService {
  constructor(
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY) private readonly orgRepo: OrganizationRepository,
  ) {}

  /** Null when the project does not exist or the caller has no access to it. */
  async resolve(projectId: string, userId: string): Promise<ProjectGrant | null> {
    const project = await this.projectRepo.findById(projectId);
    if (!project) return null;

    if (project.organizationId === null) {
      return project.userId === userId
        ? { project, role: null, isProjectCreator: true }
        : null;
    }

    const member = await this.orgRepo.findMember(project.organizationId, userId);
    const role = member?.validRole() ?? null;
    if (role === null) return null;
    return { project, role, isProjectCreator: project.userId === userId };
  }

  async requireView(projectId: string, userId: string): Promise<ProjectGrant> {
    const grant = await this.resolve(projectId, userId);
    if (grant === null) throw new NotFoundException("Project not found");
    return grant;
  }

  async requireCapability(
    projectId: string,
    userId: string,
    capability: OrganizationCapability,
  ): Promise<ProjectGrant> {
    const grant = await this.requireView(projectId, userId);
    if (!this.grantCan(grant, capability)) {
      throw new ForbiddenException(`Your role does not allow ${capability} on this project`);
    }
    return grant;
  }

  /** Read access (every role on an org project, creator on a personal one). */
  requireEdit(projectId: string, userId: string): Promise<ProjectGrant> {
    return this.requireCapability(projectId, userId, "editProjects");
  }

  /** Exporting is open to every role (SECURITY-AUTH.md §6). */
  requireExport(projectId: string, userId: string): Promise<ProjectGrant> {
    return this.requireCapability(projectId, userId, "exportClips");
  }

  grantCan(grant: ProjectGrant, capability: OrganizationCapability): boolean {
    // Personal project: the creator is the tenant and holds everything.
    if (grant.role === null) return true;
    return hasCapability(grant.role, capability);
  }

  /**
   * Organization-level check used when creating something that is not yet a
   * project row (e.g. a project inside an organization). 404 for non-members
   * so an organization ID cannot be probed; 403 for members without the
   * capability.
   */
  async requireOrganizationCapability(
    organizationId: string,
    userId: string,
    capability: OrganizationCapability,
  ): Promise<OrganizationRole> {
    const member = await this.orgRepo.findMember(organizationId, userId);
    const role = member?.validRole() ?? null;
    if (role === null) throw new NotFoundException("Organization not found");
    if (!hasCapability(role, capability)) {
      throw new ForbiddenException(`Your role does not allow ${capability} in this organization`);
    }
    return role;
  }

  /** Organization IDs the caller belongs to — the input to project listing. */
  organizationIdsForUser(userId: string): Promise<string[]> {
    return this.orgRepo.findOrganizationIdsForUser(userId);
  }
}
