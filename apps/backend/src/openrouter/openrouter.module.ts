import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { AiUsageService } from './ai-usage.service';
import { OpenRouterService } from './openrouter.service';
import { AiUsage, AiUsageSchema } from './schemas/ai-usage.schema';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: AiUsage.name, schema: AiUsageSchema }]),
  ],
  providers: [OpenRouterService, AiUsageService],
  exports: [OpenRouterService, AiUsageService],
})
export class OpenRouterModule {}
