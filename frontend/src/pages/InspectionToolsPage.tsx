import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Modal, Popconfirm, Space, Spin, Table, Tag } from "antd";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiRequestError } from "../api/client";
import { translateApiError } from "../api/messages";
import {
  createInspectionTool,
  deleteInspectionTool,
  fetchInspectionTools,
  setInspectionToolActive,
  updateInspectionTool,
  type InspectionTool,
} from "../api/tools";
import { WorkspaceShell } from "../components/WorkspaceShell";

type ErrorBundle = { message: string; issues: string[]; fieldPath: string | null };

function describeError(t: TFunction, error: unknown): ErrorBundle {
  const message = translateApiError(t, error);
  const issues =
    error instanceof ApiRequestError
      ? error.issues.map((issue) => t(issue.message_key, issue.params ?? {}))
      : [];
  const fieldPath = error instanceof ApiRequestError ? error.fieldPath : null;
  return { message, issues, fieldPath };
}

export function InspectionToolsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const tools = useQuery({
    queryKey: ["inspection-tools"],
    queryFn: fetchInspectionTools,
    retry: false,
  });

  const [name, setName] = useState("");
  const [version, setVersion] = useState("");
  const [createError, setCreateError] = useState<ErrorBundle | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, ErrorBundle>>({});
  const [versionTarget, setVersionTarget] = useState<InspectionTool | null>(null);
  const [nextVersion, setNextVersion] = useState("");
  const [versionError, setVersionError] = useState<ErrorBundle | null>(null);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["inspection-tools"] });
  }

  const toolList = tools.data?.tools ?? [];

  const createTool = useMutation({
    mutationFn: createInspectionTool,
    onSuccess: () => {
      setName("");
      setVersion("");
      setCreateError(null);
      refresh();
    },
    onError: (error) => setCreateError(describeError(t, error)),
  });

  const updateVersion = useMutation({
    mutationFn: (input: { toolId: string; name: string; version: string }) =>
      updateInspectionTool(input.toolId, { name: input.name, version: input.version }),
    onSuccess: () => {
      setVersionTarget(null);
      setVersionError(null);
      refresh();
    },
    onError: (error) => setVersionError(describeError(t, error)),
  });

  const toggleActive = useMutation({
    mutationFn: (input: { toolId: string; active: boolean }) =>
      setInspectionToolActive(input.toolId, input.active),
    onSuccess: refresh,
    onError: (error, input) => {
      setRowErrors((current) => ({
        ...current,
        [input.toolId]: describeError(t, error),
      }));
    },
  });

  const removeTool = useMutation({
    mutationFn: deleteInspectionTool,
    onSuccess: refresh,
    onError: (error, toolId) => {
      setRowErrors((current) => ({ ...current, [toolId]: describeError(t, error) }));
    },
  });

  function clearRowError(toolId: string) {
    setRowErrors((current) => {
      if (!(toolId in current)) {
        return current;
      }
      const next = { ...current };
      delete next[toolId];
      return next;
    });
  }

  function submitCreate() {
    createTool.mutate({ name, version });
  }

  function submitVersion() {
    if (versionTarget === null) {
      return;
    }
    updateVersion.mutate({
      toolId: versionTarget.tool_id,
      name: versionTarget.name,
      version: nextVersion,
    });
  }

  const createFieldError = createError?.fieldPath ?? null;

  return (
    <WorkspaceShell title={t("workspaces.inspectionTools")}>
      <p className="inspection-tools-description">{t("inspectionTools.description")}</p>

      <section className="inspection-tools-create" aria-label={t("inspectionTools.create")}>
        <h2>{t("inspectionTools.create")}</h2>
        <div className="editor-field">
          <label className="editor-field-label" htmlFor="inspection-tool-name">
            {t("inspectionTools.name")}
          </label>
          <Input
            id="inspection-tool-name"
            placeholder={t("inspectionTools.namePlaceholder")}
            value={name}
            status={createFieldError === "name" ? "error" : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          {createFieldError === "name" && createError && (
            <p className="editor-field-error" role="alert" data-field-path="name">
              {createError.message}
            </p>
          )}
        </div>
        <div className="editor-field">
          <label className="editor-field-label" htmlFor="inspection-tool-version">
            {t("inspectionTools.version")}
          </label>
          <Input
            id="inspection-tool-version"
            placeholder={t("inspectionTools.versionPlaceholder")}
            value={version}
            status={createFieldError === "version" ? "error" : undefined}
            onChange={(event) => setVersion(event.target.value)}
          />
          {createFieldError === "version" && createError && (
            <p className="editor-field-error" role="alert" data-field-path="version">
              {createError.message}
            </p>
          )}
        </div>
        <Button
          type="primary"
          autoInsertSpace={false}
          loading={createTool.isPending}
          onClick={submitCreate}
        >
          {t("inspectionTools.submitCreate")}
        </Button>
        {createError && createFieldError === null && (
          <p className="editor-field-error" role="alert">
            {createError.message}
          </p>
        )}
        {createError && createError.issues.length > 0 && (
          <ul className="inspection-tools-error-issues">
            {createError.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
      </section>

      {tools.isPending && <Spin aria-label={t("inspectionTools.loading")} />}

      {tools.isError && (
        <Alert
          type="error"
          showIcon
          message={t("inspectionTools.loadFailed")}
          description={translateApiError(t, tools.error)}
        />
      )}

      {tools.data && toolList.length === 0 && (
        <p className="inspection-tools-empty">{t("inspectionTools.empty")}</p>
      )}

      {tools.data && toolList.length > 0 && (
        <Table<InspectionTool>
          rowKey="tool_id"
          size="small"
          pagination={false}
          dataSource={toolList}
          columns={[
            {
              title: t("inspectionTools.columns.name"),
              dataIndex: "name",
              render: (_, tool) => tool.name,
            },
            {
              title: t("inspectionTools.columns.latestVersion"),
              dataIndex: "versions",
              width: 140,
              render: (_, tool) => {
                const versions = tool.versions ?? [];
                return versions[versions.length - 1] ?? "";
              },
            },
            {
              title: t("inspectionTools.columns.status"),
              dataIndex: "active",
              width: 100,
              render: (_, tool) => (
                <Tag color={tool.active ? "green" : "default"}>
                  {tool.active
                    ? t("inspectionTools.status.active")
                    : t("inspectionTools.status.inactive")}
                </Tag>
              ),
            },
            {
              title: t("inspectionTools.columns.versionHistory"),
              dataIndex: "versions",
              render: (_, tool) => (
                <Space size={4} wrap>
                  {(tool.versions ?? []).map((entry, index) => (
                    <Tag key={`${tool.tool_id}-${entry}-${index}`}>{entry}</Tag>
                  ))}
                </Space>
              ),
            },
            {
              title: t("inspectionTools.columns.actions"),
              width: 260,
              render: (_, tool) => {
                const rowError = rowErrors[tool.tool_id];
                return (
                  <div className="inspection-tools-actions">
                    <Space size={4} wrap>
                      <Button
                        autoInsertSpace={false}
                        onClick={() => {
                          clearRowError(tool.tool_id);
                          setVersionTarget(tool);
                          setNextVersion("");
                          setVersionError(null);
                        }}
                      >
                        {t("inspectionTools.updateVersion")}
                      </Button>
                      <Button
                        autoInsertSpace={false}
                        loading={
                          toggleActive.isPending && toggleActive.variables?.toolId === tool.tool_id
                        }
                        onClick={() => {
                          clearRowError(tool.tool_id);
                          toggleActive.mutate({
                            toolId: tool.tool_id,
                            active: !tool.active,
                          });
                        }}
                      >
                        {tool.active
                          ? t("inspectionTools.deactivate")
                          : t("inspectionTools.activate")}
                      </Button>
                      <Popconfirm
                        title={t("inspectionTools.deleteConfirm")}
                        okText={t("inspectionTools.deleteConfirmOk")}
                        cancelText={t("inspectionTools.cancel")}
                        onConfirm={() => {
                          clearRowError(tool.tool_id);
                          removeTool.mutate(tool.tool_id);
                        }}
                      >
                        <Button danger autoInsertSpace={false}>
                          {t("inspectionTools.delete")}
                        </Button>
                      </Popconfirm>
                    </Space>
                    {rowError && (
                      <p className="editor-field-error" role="alert">
                        {rowError.message}
                      </p>
                    )}
                    {rowError && rowError.issues.length > 0 && (
                      <ul className="inspection-tools-error-issues">
                        {rowError.issues.map((issue) => (
                          <li key={issue}>{issue}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              },
            },
          ]}
        />
      )}

      <Modal
        open={versionTarget !== null}
        title={t("inspectionTools.updateVersionTitle", {
          name: versionTarget?.name ?? "",
        })}
        confirmLoading={updateVersion.isPending}
        okText={t("inspectionTools.submitUpdate")}
        cancelText={t("inspectionTools.cancel")}
        onOk={submitVersion}
        onCancel={() => {
          setVersionTarget(null);
          setVersionError(null);
        }}
      >
        <div className="editor-field">
          <label className="editor-field-label" htmlFor="inspection-tool-next-version">
            {t("inspectionTools.version")}
          </label>
          <Input
            id="inspection-tool-next-version"
            placeholder={t("inspectionTools.versionPlaceholder")}
            value={nextVersion}
            status={versionError ? "error" : undefined}
            onChange={(event) => setNextVersion(event.target.value)}
          />
          {versionError && (
            <p className="editor-field-error" role="alert">
              {versionError.message}
            </p>
          )}
          {versionError && versionError.issues.length > 0 && (
            <ul className="inspection-tools-error-issues">
              {versionError.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
    </WorkspaceShell>
  );
}
