import crypto from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as callback } from "@/app/api/payment/callback/route";
import { POST as initialize } from "@/app/api/payment/initialize/route";
import { POST as webhook } from "@/app/api/payment/webhook/route";
import { GET as gatewayVerify } from "@/app/api/gateway/ipcosy/route";
import { addUser, db, signInAs } from "./fakes";
import { request } from "./request";

const DAY = 24 * 60 * 60 * 1000;
const PRICE = 5000; // naira a month
const plan = { id: "plan-pos", businessType: "POS", monthlyPrice: PRICE };

type Row = Record<string, unknown>;
let businesses: Record<string, Row>;
let records: Map<string, Row>;
let paystack: Row;
let sent: Row | undefined;

const daysLeft = (id = "biz-a") => {
  const end = businesses[id].subscriptionEndsAt as Date | null;
  return end ? Math.round((end.getTime() - Date.now()) / DAY) : 0;
};

/** What Paystack reports for a finished payment. */
const payment = (extra: Row = {}): Row => ({
  status: "success",
  reference: "ref-1",
  amount: PRICE * 100,
  currency: "NGN",
  paid_at: "2026-12-25T10:00:00.000Z",
  metadata: { businessId: "biz-a", planId: plan.id, months: 1, businessType: "POS" },
  ...extra,
});

const addOrder = (extra: Row = {}, order: Row = {}) =>
  records.set("ref-1", {
    reference: "ref-1",
    amount: PRICE * 100,
    product: "subscription",
    status: "PENDING",
    paystackResponse: { businessId: "biz-a", planId: plan.id, months: 1, ...order },
    ...extra,
  });

const sendWebhook = (data: Row, secret = "test-secret") => {
  const body = { event: "charge.success", data };
  const signature = crypto
    .createHmac("sha512", secret)
    .update(JSON.stringify(body))
    .digest("hex");
  return webhook(
    request("POST", "/api/payment/webhook", body, { "x-paystack-signature": signature }),
  );
};

const openCallback = async (data: Row, reference = "ref-1") => {
  paystack = data;
  const res = await callback(
    request("GET", `/api/payment/callback?reference=${encodeURIComponent(reference)}`),
  );
  const location = res.headers.get("location");
  return location ? new URL(location).searchParams.get("status") : res.status;
};

beforeEach(() => {
  vi.stubEnv("PAYSTACK_SECRET_KEY", "test-secret");
  vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
  vi.stubEnv("IPCOSY_GATEWAY_KEY", "test-gateway-key");
  businesses = {
    "biz-a": { id: "biz-a", subscriptionEndsAt: null },
    "biz-b": { id: "biz-b", subscriptionEndsAt: null },
  };
  records = new Map();
  paystack = payment();
  sent = undefined;

  addUser("owner-a", "OWNER", "biz-a");
  signInAs("owner-a", "OWNER", "biz-a");

  // Every call to Paystack is answered here; nothing leaves the machine
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/transaction/initialize")) {
      sent = JSON.parse(String(init?.body));
      return Response.json({
        status: true,
        data: { authorization_url: "https://pay.example.test/x", reference: sent?.reference },
      });
    }
    return Response.json({ status: true, data: paystack });
  });

  db.pricingPlan.findUnique.mockImplementation(async ({ where }: { where: Row }) =>
    where.id === plan.id ? plan : null,
  );
  db.business.findUnique.mockImplementation(
    async ({ where }: { where: { id: string } }) => businesses[where.id] ?? null,
  );
  db.business.update.mockImplementation(
    async ({ where, data }: { where: { id: string }; data: Row }) =>
      Object.assign(businesses[where.id], data),
  );
  const store = db.gatewayTransaction;
  store.findUnique.mockImplementation(
    async ({ where }: { where: { reference: string } }) => records.get(where.reference) ?? null,
  );
  store.create.mockImplementation(async ({ data }: { data: Row }) => {
    if (records.has(data.reference as string)) throw new Error("Unique constraint failed");
    records.set(data.reference as string, { ...data });
    return data;
  });
  store.update.mockImplementation(
    async ({ where, data }: { where: { reference: string }; data: Row }) =>
      Object.assign(records.get(where.reference)!, data),
  );
});

describe("starting a payment", () => {
  const start = (body: Row) => initialize(request("POST", "/api/payment/initialize", body));

  it("records the order with the amount Paystack is asked for", async () => {
    expect((await start({ planId: plan.id, months: 6 })).status).toBe(200);
    expect(sent?.amount).toBe(PRICE * 6 * 100);
    expect(records.get(sent?.reference as string)).toMatchObject({
      amount: PRICE * 6 * 100,
      product: "subscription",
      status: "PENDING",
      paystackResponse: { businessId: "biz-a", planId: plan.id, months: 6 },
    });
  });

  it.each([0, -1, 0.01, 1.5, 13, "1", null])("rejects months %s", async (months) => {
    expect((await start({ planId: plan.id, months })).status).toBe(400);
    expect(sent).toBeUndefined();
  });
});

