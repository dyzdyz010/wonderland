import { describe, expect, test } from "bun:test";
import {
  ANTHROPIC_ASN,
  checkAnthropicTraffic,
  createAnthropicBlockResponse,
  isAnthropicIP,
} from "../src/utils/block-anthropic";

describe("Anthropic traffic blocker", () => {
  test("blocks known Anthropic User-Agents", () => {
    const uas = [
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +searchbot@anthropic.com)",
      "Claude-Web/1.0",
      "anthropic-ai",
      "Mozilla/5.0 Claude-Agent/1.0",
    ];
    for (const ua of uas) {
      const req = new Request("https://dyz.io/en/singularity/", { headers: { "User-Agent": ua } });
      expect(checkAnthropicTraffic(req)).toEqual({ blocked: true, reason: "user-agent" });
    }
  });

  test("blocks official Anthropic IPv4, IPv6, sail crawler/agent IPs, and AS399358", () => {
    expect(isAnthropicIP("160.79.104.1")).toBe(true);
    expect(isAnthropicIP("153.61.215.99")).toBe(true);
    expect(isAnthropicIP("153.61.224.10")).toBe(true);
    expect(isAnthropicIP("216.73.216.5")).toBe(true);
    expect(isAnthropicIP("34.162.230.222")).toBe(true);
    expect(isAnthropicIP("136.71.21.147")).toBe(true);
    expect(isAnthropicIP("2607:6bc0::1234")).toBe(true);

    const ipReq = new Request("https://dyz.io/zh/", {
      headers: { "CF-Connecting-IP": "160.79.104.42", "User-Agent": "Mozilla/5.0" },
    });
    expect(checkAnthropicTraffic(ipReq)).toEqual({ blocked: true, reason: "ip" });

    const v6Req = new Request("https://dyz.io/zh/", {
      headers: { "CF-Connecting-IP": "2607:6bc0:0:0::1" },
    });
    expect(checkAnthropicTraffic(v6Req)).toEqual({ blocked: true, reason: "ip" });

    const asnReq = new Request("https://dyz.io/en/");
    Object.defineProperty(asnReq, "cf", { value: { asn: ANTHROPIC_ASN } });
    expect(checkAnthropicTraffic(asnReq)).toEqual({ blocked: true, reason: "asn" });
  });

  test("blocks claude.ai, claude.com, and anthropic.com Referer and Origin", () => {
    for (const ref of [
      "https://claude.ai/",
      "https://www.claude.ai/chat/abc",
      "https://anthropic.com/research",
      "https://platform.claude.com/docs",
    ]) {
      const req = new Request("https://dyz.io/en/singularity/", { headers: { Referer: ref } });
      expect(checkAnthropicTraffic(req)).toEqual({ blocked: true, reason: "referer" });
    }
    const origReq = new Request("https://dyz.io/api/comments/test", {
      headers: { Origin: "https://claude.ai" },
    });
    expect(checkAnthropicTraffic(origReq)).toEqual({ blocked: true, reason: "origin" });
  });

  test("allows /robots.txt for compliant crawler opt-out and returns 403 payload otherwise", async () => {
    const robotsReq = new Request("https://dyz.io/robots.txt", {
      headers: { "User-Agent": "ClaudeBot/1.0", "CF-Connecting-IP": "216.73.216.1" },
    });
    expect(checkAnthropicTraffic(robotsReq)).toEqual({ blocked: false, reason: null });

    const resp = createAnthropicBlockResponse();
    expect(resp.status).toBe(403);
    expect(resp.headers.get("X-Robots-Tag")).toContain("noai");
  });

  test("does not false-positive normal browsers, Googlebot, or OpenAI bots", () => {
    const normalUas = [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36",
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
    ];
    for (const ua of normalUas) {
      const req = new Request("https://dyz.io/en/singularity/", {
        headers: {
          "User-Agent": ua,
          "CF-Connecting-IP": "8.8.8.8",
          Referer: "https://news.ycombinator.com/",
        },
      });
      expect(checkAnthropicTraffic(req)).toEqual({ blocked: false, reason: null });
    }
    expect(isAnthropicIP("8.8.8.8")).toBe(false);
    expect(isAnthropicIP("160.79.112.1")).toBe(false);
    expect(isAnthropicIP("2607:6bc1::1")).toBe(false);
  });
});
