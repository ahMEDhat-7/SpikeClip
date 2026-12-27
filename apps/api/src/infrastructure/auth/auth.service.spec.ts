import { AuthService } from "./auth.service";

describe("AuthService quota reservations", () => {
  const resetAt = new Date("2026-12-01T00:00:00.000Z");
  const user = { id: "user-1", analysesResetAt: resetAt };

  function createService() {
    const userRepository = {
      findById: jest.fn().mockResolvedValue(user),
      checkAndResetMonthlyUsage: jest.fn().mockResolvedValue(undefined),
      incrementAnalyses: jest.fn().mockResolvedValue(true),
      incrementClips: jest.fn().mockResolvedValue(true),
    };
    return {
      service: new AuthService(userRepository as never),
      userRepository,
    };
  }

  it("uses the persisted reset marker before reserving an analysis", async () => {
    const { service, userRepository } = createService();

    await expect(service.incrementAnalyses("user-1")).resolves.toBe(true);

    expect(userRepository.checkAndResetMonthlyUsage).toHaveBeenCalledWith("user-1", resetAt);
    expect(userRepository.incrementAnalyses).toHaveBeenCalledWith("user-1");
  });

  it("uses the persisted reset marker before reserving clip exports", async () => {
    const { service, userRepository } = createService();

    await expect(service.incrementClips("user-1", 2)).resolves.toBe(true);

    expect(userRepository.checkAndResetMonthlyUsage).toHaveBeenCalledWith("user-1", resetAt);
    expect(userRepository.incrementClips).toHaveBeenCalledWith("user-1", 2);
  });

  it("does not reserve usage for a missing account", async () => {
    const { service, userRepository } = createService();
    userRepository.findById.mockResolvedValue(null);

    await expect(service.incrementAnalyses("missing")).resolves.toBe(false);
    expect(userRepository.checkAndResetMonthlyUsage).not.toHaveBeenCalled();
    expect(userRepository.incrementAnalyses).not.toHaveBeenCalled();
  });
});
