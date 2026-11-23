import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "antd";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  fetchProjectUploadEvents,
  type ProjectUploadEvent,
  type ProjectUploadEventsResponse,
} from "../api/projects";

/** The material area the inspector is currently looking at, if any. */
export type UploadRealtimeView = { testItemId: string; target: string } | null;

type NoticeEntry = {
  key: string;
  testItemId: string;
  testItemName: string;
  target: string;
  count: number;
};

type Notice = { id: number; entries: NoticeEntry[] };

const POLL_INTERVAL_MS = 1500;
const NOTICE_TTL_MS = 8000;

/**
 * Watches external uploads through the main loopback API only.
 *
 * Every event invalidates the material query of its own destination, so the
 * destination area updates in place. When the inspector is not looking at
 * that destination, one transient notice names the test item, target, and
 * received count; notices are replaced instead of stacked and never turn
 * into unread badges.
 */
export function UploadRealtime({
  projectPath,
  view,
}: {
  projectPath: string;
  view: UploadRealtimeView;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const cursorRef = useRef<number | null>(null);
  const viewRef = useRef(view);
  const noticeIdRef = useRef(0);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  function announce(events: ProjectUploadEvent[]): void {
    const current = viewRef.current;
    const groups = new Map<string, NoticeEntry>();
    for (const event of events) {
      void queryClient.invalidateQueries({
        queryKey: ["inspection-materials", projectPath, event.test_item_id, event.target],
      });
      const key = `${event.test_item_id}|${event.target}`;
      const existing = groups.get(key);
      if (existing === undefined) {
        groups.set(key, {
          key,
          testItemId: event.test_item_id,
          testItemName: event.test_item_name,
          target: event.target,
          count: 1,
        });
      } else {
        existing.count += 1;
      }
    }
    const entries = [...groups.values()].filter(
      (entry) =>
        !(
          current !== null &&
          current.testItemId === entry.testItemId &&
          current.target === entry.target
        ),
    );
    if (entries.length === 0) {
      return;
    }
    noticeIdRef.current += 1;
    setNotice({ id: noticeIdRef.current, entries });
  }

  useQuery({
    queryKey: ["upload-events", projectPath],
    queryFn: async () => {
      let response: ProjectUploadEventsResponse;
      try {
        response = await fetchProjectUploadEvents(projectPath, cursorRef.current ?? undefined);
      } catch {
        // The feed is best-effort: one failed poll must not stop later ones.
        return { cursor: cursorRef.current ?? 0, events: [] };
      }
      cursorRef.current = response.cursor;
      if (response.events.length > 0) {
        announce(response.events);
      }
      return response;
    },
    refetchInterval: POLL_INTERVAL_MS,
    retry: false,
  });

  useEffect(() => {
    if (notice === null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), NOTICE_TTL_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  if (notice === null) {
    return null;
  }

  return (
    <div role="status" aria-label={t("uploadRealtime.noticeLabel")}>
      {notice.entries.map((entry) => (
        <p key={entry.key}>
          {t("uploadRealtime.materialsReceived", {
            count: entry.count,
            testItem: `${entry.testItemId} ${entry.testItemName}`,
            target: t(`inspectionWork.targets.${entry.target}`),
          })}
        </p>
      ))}
      <Button
        type="text"
        autoInsertSpace={false}
        aria-label={t("uploadRealtime.dismiss")}
        onClick={() => setNotice(null)}
      >
        {t("uploadRealtime.dismiss")}
      </Button>
    </div>
  );
}
