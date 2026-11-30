import type {
  ProductByIdResponse,
  ProductFilters,
  ProductMutationPayload,
  ProductsResponse
} from './products';
import type { UserFilters, UserMutationPayload, UsersResponse } from './users';

type MutationResult = { success: boolean; message: string };

export interface DesktopApi {
  products: {
    list(filters: ProductFilters): Promise<ProductsResponse>;
    get(id: number): Promise<ProductByIdResponse | null>;
    create(values: ProductMutationPayload): Promise<MutationResult>;
    update(input: { id: number; values: ProductMutationPayload }): Promise<MutationResult>;
    delete(id: number): Promise<MutationResult>;
  };
  users: {
    list(filters: UserFilters): Promise<UsersResponse>;
    create(values: UserMutationPayload): Promise<MutationResult>;
    update(input: { id: number; values: UserMutationPayload }): Promise<MutationResult>;
    delete(id: number): Promise<MutationResult>;
  };
}

export const ipcChannels = {
  products: {
    list: 'products:list',
    get: 'products:get',
    create: 'products:create',
    update: 'products:update',
    delete: 'products:delete'
  },
  users: {
    list: 'users:list',
    create: 'users:create',
    update: 'users:update',
    delete: 'users:delete'
  }
} as const;
