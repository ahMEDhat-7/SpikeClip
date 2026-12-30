import { Injectable, OnModuleDestroy, OnModuleInit, Logger } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit(): Promise<void> {
    // PostgreSQL is the source of truth. Starting an HTTP server without it
    // creates false readiness and accepts requests that cannot be completed.
    // Fail bootstrap instead; the process supervisor can retry the process.
    await this.$connect();
    this.logger.log("PostgreSQL connection established");
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
