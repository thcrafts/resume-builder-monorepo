import {
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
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

  /** The stored score, computing (and saving) it first when missing. */
  async getAts(id: string, userId: string): Promise<StoredAtsScore | null> {
    const resume = await this.resumeModel
      .findOne(
        { _id: id, userId },
        { resumeJson: 1, jobDescription: 1, roleType: 1, generationMeta: 1 },
      )
      .lean()
      .exec();
    if (!resume) {
      throw new NotFoundException('Resume not found');
    }
    const stored = (
      resume.generationMeta as { ats?: StoredAtsScore } | undefined
    )?.ats;
    if (stored) {
      return stored;
    }
    const user = await this.userModel
      .findById(userId, { candidateProfile: 1, companies: 1 })
      .lean()
      .exec();
    const ats = this.compute(
      resume,
      user ? profileEvidence(user as never) : '',
    );
    if (ats) {
      await this.save(String(resume._id), resume.generationMeta, ats);
    }
    return ats;
  }

  private compute(
    resume: Pick<Resume, 'resumeJson' | 'jobDescription' | 'roleType'>,
    evidence: string,
  ): StoredAtsScore | null {
    const json = resume.resumeJson as AtsResumeLike | undefined;
    if (!json || !resume.jobDescription?.trim()) {
      return null;
    }
    const keywords = extractJdKeywords(resume.jobDescription);
    const score = scoreResume(json, resume.roleType ?? '', keywords);
    const unsupported = evidence
      ? score.required.missing.filter(
          (k) => !profileSupportsKeyword(k, evidence),
        )
      : [];
    return toStoredAts(score, score.score, [], unsupported);
  }

  private async save(
    id: string,
    generationMeta: unknown,
    ats: StoredAtsScore,
  ): Promise<void> {
    const update =
      generationMeta && typeof generationMeta === 'object'
        ? { $set: { 'generationMeta.ats': ats } }
        : { $set: { generationMeta: { ats } } };
    await this.resumeModel.updateOne({ _id: id }, update).exec();
  }

  /** Score every finished resume that has no score yet, in small batches. */
  async backfill(): Promise<number> {
    const evidenceByUser = new Map<string, string>();
    let scored = 0;
    for (;;) {
      const batch = await this.resumeModel
        .find(
          {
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
        .limit(BACKFILL_BATCH)
        .lean()
        .exec();
      if (batch.length === 0) {
        break;
      }
      for (const resume of batch) {
        const userId = String(resume.userId);
        if (!evidenceByUser.has(userId)) {
          const user = await this.userModel
            .findById(userId, { candidateProfile: 1, companies: 1 })
            .lean()
            .exec();
          evidenceByUser.set(
            userId,
            user ? profileEvidence(user as never) : '',
          );
        }
        const ats = this.compute(resume, evidenceByUser.get(userId) ?? '');
        if (ats) {
          await this.save(String(resume._id), resume.generationMeta, ats);
          scored += 1;
        } else {
          await this.resumeModel
            .updateOne(
              { _id: resume._id },
              { $set: { atsUnscorable: true } },
              { strict: false },
            )
            .exec();
        }
      }
      // Yield between batches so requests are not starved.
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (scored > 0) {
      this.logger.log(`Scored ${scored} older resume(s) for ATS match.`);
    }
    return scored;
  }
}
