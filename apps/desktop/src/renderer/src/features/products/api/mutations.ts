import { mutationOptions } from '@tanstack/react-query';
import { productKeys } from './queries';
import type { ProductMutationPayload } from '@codex-proxy/contracts/products';

export const createProductMutation = mutationOptions({
  mutationFn: (data: ProductMutationPayload) => window.desktop.products.create(data),
  onSuccess: (_data, _variables, _onMutateResult, context) =>
    context.client.invalidateQueries({ queryKey: productKeys.all })
});

export const updateProductMutation = mutationOptions({
  mutationFn: (data: { id: number; values: ProductMutationPayload }) =>
    window.desktop.products.update(data),
  onSuccess: (_data, _variables, _onMutateResult, context) =>
    context.client.invalidateQueries({ queryKey: productKeys.all })
});

export const deleteProductMutation = mutationOptions({
  mutationFn: (id: number) => window.desktop.products.delete(id),
  onSuccess: (_data, _variables, _onMutateResult, context) =>
    context.client.invalidateQueries({ queryKey: productKeys.all })
});
