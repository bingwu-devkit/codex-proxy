import type { WebContents } from 'electron';
import { ipcChannels, type DesktopApi } from '@codex-proxy/contracts/ipc';
import {
  productFiltersSchema,
  productIdSchema,
  productPayloadSchema,
  productUpdateSchema
} from '@codex-proxy/contracts/products';
import {
  userFiltersSchema,
  userIdSchema,
  userSchema,
  userUpdateSchema
} from '@codex-proxy/contracts/users';
import { fakeProducts } from './data/products';
import { fakeUsers } from './data/users';

export function registerDataHandlers(
  contents: WebContents,
  isRendererUrl: (url: string) => boolean
) {
  function handle<Input, Result>(
    channel: string,
    schema: { parse: (input: unknown) => Input },
    handler: (input: Input) => Promise<Result>
  ) {
    contents.ipc.handle(channel, (event, input: unknown) => {
      const frame = event.senderFrame;
      if (!frame || frame !== contents.mainFrame || !isRendererUrl(frame.url)) {
        throw new Error('IPC request from an unexpected frame');
      }

      return handler(schema.parse(input));
    });
  }

  const products: DesktopApi['products'] = {
    list: (filters) => fakeProducts.getProducts(filters),
    get: (id) => fakeProducts.getProductById(id),
    create: (values) => fakeProducts.createProduct(values),
    update: ({ id, values }) => fakeProducts.updateProduct(id, values),
    delete: (id) => fakeProducts.deleteProduct(id)
  };
  const users: DesktopApi['users'] = {
    list: (filters) => fakeUsers.getUsers(filters),
    create: (values) => fakeUsers.createUser(values),
    update: ({ id, values }) => fakeUsers.updateUser(id, values),
    delete: (id) => fakeUsers.deleteUser(id)
  };

  handle(ipcChannels.products.list, productFiltersSchema, products.list);
  handle(ipcChannels.products.get, productIdSchema, products.get);
  handle(ipcChannels.products.create, productPayloadSchema, products.create);
  handle(ipcChannels.products.update, productUpdateSchema, products.update);
  handle(ipcChannels.products.delete, productIdSchema, products.delete);

  handle(ipcChannels.users.list, userFiltersSchema, users.list);
  handle(ipcChannels.users.create, userSchema, users.create);
  handle(ipcChannels.users.update, userUpdateSchema, users.update);
  handle(ipcChannels.users.delete, userIdSchema, users.delete);
}
