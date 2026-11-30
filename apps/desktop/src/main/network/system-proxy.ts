import { session } from 'electron';

export async function resolveElectronSystemProxy(targetUrl: string): Promise<string | null> {
  try {
    const proxySpec = await session.defaultSession.resolveProxy(targetUrl);
    if (!proxySpec || proxySpec.trim().toUpperCase() === 'DIRECT') {
      return null;
    }

    const directives = proxySpec
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean);

    for (const directive of directives) {
      const upper = directive.toUpperCase();
      if (upper === 'DIRECT') return null;
      if (upper.startsWith('PROXY ')) {
        const hostPort = directive.slice(6).trim();
        if (hostPort) {
          return hostPort.includes('://') ? hostPort : `http://${hostPort}`;
        }
      }
      if (upper.startsWith('HTTPS ')) {
        const hostPort = directive.slice(6).trim();
        if (hostPort) {
          return hostPort.includes('://') ? hostPort : `https://${hostPort}`;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}
