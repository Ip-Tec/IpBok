import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/gateway/ipcosy/route";
import { db } from "./fakes";
import { request } from "./request";

const start = (extra: object = {}, key = "test-gateway-key") =>
  POST(
    request(
      "POST",
      "/api/gateway/ipcosy",
      { amount: 5000, email: "payer@example.test", ...extra },
      { "x-ipbok-gateway-key": key },
    ),
  );

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("IPCOSY_GATEWAY_KEY", "test-gateway-key");
  vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
});

describe("IpCosy gateway", () => {
  it("rejects a wrong key", async () => {
    expect((await start({}, "wrong")).status).toBe(401);
  });

  it.each([
    "https://evil.example/profile",
    "https://ipcosy.vercel.app.evil.example/",
    "https://ipcosy.vercel.app@evil.example/",
    "http://ipcosy.vercel.app/profile",
    "javascript:alert(1)",
    "/profile",
    42,
  ])("rejects callback_url %s", async (callback_url) => {
    expect((await start({ callback_url })).status).toBe(400);
    expect(db.gatewayTransaction.create).not.toHaveBeenCalled();
  });

  it("accepts IpCosy's own address, or none", async () => {
    expect((await start({ callback_url: "https://ipcosy.vercel.app/profile" })).status).toBe(200);
    expect((await start()).status).toBe(200);
  });

  it("uses the configured origins instead of the default when set", async () => {
    vi.stubEnv("IPCOSY_CALLBACK_ORIGINS", "https://pay.example.test, http://localhost:3001");
    expect((await start({ callback_url: "http://localhost:3001/x" })).status).toBe(200);
    expect((await start({ callback_url: "https://ipcosy.vercel.app/x" })).status).toBe(400);
  });
});
