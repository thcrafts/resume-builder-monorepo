/**
 * Running inside WSL while browsing from Windows. Node built-ins only.
 *
 * WSL forwards its IPv4 listeners to the Windows localhost, but only while
 * no Windows program holds the same port: a second copy of Rolefit started
 * from Windows (e.g. D:\...\resume-builder-monorepo) takes localhost:5173
 * and the WSL one becomes unreachable there.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

let wsl;

export function isWsl() {
  if (wsl === undefined) {
    try {
      wsl =
        process.platform === 'linux' &&
        (!!process.env.WSL_DISTRO_NAME || /microsoft/i.test(readFileSync('/proc/version', 'utf8')));
    } catch {
      wsl = false;
    }
  }
  return wsl;
}

/** This WSL machine's address, reachable from Windows (eth0). */
export function wslAddress() {
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (!/^eth/.test(name)) continue;
    const ipv4 = (list ?? []).find((info) => !info.internal && (info.family === 'IPv4' || info.family === 4));
    if (ipv4) return ipv4.address;
  }
  return null;
}

/**
 * Windows programs listening on these ports, as [{ port, process, folder }]
 * (process: e.g. "node", "mongod"; folder: for node, the project it runs
 * from, when it can be told). WSL's own forwarding (wslrelay) is left out.
 * Empty when none, or when Windows can't be asked.
 */
export function windowsListeners(ports) {
  const powershell = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
  if (!isWsl() || !existsSync(powershell)) return [];
  const script =
    `Get-NetTCPConnection -State Listen -LocalPort ${ports.join(',')} -ErrorAction SilentlyContinue | ` +
    `ForEach-Object { $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; ` +
    `$c = if ($p.ProcessName -eq 'node') { (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)").CommandLine } else { '' }; ` +
    `'{0}|{1}|{2}' -f $_.LocalPort, $p.ProcessName, $c }`;
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    cwd: '/mnt/c',
    encoding: 'utf8',
    timeout: 8000,
  });
  if (result.status !== 0 || !result.stdout) return [];
  const seen = new Set();
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [port, name = '', command = ''] = line.split('|');
      const folder = /([A-Za-z]:\\[^"|]*?)\\(?:node_modules|apps|packages)\\/.exec(command)?.[1] ?? null;
      return { port: Number(port), process: name.toLowerCase(), folder };
    })
    .filter(({ port, process }) => {
      const key = `${port}|${process}`;
      if (process === 'wslrelay' || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
