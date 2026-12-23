import { NotFoundException } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { ResumesService } from './resumes.service';

const exec = <T>(value: T) => ({ exec: () => Promise.resolve(value) });

function resumes(model: Record<string, jest.Mock>) {
  const search = { remove: jest.fn().mockResolvedValue(undefined) };
  const svc = new ResumesService(
    model as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    search as never,
  );
  return { svc, search };
}

describe('resume deletion', () => {
  it("deletes only the owner's resume and removes it from search", async () => {
    const deleteOne = jest.fn(() => exec({ deletedCount: 1 }));
    const { svc, search } = resumes({ deleteOne });
    await svc.delete('r1', 'u1');
    expect(deleteOne).toHaveBeenCalledWith({ _id: 'r1', userId: 'u1' });
    expect(search.remove).toHaveBeenCalledWith(['r1']);
  });

  it("answers 404 for someone else's resume", async () => {
    const deleteOne = jest.fn(() => exec({ deletedCount: 0 }));
    const { svc, search } = resumes({ deleteOne });
    await expect(svc.delete('r1', 'other')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(search.remove).not.toHaveBeenCalled();
  });

  it('bulk-deletes only owned resumes in one query', async () => {
    const find = jest.fn((_filter: unknown) => ({
      lean: () => exec([{ _id: 'r1' }, { _id: 'r2' }]),
    }));
    const deleteMany = jest.fn(() => exec({ deletedCount: 2 }));
    const { svc, search } = resumes({ find, deleteMany });
    await expect(svc.bulkDelete(['r1', 'r2', 'x'], 'u1')).resolves.toEqual({
      deleted: 2,
      failed: [],
    });
    expect(find.mock.calls[0][0]).toEqual({
      _id: { $in: ['r1', 'r2', 'x'] },
      userId: 'u1',
    });
    expect(deleteMany).toHaveBeenCalledWith({
      _id: { $in: ['r1', 'r2'] },
      userId: 'u1',
    });
    expect(search.remove).toHaveBeenCalledWith(['r1', 'r2']);
  });
});

describe('user deletion', () => {
  it("removes the user's resumes, applications and AI usage", async () => {
    const owned = {
      Resume: jest.fn(() => exec({})),
      JobApplication: jest.fn(() => exec({})),
      AiUsage: jest.fn(() => exec({})),
    };
    const userModel = {
      findByIdAndDelete: jest.fn(() => exec({ _id: 'u1' })),
      db: {
        models: Object.fromEntries(
          Object.entries(owned).map(([name, deleteMany]) => [
            name,
            { deleteMany },
          ]),
        ),
      },
    };
    const users = new UsersService(
      userModel as never,
      {} as never,
      {} as never,
    );
    await users.delete('u1');
    for (const deleteMany of Object.values(owned))
      expect(deleteMany).toHaveBeenCalledWith({ userId: 'u1' });
  });
});
