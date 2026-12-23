import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import * as bcrypt from 'bcrypt';
import {
  DEFAULT_RESUME_SETTINGS,
  HEADLINE_MODES,
  type HeadlineMode,
  SKILL_CATEGORIES,
  DEFAULT_AI_VERSION,
  DEFAULT_FROM_JSON_AI_VERSION,
} from '@resume-builder/shared';
import {
  CandidateProfileEmbedded,
  CompanyEmbedded,
  ContactEmbedded,
} from './candidate-profile.schema';

export type UserDocument = HydratedDocument<User>;

@Schema({ _id: false })
export class ResumeSettingsEmbedded {
  @Prop({ default: true })
  showTitle: boolean;

  @Prop({ default: true })
  showSubTitle: boolean;

  @Prop({ default: true })
  showCompanySkills: boolean;

  @Prop({ type: [String], default: () => [...SKILL_CATEGORIES] })
  skillCategories: string[];

  @Prop({ default: DEFAULT_RESUME_SETTINGS.useDefaultOutputFormat })
  useDefaultOutputFormat: boolean;

  @Prop({ default: DEFAULT_RESUME_SETTINGS.responsibilitiesCount })
  responsibilitiesCount: number;

  @Prop({ default: DEFAULT_RESUME_SETTINGS.achievementsCount })
  achievementsCount: number;

  @Prop({ default: DEFAULT_RESUME_SETTINGS.skillsPerCategoryCount })
  skillsPerCategoryCount: number;

  @Prop({ default: DEFAULT_RESUME_SETTINGS.companySkillsCount })
  companySkillsCount: number;

  @Prop({ default: DEFAULT_RESUME_SETTINGS.includeJdSkillsInCoreTechnologies })
  includeJdSkillsInCoreTechnologies: boolean;
}

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true, unique: true })
  email: string;

  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  password: string;

  @Prop({ default: 'user', enum: ['user', 'admin'] })
  role: string;

  /**
   * Can see every user's build stats. Set ONLY via the backend CLI
   * (`npm run sa -w resume-builder-backend`); no API accepts this field.
   */
  @Prop({ type: Boolean, default: false })
  isSuperAdmin: boolean;

  @Prop({
    default: 'template1',
    enum: [
      'template1',
      'template2',
      'template3',
      'template4',
      'template5',
      'template6',
      'template7',
    ],
  })
  template: string;

  @Prop({ type: String, required: false })
  instructions?: string;

  @Prop({ type: String, required: false })
  questionsPrompt?: string;

  @Prop({ type: String, required: false })
  coverLetterPrompt?: string;

  @Prop({ type: String, required: false })
  experiencePrompt?: string;

  @Prop({ type: [ContactEmbedded], default: [] })
  contacts: ContactEmbedded[];

  @Prop({
    type: CandidateProfileEmbedded,
    default: () => ({
      professionalTitle: '',
      education: [],
      certifications: [],
      baselineSkills: [],
    }),
  })
  candidateProfile: CandidateProfileEmbedded;

  @Prop({ type: [CompanyEmbedded], default: [] })
  companies: CompanyEmbedded[];

  /** Cached SE career years from company dates. Number only — never rewrite candidateProfile. */
  @Prop({ type: Number, required: false })
  summaryExperienceYears?: number;

  @Prop({ default: 'anthropic' })
  defaultAiModel: string;

  @Prop({ default: DEFAULT_AI_VERSION })
  defaultAiVersion: string;

  @Prop({ default: false })
  defaultGenerateFromJson: boolean;

  @Prop({ default: 'openai' })
  defaultFromJsonAiModel: string;

  @Prop({ default: DEFAULT_FROM_JSON_AI_VERSION })
  defaultFromJsonAiVersion: string;

  /** normal = tuned per-step models; optimized = cheapest economy model. */
  @Prop({ type: String, enum: ['normal', 'optimized'], default: 'normal' })
  generationMode: 'normal' | 'optimized';

  @Prop({ type: String, enum: HEADLINE_MODES })
  headlineMode?: HeadlineMode;

  @Prop({ type: String, required: false, select: false })
  encryptedOpenrouterApiKey?: string;

  /**
   * Absolute folder on the computer running the backend where this app saves
   * resume PDFs. Empty = the default (Documents\Resumes in the home folder).
   */
  @Prop({ type: String, default: '' })
  downloadFolder: string;

  @Prop({
    type: ResumeSettingsEmbedded,
    default: () => ({ ...DEFAULT_RESUME_SETTINGS }),
  })
  resumeSettings: ResumeSettingsEmbedded;
}

export const UserSchema = SchemaFactory.createForClass(User);

// Hash password before saving
UserSchema.pre('save', async function () {
  // Only hash the password if it has been modified (or is new)
  if (!this.isModified('password')) return;

  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});
