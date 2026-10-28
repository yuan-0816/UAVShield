import { useQuery } from "@tanstack/react-query";
import { Tag } from "antd";
import { useTranslation } from "react-i18next";

import { fetchHealth } from "../api/client";

type ServiceState = "checking" | "online" | "offline";

const tagColors: Record<ServiceState, string> = {
  checking: "default",
  online: "success",
  offline: "error",
};

export function ServiceStatus() {
  const { t } = useTranslation();
  const health = useQuery({ queryKey: ["health"], queryFn: fetchHealth, retry: false });

  const state: ServiceState = health.isPending ? "checking" : health.isError ? "offline" : "online";

  return (
    <p className="service-status">
      <span className="service-label">{t("home.service.label")}</span>
      <Tag color={tagColors[state]}>{t(`home.service.${state}`)}</Tag>
    </p>
  );
}
