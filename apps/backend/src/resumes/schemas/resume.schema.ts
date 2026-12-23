import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, Schema as MongooseSchema } from 'mongoose';
import {
  HEADLINE_MODES,
  type HeadlineMode,
  DEFAULT_AI_VERSION,
} from '@resume-builder/shared';

// Define question schema without _id
const QuestionSchema = new MongooseSchema(
  {
    question: { type: String, required: true },
    answer: { type: String, required: true },
  },
  { _id: false },
);

@Schema({ timestamps: true })
export class Resume {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  companyName: string;

  @Prop({ required: true })
  roleType: string;

  @Prop({ required: true })
  jobDescription: string;

  @Prop({ required: false })
  aiModel?: string;

  @Prop({ required: false, default: DEFAULT_AI_VERSION })
  aiVersion?: string;

  @Prop({
    required: false,
    enum: ['ai', 'manual'],
    default: 'ai',
  })
  generationSource?: string;

  @Prop({ type: MongooseSchema.Types.Mixed, required: false })
  resumeJson?: Record<string, unknown>;

  @Prop({ required: false })
  @Prop({
    required: false,
    enum: ['in_progress', 'completed', 'failed'],
    default: 'in_progress',
  })
  status?: string;

  @Prop({ required: false })
  failureMessage?: string;

  @Prop({ type: MongooseSchema.Types.Mixed, required: false })
  generationMeta?: Record<string, unknown>;

  /** Set by the startup ATS backfill when a resume can't be scored. */
  @Prop({ required: false })
  atsUnscorable?: boolean;

  @Prop({ required: false })
  coverLetter?: string;

  /** Collected job (apps/service) this resume was built from, if any. */
  @Prop({ type: String, required: false, index: true })
  jobId?: string;

  /**
   * Applied / Rejected for a resume whose job isn't on the board (board jobs
   * keep this in their JobApplication instead). Moved there if the job shows
   * up on the board later.
   */
  @Prop({ type: Date, required: false })
  appliedAt?: Date | null;

  @Prop({ type: Date, required: false })
  failedAt?: Date | null;

  /** Until then, look for its job on the board again (BoardLinkService). */
  @Prop({ type: Date, required: false })
  boardLinkPendingUntil?: Date | null;

  @Prop({ type: String, enum: HEADLINE_MODES })
  headlineMode?: HeadlineMode;

  @Prop({
    type: [QuestionSchema],
    default: [],
    required: false,
  })
  answers?: Array<{ question: string; answer: string }>;

  createdAt: Date;
  updatedAt: Date;
}

export const ResumeSchema = SchemaFactory.createForClass(Resume);
ResumeSchema.index({ userId: 1, createdAt: -1 });
ResumeSchema.index({ userId: 1, updatedAt: 1 });
// In-progress counts (concurrency cap, restart recovery), reuse by status,
// and the resumes of a board job — all scoped to one user.
ResumeSchema.index({ userId: 1, status: 1 });
ResumeSchema.index({ userId: 1, jobId: 1, status: 1 });
// Resumes still waiting for their job to appear on the board.
ResumeSchema.index(
  { boardLinkPendingUntil: 1 },
  { partialFilterExpression: { boardLinkPendingUntil: { $type: 'date' } } },
);
