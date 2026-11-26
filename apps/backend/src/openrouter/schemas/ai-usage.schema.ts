import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type AiUsageDocument = HydratedDocument<AiUsage>;

/** One billed OpenRouter completion: who, what for, which model, what it cost. */
@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'ai_usages',
})
export class AiUsage {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Resume', default: null })
  resumeId: Types.ObjectId | null;

  @Prop({ type: String, default: 'other' })
  purpose: string;

  @Prop({ type: String, default: null })
  step: string | null;

  @Prop({ type: String, default: null })
  mode: string | null;

  @Prop({ type: String, required: true })
  model: string;

  @Prop({ type: Number, default: 0 })
  promptTokens: number;

  @Prop({ type: Number, default: 0 })
  completionTokens: number;

  /** USD. */
  @Prop({ type: Number, default: 0 })
  cost: number;

  /** `openrouter` = cost reported by OpenRouter; `estimated` = tokens × catalog price. */
  @Prop({ type: String, default: 'openrouter' })
  costSource: 'openrouter' | 'estimated';

  @Prop({ type: String, default: null })
  generationId: string | null;

  createdAt: Date;
}

export const AiUsageSchema = SchemaFactory.createForClass(AiUsage);
AiUsageSchema.index({ userId: 1, createdAt: -1 });
AiUsageSchema.index({ createdAt: -1 });
AiUsageSchema.index({ resumeId: 1 });
