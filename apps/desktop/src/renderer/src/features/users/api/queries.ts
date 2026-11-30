import { queryOptions } from '@tanstack/react-query';
import type { User, UserFilters } from '@codex-proxy/contracts/users';

export type { User };

export const userKeys = {
  all: ['users'] as const,
  list: (filters: UserFilters) => [...userKeys.all, 'list', filters] as const,
  detail: (id: number) => [...userKeys.all, 'detail', id] as const
};

export const usersQueryOptions = (filters: UserFilters) =>
  queryOptions({
    queryKey: userKeys.list(filters),
    queryFn: () => window.desktop.users.list(filters)
  });
