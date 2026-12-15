import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import type {
  ContentMapRecord,
  ContentMapRepository,
} from "../../../domain/repositories/content-map.repository";

@Injectable()
export class PrismaContentMapRepository implements ContentMapRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findLatestBySource(sourceId: string): Promise<ContentMapRecord | null> {
    const record = await this.prisma.contentMap.findFirst({
      where: { projectSourceId: sourceId },
      orderBy: { version: "desc" },
    });
    if (!record) return null;
    return {
      id: record.id,
      projectId: record.projectId,
      projectSourceId: record.projectSourceId,
      version: record.version,
      provider: record.provider,
      model: record.model,
      language: record.language,
      segments: record.segments,
      provenanceJson: record.provenanceJson,
      createdAt: record.createdAt,
    };
  }
}
