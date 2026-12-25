import { vi, type Mock } from "vitest";

/**
 * In-memory stand-ins for the session and the database. No test here opens a
 * database connection: every Prisma method is a mock.
 */
type Row = Record<string, unknown>;
type MembershipRow = { userId: string; businessId: string; role: string };

export const state: {
  session: { user: Row } | null;
  memberships: MembershipRow[];
  users: Row[];
} = { session: null, memberships: [], users: [] };

const models = new Map<string, Record<string, Mock>>();

function model(name: string): Record<string, Mock> {
  let methods = models.get(name);
  if (!methods) {
    const store: Record<string, Mock> = {};
    methods = new Proxy(store, {
      get: (target, key: string) => (target[key] ??= vi.fn(async () => null)),
    });
    models.set(name, methods);
  }
  return methods;
}

// Loosely typed on purpose: tests set up only the calls they need.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const db: any = new Proxy(
  {},
  {
    get: (_target, key: string) => {
      if (key === "$transaction") {
        return async (work: unknown) =>
          typeof work === "function"
            ? work(db)
            : Promise.all(work as Promise<unknown>[]);
      }
      // Raw SQL is only used to lock a row, which needs no stand-in here
      if (key === "$queryRaw") return async () => [];
      return model(key);
    },
  },
);

const matches = (row: Row, where: Row) =>
  Object.entries(where).every(([key, value]) => row[key] === value);

type WriteArgs = { data: Row; select?: Row; omit?: Row };

/** Applies Prisma's `select` and `omit` to a returned row. */
const returned = (row: Row, { select, omit }: WriteArgs) =>
  Object.fromEntries(
    Object.entries(row).filter(([key]) =>
      select ? select[key] : !omit?.[key],
    ),
  );

const withUser = (m: MembershipRow | undefined) =>
  m
    ? { ...m, id: `${m.userId}-${m.businessId}`, user: userWithMemberships(m.userId) }
    : null;

function userWithMemberships(id: unknown) {
  const user = state.users.find((u) => u.id === id);
  if (!user) return null;
  return {
    ...user,
    memberships: state.memberships.filter((m) => m.userId === id),
    _count: {
      transactions: 0,
      receivedTransactions: 0,
      cashAdvancesGiven: 0,
      cashAdvancesReceived: 0,
      requestsSent: 0,
      requestsApproved: 0,
      retailSales: 0,
      ...(user._count as Row | undefined),
    },
  };
}

export function resetFakes() {
  models.clear();
  state.session = null;
  state.memberships = [];
  state.users = [];

  db.membership.findUnique.mockImplementation(
    async ({ where }: { where: { userId_businessId: Row } }) =>
      withUser(state.memberships.find((m) => matches(m, where.userId_businessId))),
  );
  db.membership.findFirst.mockImplementation(async ({ where }: { where: Row }) =>
    withUser(state.memberships.find((m) => matches(m, where))),
  );
  db.membership.findMany.mockResolvedValue([]);
  db.user.findUnique.mockImplementation(async ({ where }: { where: Row }) => {
    const user = state.users.find((u) => matches(u, where));
    return user ? userWithMemberships(user.id) : null;
  });
  db.user.create.mockImplementation(async (args: WriteArgs) =>
    returned({ id: "new-user", ...args.data }, args),
  );
  db.user.update.mockImplementation(async (args: WriteArgs & { where: Row }) =>
    returned(
      { ...state.users.find((u) => matches(u, args.where)), ...args.data },
      args,
    ),
  );
}

/** Adds a user, and a membership when a business is given. */
export function addUser(
  id: string,
  role: string,
  businessId?: string,
  membershipRole = role,
) {
  state.users.push({
    id,
    role,
    name: id,
    email: `${id}@example.test`,
    password: "stored-hash",
  });
  if (businessId) {
    state.memberships.push({ userId: id, businessId, role: membershipRole });
  }
}

export function signInAs(id: string, role: string, businessId?: string) {
  state.session = {
    user: { id, role, businessId, name: id, email: `${id}@example.test` },
  };
}
