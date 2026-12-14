import { Bot } from "lucide-react";
import Bedrock from "@lobehub/icons/es/Bedrock";
import Claude from "@lobehub/icons/es/Claude";
import DeepSeek from "@lobehub/icons/es/DeepSeek";
import Gemini from "@lobehub/icons/es/Gemini";
import Grok from "@lobehub/icons/es/Grok";
import Meta from "@lobehub/icons/es/Meta";
import Mistral from "@lobehub/icons/es/Mistral";
import OpenAI from "@lobehub/icons/es/OpenAI";
import OpenRouter from "@lobehub/icons/es/OpenRouter";
import Qwen from "@lobehub/icons/es/Qwen";

interface ModelProviderIconProps {
  modelId?: string;
  provider?: string;
  size?: number;
}

const icons = new Map([
  ["amazon", Bedrock.Color],
  ["anthropic", Claude.Color],
  ["deepseek", DeepSeek.Color],
  ["google", Gemini.Color],
  ["meta-llama", Meta.Color],
  ["mistralai", Mistral.Color],
  ["openai", OpenAI],
  ["openrouter", OpenRouter],
  ["qwen", Qwen.Color],
  ["x-ai", Grok],
]);

export default function ModelProviderIcon({ modelId, provider, size = 16 }: ModelProviderIconProps) {
  const slug = (modelId?.trim() || provider?.trim() || "openrouter").split("/")[0].toLowerCase();
  const Icon = icons.get(slug);
  return Icon ? <Icon size={size} /> : <Bot size={size} aria-hidden />;
}
