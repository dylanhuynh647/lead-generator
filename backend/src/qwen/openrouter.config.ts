import { ConfigService } from '@nestjs/config';

export function resolveOpenRouterApiKey(config: ConfigService): string {
  return (
    config.get<string>('OPENROUTER_API_KEY') ??
    config.get<string>('QWEN_API_KEY') ??
    ''
  )
    .trim();
}

export function resolveAiModel(config: ConfigService): string {
  return (
    config.get<string>('AI_MODEL') ??
    config.get<string>('QWEN_MODEL') ??
    'qwen-plus'
  )
    .trim() || 'qwen-plus';
}