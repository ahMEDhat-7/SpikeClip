import { PlanTier, type PlanTierValue, UNLIMITED } from "@spikeclip/shared";

export class User {
  constructor(
    public readonly id: string,
    public readonly email: string,
    public name?: string,
    public plan: PlanTierValue = PlanTier.FREE,
    public stripeCustomerId?: string,
    public analysesUsed: number = 0,
    public analysesLimit: number = 3,
    public scenesLimit: number = 3,
    public clipsUsed: number = 0,
    public clipsLimit: number = 2,
    public analysesResetAt?: Date,
    public readonly createdAt: Date = new Date(),
    public updatedAt: Date = new Date(),
    public preferredLocale?: string,
  ) {}

  canAnalyze(): boolean {
    if (this.analysesLimit === UNLIMITED) return true;
    return this.analysesUsed < this.analysesLimit;
  }

  canExportClips(count: number = 1): boolean {
    if (this.clipsLimit === UNLIMITED) return true;
    return this.clipsUsed + count <= this.clipsLimit;
  }

  incrementClipUsage(count: number = 1): void {
    this.clipsUsed += count;
    this.updatedAt = new Date();
  }

  getClipsRemaining(): number {
    if (this.clipsLimit === UNLIMITED) return UNLIMITED;
    return Math.max(0, this.clipsLimit - this.clipsUsed);
  }
}
