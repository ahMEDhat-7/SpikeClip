import {
  Controller,
  Get,
  Patch,
  Body,
  NotFoundException,
  Request,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { AuthService } from "./auth.service";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { UserResponseDto } from "./dto/user-response.dto";

/**
 * Business-profile endpoints for the signed-in user.
 *
 * These used to live on `AuthController` at `/auth/me`. They move to `/me`
 * (i.e. `/api/me`) because Better Auth now owns the whole `/api/auth/*`
 * namespace: sign-up, sign-in, sign-out, session and Google all live there.
 *
 * Better Auth's `get-session` only returns Better Auth's own user fields — it
 * knows nothing about `plan`, `analysesUsed`, `clipsLimit`, so a dedicated
 * profile endpoint is still required for the quota/plan UI.
 */
@ApiTags("Auth")
@Controller("me")
export class MeController {
  constructor(private readonly authService: AuthService) {}

  @Get()
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Get current user",
    description: "Returns the authenticated user's plan and usage profile.",
  })
  @ApiResponse({ status: 200, description: "User profile", type: UserResponseDto })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getProfile(
    @Request() req: { user: { userId: string } },
  ): Promise<UserResponseDto> {
    const profile = await this.authService.getProfile(req.user.userId);
    if (!profile) {
      throw new NotFoundException("User not found");
    }
    return profile;
  }

  @Patch()
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Update profile",
    description: "Update the authenticated user's display name and interface locale.",
  })
  @ApiResponse({ status: 200, description: "Updated user profile", type: UserResponseDto })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async updateProfile(
    @Request() req: { user: { userId: string } },
    @Body() dto: UpdateProfileDto,
  ): Promise<UserResponseDto> {
    return this.authService.updateProfile(req.user.userId, dto);
  }
}
