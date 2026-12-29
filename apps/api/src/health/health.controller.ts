import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse } from "@nestjs/swagger";
import { HealthService } from "./health.service";
import { Public } from "../infrastructure/auth/public.decorator";

@ApiTags("Health")
@Controller("health")
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  /** Process-only liveness: never depends on external services. */
  @Public()
  @Get(["", "live"])
  @ApiOperation({ summary: "Liveness probe", description: "Confirms that the API process is running." })
  @ApiResponse({ status: 200, description: "API process is alive" })
  live() {
    return this.healthService.live();
  }

  /** Dependency readiness: deliberately returns no internal topology or queue counts. */
  @Public()
  @Get("ready")
  @ApiOperation({ summary: "Readiness probe", description: "Confirms that required API dependencies are available." })
  @ApiResponse({ status: 200, description: "API is ready to receive traffic" })
  @ApiResponse({ status: 503, description: "A required dependency is unavailable" })
  async ready() {
    const ready = await this.healthService.isReady();
    if (!ready) {
      throw new ServiceUnavailableException("API is not ready");
    }
    return { status: "ok", timestamp: new Date().toISOString() };
  }
}
