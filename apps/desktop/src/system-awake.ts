/**
 * Windows: a request that really keeps the system from sleeping. Electron's `prevent-app-suspension` asks Windows for
 * "execution required", which only counts as "don't sleep" on PCs with the classic S3 standby; on Modern Standby PCs
 * (most current laptops) the system sleeps anyway. So while "Keep computer awake" is needed, a small PowerShell process
 * holds `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)`: the display may still turn off. It ends when its
 * input closes, so it can't outlive the app. Where PowerShell can't do that (a locked-down PC), the display is kept on
 * instead, which keeps the system awake too.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import type { PowerSaveBlocker } from 'electron';

const SCRIPT = [
  `$k = Add-Type -PassThru -Namespace AtelierPower -Name Kernel -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'`,
  // ES_CONTINUOUS | ES_SYSTEM_REQUIRED, held by this thread until the process ends. 0 means it was refused.
  `if ($k::SetThreadExecutionState([uint32]2147483649) -eq 0) { exit 1 }`,
  `[Console]::Out.WriteLine('held')`,
  `[void][Console]::In.ReadLine()`,
].join('; ');

/** How long the helper may take to say it holds the request (it compiles a line of C# first). */
const START_MS = 20_000;

export interface SystemAwake {
  start(): void;
  stop(): void;
}

export function windowsSystemAwake(power: Pick<PowerSaveBlocker, 'start' | 'stop'>, run: () => ChildProcess = () => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })): SystemAwake {
  let child: ChildProcess | null = null;
  let display: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The helper couldn't hold it: keep the display on, which Windows always honours as "don't sleep". */
  const fallBack = (of: ChildProcess) => {
    if (child !== of) return;
    clearTimeout(timer);
    child = null;
    of.kill();
    display ??= power.start('prevent-display-sleep');
  };
  return {
    start() {
      if (child || display !== null) return;
      let started: ChildProcess;
      try {
        started = run();
      } catch {
        display = power.start('prevent-display-sleep');
        return;
      }
      child = started;
      let held = false;
      started.stdout?.on('data', (chunk: Buffer) => {
        if (!chunk.toString().includes('held')) return;
        held = true;
        clearTimeout(timer);
      });
      started.on('error', () => fallBack(started));
      // Ending on its own (PowerShell missing or restricted, or killed by someone) while it is still wanted.
      started.on('exit', () => fallBack(started));
      timer = setTimeout(() => !held && fallBack(started), START_MS);
    },
    stop() {
      clearTimeout(timer);
      const ending = child;
      child = null;
      if (ending) {
        ending.stdin?.end();
        ending.kill();
      }
      if (display !== null) power.stop(display);
      display = null;
    },
  };
}
