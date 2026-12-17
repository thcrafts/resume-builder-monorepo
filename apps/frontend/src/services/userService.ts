import ApiClient from "./apiClient";
import type { ResumeSettings } from "../constants/resumeSettings";
import type {
  CandidateProfileData,
  CompanyEntry,
  ContactEntry,
  HeadlineMode,
} from "@resume-builder/shared";

export type User = {
  id: number;
  email: string;
  name: string;
};

export interface UserResponse {
  _id: string;
  email: string;
  name: string;
  role: "user" | "admin";
  /** Set only via backend CLI; unlocks the All users overview. */
  isSuperAdmin?: boolean;
  template?:
    | "template1"
    | "template2"
    | "template3"
    | "template4"
    | "template5"
    | "template6"
    | "template7";
  instructions?: string;
  questionsPrompt?: string;
  coverLetterPrompt?: string;
  experiencePrompt?: string;
  contacts?: ContactEntry[];
  candidateProfile?: CandidateProfileData;
  companies?: CompanyEntry[];
  summaryExperienceYears?: number;
  defaultAiModel?: string;
  defaultAiVersion?: string;
  defaultGenerateFromJson?: boolean;
  defaultFromJsonAiModel?: string;
  defaultFromJsonAiVersion?: string;
  generationMode?: GenerationMode;
  headlineMode?: HeadlineMode;
  resumeSettings?: ResumeSettings;
  hasOpenrouterApiKey?: boolean;
  /** Folder on the computer running the app where resume PDFs are saved. */
  downloadFolder?: string;
}

/** normal = tuned per-step models; optimized = cheapest vetted model. */
export type GenerationMode = "normal" | "optimized";

export interface CreateUserDto {
  email: string;
  name: string;
  password: string;
  role?: "user" | "admin";
  template?:
    | "template1"
    | "template2"
    | "template3"
    | "template4"
    | "template5"
    | "template6"
    | "template7";
  instructions?: string;
  questionsPrompt?: string;
  coverLetterPrompt?: string;
}

export interface UpdateUserDto {
  email?: string;
  name?: string;
  password?: string;
  role?: "user" | "admin";
  template?:
    | "template1"
    | "template2"
    | "template3"
    | "template4"
    | "template5"
    | "template6"
    | "template7";
  instructions?: string;
  questionsPrompt?: string;
  coverLetterPrompt?: string;
}

export interface UpdateProfileDto {
  name?: string;
  template?: string;
  instructions?: string;
  questionsPrompt?: string;
  coverLetterPrompt?: string;
  experiencePrompt?: string;
  contacts?: ContactEntry[];
  candidateProfile?: Partial<CandidateProfileData>;
  companies?: CompanyEntry[];
  summaryExperienceYears?: number | null;
  defaultAiModel?: string;
  defaultAiVersion?: string;
  defaultGenerateFromJson?: boolean;
  defaultFromJsonAiModel?: string;
  defaultFromJsonAiVersion?: string;
  generationMode?: GenerationMode;
  headlineMode?: HeadlineMode;
  resumeSettings?: Partial<ResumeSettings>;
  downloadFolder?: string;
  openrouterApiKey?: string;
  clearOpenrouterApiKey?: boolean;
  currentPassword?: string;
  newPassword?: string;
}

export interface RevealedApiKeysResponse {
  openrouterApiKey: string | null;
}

export interface OpenRouterKeyUsage {
  label: string | null;
  usage: number;
  usageDaily: number;
  usageWeekly: number;
  usageMonthly: number;
  limit: number | null;
  limitRemaining: number | null;
  /** Account balance across all keys (null when the key may not read it). */
  credits?: { totalCredits: number; totalUsage: number } | null;
}

export interface RegisterDto {
  email: string;
  name: string;
  password: string;
}

const api = ApiClient.getInstance();

export const register = async (data: RegisterDto) => {
  const res = await api.post<{ user: UserResponse; access_token: string }>(
    "/api/auth/register",
    data,
  );
  return res.data;
};

export default {
  login: async (email: string, password: string) => {
    const res = await api.post<{ user: User; access_token: string }>(
      `/api/auth/login`,
      {
        email,
        password,
      }
    );
    return res.data;
  },
};

export const getUsers = async () => {
  const res = await api.get<Array<UserResponse>>("/api/users");
  return res.data;
};

export const createUser = async (data: CreateUserDto) => {
  const res = await api.post<UserResponse>("/api/users", data);
  return res.data;
};

export const updateUser = async (id: string, data: UpdateUserDto) => {
  const res = await api.put<UserResponse>(`/api/users/${id}`, data);
  return res.data;
};

export const deleteUser = async (id: string) => {
  const res = await api.delete<string>(`/api/users/${id}`);
  return res.data;
};

export const getProfile = async () => {
  const res = await api.get<UserResponse>("/api/users/profile");
  return res.data;
};

export const updateProfile = async (data: UpdateProfileDto) => {
  const res = await api.put<UserResponse>("/api/users/profile", data);
  return res.data;
};

export const revealApiKeys = async (currentPassword: string) => {
  const res = await api.post<RevealedApiKeysResponse>(
    "/api/users/profile/reveal-api-keys",
    { currentPassword },
  );
  return res.data;
};

export const getOpenrouterUsage = async () => {
  const res = await api.get<OpenRouterKeyUsage>(
    "/api/users/profile/openrouter-usage",
  );
  return res.data;
};
