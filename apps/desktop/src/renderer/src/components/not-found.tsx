import { useRouter } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';

export function NotFound({
  title = '页面不存在',
  description = '未找到对应的控制台路由，请返回总览页面。'
}: {
  title?: string;
  description?: string;
}) {
  const router = useRouter();

  return (
    <div className='flex flex-1 flex-col items-center justify-center p-8 text-center'>
      <span className='font-mono-tabular text-6xl font-bold text-primary/70'>404</span>
      <h2 className='mt-3 text-lg font-semibold text-foreground'>{title}</h2>
      <p className='mt-1 text-xs text-muted-foreground'>{description}</p>
      <div className='mt-5 flex items-center gap-2'>
        <Button onClick={() => router.history.back()} variant='outline' size='sm'>
          返回上一页
        </Button>
        <Button onClick={() => void router.navigate({ to: '/overview' })} size='sm'>
          回到控制台总览
        </Button>
      </div>
    </div>
  );
}
