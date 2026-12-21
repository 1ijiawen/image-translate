import React from 'react';

/** 网站服务备案号（浙ICP备2026114775号-1），以腾讯云备案控制台「我的备案」为准。 */
export const ICP_FILING_NUMBER = '浙ICP备2026114775号-1';
export const ICP_QUERY_URL = 'https://beian.miit.gov.cn/';

/**
 * 网站底部备案信息。
 * 按备案要求展示服务备案号，并链接到工业和信息化部备案查询官网首页。
 */
export const SiteFooter: React.FC = () => (
  <footer className="shrink-0 px-4 pb-2.5 pt-1 text-center text-[11px] leading-5 tracking-[0.01em] text-[#5F7D78] lg:pb-2 lg:pt-0">
    <a
      href={ICP_QUERY_URL}
      target="_blank"
      rel="noopener noreferrer"
      title="工业和信息化部 ICP/IP 地址/域名信息备案管理系统"
      aria-label={`ICP备案号：${ICP_FILING_NUMBER}（在新窗口打开工业和信息化部备案查询网站）`}
      className="inline-flex items-center rounded-sm px-1 py-0.5 underline-offset-4 transition-colors hover:text-[#078463] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#078463]"
    >
      {ICP_FILING_NUMBER}
    </a>
  </footer>
);
