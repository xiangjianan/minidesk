import { describe, expect, it } from "vitest";
import {
  formatNotifyPresetTimeValue,
  getDefaultNotifyDateTimeValue,
  getNotifyDisplay,
  getLocalDateInputValue,
  getNotifyPresets,
  normalizeNotifyPresetTimes,
  parseNotifyPresetTime,
  withDefaultNotifyTime,
} from "../state/deadlines";

describe("notification time helpers", () => {
  it("formats local dates for native date inputs", () => {
    expect(getLocalDateInputValue(new Date(2026, 4, 7, 9))).toBe("2026-05-07");
  });

  it("defaults new notification picker values to today at 09:00", () => {
    const value = getDefaultNotifyDateTimeValue(new Date(2026, 4, 25, 23, 30));

    expect(value).toBe(new Date(2026, 4, 25, 9, 0, 0, 0).getTime());
  });

  it("defaults notify time to the next whole hour today and 09:00 on other days", () => {
    const now = new Date(2026, 4, 25, 8, 30);
    const today = new Date(2026, 4, 25, 0, 0).getTime();
    const otherDay = new Date(2026, 5, 2, 0, 0).getTime();

    expect(withDefaultNotifyTime(today, now)).toBe(new Date(2026, 4, 25, 9, 0, 0, 0).getTime());
    expect(withDefaultNotifyTime(otherDay, now)).toBe(new Date(2026, 5, 2, 9, 0, 0, 0).getTime());
  });

  it("clamps today's default time to 23:00 instead of rolling into tomorrow when it is already late", () => {
    const now = new Date(2026, 4, 25, 23, 30);
    const today = new Date(2026, 4, 25, 0, 0).getTime();

    expect(withDefaultNotifyTime(today, now)).toBe(new Date(2026, 4, 25, 23, 0, 0, 0).getTime());
  });

  it("classifies overdue, due-soon, upcoming, and later notification times", () => {
    const now = new Date(2026, 4, 25, 10).getTime();

    expect(getNotifyDisplay(new Date(2026, 4, 25, 9).getTime(), now)).toEqual({
      label: "今天上午 9:00",
      compactLabel: "今天 09:00",
      urgency: "overdue",
    });
    expect(getNotifyDisplay(new Date(2026, 4, 25, 18).getTime(), now)).toEqual({
      label: "今天下午 6:00",
      compactLabel: "今天 18:00",
      urgency: "due-soon",
    });
    expect(getNotifyDisplay(new Date(2026, 4, 26, 9).getTime(), now)).toEqual({
      label: "明天上午 9:00",
      compactLabel: "明天 09:00",
      urgency: "due-soon",
    });
    expect(getNotifyDisplay(new Date(2026, 4, 27, 18).getTime(), now)).toEqual({
      label: "后天下午 6:00",
      compactLabel: "后天 18:00",
      urgency: "upcoming",
    });
    expect(getNotifyDisplay(new Date(2026, 5, 2, 18).getTime(), now)).toEqual({
      label: "6/2 下午 6:00",
      compactLabel: "6/2 18:00",
      urgency: "later",
    });
  });

  it("keeps next-day deadlines outside 24 hours in the upcoming bucket", () => {
    const now = new Date(2026, 4, 25, 0, 1).getTime();

    expect(getNotifyDisplay(new Date(2026, 4, 26, 23).getTime(), now)).toEqual({
      label: "明天晚上 11:00",
      compactLabel: "明天 23:00",
      urgency: "upcoming",
    });
  });

  it("labels upcoming times up to one week and falls back to dates beyond it", () => {
    const now = new Date(2026, 4, 25, 10).getTime();

    expect(getNotifyDisplay(new Date(2026, 4, 29, 18).getTime(), now)).toEqual({
      label: "4天后 下午 6:00",
      compactLabel: "4天后 18:00",
      urgency: "upcoming",
    });
    expect(getNotifyDisplay(new Date(2026, 5, 1, 18).getTime(), now)).toEqual({
      label: "1周后 下午 6:00",
      compactLabel: "1周后 18:00",
      urgency: "upcoming",
    });
    expect(getNotifyDisplay(new Date(2026, 5, 2, 18).getTime(), now)).toEqual({
      label: "6/2 下午 6:00",
      compactLabel: "6/2 18:00",
      urgency: "later",
    });
  });

  it("labels overdue times up to one week ago and falls back to dates beyond it", () => {
    const now = new Date(2026, 4, 25, 10).getTime();

    expect(getNotifyDisplay(new Date(2026, 4, 22, 18).getTime(), now)).toEqual({
      label: "3天前 下午 6:00",
      compactLabel: "3天前 18:00",
      urgency: "overdue",
    });
    expect(getNotifyDisplay(new Date(2026, 4, 18, 18).getTime(), now)).toEqual({
      label: "1周前 下午 6:00",
      compactLabel: "1周前 18:00",
      urgency: "overdue",
    });
    expect(getNotifyDisplay(new Date(2026, 4, 17, 18).getTime(), now)).toEqual({
      label: "5/17 下午 6:00",
      compactLabel: "5/17 18:00",
      urgency: "overdue",
    });
  });

  it("returns null for missing or invalid notification timestamps", () => {
    expect(getNotifyDisplay(undefined)).toBeNull();
    expect(getNotifyDisplay(Number.NaN)).toBeNull();
    expect(getNotifyDisplay(-1)).toBeNull();
  });

  it("builds quick presets in relative and time-of-day groups defaulting to today", () => {
    const now = new Date(2024, 0, 15, 10, 30, 0, 0);
    const presets = getNotifyPresets(now);

    expect(presets.map((preset) => preset.key)).toEqual([
      "in15m", "in30m", "in1h", "in2h", "in4h", // relative group
      "at9", "at12", "at15", "at18", "at21", // time-of-day group
    ]);
    expect(presets.map((preset) => preset.group)).toEqual([
      "relative", "relative", "relative", "relative", "relative",
      "time", "time", "time", "time", "time",
    ]);

    // Relative durations add to now, seconds cleared.
    expect(presets[0].at).toBe(new Date(2024, 0, 15, 10, 45, 0, 0).getTime()); // +15m → 10:45
    expect(presets[1].at).toBe(new Date(2024, 0, 15, 11, 0, 0, 0).getTime()); // +30m → 11:00
    expect(presets[2].at).toBe(new Date(2024, 0, 15, 11, 30, 0, 0).getTime()); // +1h → 11:30
    expect(presets[3].at).toBe(new Date(2024, 0, 15, 12, 30, 0, 0).getTime()); // +2h → 12:30
    expect(presets[4].at).toBe(new Date(2024, 0, 15, 14, 30, 0, 0).getTime()); // +4h → 14:30

    // Time-of-day slots default to today even if the hour has already passed.
    expect(presets[5].at).toBe(new Date(2024, 0, 15, 9, 0, 0, 0).getTime());
    expect(presets[6].at).toBe(new Date(2024, 0, 15, 12, 0, 0, 0).getTime());
    expect(presets[7].at).toBe(new Date(2024, 0, 15, 15, 0, 0, 0).getTime());
    expect(presets[8].at).toBe(new Date(2024, 0, 15, 18, 0, 0, 0).getTime());
    expect(presets[9].at).toBe(new Date(2024, 0, 15, 21, 0, 0, 0).getTime());
  });

  it("supports explicit today and tomorrow time-of-day presets", () => {
    const now = new Date(2024, 0, 15, 20, 0, 0, 0);
    const presets = getNotifyPresets(now, ["tomorrow:09:00", "12:00", "today:15:30", "tomorrow:18:15", "21:00"]);

    expect(presets[5].at).toBe(new Date(2024, 0, 16, 9, 0, 0, 0).getTime()); // tomorrow 09:00
    expect(presets[6].at).toBe(new Date(2024, 0, 15, 12, 0, 0, 0).getTime()); // today 12:00
    expect(presets[7].at).toBe(new Date(2024, 0, 15, 15, 30, 0, 0).getTime()); // today 15:30
    expect(presets[8].at).toBe(new Date(2024, 0, 16, 18, 15, 0, 0).getTime()); // tomorrow 18:15
    expect(presets[9].at).toBe(new Date(2024, 0, 15, 21, 0, 0, 0).getTime()); // today 21:00
  });

  it("normalizes and formats today/tomorrow preset times with legacy compatibility", () => {
    expect(parseNotifyPresetTime("09:00")).toEqual({ day: "today", hour: 9, minute: 0, time: "09:00" });
    expect(parseNotifyPresetTime("today:09:00")).toEqual({ day: "today", hour: 9, minute: 0, time: "09:00" });
    expect(parseNotifyPresetTime("tomorrow:08:45")).toEqual({ day: "tomorrow", hour: 8, minute: 45, time: "08:45" });
    expect(parseNotifyPresetTime("invalid")).toBeNull();
    expect(formatNotifyPresetTimeValue("today", "09:00")).toBe("09:00");
    expect(formatNotifyPresetTimeValue("tomorrow", "09:00")).toBe("tomorrow:09:00");
    expect(normalizeNotifyPresetTimes(["today:07:30", "tomorrow:09:00", "12:00", "18:00", "21:00"])).toEqual([
      "07:30",
      "tomorrow:09:00",
      "12:00",
      "18:00",
      "21:00",
    ]);
    expect(normalizeNotifyPresetTimes(["invalid"])).toEqual(["09:00", "12:00", "15:00", "18:00", "21:00"]);
  });

  it("uses custom relative durations", () => {
    const now = new Date(2024, 0, 15, 10, 0);
    const presets = getNotifyPresets(now, undefined, [5, 25, 45, 90, 180]);
    expect(presets[0].at).toBe(new Date(2024, 0, 15, 10, 5).getTime());
    expect(presets[3].at).toBe(new Date(2024, 0, 15, 11, 30).getTime());
    expect(getNotifyPresets(now, undefined, [0])[0].at).toBe(new Date(2024, 0, 15, 10, 15).getTime());
  });

  it("uses custom minute-level times and falls back to defaults on invalid input", () => {
    const presets = getNotifyPresets(new Date(2024, 0, 15, 23, 30), ["23:45", "23:30", "tomorrow:00:15", "08:20", "12:00"]);
    expect(presets[5].at).toBe(new Date(2024, 0, 15, 23, 45).getTime());
    expect(presets[6].at).toBe(new Date(2024, 0, 15, 23, 30).getTime());
    expect(presets[7].at).toBe(new Date(2024, 0, 16, 0, 15).getTime());
    expect(getNotifyPresets(new Date(2024, 0, 15, 8), ["invalid"])[5].at).toBe(new Date(2024, 0, 15, 9).getTime());
  });

});
