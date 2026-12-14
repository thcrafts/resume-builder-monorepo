import { Bot } from "lucide-react";
import Bedrock from "@lobehub/icons/es/Bedrock/components/Color";
import Claude from "@lobehub/icons/es/Claude/components/Color";
import DeepSeek from "@lobehub/icons/es/DeepSeek/components/Color";
import Gemini from "@lobehub/icons/es/Gemini/components/Color";
import Grok from "@lobehub/icons/es/Grok/components/Mono";
import Meta from "@lobehub/icons/es/Meta/components/Color";
import Mistral from "@lobehub/icons/es/Mistral/components/Color";
import OpenAI from "@lobehub/icons/es/OpenAI/components/Mono";
import OpenRouter from "@lobehub/icons/es/OpenRouter/components/Mono";
import Qwen from "@lobehub/icons/es/Qwen/components/Color";

interface ModelProviderIconProps {
  modelId?: string;
  provider?: string;
  size?: number;
}

const icons = new Map([
  ["amazon", Bedrock],
  ["anthropic", Claude],
  ["deepseek", DeepSeek],
  ["google", Gemini],
  ["meta-llama", Meta],
  ["mistralai", Mistral],
  ["openai", OpenAI],
  ["openrouter", OpenRouter],
  ["qwen", Qwen],
  ["x-ai", Grok],
]);

export default function ModelProviderIcon({ modelId, provider, size = 16 }: ModelProviderIconProps) {
  const slug = (modelId?.trim() || provider?.trim() || "openrouter").split("/")[0].toLowerCase();
  const Icon = icons.get(slug);
  return Icon ? <Icon size={size} /> : <Bot size={size} aria-hidden />;
}
