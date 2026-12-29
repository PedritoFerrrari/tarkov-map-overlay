// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { isNumberIn, isOneOf, isString, readStored } from "./usePersistentState";

const KEY = "tarkov-overlay:teste";

describe("readStored", () => {
  beforeEach(() => localStorage.clear());

  it("devolve o padrão quando não há nada salvo", () => {
    expect(readStored("teste", "customs", isString)).toBe("customs");
  });

  it("lê o valor salvo", () => {
    localStorage.setItem(KEY, JSON.stringify("labs"));
    expect(readStored("teste", "customs", isString)).toBe("labs");
  });

  it("ignora JSON inválido e valores fora do esperado", () => {
    localStorage.setItem(KEY, "{quebrado");
    expect(readStored("teste", 1, isNumberIn(0, 2))).toBe(1);

    localStorage.setItem(KEY, JSON.stringify(99));
    expect(readStored("teste", 1, isNumberIn(0, 2))).toBe(1);

    localStorage.setItem(KEY, JSON.stringify("diagonal"));
    expect(readStored("teste", "center", isOneOf("center", "top-left"))).toBe("center");
  });
});
