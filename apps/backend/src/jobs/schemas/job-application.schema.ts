import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type JobApplicationDocument = HydratedDocument<JobApplication>;

/** Per-user "applied" / "failed" state for a collected job. */
@Schema({ timestamps: true })
export class JobApplication {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, required: true })
  jobId: string;

  /** Denormalized from the job so a day's applications can be found without a join. */
  @Prop({ type: Date, required: true })
  jobPostedAt: Date;

  @Prop({ type: String, default: '' })
  company: string;

  @Prop({ type: String, default: '' })
  title: string;

  @Prop({ type: Date, required: true })
  appliedAt: Date;

  @Prop({ type: Date, default: null })
  failedAt: Date | null;

  @Prop({ type: String, enum: ['auto', 'manual'], default: 'manual' })
  source: 'auto' | 'manual';

  @Prop({ type: Types.ObjectId, ref: 'Resume', default: null })
  resumeId: Types.ObjectId | null;

  createdAt: Date;
  updatedAt: Date;
}

export const JobApplicationSchema =
  SchemaFactory.createForClass(JobApplication);
JobApplicationSchema.index({ userId: 1, jobId: 1 }, { unique: true });
JobApplicationSchema.index({ userId: 1, resumeId: 1 });
JobApplicationSchema.index({ userId: 1, jobPostedAt: -1 });
JobApplicationSchema.index({ userId: 1, appliedAt: -1 });
