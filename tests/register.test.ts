import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/auth/register/route";
import { db } from "./fakes";
import { request } from "./request";

const person = {
  name: "New Person",
  email: "new@example.test",
  password: "a-test-password",
};
const register = (extra: object = {}) =>
  POST(request("POST", "/api/auth/register", { ...person, ...extra }));

const useToken = (identifier: string) =>
  db.verificationToken.findUnique.mockResolvedValue({
    identifier,
    token: "t",
    expires: new Date(Date.now() + 60_000),
  });

describe("public sign-up", () => {
  it.each(["SUPERADMIN", "SUPPORT", "MANAGER", "ACCOUNTANT", "FINANCE_OFFICER", "CASHIER"])(
    "cannot claim %s",
    async (role) => {
      expect((await register({ role, businessId: "biz-a" })).status).toBe(403);
      expect(db.user.create).not.toHaveBeenCalled();
    },
  );

  it("still creates an owner with their own business", async () => {
    expect((await register({ role: "OWNER" })).status).toBe(201);
  });

  it("still lets an agent join from a shared link, unverified", async () => {
    expect((await register({ role: "AGENT", businessId: "biz-a" })).status).toBe(201);
    expect(db.user.create.mock.calls[0][0].data).toMatchObject({
      role: "AGENT",
      emailVerified: null,
    });
  });
});

describe("invitation tokens", () => {
  it("accepts a real staff invitation", async () => {
    useToken("INVITE:cashier@example.test:CASHIER:biz-a");
    expect((await register({ token: "t" })).status).toBe(201);
    expect(db.user.create.mock.calls[0][0].data).toMatchObject({
      email: "cashier@example.test",
      role: "CASHIER",
    });
  });

  it("does not accept an email or reset token as an invitation", async () => {
    useToken("someone@example.test");
    expect((await register({ token: "t", role: "OWNER" })).status).toBe(400);
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it.each([
    "INVITE:x@example.test:SUPERADMIN:biz-a",
    "INVITE:x@example.test:SUPERADMIN:biz-a:CASHIER:biz-a",
  ])("rejects a forged invitation %s", async (identifier) => {
    useToken(identifier);
    expect((await register({ token: "t" })).status).toBe(400);
    expect(db.user.create).not.toHaveBeenCalled();
  });
});
