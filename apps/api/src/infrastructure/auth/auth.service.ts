import { Injectable, UnauthorizedException, Logger, Inject } from "@nestjs/common";
import { UserRepository, USER_REPOSITORY } from "../../domain/repositories/user.repository";
import { PlanTier } from "@spikeclip/shared";

/**
 * Business/authorization-adjacent profile rules for a user: plan quotas,
 * monthly analysis counters and clip export limits (FR-019).
 *
 * This service deliberately does NOT do authentication. Sign-up, sign-in,
 * sign-out and session resolution belong to Better Auth
 * (`better-auth.config.ts` + `BetterAuthGuard`); roles/ownership/tenant scope
 * belong to `RolesGuard` and the services that own the resources.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(USER_REPOSITORY) private readonly userRepository: UserRepository,
  ) {}

  async getProfile(userId: string): Promise<{
    id: string;
    email: string;
    name: string;
    plan: string;
    analysesUsed: number;
    analysesLimit: number;
    scenesLimit: number;
    clipsUsed: number;
    clipsLimit: number;
    preferredLocale?: "en" | "ar";
    createdAt: Date;
  } | null> {
    const user = await this.userRepository.findById(userId);
    if (!user) return null;

    return {
      id: user.id,
      email: user.email,
      name: user.name ?? "",
      plan: user.plan,
      analysesUsed: user.analysesUsed,
      analysesLimit: user.analysesLimit,
      scenesLimit: user.scenesLimit,
      clipsUsed: user.clipsUsed,
      clipsLimit: user.clipsLimit,
      ...(user.preferredLocale === "ar" || user.preferredLocale === "en"
        ? { preferredLocale: user.preferredLocale }
        : {}),
      createdAt: user.createdAt,
    };
  }

  async checkCanAnalyze(userId: string): Promise<boolean> {
    const user = await this.userRepository.findById(userId);
    if (!user) return false;
    if (user.plan === PlanTier.PRO || user.plan === PlanTier.TEAM) return true;
    await this.userRepository.checkAndResetMonthlyUsage(user.id, user.analysesResetAt);
    return this.userRepository.canUserAnalyze(userId);
  }

  async incrementAnalyses(userId: string): Promise<boolean> {
    const user = await this.userRepository.findById(userId);
    if (!user) return false;
    await this.userRepository.checkAndResetMonthlyUsage(userId, user.analysesResetAt);
    return this.userRepository.incrementAnalyses(userId);
  }

  async decrementAnalyses(userId: string): Promise<boolean> {
    return this.userRepository.decrementAnalyses(userId);
  }

  async checkCanExportClips(userId: string, count: number): Promise<boolean> {
    const user = await this.userRepository.findById(userId);
    if (!user) return false;
    if (user.plan === PlanTier.PRO || user.plan === PlanTier.TEAM) return true;
    await this.userRepository.checkAndResetMonthlyUsage(user.id, user.analysesResetAt);
    const refreshed = await this.userRepository.findById(userId);
    if (!refreshed) return false;
    return this.userRepository.canUserExportClips(userId, count);
  }

  async incrementClips(userId: string, count: number): Promise<boolean> {
    const user = await this.userRepository.findById(userId);
    if (!user) return false;
    await this.userRepository.checkAndResetMonthlyUsage(userId, user.analysesResetAt);
    return this.userRepository.incrementClips(userId, count);
  }

  async updateProfile(
    userId: string,
    data: { name?: string; preferredLocale?: "en" | "ar" }
  ): Promise<{
    id: string;
    email: string;
    name: string;
    plan: string;
    analysesUsed: number;
    analysesLimit: number;
    scenesLimit: number;
    clipsUsed: number;
    clipsLimit: number;
    preferredLocale?: "en" | "ar";
    createdAt: Date;
  }> {
    const user = await this.userRepository.findById(userId);
    if (!user) {
      throw new UnauthorizedException("User not found");
    }

    const updated = await this.userRepository.update(userId, {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.preferredLocale !== undefined ? { preferredLocale: data.preferredLocale } : {}),
    });

    this.logger.log(`Profile updated for user: ${this.maskEmail(updated.email)}`);

    return {
      id: updated.id,
      email: updated.email,
      name: updated.name ?? "",
      plan: updated.plan,
      analysesUsed: updated.analysesUsed,
      analysesLimit: updated.analysesLimit,
      scenesLimit: updated.scenesLimit,
      clipsUsed: updated.clipsUsed,
      clipsLimit: updated.clipsLimit,
      ...(updated.preferredLocale === "ar" || updated.preferredLocale === "en"
        ? { preferredLocale: updated.preferredLocale }
        : {}),
      createdAt: updated.createdAt,
    };
  }

  private maskEmail(email: string): string {
    const [local, domain] = email.split("@");
    if (!domain) return "***";
    return `${local[0]}***@${domain}`;
  }
}
