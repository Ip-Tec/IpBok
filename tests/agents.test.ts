import { beforeEach, describe, expect, it } from "vitest";
import * as agents from "@/app/api/agents/route";
import * as agent from "@/app/api/agents/[agentId]/route";
import { addUser, db, signInAs, state } from "./fakes";
import { params, request } from "./request";

const newMember = {
  name: "New Person",
  email: "new@example.test",
  password: "a-test-password",
  businessId: "biz-a",
};

const create = (extra = {}) =>
  agents.POST(request("POST", "/api/agents", { ...newMember, ...extra }));
const list = (businessId = "biz-a") =>
  agents.GET(request("GET", `/api/agents?businessId=${businessId}`));
const update = (agentId: string, body: unknown) =>
  agent.PUT(request("PUT", `/api/agents/${agentId}`, body), params({ agentId }));
const remove = (agentId: string) =>
  agent.DELETE(request("DELETE", `/api/agents/${agentId}`), params({ agentId }));

beforeEach(() => {
  addUser("owner-a", "OWNER", "biz-a");
  addUser("manager-a", "MANAGER", "biz-a");
  addUser("agent-a", "AGENT", "biz-a");
  addUser("owner-b", "OWNER", "biz-b");
  addUser("agent-b", "AGENT", "biz-b");
});

describe("signed out", () => {
  it("cannot create, list, edit or delete members", async () => {
    expect((await create()).status).toBe(401);
    expect((await list()).status).toBe(401);
    expect((await update("agent-a", { name: "x" })).status).toBe(401);
    expect((await remove("agent-a")).status).toBe(401);
    expect(db.user.create).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.user.delete).not.toHaveBeenCalled();
    expect(db.membership.deleteMany).not.toHaveBeenCalled();
  });
});

describe("another business", () => {
  beforeEach(() => signInAs("owner-b", "OWNER", "biz-b"));

  it("is out of reach for its neighbour's owner", async () => {
    expect((await create()).status).toBe(403);
    expect((await list()).status).toBe(403);
    expect((await update("agent-a", { email: "taken@example.test" })).status).toBe(404);
    expect((await remove("agent-a")).status).toBe(404);
    expect(db.user.create).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.user.delete).not.toHaveBeenCalled();
  });
});

describe("agents", () => {
  it("cannot manage their own team", async () => {
    signInAs("agent-a", "AGENT", "biz-a");
    expect((await create()).status).toBe(403);
    expect((await list()).status).toBe(403);
    expect((await update("manager-a", { name: "x" })).status).toBe(403);
    expect((await remove("manager-a")).status).toBe(403);
  });

  it("are judged by their role in the business, not the role on the account", async () => {
    addUser("mixed", "OWNER", "biz-a", "CASHIER");
    signInAs("mixed", "OWNER", "biz-a");
    expect((await create()).status).toBe(403);
    expect((await remove("agent-a")).status).toBe(403);
  });
});

describe("roles that can be assigned", () => {
  it.each(["SUPERADMIN", "SUPPORT", "OWNER"])("owner cannot create %s", async (role) => {
    signInAs("owner-a", "OWNER", "biz-a");
    expect((await create({ role })).status).toBe(403);
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it("manager cannot create another manager", async () => {
    signInAs("manager-a", "MANAGER", "biz-a");
    expect((await create({ role: "MANAGER" })).status).toBe(403);
  });

  it("rejects a role that does not exist", async () => {
    signInAs("owner-a", "OWNER", "biz-a");
    expect((await create({ role: "KING" })).status).toBe(400);
  });

  it.each(["AGENT", "CASHIER", "MANAGER"])("owner can create %s", async (role) => {
    signInAs("owner-a", "OWNER", "biz-a");
    const res = await create({ role });
    expect(res.status).toBe(201);
    expect(db.membership.create.mock.calls[0][0].data).toMatchObject({
      businessId: "biz-a",
      role,
    });
    expect(JSON.stringify(await res.json())).not.toContain("password");
  });
});

describe("owner managing their own team", () => {
  beforeEach(() => signInAs("owner-a", "OWNER", "biz-a"));

  it("can list agents", async () => {
    expect((await list()).status).toBe(200);
  });

  it("can edit an agent without getting the password hash back", async () => {
    const res = await update("agent-a", { name: "Renamed", email: "renamed@example.test" });
    expect(res.status).toBe(200);
    expect(db.user.update.mock.calls[0][0]).toMatchObject({
      where: { id: "agent-a" },
      data: { name: "Renamed", email: "renamed@example.test" },
    });
    expect(JSON.stringify(await res.json())).not.toContain("stored-hash");
  });

  it("can delete an agent who has no records", async () => {
    expect((await remove("agent-a")).status).toBe(200);
    expect(db.user.delete).toHaveBeenCalledOnce();
  });

  it("only removes access when the agent has financial records", async () => {
    state.users.find((u) => u.id === "agent-a")!._count = { transactions: 3 };
    expect((await remove("agent-a")).status).toBe(200);
    expect(db.membership.delete).toHaveBeenCalledOnce();
    expect(db.user.delete).not.toHaveBeenCalled();
  });

  it("cannot delete themselves", async () => {
    expect((await remove("owner-a")).status).toBe(403);
    expect(db.user.delete).not.toHaveBeenCalled();
  });

  it("cannot take over an account by adding it to their business first", async () => {
    // Owners can attach any existing account by email (/api/retail/staff).
    state.memberships.push({ userId: "owner-b", businessId: "biz-a", role: "CASHIER" });
    addUser("admin", "SUPERADMIN", "biz-a", "CASHIER");

    for (const id of ["owner-b", "admin"]) {
      expect((await update(id, { email: "attacker@example.test" })).status).toBe(403);
      expect((await remove(id)).status).toBe(200);
    }
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.user.delete).not.toHaveBeenCalled();
  });
});
