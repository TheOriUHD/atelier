/**
 * The pure parts of the release command (deploy/ship/release.mjs): versions, the changelog, the update files and
 * which files a release must contain. Nothing here touches the network, git or the disk beyond what a function says.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

/** `0.1.11` or `v0.3.0-beta.1` into what the command needs; throws with a message for the person. */
export function parseVersion(input) {
  const version = String(input ?? '').trim().replace(/^v/, '');
  if (!SEMVER.test(version)) throw new Error(`"${input}" is not a version. Use 0.1.11 or 0.3.0-beta.1.`);
  const prerelease = version.includes('-');
  return { version, tag: `v${version}`, prerelease, channel: prerelease ? 'beta' : 'stable' };
}

/** -1, 0 or 1; a release is newer than its own prereleases. */
export function compareVersions(a, b) {
  const [pa, pb] = [SEMVER.exec(a), SEMVER.exec(b)];
  if (!pa || !pb) throw new Error(`Cannot compare ${a} and ${b}.`);
  for (let i = 1; i <= 3; i++) if (Number(pa[i]) !== Number(pb[i])) return Number(pa[i]) < Number(pb[i]) ? -1 : 1;
  if (pa[4] === pb[4]) return 0;
  if (!pa[4]) return 1;
  if (!pb[4]) return -1;
  const [xs, ys] = [pa[4].split('.'), pb[4].split('.')];
  for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
    const [x, y] = [xs[i], ys[i]];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (nx && ny) {
      if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1;
    } else if (nx !== ny) return nx ? -1 : 1;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** `APP.version` in packages/protocol/src/app.ts. */
/**
 * Whether a stable release also goes to the beta feed: when the beta feed's newest is older (or there is none). The
 * desktop app on the beta channel reads only the beta feed, so without this it stayed on the last beta after a newer
 * release (0.10.15-beta.4 after 0.10.15). A beta newer than the release (0.10.17-beta.1 before a 0.10.16 fix) stays.
 */
export function stableAlsoToBeta(version, betaVersion) {
  return !betaVersion || compareVersions(version, betaVersion) > 0;
}

export function readAppVersion(source) {
  return /^ {2}version: '([^']*)',$/m.exec(source)?.[1] ?? null;
}

export function setAppVersion(source, version) {
  if (readAppVersion(source) === null) throw new Error("Can't find `version: '…'` in packages/protocol/src/app.ts.");
  return source.replace(/^( {2}version: ')[^']*(',)$/m, `$1${version}$2`);
}

/** The desktop package's own version, which electron-builder names the packages and update files after. */
export function readPackageVersion(source) {
  return /^ {2}"version": "([^"]*)",$/m.exec(source)?.[1] ?? null;
}

