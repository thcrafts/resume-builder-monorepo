import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import {
  extractJdKeywords,
  profileSupportsKeyword,
  scoreResume,
  type AtsResumeLike,
} from '@resume-builder/shared';
import { Resume } from './schemas/resume.schema';
import { User } from '../users/schemas/user.schema';
import {
  profileEvidence,
  toStoredAts,
  type StoredAtsScore,
} from './chunked-resume.builder';

const BACKFILL_BATCH = 100;

export function computeStoredResumeAts(
  resume: Pick<Resume, 'resumeJson' | 'jobDescription' | 'roleType'>,
  evidence: string,
): StoredAtsScore | null {
  const json = resume.resumeJson as AtsResumeLike | undefined;
  if (
    !json ||
    typeof json !== 'object' ||
    Array.isArray(json) ||
    typeof resume.jobDescription !== 'string' ||
    !resume.jobDescription.trim()
  ) {
    return null;
  }
  const keywords = extractJdKeywords(resume.jobDescription);
  const score = scoreResume(json, resume.roleType ?? '', keywords);
  const unsupported = evidence
    ? score.required.missing.filter((k) => !profileSupportsKeyword(k, evidence))
    : [];
  return toStoredAts(score, score.score, [], unsupported);
}

/**
 * ATS scores for resumes. New resumes get theirs during generation; this
 * scores older ones (and JSON-built ones) from their job description and the
 * owner's current profile, and stores the result in generationMeta.ats.
 */
@Injectable()
export class ResumeAtsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ResumeAtsService.name);

  constructor(
    @InjectModel(Resume.name) private readonly resumeModel: Model<Resume>,
    @InjectModel(User.name) private readonly userModel: Model<User>,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') {
      return;
    }
    // Background, so startup is not delayed.
    setTimeout(() => {
      this.backfill().catch((error: unknown) =>
        this.logger.warn(
          `ATS backfill stopped: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }, 5_000).unref?.();
  }

  private async save(
    id: string,
    generationMeta: unknown,
    ats: StoredAtsScore,
  ): Promise<boolean> {
    const update =
      generationMeta &&
      typeof generationMeta === 'object' &&
      !Array.isArray(generationMeta)
        ? { $set: { 'generationMeta.ats': ats } }
        : { $set: { generationMeta: { ats } } };
    const result = await this.resumeModel
      // A background score is not an edit: leaves updatedAt alone.
      .updateOne(
        { _id: id, 'generationMeta.ats': { $exists: false } },
        update,
        {
          timestamps: false,
        },
      )
      .exec();
    return result.modifiedCount > 0;
  }

  /** Score every finished resume that has no score yet, in small batches. */
  async backfill(): Promise<number> {
    const evidenceByUser = new Map<string, string>();
    let scored = 0;
    let skipped = 0;
    let after: Types.ObjectId | undefined;
    for (;;) {
      const batch = await this.resumeModel
        .find(
          {
            ...(after ? { _id: { $gt: after } } : {}),
            status: 'completed',
            'generationMeta.ats': { $exists: false },
            jobDescription: { $nin: [null, ''] },
            resumeJson: { $ne: null },
            atsUnscorable: { $ne: true },
          },
          {
            resumeJson: 1,
            jobDescription: 1,
            roleType: 1,
            generationMeta: 1,
            userId: 1,
          },
        )
        .sort({ _id: 1 })
        .limit(BACKFILL_BATCH)
        .lean()
        .exec();
      if (batch.length === 0) {
        break;
      }
      for (const resume of batch) {
        after = resume._id;
        const userId = resume.userId ? String(resume.userId) : '';
        if (!userId) evidenceByUser.set(userId, '');
        if (!evidenceByUser.has(userId)) {
          const user = await this.userModel
            .findById(userId, { candidateProfile: 1, companies: 1 })
            .lean()
            .exec();
          evidenceByUser.set(userId, user ? profileEvidence(user) : '');
        }
        let ats: StoredAtsScore | null;
        try {
          ats = computeStoredResumeAts(
            resume,
            evidenceByUser.get(userId) ?? '',
          );
        } catch (error) {
          if (!(error instanceof TypeError)) throw error;
          ats = null;
        }
        if (ats) {
          if (await this.save(String(resume._id), resume.generationMeta, ats))
            scored += 1;
        } else {
          this.logger.debug(
            `Skipped unscorable ATS resume ${String(resume._id)}`,
          );
          await this.resumeModel
            .updateOne(
              { _id: resume._id, 'generationMeta.ats': { $exists: false } },
              { $set: { atsUnscorable: true } },
              { strict: false, timestamps: false },
            )
            .exec();
          skipped += 1;
        }
      }
      // Yield between batches so requests are not starved.
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (scored || skipped) {
      this.logger.log(
        `ATS backfill complete: ${scored} scored, ${skipped} unscorable.`,
      );
    }
    return scored;
  }
}
