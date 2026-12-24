import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { JwtStrategy } from '../auth/jwt.strategy';
import { EncryptionService } from '../crypto/encryption.service';
import { UsersService } from './users.service';

const encryption = new EncryptionService({ get: () => 'test-key' } as never);

async function userRecord() {
  const record = {
    _id: 'u1',
    name: 'Jamie',
    password: await bcrypt.hash('old-password', 4),
    encryptedOpenrouterApiKey: undefined as string | undefined,
    save: jest.fn(() => Promise.resolve()),
    toObject() {
      return { ...this };
    },
  };
  return record;
}

function service(record: Awaited<ReturnType<typeof userRecord>>) {
  const query = { select: () => ({ exec: () => Promise.resolve(record) }) };
  return new UsersService(
    { findById: () => query } as never,
    encryption,
    {} as never,
  );
}

describe('profile: password', () => {
  it('changes the password only with the current one', async () => {
    const record = await userRecord();
    const users = service(record);
    await expect(
      users.updateProfile('u1', { newPassword: 'new-password' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      users.updateProfile('u1', {
        currentPassword: 'wrong',
        newPassword: 'new-password',
      }),
    ).rejects.toThrow('Current password is incorrect');
    expect(record.save).not.toHaveBeenCalled();
    await users.updateProfile('u1', {
      currentPassword: 'old-password',
      newPassword: 'new-password',
    });
    expect(record.password).toBe('new-password'); // hashed by the schema hook
    expect(record.save).toHaveBeenCalledTimes(1);
  });
});

describe('profile: OpenRouter API key', () => {
  it('stores the key encrypted, and clears it', async () => {
    const record = await userRecord();
    const users = service(record);
    await users.updateProfile('u1', { openrouterApiKey: '  sk-or-v1-abc  ' });
    expect(record.encryptedOpenrouterApiKey).toBeDefined();
    expect(record.encryptedOpenrouterApiKey).not.toContain('sk-or');
    expect(encryption.decrypt(record.encryptedOpenrouterApiKey!)).toBe(
      'sk-or-v1-abc',
    );
    await users.updateProfile('u1', { clearOpenrouterApiKey: true });
    expect(record.encryptedOpenrouterApiKey).toBeUndefined();
  });

  it('reveals the key only with the right password', async () => {
    const record = await userRecord();
    record.encryptedOpenrouterApiKey = encryption.encrypt('sk-or-v1-abc');
    const users = service(record);
    await expect(users.revealApiKeys('u1', 'wrong')).rejects.toThrow(
      'Current password is incorrect',
    );
    await expect(users.revealApiKeys('u1', 'old-password')).resolves.toEqual({
      openrouterApiKey: 'sk-or-v1-abc',
    });
  });

  it('says a key saved under another ENCRYPTION_KEY must be entered again', async () => {
    const record = await userRecord();
    const other = new EncryptionService({ get: () => 'other-key' } as never);
    record.encryptedOpenrouterApiKey = other.encrypt('sk-or-v1-abc');
    const users = service(record);
    for (const read of [
      () => users.getApiKeysForUser('u1'),
      () => users.revealApiKeys('u1', 'old-password'),
    ]) {
      await expect(read()).rejects.toThrow(BadRequestException);
      await expect(read()).rejects.toThrow(/Enter it again in Settings/);
    }
  });
});

describe('JwtStrategy', () => {
  const config = { get: () => 'jwt-secret' };

  it('accepts a token only for an existing user with the same email', async () => {
    const find = jest.fn((filter: { _id: string; email: string }) =>
      Promise.resolve(
        filter._id === 'u1' && filter.email === 'a@b.c'
          ? { _id: 'u1', name: 'Jamie', email: 'a@b.c', role: 'user' }
          : null,
      ),
    );
    const strategy = new JwtStrategy({ find } as never, config as never);
    await expect(
      strategy.validate({ _id: 'u1', email: 'a@b.c' }),
    ).resolves.toMatchObject({ _id: 'u1', role: 'user', isSuperAdmin: false });
    await expect(
      strategy.validate({ _id: 'u1', email: 'changed@b.c' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