export function setPackageVersion(source, version) {
  if (readPackageVersion(source) === null) throw new Error("Can't find the version in the package.json.");
  return source.replace(/^( {2}"version": ")[^"]*(",)$/m, `$1${version}$2`);
}

/** Whether a stable release has its "What's new" notes (packages/ui/src/features/whats-new/release-notes.ts). */
export function hasReleaseNotes(source, version) {
  return source.includes(`version: '${version}'`);
}

const HEADING = /^## \[([^\]]+)\].*$/gm;

/** The body of one `## [x]` section of the changelog, trimmed; null when there is none. */
export function changelogSection(text, name) {
  const heads = [...text.matchAll(HEADING)];
  const at = heads.findIndex((h) => h[1] === name);
  if (at < 0) return null;
  const start = heads[at].index + heads[at][0].length;
  const end = heads[at + 1]?.index ?? text.length;
  return text.slice(start, end).trim();
}

/** The GitHub release's text: the version's changelog section, or for a prerelease the changes waiting in Unreleased. */
export function releaseNotes(text, version) {
  if (!version.includes('-')) return changelogSection(text, version) ?? '';
  return `A prerelease of the next version. The changes since the last release:\n\n${changelogSection(text, 'Unreleased') ?? ''}`;
}

/** Turns `## [Unreleased]` into the version's section, dated, with a new empty Unreleased above it. */
export function cutChangelog(text, version, date) {
  if (changelogSection(text, version) !== null) throw new Error(`CHANGELOG.md already has a section for ${version}.`);
  const unreleased = changelogSection(text, 'Unreleased');
  if (unreleased === null) throw new Error('CHANGELOG.md has no "## [Unreleased]" section.');
  if (!unreleased) throw new Error('"## [Unreleased]" in CHANGELOG.md is empty: there is nothing to release.');
  return text.replace(/^## \[Unreleased\].*$/m, `## [Unreleased]\n\n## [${version}] — ${date}`);
}

/** The files a release must contain, by where they are built. */
export function expectedFiles(version) {
  const v = version;
  const blockmaps = (names) => names.map((n) => `${n}.blockmap`);
  const macPackages = [`Atelier-${v}-mac.zip`, `Atelier-${v}-arm64-mac.zip`, `Atelier-${v}.dmg`, `Atelier-${v}-arm64.dmg`];
  return {
    linux: [`Atelier-${v}.AppImage`, `Atelier-${v}-arm64.AppImage`, `Atelier-${v}-amd64.deb`, `Atelier-${v}-arm64.deb`, 'latest-linux.yml', 'latest-linux-arm64.yml'],
    // One installer per architecture (electron-builder.yml, nsis.buildUniversalInstaller): latest.yml lists both.
    windows: [`Atelier-Setup-${v}-x64.exe`, `Atelier-Setup-${v}-x64.exe.blockmap`, `Atelier-Setup-${v}-arm64.exe`, `Atelier-Setup-${v}-arm64.exe.blockmap`, 'latest.yml'],
    mac: [...macPackages, ...blockmaps(macPackages), 'latest-mac.yml'],
    // The terminal app (apps/cli/scripts/package.mjs): a package per platform and the manifest the update check reads.
    cli: [...CLI_TARGETS.map((key) => cliPackage(v, key)), 'atelier-cli.json'],
  };
}

/** The terminal app's platforms, and its package's name for one. */
export const CLI_TARGETS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'windows-x64', 'windows-arm64'];
export const cliPackage = (version, key) => `atelier-cli-${version}-${key}.${key.startsWith('windows') ? 'zip' : 'tar.gz'}`;

/** The packages (files that get a `.sig`) among names. */
export const isPackage = (name) => /\.(exe|dmg|zip|deb|AppImage|tar\.gz)$/.test(name);
export const isUpdateFile = (name) => /^latest.*\.ya?ml$/.test(name);

/** electron-builder's update file: the version and each file with its sha512 (base64) and size. Its format is fixed and flat. */
export function parseUpdateFile(text) {
  const version = /^version: *(.+)$/m.exec(text)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? null;
  const files = [];
  for (const block of text.split(/^ {2}- url: /m).slice(1)) {
    const lines = block.split('\n');
    const sha512 = /^ {4}sha512: *(\S+)/m.exec(block)?.[1];
    const size = /^ {4}size: *(\d+)/m.exec(block)?.[1];
    if (!lines[0] || !sha512 || size === undefined) throw new Error(`An entry of the update file has no sha512 or size:\n${block.slice(0, 200)}`);
    files.push({ url: lines[0].trim().replace(/^['"]|['"]$/g, ''), sha512, size: Number(size) });
  }
  if (!version || files.length === 0) throw new Error('Not an update file: no version or no files.');
  return { version, files };
}

export const sha512Base64 = (path) => createHash('sha512').update(readFileSync(path)).digest('base64');

/**
 * Checks a folder of built files against what the release needs: every expected file exists and isn't empty, every
 * update file names this version, and every file it lists is in the folder with the same size and sha512.
 * Returns the problems (an empty list means the folder is a release).
 */
export function checkRelease(dir, version, platforms = ['linux', 'windows', 'mac']) {
  const problems = [];
  const expected = expectedFiles(version);
  for (const platform of platforms) {
    for (const name of expected[platform]) {
      const file = join(dir, name);
      if (!existsSync(file)) problems.push(`${platform}: ${name} is missing`);
      else if (statSync(file).size === 0) problems.push(`${platform}: ${name} is empty`);
    }
    for (const name of expected[platform].filter(isUpdateFile)) {
      const file = join(dir, name);
      if (!existsSync(file)) continue;
      let feed;
      try {
        feed = parseUpdateFile(readFileSync(file, 'utf8'));
      } catch (e) {
        problems.push(`${name}: ${e.message}`);
        continue;
      }
      if (feed.version !== version) problems.push(`${name} says version ${feed.version}, not ${version}`);
      for (const entry of feed.files) {
        const target = join(dir, entry.url);
        if (!existsSync(target)) problems.push(`${name} lists ${entry.url}, which is not in the folder`);
        else if (statSync(target).size !== entry.size) problems.push(`${entry.url} is ${statSync(target).size} bytes, ${name} says ${entry.size}`);
        else if (sha512Base64(target) !== entry.sha512) problems.push(`${entry.url} does not match the sha512 in ${name}`);
      }
    }
  }
  // The terminal app's manifest: this version, and each package with its size and sha512.
  if (platforms.includes('cli') && existsSync(join(dir, 'atelier-cli.json'))) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(join(dir, 'atelier-cli.json'), 'utf8'));
    } catch (e) {
      problems.push(`atelier-cli.json: ${e.message}`);
    }
    if (manifest) {
      if (manifest.version !== version) problems.push(`atelier-cli.json says version ${manifest.version}, not ${version}`);
      for (const key of CLI_TARGETS) {
        const entry = manifest.files?.[key];
        if (!entry) problems.push(`atelier-cli.json has no ${key}`);
        else if (entry.file !== cliPackage(version, key)) problems.push(`atelier-cli.json names ${entry.file} for ${key}`);
        else if (existsSync(join(dir, entry.file)) && (statSync(join(dir, entry.file)).size !== entry.size || sha512Base64(join(dir, entry.file)) !== entry.sha512)) problems.push(`${entry.file} does not match atelier-cli.json`);
      }
    }
  }
  return problems;
}

/**
 * The terminal app's installers (deploy/ship/cli-install.sh.tmpl and cli-install.ps1.tmpl) for a version: the version,
 * the channel its packages are in, and each package's sha256, so what they download is checked against what was released.
 */
export function renderCliInstaller(template, version, channel, sums) {
  const lines = Object.entries(sums)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, sha]) => {
      if (!/^atelier-cli-[0-9A-Za-z.-]+-(darwin|linux|windows)-(x64|arm64)\.(tar\.gz|zip)$/.test(name)) throw new Error(`Unexpected terminal app package ${name}.`);
      if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error(`${name} has no valid sha256.`);
      return `${sha}  ${name}`;
    });
  if (lines.length === 0) throw new Error('The installer needs at least one package.');
  if (!/^[0-9A-Za-z][0-9A-Za-z.-]*$/.test(version)) throw new Error(`"${version}" cannot be a version in the installer.`);
  if (!['stable', 'beta'].includes(channel)) throw new Error(`"${channel}" is not a channel.`);
  for (const marker of ['@VERSION@', '@CHANNEL@', '@SUMS@']) if (!template.includes(marker)) throw new Error(`The installer template lacks ${marker}.`);
  return template.replaceAll('@VERSION@', version).replaceAll('@CHANNEL@', channel).replace('@SUMS@', `\n${lines.join('\n')}\n`);
}

