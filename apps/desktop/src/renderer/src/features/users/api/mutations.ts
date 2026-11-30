import { mutationOptions } from '@tanstack/react-query';
import { userKeys } from './queries';
import type { UserMutationPayload } from '@codex-proxy/contracts/users';

export const createUserMutation = mutationOptions({
  mutationFn: (data: UserMutationPayload) => window.desktop.users.create(data),
  onSuccess: (_data, _variables, _onMutateResult, context) =>
    context.client.invalidateQueries({ queryKey: userKeys.all })
});

export const updateUserMutation = mutationOptions({
  mutationFn: (data: { id: number; values: UserMutationPayload }) =>
    window.desktop.users.update(data),
  onSuccess: (_data, _variables, _onMutateResult, context) =>
    context.client.invalidateQueries({ queryKey: userKeys.all })
});

export const deleteUserMutation = mutationOptions({
  mutationFn: (id: number) => window.desktop.users.delete(id),
  onSuccess: (_data, _variables, _onMutateResult, context) =>
    context.client.invalidateQueries({ queryKey: userKeys.all })
});
