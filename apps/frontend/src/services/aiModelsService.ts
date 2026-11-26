import ApiClient from "./apiClient";

export interface AiModelOption {
  id: string;
  label: string;
  versionLabel: string;
  /** USD per 1M tokens. */
  promptPrice?: number | null;
  completionPrice?: number | null;
}

export interface AiProviderOption {
  id: string;
  label: string;
  models: AiModelOption[];
}

export interface AiModelCatalog {
  providers: AiProviderOption[];
  defaults: {
    aiModel: string;
    aiVersion: string;
    fromJsonAiModel: string;
    fromJsonAiVersion: string;
  };
  /** The model Optimization mode uses right now. */
  economyModel?: string;
}

const api = ApiClient.getInstance();

export const getAiModels = async (): Promise<AiModelCatalog> => {
  const res = await api.get<AiModelCatalog>("/api/ai/models");
  return res.data;
};