/** `https://github.com/Owner/repo(.git)` or `git@github.com:Owner/repo.git` into `Owner/repo`. */
export function repoFromRemote(url) {
  const match = /github\.com[/:]([^/]+\/[^/.]+)(?:\.git)?\/?$/.exec(url.trim());
  if (!match) throw new Error(`The remote "${url}" is not a GitHub repository.`);
  return match[1];
}

/** The server image names for a repository and a version: ghcr wants them lower case. */
export function imageNames(repo, tag, prerelease) {
  const base = `ghcr.io/${repo.split('/')[0].toLowerCase()}/atelier`;
  const tags = (name) => [`${name}:${tag}`, ...(prerelease ? [] : [`${name}:latest`])];
  return { main: tags(base), sandbox: tags(`${base}-sandbox`), updater: tags(`${base}-updater`), base };
}

/** "1m 05s", "12s", "2h 03m": how long a step took. */
export function duration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}

/** The notarization answers `package:mac --status` prints (`  arm64: Accepted  (id, sent …)`) as { arm64: 'Accepted', … }. */
export function parseNotarizationStatus(output) {
  const out = {};
  for (const m of output.matchAll(/^ {2}(arm64|x64): (.+?) {2}\(/gm)) out[m[1]] = m[2];
  return out;
}

/**
 * The one-line installer (deploy/ship/install.sh.tmpl) for a version: its name and the sha256 of each platform's
 * atelier-setup are written into the script, so what it downloads is checked against what was released.
 */
export function renderInstaller(template, version, sums) {
  const lines = Object.entries(sums)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, sha]) => {
      if (!/^atelier-setup-(linux|darwin)-(amd64|arm64)$/.test(name)) throw new Error(`Unexpected installer file ${name}.`);
      if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error(`${name} has no valid sha256.`);
      return `${sha}  ${name}`;
    });
  if (lines.length === 0) throw new Error('The installer needs at least one binary.');
  if (!/^[0-9A-Za-z][0-9A-Za-z.-]*$/.test(version)) throw new Error(`"${version}" cannot be a version in the installer.`);
  if (!template.includes('@VERSION@') || !template.includes('@SUMS@')) throw new Error('The installer template lacks @VERSION@ or @SUMS@.');
  // The checksums sit on separate lines inside the shell string.
  return template.replace('@VERSION@', version).replace('@SUMS@', `\n${lines.join('\n')}\n`);
}


