// Which repositories are linked to a Hakagile project, and with which token.
//
// Kept in the user's config folder, never in the repository: a token in
// `.claude/settings.json` would end up committed.

import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';

export const configDir = () =>
  process.env.HAKAGILE_CONFIG_DIR ||
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'hakagile');

export const stateDir = () =>
  process.env.HAKAGILE_STATE_DIR ||
  join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'hakagile');

export const linksFile = () => join(configDir(), 'links.json');

export function realPath(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export function readLinks() {
  try {
    return JSON.parse(readFileSync(linksFile(), 'utf8')).links ?? {};
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
}

export function writeLinks(links) {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const tmp = `${linksFile()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ links }, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, linksFile());
}

/** The link covering [directory]: its own, or that of the closest parent. */
export function findLink(directory) {
  if (!directory) return null;
  const path = realPath(directory);
  const root = Object.keys(readLinks())
    .filter((r) => path === r || path.startsWith(r.endsWith(sep) ? r : r + sep))
    .sort((a, b) => b.length - a.length)[0];
  return root ? { root, ...readLinks()[root] } : null;
}
