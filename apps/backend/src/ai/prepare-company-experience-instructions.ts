import { DEFAULT_COMPANY_EXPERIENCE_PROMPT } from '@resume-builder/shared';
import { buildExperienceJsonSchema } from './schemas/experience.schema';

/** Remove employer name mentions so bullets stay generic/credible. */
export function stripCompanyNameFromBullets(
  bullets: string[],
  companyName: string,
): string[] {
  const name = companyName.trim();
  if (!name) {
    return bullets;
  }

  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const atCompany = new RegExp(`\\bAt\\s+${escaped}\\b[,:]?\\s*`, 'gi');
  const bareCompany = new RegExp(`\\b${escaped}\\b[,:]?\\s*`, 'gi');

  return bullets.map((bullet) => {
    let next = bullet
      .replace(atCompany, '')
      .replace(bareCompany, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([,.;:])/g, '$1')
      .trim();

    if (next && /^[a-z]/.test(next)) {
      next = next.charAt(0).toUpperCase() + next.slice(1);
    }

    return next;
  });
}

export function prepareCompanyExperienceInstructions(options: {
  experiencePrompt?: string | null;
  industryOverlay?: string | null;
  companySkillsCount?: number;
  achievementsCount?: number;
}): string {
  const parts = [DEFAULT_COMPANY_EXPERIENCE_PROMPT];

  const custom = options.experiencePrompt?.trim();
  if (custom) {
    parts.push(`USER EXPERIENCE PROMPT:\n${custom}`);
  }

  const achievementsCount =
    options.achievementsCount && options.achievementsCount > 0
      ? options.achievementsCount
      : 6;
  const experienceJsonSchema = buildExperienceJsonSchema({
    achievementsCount,
  });

  // Behavioural rules live in DEFAULT_COMPANY_EXPERIENCE_PROMPT (priority
  // ordered); this block is only the output contract, so a custom user prompt
  // can never drop it.
  parts.push(`MANDATORY OUTPUT RULES
- Return one valid JSON object only (no markdown fences, no commentary) matching this schema:
${JSON.stringify(experienceJsonSchema, null, 2)}
- achievements must contain exactly ${achievementsCount} full resume bullet sentences as plain strings (never objects like {"text":"..."}).
- NEVER pad the array with true, false, null, numbers or empty strings — every slot is a real sentence.
- Do NOT return a skills or responsibilities field.
- Re-check before answering: NEVER include the company name; NEVER change the official job title; numeric metrics in exactly 1–2 bullets.
- Example (with metric): "Cut p95 API latency by <metric target> by redesigning the caching layer on the clinical data platform." (use the Metric targets given for this role, never this number)
- Example (no metric): "Led the checkout rewrite for the payments platform, improving reliability under peak traffic."`);

  const overlay = options.industryOverlay?.trim();
  if (overlay) {
    parts.push(`INDUSTRY HINTS:\n${overlay}`);
  }

  return parts.join('\n\n');
}
