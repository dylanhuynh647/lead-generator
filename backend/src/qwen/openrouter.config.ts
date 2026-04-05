import { ConfigService } from '@nestjs/config';

const LOCKED_QWEN_MODEL = 'qwen/qwen3.6-plus:free';

export function resolveOpenRouterApiKey(config: ConfigService): string {
  return (
    config.get<string>('OPENROUTER_API_KEY') ??
    config.get<string>('QWEN_API_KEY') ??
    ''
  )
    .trim();
}

export function resolveAiModel(config: ConfigService): string {
  // Model is intentionally hard-locked by product policy.
  // Ignore AI_MODEL/QWEN_MODEL to prevent accidental model drift.
  void config;
  return LOCKED_QWEN_MODEL;
}