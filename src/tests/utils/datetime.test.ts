import { afterEach, describe, expect, test, vi } from "vitest";

import { getCurrentTimeStamp } from "../../utils/datetime";

const FIXED_NOW = new Date("2023-07-22T04:26:40.000Z").getTime();

afterEach(() => {
    vi.useRealTimers();
});

describe("getCurrentTimeStamp", () => {
    test("returns the current epoch timestamp", () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(FIXED_NOW);

        const timestamp = getCurrentTimeStamp();
        expect(timestamp).toBe(FIXED_NOW);
    });
});