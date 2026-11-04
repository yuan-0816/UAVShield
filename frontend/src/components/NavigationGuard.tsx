import { Modal } from "antd";
import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker, type Blocker } from "react-router-dom";
import type { TFunction } from "i18next";

import { translateApiError } from "../api/messages";
import { UnsavedChangesContext } from "../useUnsavedChanges";

type BlockedBlocker = Extract<Blocker, { state: "blocked" }>;

export function NavigationGuard() {
  const { t } = useTranslation();
  const state = useContext(UnsavedChangesContext);
  const blocker = useBlocker(state?.anyDirty ?? false);

  if (blocker.state !== "blocked") {
    return null;
  }
  return (
    <GuardDialog
      key={blocker.location.key}
      t={t}
      blocker={blocker}
      discardAll={state?.discardAll}
    />
  );
}

function GuardDialog({
  t,
  blocker,
  discardAll,
}: {
  t: TFunction;
  blocker: BlockedBlocker;
  discardAll?: () => Promise<void>;
}) {
  const [leaving, setLeaving] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);

  async function handleLeave(): Promise<void> {
    setLeaving(true);
    setDiscardError(null);
    try {
      await discardAll?.();
      blocker.proceed();
    } catch (error) {
      setDiscardError(translateApiError(t, error));
      setLeaving(false);
    }
  }

  function handleStay(): void {
    blocker.reset();
  }

  return (
    <Modal
      open
      title={t("unsavedGuard.title")}
      okText={t("unsavedGuard.leave")}
      cancelText={t("unsavedGuard.stay")}
      okButtonProps={{ danger: true }}
      confirmLoading={leaving}
      cancelButtonProps={{ disabled: leaving }}
      closable={!leaving}
      mask={{ closable: !leaving }}
      onOk={() => void handleLeave()}
      onCancel={handleStay}
    >
      <p>{t("unsavedGuard.message")}</p>
      {discardError !== null && <p role="alert">{discardError}</p>}
    </Modal>
  );
}
