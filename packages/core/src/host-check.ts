import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const privateRanges = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  privateRanges.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 127],
  // NAT64 と 6to4 は、IPv4 の内部アドレスを包んで届けられる。
  ["64:ff9b::", 96],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  privateRanges.addSubnet(network, prefix, "ipv6");
}

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  // ::ffff:127.0.0.1 のような IPv4 射影アドレスは IPv4 として判定する。
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped?.[1]) return privateRanges.check(mapped[1], "ipv4");
  return privateRanges.check(address, family === 4 ? "ipv4" : "ipv6");
}

/**
 * 利用者が指定したホストが、サーバーの内部ネットワークを指していないか調べる。
 * API サーバーを踏み台にした内部への接続 (SSRF) を防ぐためのもの。
 * 名前解決の結果は接続時に変わりうるので、完全な防御ではない。
 */
export async function resolvesToPrivateAddress(host: string): Promise<boolean> {
  if (isIP(host)) return isPrivateAddress(host);
  const addresses = await lookup(host, { all: true });
  return addresses.some((entry) => isPrivateAddress(entry.address));
}

/** 接続先のホストが見つからない、または内部ネットワークを指している。 */
export class MailHostError extends Error {
  constructor(
    readonly reason: "host_not_found" | "host_not_allowed",
    host: string,
  ) {
    super(
      reason === "host_not_found"
        ? `ホスト (${host}) が見つかりません。`
        : `内部ネットワークのホスト (${host}) には接続できません。`,
    );
    this.name = "MailHostError";
  }
}

/** 内部ネットワークのメールサーバーへの接続を許すか (開発用、ALLOW_PRIVATE_MAIL_HOSTS)。 */
export function privateMailHostsAllowed(): boolean {
  return process.env.ALLOW_PRIVATE_MAIL_HOSTS === "true";
}

type AddressLookup = (
  host: string,
) => Promise<{ address: string; family: number }[]>;

/**
 * メールサーバー (IMAP / POP3 / SMTP) へ接続する直前に名前解決し、接続に使う IP を決める。
 * 登録時に確かめるだけだと、そのあとで名前の指す先を内部ネットワークへ変えられる
 * (DNS リバインディング) ので、接続のたびに確かめ、確かめた IP にそのまま接続する。
 * TLS の証明書は servername (元のホスト名) で確かめる。
 * allowPrivate のときは何も確かめず、ホスト名のまま返す。
 */
export async function pinMailHost(
  host: string,
  allowPrivate: boolean = privateMailHostsAllowed(),
  resolve: AddressLookup = (name) => lookup(name, { all: true }),
): Promise<{ host: string; servername?: string }> {
  if (allowPrivate) return { host };
  const literal = host.replace(/^\[(.*)\]$/, "$1");
  if (isIP(literal)) {
    if (isPrivateAddress(literal)) {
      throw new MailHostError("host_not_allowed", host);
    }
    return { host: literal };
  }
  // 名前が引けないときは、これまでどおり名前解決の失敗 (ENOTFOUND など) として扱わせる。
  const addresses = await resolve(literal);
  if (addresses.length === 0) throw new MailHostError("host_not_found", host);
  if (addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new MailHostError("host_not_allowed", host);
  }
  // IPv6 の経路が無いサーバーでも届くよう、IPv4 があればそちらを使う。
  const chosen =
    addresses.find((entry) => entry.family === 4) ??
    (addresses[0] as { address: string });
  return { host: chosen.address, servername: literal };
}