describe("a correct payment", () => {
  it("counts once through the webhook and the callback together", async () => {
    addOrder();
    expect((await sendWebhook(payment())).status).toBe(200);
    expect(await openCallback(payment())).toBe("success");
    expect(daysLeft()).toBe(30);
    expect(businesses["biz-a"]).toMatchObject({ subscriptionStatus: "ACTIVE", planId: plan.id });
  });

  it("counts once when the callback is opened again and again", async () => {
    addOrder();
    for (let i = 0; i < 3; i++) expect(await openCallback(payment())).toBe("success");
    expect(daysLeft()).toBe(30);
  });

  it("counts once when Paystack repeats the webhook", async () => {
    addOrder();
    for (let i = 0; i < 3; i++) expect((await sendWebhook(payment())).status).toBe(200);
    expect(daysLeft()).toBe(30);
  });

  it("adds to the time that is left", async () => {
    businesses["biz-a"].subscriptionEndsAt = new Date(Date.now() + 10 * DAY);
    addOrder();
    await openCallback(payment());
    expect(daysLeft()).toBe(40);
  });

  it("honours the price at the time of the order", async () => {
    addOrder({ amount: 400000 });
    expect(await openCallback(payment({ amount: 400000 }))).toBe("success");
    expect(daysLeft()).toBe(30);
  });
});

describe("a wrong payment", () => {
  it.each([
    ["too little", { amount: 100 }],
    ["another currency", { currency: "GHS" }],
    ["no amount", { amount: undefined }],
  ])("does not extend anything for %s", async (_name, extra) => {
    addOrder();
    expect(await openCallback(payment(extra))).not.toBe("success");
    await sendWebhook(payment(extra));
    expect(daysLeft()).toBe(0);
  });

  it("takes the length from the order, not from the payment's metadata", async () => {
    addOrder();
    const metadata = { businessId: "biz-a", planId: plan.id, months: 120 };
    await sendWebhook(payment({ metadata }));
    expect(daysLeft()).toBe(30);
  });

  it("does not extend a failed payment", async () => {
    addOrder();
    expect(await openCallback(payment({ status: "failed" }))).toBe("failed");
    expect(daysLeft()).toBe(0);
  });

  it("cannot be claimed from another business", async () => {
    addOrder({}, { businessId: "biz-b" });
    expect(await openCallback(payment())).toBe(403);
    expect(daysLeft("biz-a") + daysLeft("biz-b")).toBe(0);
  });

  it("rejects a badly signed webhook", async () => {
    addOrder();
    expect((await sendWebhook(payment(), "wrong")).status).toBe(401);
    expect(daysLeft()).toBe(0);
  });
});

describe("a payment without a recorded order", () => {
  it("is not accepted from the browser, since it may already have counted", async () => {
    expect(await openCallback(payment())).not.toBe("success");
    expect(daysLeft()).toBe(0);
  });

  it("counts once from Paystack's webhook at the plan's price", async () => {
    await sendWebhook(payment());
    await sendWebhook(payment());
    expect(await openCallback(payment())).toBe("success");
    expect(daysLeft()).toBe(30);
  });

  it.each([
    ["too little is paid", { amount: 100 }],
    ["the length is invalid", { metadata: { businessId: "biz-a", planId: plan.id, months: -5 } }],
    ["the plan is unknown", { metadata: { businessId: "biz-a", planId: "nope", months: 1 } }],
  ])("is ignored when %s", async (_name, extra) => {
    expect((await sendWebhook(payment(extra))).status).toBe(200);
    expect(daysLeft()).toBe(0);
  });

  it("is ignored when it belongs to the IpCosy gateway", async () => {
    addOrder({ product: "ipcosy" });
    expect((await sendWebhook(payment())).status).toBe(200);
    expect(daysLeft()).toBe(0);
  });
});

describe("IpCosy gateway verification", () => {
  const reference = "IPBOK_IPCOSY_1";
  const verify = async (data: Row) => {
    paystack = data;
    const res = await gatewayVerify(
      request("GET", `/api/gateway/ipcosy?reference=${reference}`, undefined, {
        "x-ipbok-gateway-key": "test-gateway-key",
      }),
    );
    return { status: res.status, body: await res.json() };
  };
  const record = () =>
    records.set(reference, { reference, amount: 200000, product: "ipcosy", status: "PENDING" });

  it("confirms the full amount", async () => {
    record();
    expect((await verify(payment({ reference, amount: 200000 }))).body.paid).toBe(true);
    expect(records.get(reference)?.status).toBe("SUCCESS");
  });

  it.each([{ amount: 100 }, { amount: 200000, currency: "GHS" }])(
    "does not confirm %o",
    async (extra) => {
      record();
      expect((await verify(payment({ reference, ...extra }))).body.paid).toBe(false);
      expect(records.get(reference)?.status).not.toBe("SUCCESS");
    },
  );

  it("does not confirm a payment it never recorded", async () => {
    const { body } = await verify(payment({ reference, amount: 200000 }));
    expect(body.paid).not.toBe(true);
  });
});
