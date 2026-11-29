import { afterAll, beforeAll, vi } from "vitest";

// The household's clock for a test file: the day the server thinks it is. Tasks and events cannot be made for a day that
// has passed, and the tests use fixed dates in autumn 2026, so the day is set before them. Without fake timers this
// changes Date only, so timers still run.
export const pinToday = (date = new Date(2026, 9, 1, 12, 0)) => {
  beforeAll(() => {
    vi.setSystemTime(date);
  });
  afterAll(() => {
    vi.useRealTimers();
  });
};
