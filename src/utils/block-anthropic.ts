/**
 * Block Anthropic crawlers, official hosted browsers, published outbound/inbound IP ranges,
 * AS399358, and claude.ai / claude.com / anthropic.com referral traffic.
 *
 * Official sources verified 2026-12-20:
 * - https://platform.claude.com/docs/en/api/ip-addresses
 * - https://claude.com/.well-known/sail
 */

export const ANTHROPIC_ASN = 399358;

export const ANTHROPIC_UA_PATTERN =
  /\b(?:anthropic-ai|claudebot|claude-web|claude-user|claude-searchbot|claude-agent)\b|claude\/[0-9]/i;

const BLOCKED_HOSTS = ["anthropic.com", "claude.ai", "claude.com"] as const;

// Collapsed official IPv4 CIDRs (82 ranges)
export const ANTHROPIC_IPV4_CIDRS: readonly string[] = [
  "34.27.226.157/32",
  "34.28.61.235/32",
  "34.29.102.120/32",
  "34.29.203.212/32",
  "34.31.25.14/32",
  "34.31.137.78/32",
  "34.42.69.222/32",
  "34.44.223.19/32",
  "34.46.30.34/32",
  "34.55.36.247/32",
  "34.57.207.183/32",
  "34.58.66.81/32",
  "34.59.145.199/32",
  "34.59.182.128/32",
  "34.60.73.195/32",
  "34.61.163.125/32",
  "34.61.190.66/32",
  "34.63.68.49/32",
  "34.66.140.38/32",
  "34.66.255.143/32",
  "34.67.187.248/32",
  "34.68.65.207/32",
  "34.68.82.238/32",
  "34.68.107.159/32",
  "34.69.31.131/32",
  "34.70.177.231/32",
  "34.70.237.116/32",
  "34.71.48.211/32",
  "34.71.122.171/32",
  "34.71.184.131/32",
  "34.72.159.41/32",
  "34.72.182.152/32",
  "34.121.187.210/32",
  "34.122.81.133/32",
  "34.123.121.245/32",
  "34.123.136.126/32",
  "34.123.155.247/32",
  "34.132.87.226/32",
  "34.135.170.31/32",
  "34.152.124.140/32",
  "34.153.21.190/32",
  "34.162.27.34/32",
  "34.162.86.102/32",
  "34.162.90.102/32",
  "34.162.111.78/32",
  "34.162.153.71/32",
  "34.162.191.81/32",
  "34.162.230.222/32",
  "34.162.244.71/32",
  "34.171.207.92/32",
  "34.173.160.231/32",
  "34.186.252.4/32",
  "35.192.5.137/32",
  "35.192.250.119/32",
  "35.193.153.136/32",
  "35.202.185.39/32",
  "35.223.1.109/32",
  "35.224.193.113/32",
  "35.225.109.0/32",
  "35.238.4.124/32",
  "35.238.18.75/32",
  "35.238.220.6/32",
  "35.253.47.110/32",
  "104.155.151.33/32",
  "104.197.132.70/32",
  "104.197.251.118/32",
  "136.71.21.147/32",
  "136.79.143.251/32",
  "136.83.20.215/32",
  "136.111.126.195/32",
  "136.112.51.247/32",
  "136.112.162.37/32",
  "136.112.250.199/32",
  "136.113.65.222/32",
  "136.113.104.86/32",
  "136.114.50.187/32",
  "136.114.243.224/32",
  "136.115.198.245/32",
  "153.61.208.0/20",
  "153.61.224.0/22",
  "160.79.104.0/21",
  "216.73.216.0/22",
];

// Official IPv6 CIDRs (1 ranges)
export const ANTHROPIC_IPV6_CIDRS: readonly string[] = [
  "2607:6bc0::/48",
];

interface CidrV4 {
  network: number;
  mask: number;
}

interface CidrV6 {
  network: bigint;
  mask: bigint;
}

function parseIPv4(ip: string): number | null {
  const parts = ip.trim().split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

function compileIPv4(cidr: string): CidrV4 {
  const [addr, bitsStr] = cidr.split("/");
  const bits = bitsStr === undefined ? 32 : Number(bitsStr);
  const ip = parseIPv4(addr)!;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { network: (ip & mask) >>> 0, mask };
}

function parseIPv6(raw: string): bigint | null {
  const ip = raw.trim().toLowerCase();
  if (!ip.includes(":")) return null;
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null;
  const full = halves.length === 2 ? [...left, ...Array(missing).fill("0"), ...right] : left;
  if (full.length !== 8) return null;
  let value = 0n;
  for (const group of full) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    value = (value << 16n) | BigInt(parseInt(group, 16));
  }
  return value;
}

function compileIPv6(cidr: string): CidrV6 {
  const [addr, bitsStr] = cidr.split("/");
  const bits = bitsStr === undefined ? 128 : Number(bitsStr);
  const ip = parseIPv6(addr)!;
  const allOnes = (1n << 128n) - 1n;
  const mask = bits === 0 ? 0n : (allOnes << BigInt(128 - bits)) & allOnes;
  return { network: ip & mask, mask };
}

const COMPILED_V4: readonly CidrV4[] = ANTHROPIC_IPV4_CIDRS.map(compileIPv4);
const COMPILED_V6: readonly CidrV6[] = ANTHROPIC_IPV6_CIDRS.map(compileIPv6);

export function isAnthropicIP(ip: string | null | undefined): boolean {
  if (!ip) return false;
  const trimmed = ip.trim();
  const v4 = parseIPv4(trimmed);
  if (v4 !== null) {
    for (const c of COMPILED_V4) {
      if (((v4 & c.mask) >>> 0) === c.network) return true;
    }
    return false;
  }
  const v6 = parseIPv6(trimmed);
  if (v6 !== null) {
    for (const c of COMPILED_V6) {
      if ((v6 & c.mask) === c.network) return true;
    }
  }
  return false;
}

function isBlockedHostname(urlStr: string | null | undefined): boolean {
  if (!urlStr) return false;
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return BLOCKED_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

export interface AnthropicBlockCheckResult {
  blocked: boolean;
  reason: "asn" | "ip" | "user-agent" | "referer" | "origin" | null;
}

export function checkAnthropicTraffic(request: Request): AnthropicBlockCheckResult {
  let pathname = "";
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    // Ignore malformed URLs and continue checking headers.
  }

  // Keep /robots.txt readable so compliant crawlers observe Disallow: / and stop polling.
  if (pathname === "/robots.txt" && (request.method === "GET" || request.method === "HEAD")) {
    return { blocked: false, reason: null };
  }

  const cf = (request as Request & { cf?: { asn?: number } }).cf;
  if (cf?.asn === ANTHROPIC_ASN) {
    return { blocked: true, reason: "asn" };
  }

  const clientIp = request.headers.get("cf-connecting-ip");
  if (isAnthropicIP(clientIp)) {
    return { blocked: true, reason: "ip" };
  }

  const ua = request.headers.get("user-agent") ?? "";
  if (ANTHROPIC_UA_PATTERN.test(ua)) {
    return { blocked: true, reason: "user-agent" };
  }

  if (isBlockedHostname(request.headers.get("referer"))) {
    return { blocked: true, reason: "referer" };
  }

  if (isBlockedHostname(request.headers.get("origin"))) {
    return { blocked: true, reason: "origin" };
  }

  return { blocked: false, reason: null };
}

export function createAnthropicBlockResponse(): Response {
  return new Response("Forbidden", {
    status: 403,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noai, noimageai, noindex, nofollow",
    },
  });
}
