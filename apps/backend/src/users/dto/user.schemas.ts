import { HEADLINE_MODES, VALID_TEMPLATES } from '@resume-builder/shared';
import { z } from 'zod';

/*
 * Request bodies for /api/users. zod drops keys a schema doesn't list, so a
 * profile update can't set role or email, and every value has a type and a
 * size limit (prompts are fed to the AI, so they are bounded too).
 */
const PROMPT_MAX = 20_000;
const shortText = z.string().max(300);
const prompt = z.string().max(PROMPT_MAX);
/** Nested profile data: validated in depth by the service. */
const record = z.object({}).passthrough();

const profileFields = {
  name: z.string().trim().max(200).optional(),
  template: z.enum(VALID_TEMPLATES).optional(),
  instructions: prompt.optional(),
  questionsPrompt: prompt.optional(),
  coverLetterPrompt: prompt.optional(),
  experiencePrompt: prompt.optional(),
  contacts: z.array(record).max(50).optional(),
  candidateProfile: record.optional(),
  companies: z.array(record).max(100).optional(),
  /** Manual override / cached SE years (number only). */
  summaryExperienceYears: z.number().min(0).max(80).nullable().optional(),
  defaultAiModel: shortText.optional(),
  defaultAiVersion: shortText.optional(),
  defaultGenerateFromJson: z.boolean().optional(),
  defaultFromJsonAiModel: shortText.optional(),
  defaultFromJsonAiVersion: shortText.optional(),
  generationMode: z.enum(['normal', 'optimized']).optional(),
  headlineMode: z.enum(HEADLINE_MODES).optional(),
  resumeSettings: record.optional(),
  /** Absolute path; empty string resets to the default folder. */
  downloadFolder: z.string().max(1000).optional(),
  openrouterApiKey: z.string().trim().max(500).optional(),
  clearOpenrouterApiKey: z.boolean().optional(),
  currentPassword: z.string().max(1024).optional(),
  newPassword: z.string().min(6).max(1024).optional(),
};

export const updateProfileSchema = z.object(profileFields);

const adminFields = {
  email: z.string().trim().email().max(320),
  password: z.string().min(6).max(1024),
  role: z.enum(['user', 'admin']),
};

export const createUserSchema = z.object({
  ...profileFields,
  email: adminFields.email,
  name: z.string().trim().min(1).max(200),
  password: adminFields.password,
  role: adminFields.role.optional(),
});

export const adminUpdateUserSchema = z.object({
  ...profileFields,
  email: adminFields.email.optional(),
  password: adminFields.password.optional(),
  role: adminFields.role.optional(),
});

export const revealApiKeysSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
});
