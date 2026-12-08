import { networkInterfaces } from 'os';
import type { Request } from 'express';

/** Strip IPv6 zone ids and the IPv4-mapped prefix: "::ffff:10.0.0.2" → "10.0.0.2". */
function normalizeAddress(address: string | undefined | null): string {
  return (address ?? '')
    .trim()
    .replace(/%.*$/, '')
    .replace(/^::ffff:/i, '')
    .toLowerCase();
}

function isLoopback(address: string): boolean {
  return address === '::1' || address.startsWith('127.');
}

let ownCache: { at: number; addresses: Set<string> } | null = null;

/** Addresses of this computer's network interfaces (cached briefly). */
export function ownAddresses(): Set<string> {
  if (ownCache && Date.now() - ownCache.at < 60_000) return ownCache.addresses;
  const addresses = new Set<string>();
  for (const list of Object.values(networkInterfaces())) {
    for (const info of list ?? [])
      addresses.add(normalizeAddress(info.address));
  }
  ownCache = { at: Date.now(), addresses };
  return addresses;
}

function isThisComputer(address: string, own: Set<string>): boolean {
  return isLoopback(address) || own.has(address);
}

/**
 * The browser's address. When the connection comes from this computer (the
 * Vite dev proxy, or a reverse proxy on the same machine), the proxy's
 * X-Forwarded-For entry is used — only the LAST one, which the proxy itself
 * appended; earlier entries come from the client and can be forged.
 */
export function clientAddress(
  req: Pick<Request, 'headers' | 'socket'>,
  own: Set<string> = ownAddresses(),
): string {
  const peer = normalizeAddress(req.socket?.remoteAddress);
  if (!isThisComputer(peer, own)) return peer;
  const header = req.headers['x-forwarded-for'];
  const hops = (Array.isArray(header) ? header.join(',') : (header ?? ''))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return hops.length ? normalizeAddress(hops[hops.length - 1]) : peer;
}

/**
 * True when the browser runs on the computer running this backend: only then
 * may the backend read or write that person's local folders.
 */
export function isLocalRequest(
  req: Pick<Request, 'headers' | 'socket'>,
  own: Set<string> = ownAddresses(),
): boolean {
  return isThisComputer(clientAddress(req, own), own);
}
