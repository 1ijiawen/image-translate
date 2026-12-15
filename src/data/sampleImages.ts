export interface SampleImageItem {
  id: string;
  label: string;
  url: string;
  fileName: string;
}

export const SAMPLE_IMAGES: SampleImageItem[] = [
  {
    id: 'appstore',
    label: 'App Store 截图',
    url: '/samples/appstore-screenshot.jpg',
    fileName: 'sample-appstore-screenshot.jpg',
  },
  {
    id: 'ecommerce',
    label: '电商海报',
    url: '/samples/ecommerce-poster.jpg',
    fileName: 'sample-ecommerce-poster.jpg',
  },
];
