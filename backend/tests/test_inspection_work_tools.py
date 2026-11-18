"""Per-work tool selection state and target isolation (ticket 13)."""

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work import create_project, make_client, seed_active_standard, seed_catalog
from uavshield.main import create_app


def setup(tmp_path: Path) -> tuple[TestClient, Path, Path]:
    data_dir = tmp_path / "shared-data"
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    return client, Path(created["path"]), data_dir


def add_project_tool(
    client: TestClient, target: Path, test_item_id: str, name: str = "Wireshark"
) -> dict[str, Any]:
    response = client.post(
        "/api/inspection-tools/project",
        json={
            "path": str(target),
            "test_item_id": test_item_id,
            "name": name,
            "version": "4.4.5",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def read_work(
    client: TestClient, target: Path, test_item_id: str, work_target: str
) -> dict[str, Any]:
    response = client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": test_item_id, "target": work_target},
    )
    assert response.status_code == 200, response.text
    return response.json()


def save_work(
    client: TestClient,
    target: Path,
    test_item_id: str,
    work_target: str,
    expected_revision: int,
    *,
    tools_state: str,
    tool_ids: list[str],
    note: str = "",
) -> Any:
    return client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": test_item_id,
            "target": work_target,
            "expected_revision": expected_revision,
            "note": note,
            "tools_state": tools_state,
            "tool_ids": tool_ids,
        },
    )


def stored_work(target: Path, test_item_id: str, work_target: str) -> dict[str, Any]:
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    return document["inspection_work"]["test_items"][test_item_id]["works"][work_target]


def test_work_tool_selection_state_rules_and_roundtrip(tmp_path: Path) -> None:
    client, target, data_dir = setup(tmp_path)
    tool = add_project_tool(client, target, "6.1.1")
    nmap = add_project_tool(client, target, "6.1.2", name="Nmap")

    initial = read_work(client, target, "6.1.1", "UAV")
    assert initial["tools_state"] == "unconfirmed"
    assert initial["tool_ids"] == []

    # 未確認狀態可保存進行中資料, 但仍保持未確認。
    note_saved = save_work(
        client,
        target,
        "6.1.1",
        "UAV",
        0,
        tools_state="unconfirmed",
        tool_ids=[],
        note="進行中備註",
    )
    assert note_saved.status_code == 200, note_saved.text
    assert note_saved.json()["status"] == "in_progress"
    assert note_saved.json()["tools_state"] == "unconfirmed"

    using = save_work(
        client,
        target,
        "6.1.1",
        "UAV",
        1,
        tools_state="using",
        tool_ids=[tool["tool_id"]],
        note="進行中備註",
    )
    assert using.status_code == 200, using.text
    assert using.json()["tools_state"] == "using"
    assert using.json()["tool_ids"] == [tool["tool_id"]]
    assert using.json()["status"] == "in_progress"

    # 保存的工具選擇可跨重新開啟專案持久化。
    reopened = TestClient(create_app(data_dir=data_dir))
    again = read_work(reopened, target, "6.1.1", "UAV")
    assert again["tools_state"] == "using"
    assert again["tool_ids"] == [tool["tool_id"]]

    # 使用工具至少一項。
    empty_using = save_work(client, target, "6.1.1", "UAV", 2, tools_state="using", tool_ids=[])
    assert empty_using.status_code == 422, empty_using.text
    assert empty_using.json()["field_path"] == "tools_state"
    assert empty_using.json()["issues"][0]["message_key"] == "errors.inspectionWork.toolsRequired"

    # N/A 不能同時選工具。
    na_with_tools = save_work(
        client,
        target,
        "6.1.1",
        "UAV",
        2,
        tools_state="na",
        tool_ids=[tool["tool_id"]],
        note="進行中備註",
    )
    assert na_with_tools.status_code == 422, na_with_tools.text
    assert na_with_tools.json()["field_path"] == "tool_ids"
    assert (
        na_with_tools.json()["issues"][0]["message_key"]
        == "errors.inspectionWork.toolsNotApplicable"
    )

    # 未確認不能保存工具選擇。
    unconfirmed_with_tools = save_work(
        client,
        target,
        "6.1.1",
        "UAV",
        2,
        tools_state="unconfirmed",
        tool_ids=[tool["tool_id"]],
        note="進行中備註",
    )
    assert unconfirmed_with_tools.status_code == 422, unconfirmed_with_tools.text
    assert unconfirmed_with_tools.json()["field_path"] == "tools_state"
    assert (
        unconfirmed_with_tools.json()["issues"][0]["message_key"]
        == "errors.inspectionWork.toolsUnconfirmed"
    )

    # 工具必須存在於本案工具清單。
    unknown = save_work(
        client,
        target,
        "6.1.1",
        "UAV",
        2,
        tools_state="using",
        tool_ids=["missing-tool"],
        note="進行中備註",
    )
    assert unknown.status_code == 422, unknown.text
    assert unknown.json()["field_path"] == "tool_ids"
    assert unknown.json()["issues"][0]["message_key"] == "errors.inspectionWork.toolUnknown"

    # 工具必須已加入目前測項的可選清單。
    unavailable = save_work(
        client,
        target,
        "6.1.1",
        "UAV",
        2,
        tools_state="using",
        tool_ids=[nmap["tool_id"]],
        note="進行中備註",
    )
    assert unavailable.status_code == 422, unavailable.text
    assert (
        unavailable.json()["issues"][0]["message_key"] == "errors.inspectionWork.toolNotAvailable"
    )

    na = save_work(
        client, target, "6.1.1", "UAV", 2, tools_state="na", tool_ids=[], note="進行中備註"
    )
    assert na.status_code == 200, na.text
    assert na.json()["tools_state"] == "na"
    assert na.json()["tool_ids"] == []

    stored = stored_work(target, "6.1.1", "UAV")
    assert stored["tools_state"] == "na"
    assert stored["tool_ids"] == []
    assert stored["status"] == "in_progress"
    assert stored["revision"] == 3


