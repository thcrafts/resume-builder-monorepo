import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { mkdir, stat, writeFile } from 'fs/promises';
import type { Model } from 'mongoose';
import { join } from 'path';
import {
  coverLetterFileName,
  coverLetterUploadName,
  resumeFileName,
  uploadFileName,
} from '@resume-builder/shared';

import {
  isAbsoluteFolder,
  resolveDownloadFolder,
  toFsPath,
} from '../common/download-folder';
import { User } from '../users/schemas/user.schema';
import { ResumesService } from './resumes.service';

export type FolderFileKind = 'resume' | 'cover-letter';

export interface FolderState {
  folder: string;
  exists: boolean;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Saves resume PDFs into the user's resume folder on the computer running the
 * backend. Callers must only use it for requests from that same computer
 * (see common/local-request.ts).
 */
@Injectable()
export class ResumeFolderService {
  private readonly logger = new Logger(ResumeFolderService.name);

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<User>,
    private readonly resumes: ResumesService,
  ) {}

  async folderFor(userId: string): Promise<string> {
    const user = await this.userModel
      .findById(userId, { downloadFolder: 1 })
      .lean()
      .exec();
    return resolveDownloadFolder(user?.downloadFolder);
  }

  async status(userId: string): Promise<FolderState> {
    const folder = await this.folderFor(userId);
    return { folder, exists: await isDirectory(toFsPath(folder)) };
  }

  /** Check a folder (default: the saved one), creating it when asked. */
  async check(
    userId: string,
    path: string | undefined,
    create: boolean,
  ): Promise<FolderState & { created: boolean }> {
    const folder = path?.trim() || (await this.folderFor(userId));
    if (!isAbsoluteFolder(folder)) {
      throw new ConflictException({
        code: 'FOLDER_INVALID',
        folder,
        message: 'The resume folder must be a full path.',
      });
    }
    if (await isDirectory(toFsPath(folder))) {
      return { folder, exists: true, created: false };
    }
    if (!create) return { folder, exists: false, created: false };
    await mkdir(toFsPath(folder), { recursive: true });
    return { folder, exists: true, created: true };
  }

  /**
   * Render the resume (or its cover letter) and write it into the folder as
   * "Eric Wang.pdf", or with `withRoleAndCompany` as
   * "Eric Wang_Software Engineer_Acme.pdf".
   */
  async save(
    userId: string,
    userName: string,
    resumeId: string,
    kind: FolderFileKind,
    withRoleAndCompany = false,
  ): Promise<{ path: string; fileName: string; folder: string }> {
    const { folder, exists } = await this.status(userId);
    if (!exists) {
      throw new ConflictException({
        code: 'FOLDER_MISSING',
        folder,
        message: `The resume folder ${folder} doesn't exist.`,
      });
    }
    const { roleType, companyName } = await this.resumes.fileLabels(
      resumeId,
      userId,
    );
    let fileName: string;
    let pdf: Buffer;
    if (kind === 'cover-letter') {
      await this.resumes.ensureCoverLetterText(resumeId, userId);
      pdf = await this.resumes.downloadCoverLetterPDF(resumeId, userId);
      fileName = withRoleAndCompany
        ? coverLetterFileName(userName, roleType, companyName)
        : coverLetterUploadName(userName);
    } else {
      pdf = await this.resumes.downloadResumePDF(resumeId, userId);
      fileName = withRoleAndCompany
        ? resumeFileName(userName, roleType, companyName)
        : uploadFileName(userName);
    }
    // Shown as typed (C:\...\Name.pdf in WSL); written through toFsPath.
    const path = /^[A-Za-z]:[\\/]/.test(folder)
      ? `${folder.replace(/[\\/]+$/, '')}\\${fileName}`
      : join(folder, fileName);
    try {
      await writeFile(join(toFsPath(folder), fileName), pdf);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        throw new ConflictException({
          code: 'FILE_LOCKED',
          folder,
          message: `Couldn't write ${fileName}. Close it if it's open in a PDF viewer, then try again.`,
        });
      }
      if (code === 'ENOENT') {
        throw new ConflictException({
          code: 'FOLDER_MISSING',
          folder,
          message: `The resume folder ${folder} doesn't exist.`,
        });
      }
      throw error;
    }
    this.logger.log(`Saved resume ${resumeId} to the resume folder`);
    return { path, fileName, folder };
  }
}
