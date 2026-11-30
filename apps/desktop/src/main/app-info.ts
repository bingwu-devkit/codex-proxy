import { app } from 'electron';
import type { AppInfo } from '@codex-proxy/contracts/updater';
import desktopPkg from '../../package.json';

const DEFAULT_GITHUB_URL = 'https://github.com/bingwu-devkit/codex-proxy';

function normalizeGitHubRepoUrl(rawUrl?: string): string {
  if (!rawUrl) return DEFAULT_GITHUB_URL;
  const trimmed = rawUrl
    .trim()
    .replace(/^git\+/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const parsed = URL.parse(trimmed);
  if (!parsed || parsed.protocol !== 'https:') {
    return DEFAULT_GITHUB_URL;
  }
  return trimmed;
}

export function getAppInfo(): AppInfo {
  const repoUrl =
    typeof desktopPkg.repository === 'string' ? desktopPkg.repository : desktopPkg.repository?.url;
  const githubUrl = normalizeGitHubRepoUrl(repoUrl);
  const rawBugsUrl = typeof desktopPkg.bugs === 'string' ? desktopPkg.bugs : desktopPkg.bugs?.url;
  const parsedBugs = rawBugsUrl ? URL.parse(rawBugsUrl) : null;
  const issuesUrl =
    parsedBugs && parsedBugs.protocol === 'https:' ? parsedBugs.href : `${githubUrl}/issues`;

  return {
    version: app.getVersion() || desktopPkg.version,
    isPackaged: app.isPackaged,
    githubUrl,
    issuesUrl,
    releasesUrl: `${githubUrl}/releases`
  };
}
