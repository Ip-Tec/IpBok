import { beforeEach, vi } from "vitest";
import { db, resetFakes, state } from "./fakes";

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("../lib/prisma", () => ({ prisma: db }));
vi.mock("next-auth", () => ({ getServerSession: async () => state.session }));
vi.mock("next-auth/next", () => ({
  getServerSession: async () => state.session,
}));
vi.mock("@/lib/email", () => ({
  sendVerificationEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendCustomEmail: vi.fn(),
  sendStaffInvitationEmail: vi.fn(),
  sendStaffUpgradeEmail: vi.fn(),
}));

beforeEach(() => {
  resetFakes();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
