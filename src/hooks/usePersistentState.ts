import { Dispatch, SetStateAction, useEffect, useState } from "react";

const PREFIX = "tarkov-overlay:";

export type Validator<T> = (value: unknown) => value is T;

export const isBoolean: Validator<boolean> = (v): v is boolean =>
  typeof v === "boolean";

export const isString: Validator<string> = (v): v is string =>
  typeof v === "string";

export function isNumberIn(min: number, max: number): Validator<number> {
  return (v): v is number =>
    typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

export function isOneOf<T extends string>(...values: T[]): Validator<T> {
  return (v): v is T => typeof v === "string" && (values as string[]).includes(v);
}

/** Lê um valor salvo; qualquer coisa inválida (ou storage indisponível) devolve o padrão. */
export function readStored<T>(key: string, fallback: T, isValid: Validator<T>): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return isValid(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

/** useState que sobrevive a reinícios do app (localStorage da webview). */
export function usePersistentState<T>(
  key: string,
  fallback: T,
  isValid: Validator<T>
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => readStored(key, fallback, isValid));

  useEffect(() => {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      // Sem storage (modo privado, cota cheia): segue só em memória.
    }
  }, [key, value]);

  return [value, setValue];
}