def test_tool_selection_is_isolated_across_targets_and_modes(tmp_path: Path) -> None:
    client, target, _ = setup(tmp_path)
    tool = add_project_tool(client, target, "6.1.2")

    # UAV 與 GCS 各自保存獨立的工具狀態。
    uav = save_work(
        client, target, "6.1.2", "UAV", 0, tools_state="using", tool_ids=[tool["tool_id"]]
    )
    assert uav.status_code == 200, uav.text
    gcs = save_work(client, target, "6.1.2", "GCS", 0, tools_state="na", tool_ids=[])
    assert gcs.status_code == 200, gcs.text

    assert read_work(client, target, "6.1.2", "UAV")["tool_ids"] == [tool["tool_id"]]
    assert read_work(client, target, "6.1.2", "GCS")["tools_state"] == "na"

    # 切到共同方式後, 停用的分開作業不可讀寫但資料保留。
    switched = client.post(
        "/api/inspection-work/mode",
        json={"path": str(target), "test_item_id": "6.1.2", "mode": "joint"},
    )
    assert switched.status_code == 200, switched.text

    inactive_uav = client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "6.1.2", "target": "UAV"},
    )
    assert inactive_uav.status_code == 409, inactive_uav.text
    assert inactive_uav.json()["code"] == "inspection_work_inactive"

    joint = read_work(client, target, "6.1.2", "UAV_GCS")
    assert joint["tools_state"] == "unconfirmed"
    joint_saved = save_work(
        client,
        target,
        "6.1.2",
        "UAV_GCS",
        joint["revision"],
        tools_state="using",
        tool_ids=[tool["tool_id"]],
    )
    assert joint_saved.status_code == 200, joint_saved.text

    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    works = document["inspection_work"]["test_items"]["6.1.2"]["works"]
    assert works["UAV"]["tools_state"] == "using"
    assert works["UAV"]["tool_ids"] == [tool["tool_id"]]
    assert works["GCS"]["tools_state"] == "na"
    assert works["UAV_GCS"]["tools_state"] == "using"

    # 切回分開方式後, 原本的選擇完整恢復。
    restored = client.post(
        "/api/inspection-work/mode",
        json={"path": str(target), "test_item_id": "6.1.2", "mode": "separate"},
    )
    assert restored.status_code == 200, restored.text
    assert read_work(client, target, "6.1.2", "UAV")["tool_ids"] == [tool["tool_id"]]
    assert read_work(client, target, "6.1.2", "GCS")["tools_state"] == "na"

    inactive_joint = client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "6.1.2", "target": "UAV_GCS"},
    )
    assert inactive_joint.status_code == 409, inactive_joint.text
    assert stored_work(target, "6.1.2", "UAV_GCS")["tool_ids"] == [tool["tool_id"]]
