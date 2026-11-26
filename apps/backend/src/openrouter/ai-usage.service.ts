import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { AiUsage } from './schemas/ai-usage.schema';
import { currentAiUsage } from './usage-context';

export interface CompletionUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  /** USD, reported by OpenRouter. */
  cost?: number;
}

/** USD per token, for estimating when OpenRouter did not report a cost. */
export type PriceLookup = (
  model: string,
) => { prompt: number; completion: number } | null;

@Injectable()
export class AiUsageService {
  private readonly logger = new Logger(AiUsageService.name);
  private priceLookup: PriceLookup | null = null;

  constructor(@InjectModel(AiUsage.name) private usageModel: Model<AiUsage>) {}

  /** The model catalog registers itself here (it lives in another module). */
  setPriceLookup(lookup: PriceLookup): void {
    this.priceLookup = lookup;
  }

  /**
   * Record one completion against the current usage context. Never throws:
   * bookkeeping must not fail a resume. Calls without a user are skipped.
   */
  async record(
    model: string,
    usage: CompletionUsage | undefined,
    generationId?: string,
  ): Promise<void> {
    const ctx = currentAiUsage();
    if (!ctx?.userId || !Types.ObjectId.isValid(ctx.userId)) return;
    try {
      const promptTokens = usage?.prompt_tokens ?? 0;
      const completionTokens = usage?.completion_tokens ?? 0;
      let cost = typeof usage?.cost === 'number' ? usage.cost : null;
      let costSource: 'openrouter' | 'estimated' = 'openrouter';
      if (cost === null) {
        const price = this.priceLookup?.(model);
        cost = price
          ? promptTokens * price.prompt + completionTokens * price.completion
          : 0;
        costSource = 'estimated';
      }
      await this.usageModel.create({
        userId: new Types.ObjectId(ctx.userId),
        resumeId:
          ctx.resumeId && Types.ObjectId.isValid(ctx.resumeId)
            ? new Types.ObjectId(ctx.resumeId)
            : null,
        purpose: ctx.purpose ?? 'other',
        step: ctx.step ?? null,
        mode: ctx.mode ?? null,
        model,
        promptTokens,
        completionTokens,
        cost,
        costSource,
        generationId: generationId ?? null,
      });
    } catch (error) {
      this.logger.warn(
        `Could not record AI usage: ${(error as Error).message}`,
      );
    }
  }
}
