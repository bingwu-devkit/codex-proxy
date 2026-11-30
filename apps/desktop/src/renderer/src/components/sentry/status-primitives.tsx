import type { ReactNode } from 'react';
import { IconAlertTriangle, IconCheck, IconCircleX, IconInfoCircle } from '@tabler/icons-react';
import type { CodexConfigState } from '@codex-proxy/contracts/codex-config';
import type { LogAction } from '@codex-proxy/contracts/logs';
import { cn } from '@/lib/utils';

export type StatusTone = 'success' | 'warning' | 'danger' | 'accent' | 'promotion' | 'neutral';

export function StatusDot({
  tone = 'neutral',
  pulse = false,
  className
}: {
  tone?: StatusTone;
  pulse?: boolean;
  className?: string;
}) {
  const colorMap: Record<StatusTone, string> = {
    success: 'bg-success-vibrant',
    warning: 'bg-warning',
    danger: 'bg-danger-vibrant',
    accent: 'bg-primary',
    promotion: 'bg-promotion',
    neutral: 'bg-muted-foreground/60'
  };

  return (
    <span
      className={cn('relative inline-flex size-2 shrink-0 items-center justify-center', className)}
    >
      {pulse && (
        <span
          className={cn(
            'sentry-pulse-ring absolute inline-flex size-full rounded-full opacity-75',
            colorMap[tone]
          )}
        />
      )}
      <span className={cn('relative inline-flex size-2 rounded-full', colorMap[tone])} />
    </span>
  );
}

export function SentryBadge({
  tone = 'neutral',
  className,
  children
}: {
  tone?: StatusTone;
  className?: string;
  children: ReactNode;
}) {
  const toneClass: Record<StatusTone, string> = {
    neutral: 'bg-[var(--scraps-badge-neutral-bg)] text-muted-foreground border-border/70',
    accent: 'bg-[var(--scraps-badge-accent-bg)] text-info border-primary/25',
    success: 'bg-[var(--scraps-badge-success-bg)] text-success-content border-success/25',
    warning: 'bg-[var(--scraps-badge-warning-bg)] text-warning-content border-warning/35',
    danger: 'bg-[var(--scraps-badge-danger-bg)] text-danger-content border-destructive/30',
    promotion: 'bg-[var(--scraps-badge-promotion-bg)] text-promotion-strong border-promotion/30'
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] leading-tight font-medium whitespace-nowrap',
        toneClass[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function MethodBadge({ method }: { method: string }) {
  const upper = method.toUpperCase();
  const tone: StatusTone =
    upper === 'POST'
      ? 'accent'
      : upper === 'GET'
        ? 'success'
        : upper === 'DELETE'
          ? 'danger'
          : 'warning';
  return (
    <SentryBadge tone={tone} className='font-mono-tabular px-1.5 text-[10px] font-semibold'>
      {upper}
    </SentryBadge>
  );
}

export function StatusCodeBadge({
  code,
  status
}: {
  code: number | null;
  status?: 'pending' | 'completed' | 'error';
}) {
  if (status === 'pending' && code === null) {
    return (
      <SentryBadge tone='accent' className='font-mono-tabular text-[11px]'>
        <StatusDot tone='accent' pulse className='size-1.5' />
        进行中
      </SentryBadge>
    );
  }
  if (code === null) {
    return (
      <SentryBadge tone='danger' className='font-mono-tabular text-[11px]'>
        ERR
      </SentryBadge>
    );
  }
  const tone: StatusTone =
    code >= 200 && code < 300
      ? 'success'
      : code >= 300 && code < 400
        ? 'accent'
        : code >= 400 && code < 500
          ? 'warning'
          : 'danger';
  return (
    <SentryBadge tone={tone} className='font-mono-tabular text-[11px] font-semibold'>
      {code}
    </SentryBadge>
  );
}

export function ActionBadge({ action }: { action: LogAction }) {
  if (action === 'rewritten') {
    return <SentryBadge tone='accent'>已改写</SentryBadge>;
  }
  if (action === 'blocked') {
    return <SentryBadge tone='danger'>已拦截</SentryBadge>;
  }
  return <SentryBadge tone='neutral'>已透传</SentryBadge>;
}

export function ConfigStateBadge({ state }: { state: CodexConfigState }) {
  switch (state) {
    case 'TakenOver':
      return (
        <SentryBadge tone='success'>
          <StatusDot tone='success' className='size-1.5' />
          已接管
        </SentryBadge>
      );
    case 'Ready':
      return (
        <SentryBadge tone='accent'>
          <StatusDot tone='accent' className='size-1.5' />
          就绪（未接管）
        </SentryBadge>
      );
    case 'ExternalModified':
      return (
        <SentryBadge tone='warning'>
          <StatusDot tone='warning' pulse className='size-1.5' />
          外部已变更
        </SentryBadge>
      );
    case 'Unconfigured':
    default:
      return (
        <SentryBadge tone='neutral'>
          <StatusDot tone='neutral' className='size-1.5' />
          环境未配置
        </SentryBadge>
      );
  }
}

export function SentryAlertBanner({
  tone = 'info',
  title,
  description,
  actions,
  className
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const styles: Record<
    'info' | 'warning' | 'danger' | 'success',
    { box: string; rail: string; icon: typeof IconInfoCircle; iconColor: string }
  > = {
    info: {
      box: 'bg-[var(--scraps-alert-info-bg)] border-[var(--scraps-alert-info-border)]',
      rail: 'bg-primary',
      icon: IconInfoCircle,
      iconColor: 'text-info'
    },
    warning: {
      box: 'bg-[var(--scraps-alert-warning-bg)] border-[var(--scraps-alert-warning-border)]',
      rail: 'bg-warning',
      icon: IconAlertTriangle,
      iconColor: 'text-warning-content'
    },
    danger: {
      box: 'bg-[var(--scraps-alert-danger-bg)] border-[var(--scraps-alert-danger-border)]',
      rail: 'bg-danger-vibrant',
      icon: IconCircleX,
      iconColor: 'text-danger-content'
    },
    success: {
      box: 'bg-[var(--scraps-alert-success-bg)] border-[var(--scraps-alert-success-border)]',
      rail: 'bg-success-vibrant',
      icon: IconCheck,
      iconColor: 'text-success-content'
    }
  };

  const cfg = styles[tone];
  const Icon = cfg.icon;

  return (
    <div
      className={cn(
        'relative flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-md border px-3.5 py-2.5 pl-4 text-xs',
        cfg.box,
        className
      )}
    >
      <span className={cn('absolute inset-y-0 left-0 w-1', cfg.rail)} aria-hidden='true' />
      <div className='flex min-w-0 flex-1 items-start gap-2.5'>
        <Icon className={cn('mt-0.5 size-4 shrink-0', cfg.iconColor)} />
        <div className='min-w-0 flex-1 space-y-0.5'>
          <div className='font-semibold text-foreground'>{title}</div>
          {description && <div className='text-muted-foreground'>{description}</div>}
        </div>
      </div>
      {actions && <div className='flex shrink-0 items-center gap-2'>{actions}</div>}
    </div>
  );
}
