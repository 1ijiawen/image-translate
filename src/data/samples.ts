import type { SamplePreset } from '../types';

export const SAMPLE_PRESETS: SamplePreset[] = [
  {
    id: 'sample-gemini',
    title: 'Gemini',
    langTag: 'EN',
    subtitle: 'AI 助手应用截图',
    src: '/samples/gemini.jpg',
    filename: 'gemini.jpg',
  },
  {
    id: 'sample-duolingo',
    title: '多邻国',
    langTag: '中文',
    subtitle: '外语学习应用截图',
    src: '/samples/duolingo.jpg',
    filename: 'duolingo.jpg',
  },
  {
    id: 'sample-spotify',
    title: 'Spotify',
    langTag: 'PT',
    subtitle: '音乐播客应用截图',
    src: '/samples/spotify.jpg',
    filename: 'spotify.jpg',
  },
];
