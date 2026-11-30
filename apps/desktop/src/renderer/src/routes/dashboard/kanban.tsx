import { createFileRoute } from '@tanstack/react-router';
import KanbanViewPage from '@/features/kanban/components/kanban-view-page';

export const Route = createFileRoute('/dashboard/kanban')({
  head: () => ({ meta: [{ title: 'Codex Proxy: Kanban view' }] }),
  component: () => <KanbanViewPage />
});
