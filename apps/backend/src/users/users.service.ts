import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { Model, QueryFilter } from 'mongoose';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { User, UserDocument } from './schemas/user.schema';
import { InjectModel } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import { EncryptionService } from '../crypto/encryption.service';
import {
  isAbsoluteFolder,
  resolveDownloadFolder,
} from '../common/download-folder';
import {
  MISSING_OPENROUTER_KEY_MESSAGE,
  isGenerationMode,
  isHeadlineMode,
  resolveHeadlineMode,
  computeSoftwareEngineeringCareerYears,
  resolveResumeSettings,
  validateCompanyFieldsForSave,
  type ResumeSettings,
} from '@resume-builder/shared';
import {
  normalizeCandidateProfile,
  normalizeCompanies,
  normalizeContacts,
} from './normalize-candidate-profile';
import {
  OpenRouterService,
  type OpenRouterCredits,
  type OpenRouterKeyUsage,
} from '../openrouter/openrouter.service';

const API_KEY_FIELDS = '+encryptedOpenrouterApiKey';

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private userModel: Model<User>,
    private readonly encryptionService: EncryptionService,
    private readonly openRouterService: OpenRouterService,
  ) {}

  private toPublicUser(user: UserDocument) {
    const {
      password: _password,
      encryptedOpenrouterApiKey,
      ...rest
    } = user.toObject();

    return {
      ...rest,
      headlineMode: resolveHeadlineMode(rest.headlineMode),
      resumeSettings: resolveResumeSettings(
        rest.resumeSettings as Partial<ResumeSettings> | undefined,
      ),
      hasOpenrouterApiKey: !!encryptedOpenrouterApiKey,
      downloadFolder: resolveDownloadFolder(rest.downloadFolder),
    };
  }

  private applyApiKeyUpdates(
    user: UserDocument,
    updateUserDto: UpdateUserDto,
  ): void {
    if (updateUserDto.clearOpenrouterApiKey) {
      user.encryptedOpenrouterApiKey = undefined;
    } else if (updateUserDto.openrouterApiKey !== undefined) {
      const trimmed = updateUserDto.openrouterApiKey.trim();
      user.encryptedOpenrouterApiKey = trimmed
        ? this.encryptionService.encrypt(trimmed)
        : undefined;
    }
  }

  async getResumeSettings(userId: string): Promise<ResumeSettings> {
    const user = await this.userModel
      .findById(userId)
      .select('resumeSettings')
      .exec();

    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }

    return resolveResumeSettings(
      user.resumeSettings
        ? (JSON.parse(
            JSON.stringify(user.resumeSettings),
          ) as Partial<ResumeSettings>)
        : undefined,
    );
  }

  private applyUserProfileFields(
    user: UserDocument,
    updateUserDto: UpdateUserDto,
    options: {
      includeAdminFields?: boolean;
      includeEmail?: boolean;
      includePassword?: boolean;
    } = {},
  ): void {
    if (options.includeEmail && updateUserDto.email !== undefined) {
      user.email = updateUserDto.email;
    }
    if (updateUserDto.name !== undefined) {
      user.name = updateUserDto.name;
    }
    if (options.includePassword && updateUserDto.password !== undefined) {
      user.password = updateUserDto.password;
    }
    if (options.includeAdminFields && updateUserDto.role !== undefined) {
      user.role = updateUserDto.role;
    }
    if (updateUserDto.template !== undefined) {
      user.template = updateUserDto.template;
    }
    if (updateUserDto.instructions !== undefined) {
      user.instructions = updateUserDto.instructions;
    }
    if (updateUserDto.questionsPrompt !== undefined) {
      user.questionsPrompt = updateUserDto.questionsPrompt;
    }
    if (updateUserDto.coverLetterPrompt !== undefined) {
      user.coverLetterPrompt = updateUserDto.coverLetterPrompt;
    }
    if (updateUserDto.experiencePrompt !== undefined) {
      user.experiencePrompt = updateUserDto.experiencePrompt;
    }
    if (updateUserDto.contacts !== undefined) {
      user.contacts = normalizeContacts(
        updateUserDto.contacts,
      ) as UserDocument['contacts'];
    }
    if (updateUserDto.candidateProfile !== undefined) {
      user.candidateProfile = normalizeCandidateProfile(
        updateUserDto.candidateProfile,
      ) as UserDocument['candidateProfile'];
    }
    if (updateUserDto.companies !== undefined) {
      const normalized = normalizeCompanies(updateUserDto.companies);
      const validation = validateCompanyFieldsForSave(normalized);
      if (!validation.valid) {
        throw new BadRequestException(validation.errors.join('; '));
      }
      user.companies = normalized as UserDocument['companies'];
      // Cache is a plain number on the user — never rewrite candidateProfile.
      const careerYears = computeSoftwareEngineeringCareerYears(
        normalized.map((c) => ({ title: c.title, date_range: c.date_range })),
      );
      if (careerYears != null) {
        user.summaryExperienceYears = careerYears;
      }
    }
    if (updateUserDto.summaryExperienceYears !== undefined) {
      if (
        updateUserDto.summaryExperienceYears === null ||
        (typeof updateUserDto.summaryExperienceYears === 'number' &&
          !Number.isFinite(updateUserDto.summaryExperienceYears))
      ) {
        user.summaryExperienceYears = undefined;
      } else if (typeof updateUserDto.summaryExperienceYears === 'number') {
        user.summaryExperienceYears = Math.max(
          0,
          Math.floor(updateUserDto.summaryExperienceYears),
        );
      }
    }
    if (updateUserDto.defaultAiModel !== undefined) {
      user.defaultAiModel = updateUserDto.defaultAiModel;
    }
    if (updateUserDto.defaultAiVersion !== undefined) {
      user.defaultAiVersion = updateUserDto.defaultAiVersion;
    }
    if (updateUserDto.downloadFolder !== undefined) {
      const folder = updateUserDto.downloadFolder.trim();
      if (folder && !isAbsoluteFolder(folder)) {
        throw new BadRequestException(
          'Download folder must be a full path, e.g. C:\\Users\\you\\Documents\\Resumes',
        );
      }
      user.downloadFolder = folder;
    }
    if (updateUserDto.defaultGenerateFromJson !== undefined) {
      user.defaultGenerateFromJson = updateUserDto.defaultGenerateFromJson;
    }
    if (updateUserDto.defaultFromJsonAiModel !== undefined) {
      user.defaultFromJsonAiModel = updateUserDto.defaultFromJsonAiModel;
    }
    if (updateUserDto.defaultFromJsonAiVersion !== undefined) {
      user.defaultFromJsonAiVersion = updateUserDto.defaultFromJsonAiVersion;
    }
    if (updateUserDto.generationMode !== undefined) {
      if (!isGenerationMode(updateUserDto.generationMode)) {
        throw new BadRequestException(
          'generationMode must be "normal" or "optimized"',
        );
      }
      user.generationMode = updateUserDto.generationMode;
    }
    if (updateUserDto.headlineMode !== undefined) {
      if (!isHeadlineMode(updateUserDto.headlineMode)) {
        throw new BadRequestException('Invalid headline tailoring mode');
      }
      user.headlineMode = updateUserDto.headlineMode;
    }
  }

  private applyResumeSettingsUpdate(
    user: UserDocument,
    resumeSettings?: Partial<ResumeSettings>,
  ): void {
    if (resumeSettings === undefined) {
      return;
    }

    user.resumeSettings = resolveResumeSettings({
      ...(user.resumeSettings ? { ...user.resumeSettings } : {}),
      ...resumeSettings,
    } as Partial<ResumeSettings>);
  }

  /**
   * The saved key in plain text. A key saved under another ENCRYPTION_KEY
   * (e.g. data copied from another computer) can't be read: say so instead
   * of failing with a server error.
   */
  private readApiKey(encrypted: string | undefined): string | null {
    if (!encrypted) return null;
    try {
      return this.encryptionService.decrypt(encrypted);
    } catch {
      throw new BadRequestException({
        code: 'API_KEY_UNREADABLE',
        message:
          "Your saved OpenRouter API key can't be read (it was saved with a different ENCRYPTION_KEY). Enter it again in Settings.",
      });
    }
  }

  async getApiKeysForUser(userId: string): Promise<{
    openrouter: string | null;
  }> {
    const user = await this.userModel
      .findById(userId)
      .select(API_KEY_FIELDS)
      .exec();

    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }

    return {
      openrouter: this.readApiKey(user.encryptedOpenrouterApiKey),
    };
  }

  async create(createUserDto: CreateUserDto) {
    // The body is not schema-validated: never let it set server-only fields.
    const {
      isSuperAdmin: _isSuperAdmin,
      encryptedOpenrouterApiKey: _encryptedKey,
      ...safe
    } = createUserDto as CreateUserDto & {
      isSuperAdmin?: unknown;
      encryptedOpenrouterApiKey?: unknown;
    };
    const createdUser = new this.userModel(safe);
    await createdUser.save();
    return this.toPublicUser(
      (await this.userModel
        .findById(createdUser._id)
        .select(API_KEY_FIELDS)
        .exec())!,
    );
  }

  async find(query: QueryFilter<User>) {
    return this.userModel.findOne(query).exec();
  }

  async findAll() {
    const users = await this.userModel.find().select(API_KEY_FIELDS).exec();
    return users.map((user) => this.toPublicUser(user));
  }

  async findById(id: string) {
    const user = await this.userModel
      .findById(id)
      .select(API_KEY_FIELDS)
      .exec();
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    return this.toPublicUser(user);
  }

  async update(id: string, updateUserDto: UpdateUserDto) {
    const user = await this.userModel
      .findById(id)
      .select(API_KEY_FIELDS)
      .exec();

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    this.applyUserProfileFields(user, updateUserDto, {
      includeAdminFields: true,
      includeEmail: true,
      includePassword: true,
    });
    this.applyResumeSettingsUpdate(user, updateUserDto.resumeSettings);
    this.applyApiKeyUpdates(user, updateUserDto);

    await user.save();

    return this.toPublicUser(
      (await this.userModel.findById(id).select(API_KEY_FIELDS).exec())!,
    );
  }

  async delete(id: string) {
    const user = await this.userModel.findByIdAndDelete(id).exec();
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    // The user's own data goes with them (models registered by the resumes,
    // jobs and usage modules on the same connection).
    for (const name of ['Resume', 'JobApplication', 'AiUsage']) {
      const model = this.userModel.db.models[name] as
        | Model<unknown>
        | undefined;
      await model?.deleteMany({ userId: id }).exec();
    }
    return { message: `User with ID ${id} has been deleted` };
  }

  async updateProfile(id: string, updateUserDto: UpdateUserDto) {
    const user = await this.userModel
      .findById(id)
      .select(API_KEY_FIELDS)
      .exec();

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    if (updateUserDto.newPassword) {
      if (!updateUserDto.currentPassword) {
        throw new BadRequestException(
          'Current password is required to change password',
        );
      }
      const isCurrentPasswordValid = await bcrypt.compare(
        updateUserDto.currentPassword,
        user.password,
      );
      if (!isCurrentPasswordValid) {
        throw new BadRequestException('Current password is incorrect');
      }
      user.password = updateUserDto.newPassword;
    }

    this.applyUserProfileFields(user, updateUserDto);
    this.applyResumeSettingsUpdate(user, updateUserDto.resumeSettings);
    this.applyApiKeyUpdates(user, updateUserDto);

    await user.save();

    return this.toPublicUser(
      (await this.userModel.findById(id).select(API_KEY_FIELDS).exec())!,
    );
  }

  async revealApiKeys(id: string, currentPassword: string) {
    const user = await this.userModel
      .findById(id)
      .select(`password ${API_KEY_FIELDS}`)
      .exec();

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    if (!currentPassword) {
      throw new BadRequestException('Current password is required');
    }

    const isCurrentPasswordValid = await bcrypt.compare(
      currentPassword,
      user.password,
    );
    if (!isCurrentPasswordValid) {
      throw new BadRequestException('Current password is incorrect');
    }

    return {
      openrouterApiKey: this.readApiKey(user.encryptedOpenrouterApiKey),
    };
  }

  async getOpenrouterUsage(
    id: string,
  ): Promise<OpenRouterKeyUsage & { credits: OpenRouterCredits | null }> {
    const keys = await this.getApiKeysForUser(id);

    if (!keys.openrouter?.trim()) {
      throw new BadRequestException(MISSING_OPENROUTER_KEY_MESSAGE);
    }

    const apiKeys = { openrouter: keys.openrouter };
    const [usage, credits] = await Promise.all([
      this.openRouterService.getKeyUsage(apiKeys),
      this.openRouterService.getCredits(apiKeys),
    ]);
    return { ...usage, credits };
  }
}
