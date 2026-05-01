export const INPUT_LIMITS = {
  shortText: 120,
  mediumText: 255,
  longText: 2000,
  email: 254,
};

export function sanitizeTextInput(value: string, maxLength = INPUT_LIMITS.mediumText): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .slice(0, maxLength);
}

export function sanitizeLongTextInput(value: string, maxLength = INPUT_LIMITS.longText): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .slice(0, maxLength);
}

export function sanitizeEmailInput(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\u0000-\u001f\u007f\s<>]/g, "")
    .slice(0, INPUT_LIMITS.email);
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
}

export function getRequiredTextError(value: string, label: string, minLength = 1): string | null {
  const normalized = value.trim();
  if (normalized.length < minLength) {
    return `${label} is required.`;
  }
  return null;
}
