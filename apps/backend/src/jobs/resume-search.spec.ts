import { Types } from 'mongoose';

import { ResumeSearchService } from './resume-search.service';

describe('ResumeSearchService.toDoc', () => {
  it('indexes list fields plus normalized company/title for exact lookups', () => {
    const _id = new Types.ObjectId();
    const userId = new Types.ObjectId();
    const doc = ResumeSearchService.toDoc({
      _id,
      userId,
      companyName: 'Stripe, Inc.',
      roleType: 'Sr. Backend Engineer',
      status: 'completed',
      jobId: 'job1',
      createdAt: new Date('2026-11-26T10:00:00Z'),
    } as never);
    expect(doc).toEqual({
      id: String(_id),
      userId: String(userId),
      companyName: 'Stripe, Inc.',
      roleType: 'Sr. Backend Engineer',
      companyNorm: 'stripe',
      titleNorm: 'sr backend engineer',
      status: 'completed',
      jobId: 'job1',
      createdAt: Math.floor(Date.parse('2026-11-26T10:00:00Z') / 1000),
    });
  });

  it('omits optional fields that are missing', () => {
    const doc = ResumeSearchService.toDoc({
      _id: new Types.ObjectId(),
      userId: new Types.ObjectId(),
      companyName: 'Acme',
      roleType: 'Engineer',
      createdAt: new Date(),
    } as never);
    expect(doc).not.toHaveProperty('status');
    expect(doc).not.toHaveProperty('jobId');
  });
});
