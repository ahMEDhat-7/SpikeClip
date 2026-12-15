import { Module } from "@nestjs/common";
import { FfmpegService } from "./ffmpeg.service";
import { BullMQQueueService } from "./queue.service";
import { YtdlpService } from "./ytdlp.service";
import { PromptTranslationService } from "./prompt-translation.service";
import { FilterGraphBuilder } from "./filter-graph-builder";
import { MimoLLMProvider } from "./mimo-llm.provider";
import { LLM_PROVIDER } from "./llm-provider.interface";
import { OpenAiCompatibleTranscriptionProvider } from "./transcription/openai-compatible-transcription.provider";
import { TRANSCRIPTION_PROVIDER } from "./transcription/transcription-provider.interface";
import { QUEUE_SERVICE } from "../../domain/services/queue";
import { PatternPresetModule } from "../../application/services/pattern-preset.module";

export const FFMPEG_SERVICE = "FFMPEG_SERVICE";

@Module({
  imports: [PatternPresetModule],
  providers: [
    { provide: FFMPEG_SERVICE, useClass: FfmpegService },
    { provide: QUEUE_SERVICE, useClass: BullMQQueueService },
    { provide: LLM_PROVIDER, useClass: MimoLLMProvider },
    { provide: TRANSCRIPTION_PROVIDER, useClass: OpenAiCompatibleTranscriptionProvider },
    YtdlpService,
    PromptTranslationService,
    FilterGraphBuilder,
  ],
  exports: [
    FFMPEG_SERVICE,
    QUEUE_SERVICE,
    LLM_PROVIDER,
    TRANSCRIPTION_PROVIDER,
    YtdlpService,
    PromptTranslationService,
    FilterGraphBuilder,
  ],
})
export class ExternalModule {}
