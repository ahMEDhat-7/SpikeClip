import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from "class-validator";

/**
 * M1-10 `POST /api/v1/clips/:clipId/edits` body (C-08).
 *
 * Server-authoritative (PROP-06): the client sends `baseRevision` + typed
 * commands only — never a full document, never a hash.
 *
 * `commands` is `unknown[]` BY DESIGN: the single command boundary is the
 * shared `validateCommands` + `applyCommands` (zod inside shared); the
 * DTO must not re-validate what `parseEditDocument`-adjacent code owns.
 * The 100-command cap is enforced here (422 `INVALID_COMMAND_BATCH`) and
 * re-checked by `validateCommands`.
 */
export class CreateEditRequestDto {
  /** Optimistic concurrency token: the highest revision number the client has seen. */
  @ApiProperty({ description: "Revision number the batch builds on (0 = first revision).", type: Number })
  @IsInt()
  @Min(0)
  @Type(() => Number)
  baseRevision: number = 0;

  /** Typed edit commands (≤ 100 per batch). */
  @ApiProperty({
    description: "Batch of typed edit commands (max 100).",
    type: [Object],
  })
  // The 100-command cap is enforced by the shared `validateCommands`
  // boundary (422 INVALID_COMMAND_BATCH), not by class-validator — a
  // validator failure would surface as a generic 400 from ValidationPipe.
  @IsArray()
  commands: unknown[] = [];
}

/**
 * B7 `POST /api/v1/clips/:clipId/captions/seed` body.
 *
 * Generates caption cues from the source transcript and appends them to
 * revision 0 as `AddCaptionCue` commands (the B2 generator → editor path).
 */
export class SeedCaptionsRequestDto {
  /** `append` keeps existing cues (default); `replace` clears them first. */
  @ApiPropertyOptional({
    description: "Seeding mode: append (default) or replace.",
    enum: ["append", "replace"],
  })
  @IsOptional()
  @IsIn(["append", "replace"])
  mode?: "append" | "replace";
}

/**
 * M1-10 `POST /api/v1/clips/:clipId/renders` body (C-09).
 */
export class CreateRenderRequestDto {
  /** Revision number to render (must exist for this clip). */
  @ApiProperty({ description: "Revision number to render.", type: Number })
  @IsInt()
  @Min(1)
  @Type(() => Number)
  revision: number = 0;

  /** Published profile id (defaults to `vertical-1080x1920`). */
  @ApiPropertyOptional({
    description: "Published render profile id (default: vertical-1080x1920)",
    type: String,
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  profileId?: string;
}
