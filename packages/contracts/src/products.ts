import * as z from 'zod';

export const productFiltersSchema = z.object({
  page: z.number().int().positive().optional(),
  limit: z.number().int().positive().max(100).optional(),
  categories: z.string().optional(),
  search: z.string().optional(),
  sort: z.string().optional()
});

export const productPayloadSchema = z.object({
  name: z.string().min(2, 'Product name must be at least 2 characters.'),
  category: z.string().min(1, 'Please select a category'),
  price: z.number({ message: 'Price is required' }),
  description: z.string().min(10, 'Description must be at least 10 characters.')
});

export const productIdSchema = z.number().int();
export const productUpdateSchema = z.object({ id: productIdSchema, values: productPayloadSchema });

export type Product = {
  photo_url: string;
  name: string;
  description: string;
  created_at: string;
  price: number;
  id: number;
  category: string;
  updated_at: string;
};

export type ProductFilters = z.infer<typeof productFiltersSchema>;

export type ProductsResponse = {
  success: boolean;
  time: string;
  message: string;
  total_products: number;
  offset: number;
  limit: number;
  products: Product[];
};

export type ProductByIdResponse = {
  success: boolean;
  time: string;
  message: string;
  product: Product;
};

export type ProductMutationPayload = z.infer<typeof productPayloadSchema>;
