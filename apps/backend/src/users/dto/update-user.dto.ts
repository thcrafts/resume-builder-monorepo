import type { ResumeTemplateId } from '@resume-builder/shared';
import type { HeadlineMode, ResumeSettings } from '@resume-builder/shared';
import type {
  CandidateProfileData,
  CompanyEntry,
  ContactEntry,
} from '@resume-builder/shared';

export class UpdateUserDto {
  email?: string;
  name?: string;
  password?: string;
  role?: 'user' | 'admin';
  template?: ResumeTemplateId;
  instructions?: string;
  questionsPrompt?: string;
  coverLetterPrompt?: string;
  experiencePrompt?: string;
  contacts?: ContactEntry[];
  candidateProfile?: Partial<CandidateProfileData>;
  companies?: CompanyEntry[];
  /** Manual override / cached SE years (number only). */
  summaryExperienceYears?: number | null;
  defaultAiModel?: string;
  defaultAiVersion?: string;
  defaultGenerateFromJson?: boolean;
  defaultFromJsonAiModel?: string;
  defaultFromJsonAiVersion?: string;
  generationMode?: 'normal' | 'optimized';
  headlineMode?: HeadlineMode;
  openrouterApiKey?: string;
  clearOpenrouterApiKey?: boolean;
  currentPassword?: string;
  newPassword?: string;
  resumeSettings?: Partial<ResumeSettings>;
  /** Absolute path; empty string resets to the default folder. */
  downloadFolder?: string;
}
