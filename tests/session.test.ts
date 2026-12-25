import { describe, expect, it } from "vitest";
import { authOptions } from "@/lib/auth";
import { addUser } from "./fakes";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const refresh = (token: object) => authOptions.callbacks!.jwt!({ token } as any);

const oldToken = { sub: "agent-a", role: "AGENT", businessId: "biz-a", businessType: "POS" };

describe("existing sign-ins", () => {
  it("lose the business when the membership is removed", async () => {
    addUser("agent-a", "AGENT");
    const token = await refresh({ ...oldToken });
    expect(token.businessId).toBeUndefined();
    expect(token.businessType).toBeUndefined();
    expect(token.sub).toBe("agent-a");
  });

  it("lose everything when the account is deleted", async () => {
    const token = await refresh({ ...oldToken });
    expect(token.sub).toBeUndefined();
    expect(token.role).toBeUndefined();
    expect(token.businessId).toBeUndefined();
  });

  it("keep working for current members", async () => {
    addUser("agent-a", "AGENT", "biz-a");
    expect(await refresh({ ...oldToken })).toMatchObject({
      sub: "agent-a",
      role: "AGENT",
      businessId: "biz-a",
    });
  });
});
