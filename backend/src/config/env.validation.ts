export function validateEnv(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const required = ['DATABASE_URL', 'REDIS_URL'];
  for (const key of required) {
    if (!config[key] || String(config[key]).length === 0) {
      throw new Error(`Missing required environment variable: ${key}`);
    }
  }
  return config;
}
