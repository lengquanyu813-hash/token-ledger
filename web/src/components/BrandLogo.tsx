import React, { useId } from 'react';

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

const BRAND_STYLES: Record<BrandKey, { title: string; className: string }> = {
  openai: { title: 'OpenAI', className: 'brand-openai' },
  google: { title: 'Google Gemini', className: 'brand-google' },
  anthropic: { title: 'Anthropic Claude', className: 'brand-anthropic' },
  deepseek: { title: 'DeepSeek', className: 'brand-deepseek' },
  qwen: { title: 'Qwen 通义千问', className: 'brand-qwen' },
  cursor: { title: 'Cursor', className: 'brand-cursor' },
  custom: { title: 'AI Model', className: 'brand-custom' },
};

export const BrandLogo: React.FC<Props> = ({ model = '', provider = '', agentId = '', size = 28 }) => {
  const uid = useId().replace(/:/g, '');
  const brand = detectBrand(model || agentId, provider);
  const cfg = BRAND_STYLES[brand];
  // Use crisp even integer pixel size (~68% of badge) to avoid subpixel blur
  const iconSize = Math.max(14, Math.round((size * 0.68) / 2) * 2);

  return (
    <span
      className={`brand-icon-badge ${cfg.className}`}
      title={cfg.title}
      style={{ width: size, height: size }}
    >
      {brand === 'openai' && (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill="currentColor"
          shapeRendering="geometricPrecision"
          aria-hidden="true"
        >
          <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
        </svg>
      )}

      {brand === 'google' && (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill="none"
          shapeRendering="geometricPrecision"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={`gem-${uid}`} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3b82f6" />
              <stop offset="52%" stopColor="#7c3aed" />
              <stop offset="100%" stopColor="#06b6d4" />
            </linearGradient>
          </defs>
          <path
            d="M12 1.5C12.8 7.5 16.5 11.2 22.5 12C16.5 12.8 12.8 16.5 12 22.5C11.2 16.5 7.5 12.8 1.5 12C7.5 11.2 11.2 7.5 12 1.5Z"
            fill={`url(#gem-${uid})`}
          />
        </svg>
      )}

      {brand === 'anthropic' && (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill="currentColor"
          shapeRendering="geometricPrecision"
          aria-hidden="true"
        >
          {/* Bold crisp Claude 8-ray geometric spark */}
          <rect x="10.6" y="2" width="2.8" height="20" rx="1.4" />
          <rect x="10.6" y="2" width="2.8" height="20" rx="1.4" transform="rotate(45 12 12)" />
          <rect x="10.6" y="2" width="2.8" height="20" rx="1.4" transform="rotate(90 12 12)" />
          <rect x="10.6" y="2" width="2.8" height="20" rx="1.4" transform="rotate(135 12 12)" />
        </svg>
      )}

      {brand === 'deepseek' && (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill="currentColor"
          shapeRendering="geometricPrecision"
          aria-hidden="true"
        >
          {/* Crisp bold DeepSeek whale silhouette with clear negative space */}
          <path d="M21.2 9.4c-.6-2.5-2.7-4.4-5.4-4.9-2.8-.5-5.6.5-7.4 2.6-.7-.5-1.6-.7-2.5-.5-1.3.3-2.3 1.4-2.5 2.7-.2 1.2.3 2.4 1.2 3.1.1 3.7 2.8 6.8 6.6 7.4 3.7.6 7.5-1.1 9.2-4.4 1-1.9 1.3-4 .8-6zm-4.9 4.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z" />
        </svg>
      )}

      {brand === 'qwen' && (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill="none"
          shapeRendering="geometricPrecision"
          aria-hidden="true"
        >
          {/* Bold high-contrast Qwen Q-ring + tail (no thin double lines that blur) */}
          <circle cx="11.5" cy="11.5" r="7.5" stroke="currentColor" strokeWidth="3.1" />
          <path d="M15.8 15.8L20.5 20.5" stroke="currentColor" strokeWidth="3.1" strokeLinecap="round" />
        </svg>
      )}

      {brand === 'cursor' && (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill="none"
          shapeRendering="geometricPrecision"
          aria-hidden="true"
        >
          <polygon points="12 2.2 20.8 7.2 20.8 16.8 12 21.8 3.2 16.8 3.2 7.2" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M12 12L20.6 7.3M12 12V21.6M12 12L3.4 7.3" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      )}

      {brand === 'custom' && (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 24 24"
          fill="currentColor"
          shapeRendering="geometricPrecision"
          aria-hidden="true"
        >
          <path d="M12 2.5L15 9L21.5 12L15 15L12 21.5L9 15L2.5 12L9 9L12 2.5Z" />
        </svg>
      )}
    </span>
  );
};
