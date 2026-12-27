export type StatusTone = 'slate' | 'amber' | 'blue' | 'emerald' | 'rose';

export interface StatusBadgeMeta {
  label: string;
  tone: StatusTone;
}

export function formatLanguageLabel(language: string): string {
  const normalized = language.trim().toLowerCase();
  if (normalized === 'en') return 'English';
  if (normalized === 'zh') return '中文';
  return language;
}

export function formatOptionLetter(index: number): string {
  if (index < 0 || index >= 26) {
    return String(index + 1);
  }
  return String.fromCharCode(65 + index);
}

export function isGoldOption(
  index: number,
  optionText: string,
  goldAnswer: string,
  task: string,
): boolean {
  const normalizedGold = goldAnswer.trim();
  if (!normalizedGold) {
    return false;
  }
  if (task.trim().toUpperCase() === 'NLI') {
    return optionText.trim().toLowerCase() === normalizedGold.toLowerCase();
  }
  return formatOptionLetter(index).toUpperCase() === normalizedGold.toUpperCase();
}
