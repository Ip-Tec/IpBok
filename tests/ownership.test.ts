import { beforeEach, describe, expect, it } from "vitest";
import { GET as reconciliation } from "@/app/api/agents/[agentId]/reconciliation/route";
import { GET as summary } from "@/app/api/agents/[agentId]/summary/route";
import { GET as taskStatus } from "@/app/api/agents/[agentId]/task-status/route";
import { PATCH as adminUpdateUser } from "@/app/api/admin/users/[id]/route";
import { POST as updateType } from "@/app/api/business/update-type/route";
import { GET as accounting } from "@/app/api/dashboard/accounting/route";
import { POST as recordAccounting } from "@/app/api/dashboard/accounting/transaction/route";
import { PATCH as approve } from "@/app/api/requests/[requestId]/approve/route";
import { PATCH as reject } from "@/app/api/requests/[requestId]/reject/route";
import * as product from "@/app/api/retail/products/[id]/route";
import * as products from "@/app/api/retail/products/route";
import * as sales from "@/app/api/retail/sales/route";
import * as staff from "@/app/api/retail/staff/route";
import * as transactions from "@/app/api/transactions/route";
import { addUser, db, signInAs } from "./fakes";
import { params, request } from "./request";

beforeEach(() => {
  addUser("owner-a", "OWNER", "biz-a");
  addUser("manager-a", "MANAGER", "biz-a");
  addUser("cashier-a", "CASHIER", "biz-a");
  addUser("agent-a", "AGENT", "biz-a");
  addUser("owner-b", "OWNER", "biz-b");
  addUser("agent-b", "AGENT", "biz-b");
});

describe("cash and expense requests", () => {
  const act = (handler: typeof approve) =>
    handler(request("PATCH", "/api/requests/r1"), params({ requestId: "r1" }));

  beforeEach(() => {
    db.request.findUnique.mockResolvedValue({
      id: "r1",
      amount: 100,
      type: "CASH_ADVANCE",
      status: "PENDING",
      businessId: "biz-b",
      requesterId: "agent-b",
    });
  });

  it.each([
    ["approve", approve],
    ["reject", reject],
  ])("cannot %s another business's request", async (_name, handler) => {
    signInAs("owner-a", "OWNER", "biz-a");
    expect((await act(handler)).status).toBe(404);
    expect(db.request.update).not.toHaveBeenCalled();
    expect(db.cashAdvance.create).not.toHaveBeenCalled();
  });

  it.each([
    ["approve", approve],
    ["reject", reject],
  ])("can %s their own business's request", async (_name, handler) => {
    signInAs("owner-b", "OWNER", "biz-b");
    expect((await act(handler)).status).toBe(200);
    expect(db.request.update).toHaveBeenCalledOnce();
  });
});

describe.each([
  ["summary", summary],
  ["reconciliation", reconciliation],
  ["task-status", taskStatus],
])("agent %s", (name, handler) => {
  const view = (agentId: string) =>
    handler(request("GET", `/api/agents/${agentId}/${name}`), params({ agentId }));

  beforeEach(() => {
    db.transaction.findMany.mockResolvedValue([]);
    db.transaction.count.mockResolvedValue(0);
    db.financialAccount.findMany.mockResolvedValue([]);
    // The unfixed routes look the agent up here for owners only.
    db.user.findFirst.mockResolvedValue({ id: "agent-a" });
  });

  it("is hidden from other businesses, whatever the role", async () => {
    for (const [id, role] of [
      ["owner-a", "OWNER"],
      ["manager-a", "MANAGER"],
      ["cashier-a", "CASHIER"],
    ]) {
      signInAs(id, role, "biz-a");
      expect((await view("agent-b")).status).toBe(403);
    }
  });

  it("is hidden from colleagues who do not manage agents", async () => {
    signInAs("cashier-a", "CASHIER", "biz-a");
    expect((await view("agent-a")).status).toBe(403);
  });

  it("is visible to the agent and to their owner", async () => {
    signInAs("agent-a", "AGENT", "biz-a");
    expect((await view("agent-a")).status).toBe(200);
    signInAs("owner-a", "OWNER", "biz-a");
    expect((await view("agent-a")).status).toBe(200);
  });
});

describe("transactions", () => {
  const body = {
    type: "Deposit",
    amount: 10,
    paymentMethod: "CASH",
    userId: "agent-b",
    date: "2026-01-01",
  };
  const create = (businessId: string) =>
    transactions.POST(request("POST", "/api/transactions", { ...body, businessId }));

  beforeEach(() => {
    db.user.findFirst.mockResolvedValue({ id: "agent-b" });
    db.transactionType.findFirst.mockResolvedValue({ id: "type", name: "Deposit" });
    db.transaction.create.mockResolvedValue({ id: "tx" });
  });

  it("cannot be created by an owner in another business", async () => {
    signInAs("owner-a", "OWNER", "biz-a");
    expect((await create("biz-b")).status).toBe(403);
    expect(db.transaction.create).not.toHaveBeenCalled();
  });

  it("can be created by an owner in their own business", async () => {
    signInAs("owner-b", "OWNER", "biz-b");
    expect((await create("biz-b")).status).toBe(201);
  });

  it("cannot be edited or deleted by someone who has left the business", async () => {
    db.transaction.findUnique.mockResolvedValue({
      id: "tx",
      businessId: "biz-b",
      recordedById: "agent-a",
    });
    signInAs("agent-a", "AGENT", "biz-a");
    const edit = await transactions.PATCH(
      request("PATCH", "/api/transactions", { id: "tx", amount: 1 }),
    );
    const del = await transactions.DELETE(request("DELETE", "/api/transactions?id=tx"));
    expect([edit.status, del.status]).toEqual([403, 403]);
    expect(db.transaction.update).not.toHaveBeenCalled();
    expect(db.transaction.delete).not.toHaveBeenCalled();
  });
});

