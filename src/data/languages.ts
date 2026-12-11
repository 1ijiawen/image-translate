import type { LanguageItem } from '../types';

export const MAX_SELECTED_LANGUAGES = 20;

// Exact 11 primary languages matching the reference 3x4 grid (+ "更多 >" in slot 12)
export const PRIMARY_LANGUAGES: LanguageItem[] = [
  { code: 'en', name: '英语', nativeName: 'English', enName: 'English', region: '欧美/全球' },
  { code: 'es', name: '西班牙语', nativeName: 'Español', enName: 'Spanish', region: '欧洲/拉美' },
  { code: 'pt', name: '葡萄牙语', nativeName: 'Português', enName: 'Portuguese', region: '巴西/葡萄牙' },
  { code: 'fr', name: '法语', nativeName: 'Français', enName: 'French', region: '欧洲/非洲' },
  { code: 'de', name: '德语', nativeName: 'Deutsch', enName: 'German', region: '德奥瑞' },
  { code: 'zh-CN', name: '中文（简体）', nativeName: '中文（简体）', enName: 'Simplified Chinese', region: '中国大陆' },
  { code: 'ja', name: '日语', nativeName: '日本語', enName: 'Japanese', region: '日本' },
  { code: 'ko', name: '韩语', nativeName: '한국어', enName: 'Korean', region: '韩国' },
  { code: 'vi', name: '越南语', nativeName: 'Tiếng Việt', enName: 'Vietnamese', region: '东南亚' },
  { code: 'hi', name: '印地语', nativeName: 'हिन्दी', enName: 'Hindi', region: '南亚' },
  { code: 'ar', name: '阿拉伯语', nativeName: 'العربية', enName: 'Arabic', region: '中东/北非' },
];

export const MORE_LANGUAGES: LanguageItem[] = [
  { code: 'zh-TW', name: '中文（繁体）', nativeName: '繁體中文', enName: 'Traditional Chinese', region: '港澳台' },
  { code: 'ru', name: '俄语', nativeName: 'Русский', enName: 'Russian', region: '东欧/俄语区' },
  { code: 'it', name: '意大利语', nativeName: 'Italiano', enName: 'Italian', region: '欧洲' },
  { code: 'th', name: '泰语', nativeName: 'ไทย', enName: 'Thai', region: '东南亚' },
  { code: 'id', name: '印尼语', nativeName: 'Bahasa Indonesia', enName: 'Indonesian', region: '东南亚' },
  { code: 'ms', name: '马来语', nativeName: 'Bahasa Melayu', enName: 'Malay', region: '东南亚' },
  { code: 'tr', name: '土耳其语', nativeName: 'Türkçe', enName: 'Turkish', region: '中东/欧洲' },
  { code: 'pl', name: '波兰语', nativeName: 'Polski', enName: 'Polish', region: '欧洲' },
  { code: 'nl', name: '荷兰语', nativeName: 'Nederlands', enName: 'Dutch', region: '欧洲' },
  { code: 'sv', name: '瑞典语', nativeName: 'Svenska', enName: 'Swedish', region: '北欧' },
  { code: 'tl', name: '菲律宾语', nativeName: 'Filipino', enName: 'Filipino', region: '东南亚' },
  { code: 'he', name: '希伯来语', nativeName: 'עברית', enName: 'Hebrew', region: '中东' },
  { code: 'uk', name: '乌克兰语', nativeName: 'Українська', enName: 'Ukrainian', region: '东欧' },
  { code: 'el', name: '希腊语', nativeName: 'Ελληνικά', enName: 'Greek', region: '欧洲' },
  { code: 'cs', name: '捷克语', nativeName: 'Čeština', enName: 'Czech', region: '欧洲' },
  { code: 'da', name: '丹麦语', nativeName: 'Dansk', enName: 'Danish', region: '北欧' },
  { code: 'fi', name: '芬兰语', nativeName: 'Suomi', enName: 'Finnish', region: '北欧' },
  { code: 'no', name: '挪威语', nativeName: 'Norsk', enName: 'Norwegian', region: '北欧' },
  { code: 'hu', name: '匈牙利语', nativeName: 'Magyar', enName: 'Hungarian', region: '欧洲' },
  { code: 'ro', name: '罗马尼亚语', nativeName: 'Română', enName: 'Romanian', region: '欧洲' },
  { code: 'bn', name: '孟加拉语', nativeName: 'বাংলা', enName: 'Bengali', region: '南亚' },
  { code: 'ur', name: '乌尔都语', nativeName: 'اردو', enName: 'Urdu', region: '南亚' },
  { code: 'my', name: '缅甸语', nativeName: 'မြန်မာဘာသာ', enName: 'Burmese', region: '东南亚' },
  { code: 'km', name: '高棉语', nativeName: 'ភាសាខ្មែរ', enName: 'Khmer', region: '东南亚' },
  { code: 'sw', name: '斯瓦希里语', nativeName: 'Kiswahili', enName: 'Swahili', region: '非洲' },
];

export const ALL_LANGUAGES: LanguageItem[] = [...PRIMARY_LANGUAGES, ...MORE_LANGUAGES];

export function findLanguageByCode(code: string): LanguageItem | undefined {
  return ALL_LANGUAGES.find((l) => l.code === code);
}
