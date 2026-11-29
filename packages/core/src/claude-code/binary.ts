/**
 * The Claude Code program a "Claude Plan" provider runs (claude-code/service.ts). Atelier doesn't ship it: when the
 * provider is added it is downloaded from the npm registry as Anthropic publishes it (the package for this computer's
 * system, `@anthropic-ai/claude-code-<system>`), checked against the registry's own checksum, and kept unchanged in
 * the data folder. `ATELIER_CLAUDE_CODE_BIN` names a program to run instead (tests, or one's own install).
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { x as untar } from 'tar';

const REGISTRY = 'https://registry.npmjs.org';

export interface BinaryStatus {
  installed: boolean;
  version?: string;
  /** A download is under way: the share done, 0 to 1 (null before the size is known). */
  installing?: number | null;
  error?: string;
}

export interface BinaryDeps {
  /** Where versions are kept: `<dir>/<version>/claude`. */
  dir: string;
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  arch?: string;
  /** Linux with musl instead of glibc (Alpine). */
  musl?: boolean;
}

/** The npm package that holds the program for a system, or null where Anthropic publishes none. */
export function platformPackage(platform: NodeJS.Platform, arch: string, musl: boolean): string | null {
  const cpu = arch === 'x64' || arch === 'arm64' ? arch : null;
  if (!cpu) return null;
  if (platform === 'darwin') return `@anthropic-ai/claude-code-darwin-${cpu}`;
  if (platform === 'win32') return `@anthropic-ai/claude-code-win32-${cpu}`;
  if (platform === 'linux') return `@anthropic-ai/claude-code-linux-${cpu}${musl ? '-musl' : ''}`;
  return null;
}

function isMusl(): boolean {
  if (process.platform !== 'linux') return false;
  const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined;
  return !report?.header?.glibcVersionRuntime;
}

const versionOrder = (a: string, b: string) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
};

export class ClaudeCodeBinary {
  private installing: Promise<void> | null = null;
  private progress: number | null = null;
  private error: string | undefined;

  constructor(private readonly deps: BinaryDeps) {}

  private get exe(): string {
    return (this.deps.platform ?? process.platform) === 'win32' ? 'claude.exe' : 'claude';
  }

  /** The newest installed version's program, or null. */
  async path(): Promise<{ path: string; version?: string } | null> {
    const override = this.deps.env.ATELIER_CLAUDE_CODE_BIN;
    if (override) return { path: override };
    const versions = (await readdir(this.deps.dir).catch(() => [] as string[])).filter((v) => /^\d+\.\d+\.\d+/.test(v)).sort(versionOrder);
    for (const version of versions.reverse()) {
      const path = join(this.deps.dir, version, this.exe);
      if (await stat(path).then((s) => s.isFile(), () => false)) return { path, version };
    }
    return null;
  }

  async status(): Promise<BinaryStatus> {
    const found = await this.path();
    return {
      installed: !!found,
      ...(found?.version ? { version: found.version } : {}),
      ...(this.installing ? { installing: this.progress } : {}),
      ...(this.error && !found ? { error: this.error } : {}),
    };
  }

  /** Downloads the latest version unless one is installed (`update` takes the latest anyway). One download at a time. */
  install(update = false): Promise<void> {
    this.installing ??= this.download(update)
      .then(
        () => void (this.error = undefined),
        (e: unknown) => {
          this.error = e instanceof Error ? e.message : String(e);
          throw e;
        },
      )
      .finally(() => {
        this.installing = null;
        this.progress = null;
      });
    return this.installing;
  }

  private async download(update: boolean): Promise<void> {
    if (this.deps.env.ATELIER_CLAUDE_CODE_BIN) return;
    if (!update && (await this.path())) return;
    const name = platformPackage(this.deps.platform ?? process.platform, this.deps.arch ?? process.arch, this.deps.musl ?? isMusl());
    if (!name) throw new Error('Claude Code is not published for this kind of computer.');
    const meta = await this.deps.fetch(`${REGISTRY}/${name.replace('/', '%2f')}/latest`, { headers: { accept: 'application/json' } });
    if (!meta.ok) throw new Error(`The npm registry answered ${meta.status} for ${name}.`);
    const { version, dist } = (await meta.json()) as { version?: string; dist?: { tarball?: string; integrity?: string } };
    if (!version || !dist?.tarball || !dist.integrity?.startsWith('sha512-')) throw new Error(`The npm registry's answer for ${name} is incomplete.`);
    const target = join(this.deps.dir, version);
    if (await stat(join(target, this.exe)).then(() => true, () => false)) return;
    if (!dist.tarball.startsWith(`${REGISTRY}/`)) throw new Error('The download address is not on the npm registry.');

    const work = join(this.deps.dir, `.download-${process.pid}-${Date.now()}`);
    await mkdir(work, { recursive: true });
    try {
      const response = await this.deps.fetch(dist.tarball);
      if (!response.ok || !response.body) throw new Error(`The download answered ${response.status}.`);
      const total = Number(response.headers.get('content-length')) || 0;
      const hash = createHash('sha512');
      let received = 0;
      this.progress = total ? 0 : null;
      const archive = join(work, 'package.tgz');
      await pipeline(
        Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>),
        async function* (source: AsyncIterable<Buffer>) {
          for await (const chunk of source) {
            hash.update(chunk);
            received += chunk.length;
            yield chunk;
          }
        },
        createWriteStream(archive),
      );
      // Progress is read by status(): keep it honest once the bytes are in.
      this.progress = total ? Math.min(1, received / total) : null;
      if (`sha512-${hash.digest('base64')}` !== dist.integrity) throw new Error('The download does not match the checksum the npm registry gives for it.');
      await untar({ file: archive, cwd: work, strip: 1 });
      await rm(archive, { force: true });
      const program = await this.find(work);
      if (!program) throw new Error('The package holds no claude program.');
      if (program !== join(work, this.exe)) await rename(program, join(work, this.exe));
      await chmod(join(work, this.exe), 0o755);
      await writeFile(join(work, 'atelier-install.json'), JSON.stringify({ package: name, version, integrity: dist.integrity, installedAt: new Date().toISOString() }));
      await rm(target, { recursive: true, force: true });
      await rename(work, target);
      // Older versions go once the new one is in place.
      for (const old of await readdir(this.deps.dir).catch(() => [] as string[])) if (old !== version && /^\d+\.\d+\.\d+/.test(old)) await rm(join(this.deps.dir, old), { recursive: true, force: true }).catch(() => undefined);
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** The program inside an unpacked package: `claude`/`claude.exe` at its root or in `bin/`. */
  private async find(dir: string): Promise<string | null> {
    for (const candidate of [join(dir, this.exe), join(dir, 'bin', this.exe), join(dir, 'claude'), join(dir, 'bin', 'claude.exe')]) {
      if (await stat(candidate).then((s) => s.isFile(), () => false)) return candidate;
    }
    const fromManifest = await readFile(join(dir, 'package.json'), 'utf8')
      .then((text) => (JSON.parse(text) as { bin?: string | Record<string, string> }).bin)
      .catch(() => undefined);
    const rel = typeof fromManifest === 'string' ? fromManifest : fromManifest?.claude;
    return rel && (await stat(join(dir, rel)).then((s) => s.isFile(), () => false)) ? join(dir, rel) : null;
  }
}
