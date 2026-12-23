/*
 * Read-only: shows the headline each mode would give saved resumes, from
 * their stored experience, next to the headline they carry now.
 *
 *   npm run headline:explain -w resume-builder-backend               (latest 5)
 *   npm run headline:explain -w resume-builder-backend -- --latest 20
 *   npm run headline:explain -w resume-builder-backend -- <resumeId> ...
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import mongoose from 'mongoose';
import type { HeadlineMode } from '@resume-builder/shared';
import { selectResumeHeadlineWithSemantics } from '../src/resumes/resume-headline';
import { warmUpHeadlineModel } from '../src/resumes/headline/warm-up';
import type { ResumeData } from '../src/resumes/templates';

const MODES: HeadlineMode[] = ['strict', 'balanced', 'adaptive'];

interface StoredResume {
  _id: mongoose.Types.ObjectId;
  userId: string;
  companyName: string;
  roleType: string;
  headlineMode?: HeadlineMode;
  status?: string;
  resumeJson?: ResumeData;
  generationMeta?: { headline?: { headline: string; reason: string } };
}

async function main() {
  const envFile = resolve(__dirname, '../.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (apps/backend/.env)');

  const args = process.argv.slice(2);
  const latestAt = args.indexOf('--latest');
  const latest = latestAt >= 0 ? Number(args[latestAt + 1]) || 5 : 5;
  const ids = args.filter(
    (arg, i) => /^[a-f0-9]{24}$/i.test(arg) && i !== latestAt + 1,
  );

  await mongoose.connect(url, { serverSelectionTimeoutMS: 5000 });
  const db = mongoose.connection.db!;
  const resumes = db.collection<StoredResume>('resumes');
  const found = ids.length
    ? await resumes
        .find({
          _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) },
        })
        .toArray()
    : await resumes
        .find({ status: 'completed', generationSource: { $ne: 'manual' } })
        .sort({ createdAt: -1 })
        .limit(latest)
        .toArray();
  if (!found.length) console.log('No matching resumes.');

  await warmUpHeadlineModel();
  const users = db.collection('users');
  for (const resume of found) {
    const user = await users.findOne(
      { _id: new mongoose.Types.ObjectId(resume.userId) },
      { projection: { 'candidateProfile.professionalTitle': 1 } },
    );
    const profileTitle = (
      user?.candidateProfile as { professionalTitle?: string } | undefined
    )?.professionalTitle;
    console.log(`\n${resume._id.toString()}  ${resume.companyName}`);
    console.log(`  job title:     ${resume.roleType}`);
    console.log(`  profile title: ${profileTitle ?? '(none)'}`);
    console.log(
      `  saved:         ${resume.resumeJson?.title ?? '(none)'}  [${resume.headlineMode ?? 'balanced'}${resume.generationMeta?.headline ? `: ${resume.generationMeta.headline.reason}` : ', made before decisions were stored'}]`,
    );
    for (const mode of MODES) {
      const decision = await selectResumeHeadlineWithSemantics({
        profileTitle,
        postingTitle: resume.roleType,
        companyName: resume.companyName,
        experience: resume.resumeJson?.experience,
        mode,
      });
      console.log(
        `  ${mode.padEnd(9)}      ${decision.headline ?? profileTitle}  [${decision.reason}; title: ${decision.titleClassification ?? 'unknown'}; model: ${decision.semanticStatus ?? 'skipped'}]`,
      );
    }
  }
  await mongoose.disconnect();
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exit(1);
});
