export interface ProjectData {
  id: string;
  userId: string;
  organizationId: string | null;
  youtubeConnectionId: string | null;
  name: string;
  description: string | null;
  status: string;
  /**
   * S-B (B2): validated `ProjectSettings` snapshot (PRD §10). `null`/absent
   * means "all defaults" — `coerceProjectSettings` fills them on read paths.
   */
  settings?: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export class Project {
  constructor(private readonly data: ProjectData) {}

  get id(): string { return this.data.id; }
  get userId(): string { return this.data.userId; }
  /** Non-null makes this an organization project (B5 / FR-002). */
  get organizationId(): string | null { return this.data.organizationId; }
  get youtubeConnectionId(): string | null { return this.data.youtubeConnectionId; }
  get name(): string { return this.data.name; }
  get description(): string | null { return this.data.description; }
  get status(): string { return this.data.status; }
  get settings(): unknown { return this.data.settings; }
  get createdAt(): Date { return this.data.createdAt; }
  get updatedAt(): Date { return this.data.updatedAt; }

  isActive(): boolean { return this.data.status === "active"; }

  toRaw(): ProjectData { return { ...this.data }; }
}

export function createProject(data: ProjectData): Project {
  return new Project(data);
}
