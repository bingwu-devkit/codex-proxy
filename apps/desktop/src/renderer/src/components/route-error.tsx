import { useEffect, useTransition } from 'react';
import { type ErrorComponentProps, useRouter } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { SentryAlertBanner } from '@/components/sentry/status-primitives';

export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const message = error instanceof Error ? error.message : '页面渲染发生未知错误';

  useEffect(() => {
    console.error(error);
  }, [error]);

  const retry = () => {
    startTransition(async () => {
      await router.invalidate();
      reset();
    });
  };

  return (
    <div className='p-6'>
      <SentryAlertBanner
        tone='danger'
        title='界面加载异常'
        description={message}
        actions={
          <Button variant='outline' size='sm' onClick={retry} disabled={isPending}>
            {isPending ? '重试中...' : '重新加载'}
          </Button>
        }
      />
    </div>
  );
}
