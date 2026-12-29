import { describe, expect, it } from "vitest";
import { formatAge, positionOpacity } from "./positionAge";

describe("idade da posição", () => {
  it("formata segundos, minutos e horas", () => {
    expect(formatAge(0)).toBe("0 s");
    expect(formatAge(14.6)).toBe("15 s");
    expect(formatAge(59)).toBe("59 s");
    expect(formatAge(60)).toBe("1 min");
    expect(formatAge(299)).toBe("4 min");
    expect(formatAge(7300)).toBe("2 h");
    expect(formatAge(-5)).toBe("0 s");
  });

  it("a seta esmaece de 1 min a 5 min", () => {
    expect(positionOpacity(null)).toBe(1);
    expect(positionOpacity(30)).toBe(1);
    expect(positionOpacity(60)).toBe(1);
    expect(positionOpacity(180)).toBeCloseTo(0.725, 6);
    expect(positionOpacity(300)).toBeCloseTo(0.45, 6);
    expect(positionOpacity(3600)).toBeCloseTo(0.45, 6);
  });
});
