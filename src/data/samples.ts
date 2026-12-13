import type { SamplePreset } from '../types';

export const SAMPLE_PRESETS: SamplePreset[] = [
  {
    id: 'sample-product',
    title: '降噪耳机海报',
    langTag: '中文',
    subtitle: '电商产品宣传图',
    src: '/samples/product-poster.jpg',
    filename: 'product-poster.jpg',
  },
  {
    id: 'sample-app',
    title: '运动打卡 App',
    langTag: 'EN',
    subtitle: '应用商店宣传截图',
    src: '/samples/app-screenshot.jpg',
    filename: 'app-screenshot.jpg',
  },
  {
    id: 'sample-photo',
    title: '东京咖啡馆',
    langTag: '日本語',
    subtitle: '实景街拍招牌照片',
    src: '/samples/street-photo.jpg',
    filename: 'street-photo.jpg',
  },
];