describe("accounting", () => {
  const record = () =>
    recordAccounting(
      request("POST", "/api/dashboard/accounting/transaction", {
        amount: 5,
        type: "Income",
        paymentMethod: "CASH",
      }),
    );

  it.each(["AGENT", "CASHIER"])("is closed to %s", async (role) => {
    signInAs("someone", role, "biz-a");
    expect((await accounting(request("GET", "/api/dashboard/accounting"))).status).toBe(403);
    expect((await record()).status).toBe(403);
    expect(db.transaction.create).not.toHaveBeenCalled();
  });

  it("is open to the owner", async () => {
    signInAs("owner-a", "OWNER", "biz-a");
    db.transaction.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
    db.transaction.findMany.mockResolvedValue([]);
    db.transactionType.findUnique.mockResolvedValue({ id: "type" });
    expect((await accounting(request("GET", "/api/dashboard/accounting"))).status).toBe(200);
    expect((await record()).status).toBe(200);
  });
});

describe("business type", () => {
  const change = () =>
    updateType(request("POST", "/api/business/update-type", { type: "POS" }));

  it("can be changed by the owner only", async () => {
    db.business.findUnique.mockResolvedValue({ createdAt: new Date(), subscriptionStatus: "TRIAL" });
    signInAs("agent-a", "AGENT", "biz-a");
    expect((await change()).status).toBe(403);
    expect(db.business.update).not.toHaveBeenCalled();
    signInAs("owner-a", "OWNER", "biz-a");
    expect((await change()).status).toBe(200);
  });
});

describe("retail", () => {
  it("cannot sell another business's product", async () => {
    // Answers as the database would: product p1 belongs to biz-b.
    const find = async ({ where }: { where: { businessId?: string } }) =>
      where.businessId && where.businessId !== "biz-b"
        ? null
        : { id: "p1", businessId: "biz-b", stockQuantity: 5, costPrice: 1 };
    db.retailProduct.findUnique.mockImplementation(find);
    db.retailProduct.findFirst.mockImplementation(find);
    signInAs("cashier-a", "CASHIER", "biz-a");
    const res = await sales.POST(
      request("POST", "/api/retail/sales", { productId: "p1", quantity: 1, price: 2 }),
    );
    expect(res.status).toBe(404);
    expect(db.retailSale.create).not.toHaveBeenCalled();
    expect(db.retailProduct.update).not.toHaveBeenCalled();
  });

  it("does not let cashiers edit or delete products", async () => {
    signInAs("cashier-a", "CASHIER", "biz-a");
    const p = params({ id: "p1" });
    const edit = await product.PATCH(
      request("PATCH", "/api/retail/products/p1", { costPrice: 0 }),
      p,
    );
    const del = await product.DELETE(request("DELETE", "/api/retail/products/p1"), p);
    expect([edit.status, del.status]).toEqual([403, 403]);
  });

  it("does not attach another business's category", async () => {
    signInAs("owner-a", "OWNER", "biz-a");
    db.retailCategory.findFirst.mockResolvedValue(null);
    const body = { name: "Soap", costPrice: 1, stockQuantity: 1, categoryId: "cat-b" };
    const create = await products.POST(request("POST", "/api/retail/products", body));
    const edit = await product.PATCH(
      request("PATCH", "/api/retail/products/p1", body),
      params({ id: "p1" }),
    );
    expect([create.status, edit.status]).toEqual([400, 400]);
    expect(db.retailProduct.create).not.toHaveBeenCalled();
    expect(db.retailProduct.update).not.toHaveBeenCalled();
  });

  it("does not show invitation tokens to cashiers", async () => {
    db.verificationToken.findMany.mockResolvedValue([
      {
        identifier: "INVITE:m@example.test:MANAGER:biz-a",
        token: "manager-invite",
        expires: new Date(Date.now() + 60_000),
      },
    ]);
    signInAs("cashier-a", "CASHIER", "biz-a");
    const res = await staff.GET(request("GET", "/api/retail/staff"));
    expect(res.status).toBe(403);
    signInAs("owner-a", "OWNER", "biz-a");
    expect((await staff.GET(request("GET", "/api/retail/staff"))).status).toBe(200);
  });

  it("does not let an owner smuggle a role into an invitation", async () => {
    signInAs("owner-a", "OWNER", "biz-a");
    db.business.findUnique.mockResolvedValue({ name: "A" });
    const res = await staff.POST(
      request("POST", "/api/retail/staff", {
        email: "x@example.test:SUPERADMIN:biz-a",
        role: "CASHIER",
      }),
    );
    expect(res.status).toBe(400);
    expect(db.verificationToken.create).not.toHaveBeenCalled();
  });
});

describe("admin user update", () => {
  it("does not return the password hash", async () => {
    signInAs("admin", "SUPERADMIN");
    const res = await adminUpdateUser(
      request("PATCH", "/api/admin/users/agent-a", { name: "x" }),
      params({ id: "agent-a" }),
    );
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain("stored-hash");
  });
});
