import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { validateRuntimeEnvironment } from "./runtime-env";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateRuntimeEnvironment,
    }),
  ],
})
export class AppConfigModule {}
