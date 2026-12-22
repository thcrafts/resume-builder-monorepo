import { Types } from 'mongoose';
import { profileEvidence } from './chunked-resume.builder';
import { ResumeAtsService } from './resume-ats.service';

describe('ATS backfill', () => {
  function fixture() {
    const userId = new Types.ObjectId();
    const keys = [1, 2, 3].map(
      (n) => new Types.ObjectId(n.toString(16).padStart(24, '0')),
    );
    const resumes = keys.map((_id, i) => ({
      _id,
      userId,
      jobDescription: 'Required: Experience with TypeScript and Node.js.',
      roleType: 'Software Engineer',
      resumeJson:
        i === 1
          ? { experience: 'legacy text instead of a list' }
          : {
              title: 'Software Engineer',
              summary: 'Builds APIs with TypeScript and Node.js.',
            },
    }));
    const finished = new Set<string>();
    const find = jest.fn(({ _id }: { _id?: { $gt?: Types.ObjectId } }) => {
      const query = {
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest
          .fn()
          .mockResolvedValue(
            resumes.filter(
              (resume) =>
                !finished.has(String(resume._id)) &&
                (!_id?.$gt || String(resume._id) > String(_id.$gt)),
            ),
          ),
      };
      return query;
    });
    const updateOne = jest.fn(
      (
        filter: { _id: Types.ObjectId },
        _update: unknown,
        _options?: unknown,
      ) => ({
        exec: jest.fn(() => {
          finished.add(String(filter._id));
          return Promise.resolve({ modifiedCount: 1 });
        }),
      }),
    );
    const findById = jest.fn(() => ({
      lean: () => ({ exec: () => Promise.resolve({ _id: userId }) }),
    }));
    const service = new ResumeAtsService(
      { find, updateOne } as never,
      { findById } as never,
    );
    return { service, keys, find, updateOne, findById };
  }

  it('uses evidence from any available section of a legacy profile', () => {
    expect(profileEvidence({})).toBe('');
    expect(
      profileEvidence({
        candidateProfile: null,
        companies: [{ title: 'Engineer' }],
      }),
    ).toBe('Engineer');
  });

  it('scores legacy owners, skips a malformed resume, and leaves no work on the next run', async () => {
    const { service, keys, find, updateOne, findById } = fixture();
    await expect(service.backfill()).resolves.toBe(2);
    expect(findById).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[1][0]).toMatchObject({ _id: { $gt: keys[2] } });
    expect(updateOne.mock.calls.map(([filter]) => String(filter._id))).toEqual(
      keys.map(String),
    );
    expect(updateOne.mock.calls[1][1]).toEqual({
      $set: { atsUnscorable: true },
    });
    await expect(service.backfill()).resolves.toBe(0);
    expect(updateOne).toHaveBeenCalledTimes(3);
  });

  it('reports a database failure without marking the record unscorable', async () => {
    const { service, updateOne } = fixture();
    updateOne.mockImplementationOnce(() => ({
      exec: jest
        .fn<Promise<{ modifiedCount: number }>, []>()
        .mockRejectedValue(new Error('database unavailable')),
    }));
    await expect(service.backfill()).rejects.toThrow('database unavailable');
    expect(updateOne).toHaveBeenCalledTimes(1);
  });
});
