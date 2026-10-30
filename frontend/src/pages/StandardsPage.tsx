import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Spin, Table, Tag } from "antd";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import { translateApiError } from "../api/messages";
import { createStandardDraft, fetchStandards, type StandardVersionSummary } from "../api/standards";
import { WorkspaceShell } from "../components/WorkspaceShell";
import { formatTaipeiDateTime } from "../format";
import { standardStatusColors } from "../standards";

export function StandardsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const catalog = useQuery({ queryKey: ["standards"], queryFn: fetchStandards });
  const createDraft = useMutation({
    mutationFn: createStandardDraft,
    onSuccess: (document) => {
      void queryClient.invalidateQueries({ queryKey: ["standards"] });
      void navigate(`/standards/${document.standard_version_id}`);
    },
  });

  return (
    <WorkspaceShell title={t("workspaces.standards")}>
      <div className="standards-toolbar">
        <Button type="primary" loading={createDraft.isPending} onClick={() => createDraft.mutate()}>
          {t("standards.createDraft")}
        </Button>
      </div>

      {createDraft.isError && (
        <Alert
          type="error"
          showIcon
          message={t("standards.createFailed")}
          description={translateApiError(t, createDraft.error)}
        />
      )}

      {catalog.isPending && <Spin aria-label={t("standards.loading")} />}

      {catalog.isError && (
        <Alert
          type="error"
          showIcon
          message={t("standards.loadFailed")}
          description={translateApiError(t, catalog.error)}
        />
      )}

      {catalog.data && catalog.data.groups.length === 0 && (
        <p className="standards-empty">{t("standards.empty")}</p>
      )}

      {catalog.data?.groups.map((group) => {
        const groupKey = group.standard_id === "" ? "__unidentified__" : group.standard_id;
        const groupName = group.versions[0]?.name || t("standards.unnamed");
        return (
          <section className="standard-group" key={groupKey}>
            <header className="standard-group-header">
              <h2>{groupName}</h2>
              <span className="standard-group-id">
                {group.standard_id || t("standards.unidentifiedGroup")}
              </span>
            </header>
            <Table<StandardVersionSummary>
              rowKey="standard_version_id"
              size="small"
              pagination={false}
              dataSource={group.versions}
              columns={[
                {
                  title: t("standards.columns.name"),
                  dataIndex: "name",
                  render: (_, version) => (
                    <Link to={`/standards/${version.standard_version_id}`}>
                      {version.name || t("standards.unnamed")}
                    </Link>
                  ),
                },
                {
                  title: t("standards.columns.version"),
                  dataIndex: "version",
                  width: 110,
                  render: (_, version) => version.version || t("standards.notSet"),
                },
                {
                  title: t("standards.columns.releaseDate"),
                  dataIndex: "release_date",
                  width: 130,
                  render: (_, version) =>
                    (version.release_date || "") === ""
                      ? t("standards.notSet")
                      : version.release_date,
                },
                {
                  title: t("standards.columns.docModaNo"),
                  dataIndex: "doc_moda_no",
                  render: (_, version) =>
                    (version.doc_moda_no || "") === ""
                      ? t("standards.notSet")
                      : version.doc_moda_no,
                },
                {
                  title: t("standards.columns.docMotcNo"),
                  dataIndex: "doc_motc_no",
                  render: (_, version) =>
                    (version.doc_motc_no || "") === ""
                      ? t("standards.notSet")
                      : version.doc_motc_no,
                },
                {
                  title: t("standards.columns.status"),
                  dataIndex: "status",
                  width: 96,
                  render: (_, version) => (
                    <Tag color={standardStatusColors[version.status]}>
                      {t(`standards.status.${version.status}`)}
                    </Tag>
                  ),
                },
                {
                  title: t("standards.columns.structure"),
                  dataIndex: "structure_locked",
                  width: 110,
                  render: (_, version) => (
                    <Tag color={version.structure_locked ? "green" : "default"}>
                      {version.structure_locked
                        ? t("standards.structure.locked")
                        : t("standards.structure.unlocked")}
                    </Tag>
                  ),
                },
                {
                  title: t("standards.columns.lastCorrected"),
                  dataIndex: "last_corrected_at",
                  width: 170,
                  render: (_, version) =>
                    formatTaipeiDateTime(version.last_corrected_at) ??
                    t("standards.neverCorrected"),
                },
              ]}
            />
          </section>
        );
      })}
    </WorkspaceShell>
  );
}
