import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MinLength, MaxLength } from "class-validator";

export class UpdateProfileDto {
  @ApiPropertyOptional({ description: "New display name", example: "John Doe" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: "Preferred interface locale",
    enum: ["en", "ar"],
    example: "ar",
  })
  @IsOptional()
  @IsIn(["en", "ar"])
  preferredLocale?: "en" | "ar";
}
