import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH as editBusiness } from "@/app/api/admin/businesses/[id]/route";
import { POST as forgotPassword } from "@/app/api/auth/forgot-password/route";
import { POST as register } from "@/app/api/auth/register/route";
import { POST as updateType } from "@/app/api/business/update-type/route";
import { POST as recordSale } from "@/app/api/retail/sales/route";
import { POST as inviteStaff } from "@/app/api/retail/staff/route";
import {
  sendPasswordResetEmail,
  sendStaffInvitationEmail,
  sendVerificationEmail,
} from "@/lib/email";
import { addUser, db, signInAs, state } from "./fakes";
import { params, request } from "./request";

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const evil = { host: "evil.example", "x-forwarded-host": "evil.example" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("NEXTAUTH_URL", "https://ipbok.example.test");
  addUser("owner-a", "OWNER", "biz-a");
  signInAs("owner-a", "OWNER", "biz-a");
});

describe("links in emails use the configured address, not the request's", () => {
  it("password reset", async () => {
    state.users[0].emailVerified = new Date();
    await forgotPassword(
      request("POST", "/api/auth/forgot-password", { email: "owner-a@example.test" }, evil),
    );
    expect(vi.mocked(sendPasswordResetEmail).mock.calls[0][2]).toBe("https://ipbok.example.test");
  });

  it("email verification", async () => {
    await register(
      request(
        "POST",
        "/api/auth/register",
        { name: "New", email: "new@example.test", password: "a-test-password", role: "AGENT" },
        evil,
      ),
    );
    expect(vi.mocked(sendVerificationEmail).mock.calls[0][2]).toBe("https://ipbok.example.test");
  });

  it("staff invitation", async () => {
    db.business.findUnique.mockResolvedValue({ name: "Shop" });
    await inviteStaff(
      request("POST", "/api/retail/staff", { email: "s@example.test", role: "CASHIER" }, evil),
    );
    expect(vi.mocked(sendStaffInvitationEmail).mock.calls[0][4]).toBe("https://ipbok.example.test");
  });
});

describe("changing the business type", () => {
  const change = async (business: object, type: string) => {
    db.business.findUnique.mockResolvedValue({
      type: "RETAIL",
      createdAt: ago(100),
      trialEndsAt: ago(70),
      subscriptionStatus: "EXPIRED",
      subscriptionEndsAt: null,
      ...business,
    });
    db.pricingPlan.findUnique.mockImplementation(
      async ({ where }: { where: { businessType: string } }) => ({
        id: `plan-${where.businessType}`,
        trialDays: where.businessType === "PERSONAL" ? 999 : 30,
      }),
    );
    const res = await updateType(request("POST", "/api/business/update-type", { type }));
    const data = db.business.update.mock.calls[0]?.[0].data;
    const left = data?.trialEndsAt
      ? Math.round((data.trialEndsAt.getTime() - Date.now()) / DAY)
      : undefined;
    return { status: res.status, data, left };
  };

  it("starts the first trial", async () => {
    const { data, left } = await change(
      { type: "PERSONAL", trialEndsAt: null, subscriptionStatus: "TRIAL" },
      "RETAIL",
    );
    expect(left).toBe(30);
    expect(data.subscriptionStatus).toBe("TRIAL");
  });

  it("does not restart a finished trial with another type", async () => {
    const { data, left } = await change({}, "SME");
    expect(left).toBeLessThan(0);
    expect(data).toMatchObject({ type: "SME", planId: "plan-SME", subscriptionStatus: "EXPIRED" });
  });

  it("does not restart or extend a trial by choosing the same type again", async () => {
    const { data } = await change({}, "RETAIL");
    expect(data?.trialEndsAt).toBeUndefined();
    expect(data?.subscriptionStatus).toBeUndefined();
  });

  it("does not carry the long personal trial over to a paid type", async () => {
    const { data } = await change(
      { type: "PERSONAL", trialEndsAt: ago(-899), subscriptionStatus: "TRIAL" },
      "RETAIL",
    );
    expect(data.subscriptionStatus).toBe("EXPIRED");
  });

  it("does not change a running paid subscription", async () => {
    const paid = { subscriptionStatus: "ACTIVE", subscriptionEndsAt: ago(-10) };
    const { status, data } = await change(paid, "SME");
    expect(status).toBe(409);
    expect(data).toBeUndefined();
  });

  it("lets a paid business without a type choose one and stay active", async () => {
    const { status, data } = await change({ type: null, subscriptionStatus: "ACTIVE" }, "SME");
    expect(status).toBe(200);
    expect(data).toMatchObject({ type: "SME", subscriptionStatus: "ACTIVE" });
  });

  it("does not lift a pause set by an administrator", async () => {
    const { data } = await change({ subscriptionStatus: "PAUSED" }, "PERSONAL");
    expect(data.subscriptionStatus).toBe("PAUSED");
  });
});

describe("retail sales", () => {
  const sell = async (body: object) => {
    db.retailProduct.findFirst.mockResolvedValue({ id: "p1", stockQuantity: 10, costPrice: 50 });
    const res = await recordSale(
      request("POST", "/api/retail/sales", { productId: "p1", quantity: 2, price: 100, ...body }),
    );
    return res.status;
  };

  it("accepts a normal sale, with numbers as text too", async () => {
    expect(await sell({})).toBe(200);
    expect(await sell({ quantity: "2", price: "100" })).toBe(200);
  });

  it.each([
    { quantity: -5 },
    { quantity: 0 },
    { quantity: 1.5 },
    { quantity: "abc" },
    { price: -1 },
    { price: "abc" },
  ])("rejects %o", async (body) => {
    expect(await sell(body)).toBe(400);
    expect(db.retailSale.create).not.toHaveBeenCalled();
  });

  it("rejects more than is in stock", async () => {
    expect(await sell({ quantity: 11 })).toBe(400);
  });
});

describe("editing a business as an administrator", () => {
  it("keeps an empty trial date empty", async () => {
    signInAs("admin", "SUPERADMIN");
    db.business.update.mockResolvedValue({ id: "biz-a" });
    const res = await editBusiness(
      request("PATCH", "/api/admin/businesses/biz-a", { trialEndsAt: null }),
      params({ id: "biz-a" }),
    );
    expect(res.status).toBe(200);
    expect(db.business.update.mock.calls[0][0].data.trialEndsAt).toBeNull();
  });
});
