import { ConfigService } from '@nestjs/config';

// Single switch point for product-approved model changes.
const LOCKED_AI_MODEL = 'google/gemini-3.1-flash-lite-preview';
const LOCKED_AI_BACKUP_MODEL = 'openrouter/free';
const DEFAULT_AI_BASE_URL = 'https://openrouter.ai/api/v1';

export function resolveOpenRouterApiKey(config: ConfigService): string {
  return (
    config.get<string>('OPENROUTER_API_KEY') ??
    config.get<string>('AI_API_KEY') ??
    ''
  ).trim();
}

export function resolveAiBaseUrl(config: ConfigService): string {
  const raw = (
    config.get<string>('OPENROUTER_BASE_URL') ??
    config.get<string>('AI_BASE_URL') ??
    DEFAULT_AI_BASE_URL
  ).trim();

  const normalized = raw.replace(/\/$/, '');
  return /\/v1$/i.test(normalized) ? normalized : `${normalized}/v1`;
}

export function resolveAiModel(config: ConfigService): string {
  // Model is intentionally hard-locked by product policy.
  // Keep changes centralized in LOCKED_AI_MODEL for easy, explicit switches.
  void config;
  return LOCKED_AI_MODEL;
}

export function resolveAiBackupModel(config: ConfigService): string {
  void config;
  return LOCKED_AI_BACKUP_MODEL;
}
