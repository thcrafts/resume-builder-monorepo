import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type JobDocument = HydratedDocument<Job>;

/**
 * Job postings written by the Python collector (`apps/service`).
 * The backend only reads them and patches enrichment fields
 * (description fetched on demand when the ATS feed had none).
 */
@Schema({ collection: 'jobs', versionKey: false, strict: false })
export class Job {
  @Prop({ type: String })
  _id: string;

  @Prop() platform: string;
  @Prop() platformKey: string;
  @Prop() boardSlug: string;
  @Prop() externalId: string;
  @Prop() company: string;
  /** Raw board/directory slug the display name was derived from. */
  @Prop() companySlug: string;
  /** ats | jsonld | directory | heuristic — how `company` was resolved. */
  @Prop({ type: String }) companySource: string;
  @Prop() title: string;
  @Prop() location: string;
  @Prop({ type: [String], default: [] }) regions: string[];
  @Prop() url: string;
  @Prop() canonicalUrl: string;
  @Prop({ type: Date }) postedAt: Date;
  @Prop() dateOnly: boolean;
  @Prop() dateSource: string;
  @Prop({ default: '' }) description: string;
  /** ats | jsonld | ai | page — where `description` came from. */
  @Prop({ type: String, default: null }) descriptionSource: string | null;
  @Prop({ type: String, default: null }) salary: string | null;
  @Prop({ type: String, default: null }) employmentType: string | null;
  @Prop({ type: Date }) firstSeenAt: Date;
  @Prop({ type: Date }) lastSeenAt: Date;
  @Prop({ type: Date, default: null }) closedAt: Date | null;
  @Prop({ type: String, default: null }) duplicateOf: string | null;
  @Prop({ type: Date, default: null }) enrichAttemptAt: Date | null;
}

export const JobSchema = SchemaFactory.createForClass(Job);
JobSchema.index({ platformKey: 1, externalId: 1 });
