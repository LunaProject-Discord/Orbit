import { describe, expect, it } from "vitest";
import { isPrivateAddress, MailHostError, pinMailHost } from "./host-check.js";

const resolver =
  (addresses: { address: string; family: number }[]) => async () =>
    addresses;

describe("isPrivateAddress の追加した範囲", () => {
  it("試験用・予約済み・変換用の範囲を内部として扱う", () => {
    for (const address of [
      "192.0.0.8",
      "198.18.0.1",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
      "64:ff9b::a00:1",
      "2002:a00:1::1",
      "fec0::1",
      "ff02::1",
    ]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    for (const address of ["8.8.8.8", "192.0.2.1", "2606:4700::1111"]) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });
});

describe("pinMailHost", () => {
  it("名前解決した IP に固定し、証明書の確認用に元の名前を返す (IPv4 を優先)", async () => {
    expect(
      await pinMailHost(
        "imap.example.com",
        false,
        resolver([
          { address: "2606:4700::1111", family: 6 },
          { address: "93.184.216.34", family: 4 },
        ]),
      ),
    ).toEqual({ host: "93.184.216.34", servername: "imap.example.com" });
  });

  it("解決した IP がひとつでも内部ネットワークなら断る", async () => {
    await expect(
      pinMailHost(
        "rebind.example.com",
        false,
        resolver([
          { address: "93.184.216.34", family: 4 },
          { address: "169.254.169.254", family: 4 },
        ]),
      ),
    ).rejects.toBeInstanceOf(MailHostError);
    await expect(pinMailHost("127.0.0.1", false)).rejects.toMatchObject({
      reason: "host_not_allowed",
    });
    await expect(pinMailHost("[::1]", false)).rejects.toBeInstanceOf(
      MailHostError,
    );
  });

  it("IP をそのまま指定した外部のホストは、そのまま使う", async () => {
    expect(await pinMailHost("93.184.216.34", false)).toEqual({
      host: "93.184.216.34",
    });
  });

  it("開発用に許可されていれば、何も確かめない", async () => {
    expect(await pinMailHost("localhost", true)).toEqual({ host: "localhost" });
  });
});
