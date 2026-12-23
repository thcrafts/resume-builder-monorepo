import { z } from 'zod';

export const answerQuestionsSchema = z.object({
  resumeId: z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid resume ID'),
  questions: z
    .string()
    .min(1, 'Questions text is required')
    .max(50_000, 'Questions text is too long'),
});

export type AnswerQuestionsDto = z.infer<typeof answerQuestionsSchema>;
