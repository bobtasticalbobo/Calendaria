import { expect, it } from "vitest";
import { withEndFollowingStart, type FormState } from "../src/ui/EventDialog";

const base = { startDate: "2027-01-20", startTime: "09:00", endDate: "2027-01-20", endTime: "10:00", allDay: false } as FormState;

it("puts the end one hour after a new start time", () => {
  const f = withEndFollowingStart({ ...base, startTime: "18:00" });
  expect([f.endDate, f.endTime]).toEqual(["2027-01-20", "19:00"]);
});

it("rolls the end past midnight", () => {
  const f = withEndFollowingStart({ ...base, startDate: "2027-12-31", startTime: "23:30" });
  expect([f.endDate, f.endTime]).toEqual(["2028-01-01", "00:30"]);
});

it("moves the end day with the start day", () => {
  const f = withEndFollowingStart({ ...base, startDate: "2027-02-03" });
  expect([f.endDate, f.endTime]).toEqual(["2027-02-03", "10:00"]);
});

it("keeps all-day events on the start day", () => {
  const f = withEndFollowingStart({ ...base, allDay: true, startDate: "2027-03-04" });
  expect(f.endDate).toBe("2027-03-04");
});
