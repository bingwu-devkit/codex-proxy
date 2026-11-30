import { createFileRoute } from '@tanstack/react-router';
import AiChatViewPage from '@/features/ai-chat/components/ai-chat-view-page';

export const Route = createFileRoute('/dashboard/ai-chat')({
  head: () => ({ meta: [{ title: 'Codex Proxy: AI Chat' }] }),
  component: () => <AiChatViewPage />
});
