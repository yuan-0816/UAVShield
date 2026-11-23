import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Modal, Popconfirm, Select, Space, Spin, Table, Tag } from "antd";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiRequestError } from "../api/client";
import { fetchInspectionWorkspace } from "../api/inspectionWork";
import { translateApiError } from "../api/messages";
import {
  addProjectTool,
  deleteProjectTool,
  fetchProjectTools,
  updateProjectTool,
  type ProjectTool,
} from "../api/projectTools";
import { fetchInspectionTools, type InspectionTool } from "../api/tools";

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

function ErrorDetails({ error, id }: { error: ErrorBundle; id?: string }) {
  return (
    <div id={id}>
      <p className="editor-field-error" role="alert">
        {error.message}
      </p>
      {error.issues.length > 0 && (
        <ul className="inspection-tools-error-issues">
          {error.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ProjectToolsTab({
  projectPath,
  currentTestItemId,
}: {
  projectPath: string;
  currentTestItemId?: string | null;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const projectToolsQuery = useQuery({
    queryKey: ["inspection-tools-project", projectPath],
    queryFn: () => fetchProjectTools(projectPath),
    retry: false,
  });
  const workspaceQuery = useQuery({
    queryKey: ["inspection-workspace", projectPath],
    queryFn: () => fetchInspectionWorkspace(projectPath),
    retry: false,
  });
  const globalToolsQuery = useQuery({
    queryKey: ["inspection-tools"],
    queryFn: fetchInspectionTools,
    retry: false,
    staleTime: 60_000,
  });

  const [pickedTargetId, setPickedTargetId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [version, setVersion] = useState("");
  const [addError, setAddError] = useState<ErrorBundle | null>(null);
  const [createError, setCreateError] = useState<ErrorBundle | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, ErrorBundle>>({});
  const [editTarget, setEditTarget] = useState<ProjectTool | null>(null);
  const [editName, setEditName] = useState("");
  const [editVersion, setEditVersion] = useState("");
  const [editError, setEditError] = useState<ErrorBundle | null>(null);

  const projectTools = projectToolsQuery.data?.tools ?? [];
  const testItems = (workspaceQuery.data?.chapters ?? []).flatMap((chapter) =>
    chapter.test_items.map((item) => ({
      id: item.test_item_id,
      label: `${item.test_item_id} ${item.name}`,
      name: item.name,
    })),
  );
  const firstItemId = testItems[0]?.id ?? null;
  const addTargetId = pickedTargetId ?? currentTestItemId ?? firstItemId;

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: ["inspection-tools-project", projectPath] });
  }

  const addTool = useMutation({
    mutationFn: addProjectTool,
    onSuccess: () => {
      setAddError(null);
      refresh();
    },
    onError: (error) => setAddError(describeError(t, error)),
  });

  const createTool = useMutation({
    mutationFn: (input: { name: string; version: string }) =>
      addProjectTool({
        path: projectPath,
        test_item_id: addTargetId ?? "",
        name: input.name,
        version: input.version,
      }),
    onSuccess: () => {
      setName("");
      setVersion("");
      setCreateError(null);
      refresh();
    },
    onError: (error) => setCreateError(describeError(t, error)),
  });

  const updateTool = useMutation({
    mutationFn: (input: { toolId: string; name: string; version: string }) =>
      updateProjectTool(input.toolId, {
        path: projectPath,
        name: input.name,
        version: input.version,
      }),
    onSuccess: () => {
      setEditTarget(null);
      setEditError(null);
      refresh();
    },
    onError: (error) => setEditError(describeError(t, error)),
  });

  const removeTool = useMutation({
    mutationFn: (toolId: string) => deleteProjectTool(toolId, projectPath),
    onSuccess: refresh,
    onError: (error, toolId) => {
      setRowErrors((current) => ({ ...current, [toolId]: describeError(t, error) }));
    },
  });

  const globalTools = globalToolsQuery.data?.tools ?? [];
  const searchQuery = search.trim().toLowerCase();
  const matches = globalTools.filter(
    (tool) => tool.active && tool.name.toLowerCase().includes(searchQuery),
  );

  function joinedProjectTool(globalTool: InspectionTool): ProjectTool | undefined {
    return projectTools.find(
      (tool) =>
        tool.source_tool_id === globalTool.tool_id ||
        tool.name.trim().toLowerCase() === globalTool.name.trim().toLowerCase(),
    );
  }

  function isAddedToTarget(projectTool: ProjectTool | undefined): boolean {
    return (
      projectTool !== undefined &&
      addTargetId !== null &&
      (projectTool.test_item_ids ?? []).includes(addTargetId)
    );
  }

  function submitCreate(): void {
    if (addTargetId === null) {
      return;
    }
    createTool.mutate({ name, version });
  }

  function submitEdit(): void {
    if (editTarget === null) {
      return;
    }
    updateTool.mutate({
      toolId: editTarget.tool_id,
      name: editName,
      version: editVersion,
    });
  }

  const createFieldError = createError?.fieldPath ?? null;
  const noTarget = addTargetId === null;

  return (
    <section aria-label={t("projectTools.areaLabel")}>
      <h2>{t("projectTools.title")}</h2>
      <p className="inspection-tools-description">{t("projectTools.description")}</p>

      <div className="editor-field">
        <label className="editor-field-label" htmlFor="project-tools-target">
          {t("projectTools.addTarget")}
        </label>
        <Select
          id="project-tools-target"
          style={{ width: 320 }}
          value={addTargetId ?? undefined}
          placeholder={t("projectTools.addTargetPlaceholder")}
          onChange={(value) => setPickedTargetId(value)}
          options={testItems.map((item) => ({ value: item.id, label: item.label }))}
        />
        {noTarget && (
          <p className="editor-field-hint" role="status">
            {t("projectTools.noTarget")}
          </p>
        )}
      </div>

      <section aria-label={t("projectTools.importSection")}>
        <h3>{t("projectTools.importSection")}</h3>
        <Input
          aria-label={t("projectTools.importSearch")}
          placeholder={t("projectTools.importSearchPlaceholder")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {globalToolsQuery.isPending && <Spin aria-label={t("projectTools.loading")} />}
        {globalToolsQuery.isError && (
          <Alert
            type="error"
            showIcon
            message={t("projectTools.globalLoadFailed")}
            description={translateApiError(t, globalToolsQuery.error)}
          />
        )}
        {globalToolsQuery.data && matches.length === 0 && (
          <p className="inspection-tools-empty">{t("projectTools.importEmpty")}</p>
        )}
        <ul className="project-tools-import-list">
          {matches.map((tool) => {
            const latest = (tool.versions ?? [])[Math.max((tool.versions ?? []).length - 1, 0)];
            const added = isAddedToTarget(joinedProjectTool(tool));
            return (
              <li key={tool.tool_id}>
                <span>{`${tool.name}／${latest ?? ""}`}</span>
                <Button
                  autoInsertSpace={false}
                  disabled={added || noTarget}
                  loading={addTool.isPending && addTool.variables?.source_tool_id === tool.tool_id}
                  onClick={() => {
                    setAddError(null);
                    addTool.mutate({
                      path: projectPath,
                      test_item_id: addTargetId ?? "",
                      source_tool_id: tool.tool_id,
                    });
                  }}
                >
                  {added ? t("projectTools.added") : t("projectTools.add")}
                </Button>
              </li>
            );
          })}
        </ul>
        {addError && (
          <div data-field-path="source_tool_id">
            <ErrorDetails error={addError} />
          </div>
        )}
      </section>

      <section aria-label={t("projectTools.createSection")}>
        <h3>{t("projectTools.createSection")}</h3>
        <div className="editor-field">
          <label className="editor-field-label" htmlFor="project-tool-name">
            {t("projectTools.name")}
          </label>
          <Input
            id="project-tool-name"
            placeholder={t("projectTools.namePlaceholder")}
            value={name}
            status={createFieldError === "name" ? "error" : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          {createError && createFieldError === "name" && (
            <p className="editor-field-error" role="alert" data-field-path="name">
              {createError.message}
            </p>
          )}
        </div>
        <div className="editor-field">
          <label className="editor-field-label" htmlFor="project-tool-version">
            {t("projectTools.version")}
          </label>
          <Input
            id="project-tool-version"
            placeholder={t("projectTools.versionPlaceholder")}
            value={version}
            status={createFieldError === "version" ? "error" : undefined}
            onChange={(event) => setVersion(event.target.value)}
          />
          {createError && createFieldError === "version" && (
            <p className="editor-field-error" role="alert" data-field-path="version">
              {createError.message}
            </p>
          )}
        </div>
        <Button
          type="primary"
          autoInsertSpace={false}
          disabled={noTarget}
          loading={createTool.isPending}
          onClick={submitCreate}
        >
          {t("projectTools.create")}
        </Button>
        {createError && createFieldError === null && <ErrorDetails error={createError} />}
        {createError && createFieldError !== null && createError.issues.length > 0 && (
          <ul className="inspection-tools-error-issues">
            {createError.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label={t("projectTools.listTitle")}>
        <h3>{t("projectTools.listTitle")}</h3>
        {projectToolsQuery.isPending && <Spin aria-label={t("projectTools.loading")} />}
        {projectToolsQuery.isError && (
          <Alert
            type="error"
            showIcon
            message={t("projectTools.loadFailed")}
            description={translateApiError(t, projectToolsQuery.error)}
          />
        )}
        {projectToolsQuery.data && projectTools.length === 0 && (
          <p className="inspection-tools-empty">{t("projectTools.listEmpty")}</p>
        )}
        {projectToolsQuery.data && projectTools.length > 0 && (
          <Table<ProjectTool>
            rowKey="tool_id"
            size="small"
            pagination={false}
            dataSource={projectTools}
            columns={[
              {
                title: t("projectTools.columns.name"),
                dataIndex: "name",
                render: (_, tool) => tool.name,
              },
              {
                title: t("projectTools.columns.version"),
                dataIndex: "version",
                width: 120,
                render: (_, tool) => tool.version,
              },
              {
                title: t("projectTools.columns.source"),
                dataIndex: "source_tool_id",
                width: 140,
                render: (_, tool) => (
                  <Tag>
                    {tool.source_tool_id
                      ? t("projectTools.source.global")
                      : t("projectTools.source.local")}
                  </Tag>
                ),
              },
              {
                title: t("projectTools.columns.testItems"),
                dataIndex: "test_item_ids",
                render: (_, tool) => {
                  const ids = tool.test_item_ids ?? [];
                  const names = ids.map(
                    (id) => testItems.find((item) => item.id === id)?.name ?? id,
                  );
                  return names.join("、");
                },
              },
              {
                title: t("projectTools.columns.actions"),
                width: 220,
                render: (_, tool) => {
                  const rowError = rowErrors[tool.tool_id];
                  return (
                    <div className="inspection-tools-actions">
                      <Space size={4} wrap>
                        <Button
                          autoInsertSpace={false}
                          onClick={() => {
                            setRowErrors((current) => {
                              if (!(tool.tool_id in current)) {
                                return current;
                              }
                              const next = { ...current };
                              delete next[tool.tool_id];
                              return next;
                            });
                            setEditTarget(tool);
                            setEditName(tool.name);
                            setEditVersion(tool.version);
                            setEditError(null);
                          }}
                        >
                          {t("projectTools.edit")}
                        </Button>
                        <Popconfirm
                          title={t("projectTools.deleteConfirm")}
                          okText={t("projectTools.deleteConfirmOk")}
                          cancelText={t("projectTools.cancel")}
                          onConfirm={() => removeTool.mutate(tool.tool_id)}
                        >
                          <Button danger autoInsertSpace={false}>
                            {t("projectTools.delete")}
                          </Button>
                        </Popconfirm>
                      </Space>
                      {rowError && <ErrorDetails error={rowError} />}
                    </div>
                  );
                },
              },
            ]}
          />
        )}
      </section>

      <Modal
        open={editTarget !== null}
        title={t("projectTools.editTitle", { name: editTarget?.name ?? "" })}
        confirmLoading={updateTool.isPending}
        okText={t("projectTools.submitEdit")}
        cancelText={t("projectTools.cancel")}
        onOk={submitEdit}
        onCancel={() => {
          setEditTarget(null);
          setEditError(null);
        }}
      >
        <div className="editor-field">
          <label className="editor-field-label" htmlFor="project-tool-edit-name">
            {t("projectTools.name")}
          </label>
          <Input
            id="project-tool-edit-name"
            value={editName}
            status={editError?.fieldPath === "name" ? "error" : undefined}
            onChange={(event) => setEditName(event.target.value)}
          />
        </div>
        <div className="editor-field">
          <label className="editor-field-label" htmlFor="project-tool-edit-version">
            {t("projectTools.version")}
          </label>
          <Input
            id="project-tool-edit-version"
            value={editVersion}
            status={editError?.fieldPath === "version" ? "error" : undefined}
            onChange={(event) => setEditVersion(event.target.value)}
          />
        </div>
        {editError && <ErrorDetails error={editError} />}
      </Modal>
    </section>
  );
}
