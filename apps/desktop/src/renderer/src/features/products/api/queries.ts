import { queryOptions } from '@tanstack/react-query';
import { notFound } from '@tanstack/react-router';
import type { Product, ProductFilters } from '@codex-proxy/contracts/products';

export type { Product };

export const productKeys = {
  all: ['products'] as const,
  list: (filters: ProductFilters) => [...productKeys.all, 'list', filters] as const,
  detail: (id: number) => [...productKeys.all, 'detail', id] as const
};

export const productsQueryOptions = (filters: ProductFilters) =>
  queryOptions({
    queryKey: productKeys.list(filters),
    queryFn: () => window.desktop.products.list(filters)
  });

export const productByIdOptions = (id: number) =>
  queryOptions({
    queryKey: productKeys.detail(id),
    queryFn: async () => {
      const result = await window.desktop.products.get(id);
      if (!result) throw notFound();
      return result;
    }
  });
