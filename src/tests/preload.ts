import { vi } from "vitest";

vi.mock("systeminformation", () => ({
  currentLoad: async () => ({ currentLoad: 12.5 }),
  mem: async () => ({ total: 1000, used: 600, free: 400 }),
}));
