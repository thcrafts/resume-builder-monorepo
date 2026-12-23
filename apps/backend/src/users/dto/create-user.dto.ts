import type { ResumeTemplateId } from '@resume-builder/shared';
export class CreateUserDto {
  email: string;
  name: string;
  password: string;
  role?: 'user' | 'admin';
  template?: ResumeTemplateId;
  instructions?: string;
  questionsPrompt?: string;
  coverLetterPrompt?: string;
}
