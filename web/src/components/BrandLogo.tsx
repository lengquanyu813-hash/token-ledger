import React from 'react';

export type BrandKey = 'openai' | 'google' | 'anthropic' | 'deepseek' | 'qwen' | 'cursor' | 'custom';

export function detectBrand(modelOrId: string, provider?: string): BrandKey {
  const s = `${modelOrId || ''} ${provider || ''}`.toLowerCase();
  if (s.includes('claude') || s.includes('anthropic')) return 'anthropic';
  if (s.includes('deepseek') || s.includes('dsh')) return 'deepseek';
  if (s.includes('qwen') || s.includes('bailian') || s.includes('alibaba')) return 'qwen';
  if (s.includes('gemini') || s.includes('antigravity') || s.includes('google')) return 'google';
  if (s.includes('cursor')) return 'cursor';
  if (s.includes('gpt') || s.includes('codex') || s.includes('openai') || /\bo[134]\b/.test(s)) {
    return 'openai';
  }
  return 'custom';
}

interface Props {
  model?: string;
  provider?: string;
  agentId?: string;
  size?: number;
}

export const BrandLogo: React.FC<Props> = ({ model = '', provider = '', agentId = '', size = 22 }) => {
  const brand = detectBrand(model || agentId, provider);

  const badgeStyle: Record<BrandKey, { bg: string; color: string; title: string }> = {
    openai: { bg: 'rgba(16, 185, 129, 0.14)', color: '#10b981', title: 'OpenAI' },
    google: { bg: 'rgba(59, 130, 246, 0.14)', color: '#60a5fa', title: 'Google Gemini' },
    anthropic: { bg: 'rgba(217, 119, 6, 0.16)', color: '#f59e0b', title: 'Anthropic Claude' },
    deepseek: { bg: 'rgba(6, 182, 212, 0.16)', color: '#22d3ee', title: 'DeepSeek' },
    qwen: { bg: 'rgba(139, 92, 246, 0.16)', color: '#a78bfa', title: 'Qwen 通义千问' },
    cursor: { bg: 'rgba(168, 85, 247, 0.15)', color: '#c084fc', title: 'Cursor' },
    custom: { bg: 'rgba(148, 163, 184, 0.14)', color: '#94a3b8', title: 'AI Model' },
  };

  const cfg = badgeStyle[brand];
  const iconSize = Math.round(size * 0.62);

  return (
    <span
      className="brand-icon-badge"
      title={cfg.title}
      style={{
        width: size,
        height: size,
        background: cfg.bg,
        color: cfg.color,
      }}
    >
      {brand === 'openai' && (
        <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
        </svg>
      )}

      {brand === 'google' && (
        <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="gemSpark" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#60a5fa" />
              <stop offset="50%" stopColor="#818cf8" />
              <stop offset="100%" stopColor="#34d399" />
            </linearGradient>
          </defs>
          <path
            d="M12 2C12.7 7.6 16.4 11.3 22 12C16.4 12.7 12.7 16.4 12 22C11.3 16.4 7.6 12.7 2 12C7.6 11.3 11.3 7.6 12 2Z"
            fill="url(#gemSpark)"
          />
        </svg>
      )}

      {brand === 'anthropic' && (
        <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2.2l1.25 6.45 4.85-4.4-2.5 6.05 6.3-1.45-5.35 3.75 5.35 3.75-6.3-1.45 2.5 6.05-4.85-4.4L12 21.8l-1.25-6.45-4.85 4.4 2.5-6.05-6.3 1.45 5.35-3.75-5.35-3.75 6.3 1.45-2.5-6.05 4.85 4.4L12 2.2z" />
        </svg>
      )}

      {brand === 'deepseek' && (
        <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M19.8 7.5c-1.5-1.9-4.1-2.8-6.9-2.4-2.1.3-3.9 1.5-5.1 3.1-.7-.5-1.7-.7-2.6-.4-.9.3-1.5 1-1.7 1.9-.3 1.2.3 2.4 1.4 3-.2 2.6 1 5.1 3.3 6.5 2.7 1.6 6.3 1.5 9-.2 2.7-1.7 4.2-4.8 3.8-8-.1-1.2-.5-2.4-1.2-3.5zm-4.1 6.7c-.8.5-1.9.4-2.5-.3-.5-.6-.5-1.5 0-2.1.7-.7 1.8-.8 2.6-.2.8.6.7 2-.1 2.6zm-6.1-3.1c-.6 0-1.1-.5-1.1-1.1s.5-1.1 1.1-1.1 1.1.5 1.1 1.1-.5 1.1-1.1 1.1z" />
        </svg>
      )}

      {brand === 'qwen' && (
        <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3.2L19.5 7.5V16.5L12 20.8L4.5 16.5V7.5L12 3.2Z" />
          <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
          <path d="M14.2 14.2L18.5 18.5" />
        </svg>
      )}

      {brand === 'cursor' && (
        <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
          <polygon points="12 2.5 20.5 7.4 20.5 16.6 12 21.5 3.5 16.6 3.5 7.4 12 2.5" />
          <path d="M12 12L20.5 7.4M12 12V21.5M12 12L3.5 7.4" />
        </svg>
      )}

      {brand === 'custom' && (
        <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 3L14.6 9.4L21 12L14.6 14.6L12 21L9.4 14.6L3 12L9.4 9.4L12 3Z" />
        </svg>
      )}
    </span>
  );
};
