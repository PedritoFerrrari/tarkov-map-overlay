import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { QuestEvent, QuestHistory } from "../data/quests";

/** Histórico de missões lido dos logs pelo Rust; acompanha as releituras e os eventos ao vivo. */
export function useQuestHistory(): QuestHistory | null {
  const [history, setHistory] = useState<QuestHistory | null>(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = () =>
      invoke<QuestHistory>("get_quest_history")
        .then((h) => {
          if (!cancelled) setHistory(h);
        })
        .catch(() => {});

    const unlistenChanged = listen("quest-history-changed", () => void refresh());
    const unlistenEvent = listen<QuestEvent>("quest-event", ({ payload }) => {
      setHistory((h) => {
        const base = h ?? {
          profileId: null,
          sessionMode: null,
          events: [],
          scannedFolders: 0,
          scanning: false,
        };
        const dup = base.events.some(
          (e) =>
            e.questId === payload.questId && e.status === payload.status && e.time === payload.time
        );
        return dup ? base : { ...base, events: [...base.events, payload] };
      });
    });
    void refresh();

    return () => {
      cancelled = true;
      unlistenChanged.then((u) => u()).catch(() => {});
      unlistenEvent.then((u) => u()).catch(() => {});
    };
  }, []);

  return history;
}