/** The doc markers for features that are not out yet; a release must not leave one behind (it stayed in three pages for six releases). */
export const NEXT_RELEASE_MARKER = '*(next release)*';

/** The search output for the marker (file:line:text per line) as a one-line problem for the preflight, or null when there is none. */
export function nextReleaseProblem(searchOutput) {
  const lines = searchOutput.split('\n').filter(Boolean);
  if (!lines.length) return null;
  const where = lines.slice(0, 4).map((l) => l.split(':').slice(0, 2).join(':'));
  return `${lines.length} place${lines.length === 1 ? '' : 's'} in the docs still say ${NEXT_RELEASE_MARKER} (${where.join(', ')}${lines.length > 4 ? ', …' : ''}): remove the marker or the text.`;
}

/**
 * The shell script that runs the end-to-end suite on the Linux machine. The first pass runs beside the package and image
 * builds, which can slow a test past its timeout; a test that fails then is run again by itself (`lastFailed`) once those
 * are done, on a quiet machine, so only a failure that stays counts. That goes for the terminal app's tests (apps/cli/test,
 * which leave `cli-failed` behind) as for the browser and desktop ones (Playwright's record of what failed): a failure in
 * one doesn't keep the other from running. `name` is the build's folder under ~/builds.
 */
export function e2eScript({ name, lastFailed = false }) {
  const run = 'ATELIER_SHOW_WINDOW=1 xvfb-run --auto-servernum pnpm e2e --retries=1 2>&1 | tail -40';
  const cli = 'ATELIER_NO_BROWSER=1 npx vitest run apps/cli/test 2>&1 | tail -15';
  const recorded = `node -e "const r=require('./test-results/.last-run.json'); process.exit(r.failedTests && r.failedTests.length ? 0 : 1)" 2>/dev/null`;
  return [
    'set -eo pipefail',
    'export PATH=/usr/local/go/bin:$PATH CI=1',
    // Leftovers of an earlier run that was stopped (ssh does not stop what it started) would hold the test servers' ports.
    // A run whose connection dropped may still be going: what it started from its folder goes too, and is waited for.
    `pkill -u $USER -f 'e2e/serve.mjs|e2e/fake-ollama.mjs|apps/server/dist/server.mjs|playwright|xvfb-run|/builds/${name}-e2e/' || true`,
    'sleep 3',
    ...(lastFailed
      ? [
          `cd ~/builds/${name}-e2e`,
          // Nothing recorded (the suite never started) means there is nothing to run again: that failure stands.
          `[ -e cli-failed ] || ${recorded} || { echo 'no failed tests were recorded'; exit 1; }`,
          'status=0',
          `if [ -e cli-failed ]; then ${cli} || status=1; fi`,
          `if ${recorded}; then ${run.replace('pnpm e2e --retries=1', 'pnpm e2e --last-failed --retries=1')} || status=1; fi`,
          'exit $status',
        ]
      : [
          // A process that was still writing there may leave a file behind once: try again after it is gone.
          `{ rm -rf ~/builds/${name}-e2e || { sleep 5; rm -rf ~/builds/${name}-e2e; }; } && cp -a ~/builds/${name} ~/builds/${name}-e2e && cd ~/builds/${name}-e2e`,
          'pnpm --filter @atelier/server build >/dev/null 2>&1',
          'pnpm --filter @atelier/desktop build >/dev/null 2>&1',
          'pnpm --filter @atelier/cli build >/dev/null 2>&1',
          'pnpm exec playwright install chromium >/dev/null 2>&1',
          'node apps/desktop/node_modules/electron/install.js >/dev/null 2>&1',
          // The terminal app in a real pseudo-terminal: set up on this machine, and with a server (apps/cli/test).
          'status=0',
          `${cli} || { touch cli-failed; status=1; }`,
          `${run} || status=1`,
          'exit $status',
        ]),
  ].join('\n');
}

/** Whether a release asset that GitHub has (`gh release view --json assets`) is this very file: uploaded whole, same size, same sha256. */
export function assetIsCurrent(remote, size, sha256) {
  return !!remote && remote.state === 'uploaded' && remote.size === size && remote.digest === `sha256:${sha256}`;
}
