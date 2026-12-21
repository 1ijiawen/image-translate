import React from 'react';

/** 网站服务备案号（浙ICP备2026114775号-1），以腾讯云备案控制台「我的备案」为准。 */
export const ICP_FILING_NUMBER = '浙ICP备2026114775号-1';
export const ICP_QUERY_URL = 'https://beian.miit.gov.cn/';

/**
 * 悬浮在中间工作台画布底部居中的网站备案信息。
 * 按备案要求展示服务备案号，并链接到工业和信息化部备案查询官网首页。
 * 父级画布需为 position: relative（各状态的工作台 <main> 均已满足）。
 */
export const SiteFooter: React.FC = () => (
  <footer className="pointer-events-none absolute inset-x-0 bottom-3.5 z-10 flex justify-center px-4">
    <a
      href={ICP_QUERY_URL}
      target="_blank"
      rel="noopener noreferrer"
      title="工业和信息化部 ICP/IP 地址/域名信息备案管理系统"
      aria-label={`ICP备案号：${ICP_FILING_NUMBER}（在新窗口打开工业和信息化部备案查询网站）`}
      className="pointer-events-auto inline-flex items-center justify-center rounded-full border border-white/60 bg-white/55 px-3 py-1 text-[12px] font-medium leading-4 tracking-[0.01em] text-[#1E3A2F]/40 shadow-[0_2px_10px_-6px_rgba(12,104,85,0.18)] backdrop-blur-[8px] transition-colors duration-200 hover:text-[#10b981] hover:underline hover:decoration-[#10b981]/45 hover:underline-offset-4 focus-visible:text-[#10b981] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10b981]/30"
    >
      {ICP_FILING_NUMBER}
    </a>
  </footer>
);
