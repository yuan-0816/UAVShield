"""Inspection period: project default and per-work overrides (ticket 19)."""

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work import (
    create_project,
    make_client,
    read_stored_work,
    seed_active_standard,
    seed_catalog,
)
from uavshield.main import create_app

OMITTED = "__omitted__"


def make_project(tmp_path: Path) -> tuple[TestClient, Path, Path]:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    return client, Path(created["path"]), tmp_path / "shared-data"


def open_project(client: TestClient, target: Path) -> Any:
    return client.post("/api/projects/open", json={"path": str(target)})


def save_period(client: TestClient, target: Path, inspection_period: Any = OMITTED) -> Any:
    payload: dict[str, Any] = {
        "path": str(target),
        "name": "測試專案",
        "chapter_ids": ["6", "8.1"],
        "values": {},
    }
    if inspection_period != OMITTED:
        payload["inspection_period"] = inspection_period
    return client.put("/api/projects/save", json=payload)


def read_work(
    client: TestClient, target: Path, test_item_id: str = "6.1.1", work_target: str = "UAV"
) -> Any:
    return client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": test_item_id, "target": work_target},
    )


def put_work(
    client: TestClient,
    target: Path,
    expected_revision: int,
    note: str = "",
    period: Any = OMITTED,
    test_item_id: str = "6.1.1",
    work_target: str = "UAV",
) -> Any:
    payload: dict[str, Any] = {
        "path": str(target),
        "test_item_id": test_item_id,
        "target": work_target,
        "expected_revision": expected_revision,
        "note": note,
    }
    if period != OMITTED:
        payload["period"] = period
    return client.put("/api/inspection-work/work", json=payload)


def stored_work(target: Path, test_item_id: str = "6.1.1", work_target: str = "UAV") -> Any:
    return read_stored_work(target)["test_items"][test_item_id]["works"][work_target]


def mark_completed(target: Path, test_item_id: str = "6.1.1", work_target: str = "UAV") -> None:
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    works = document["inspection_work"]["test_items"][test_item_id]["works"]
    works[work_target]["status"] = "completed"
    (target / "project.json").write_text(
        json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def test_default_period_starts_absent_and_saves_as_whole_taipei_hour(tmp_path: Path) -> None:
    client, target, data_dir = make_project(tmp_path)

    # 建立專案不產生檢測期間: 建立時間不是檢測期間。
    assert open_project(client, target).json()["inspection_period"] is None
    assert (
        json.loads((target / "project.json").read_text(encoding="utf-8")).get("inspection_period")
        is None
    )

    saved = save_period(
        client,
        target,
        {"start": "2026-03-05T14:37:52+08:00", "end": "2026-03-05T16:05:09+08:00"},
    )
    assert saved.status_code == 200, saved.text
    expected = {
        "start": "2026-03-05T14:00:00+08:00",
        "end": "2026-03-05T16:00:00+08:00",
    }
    assert saved.json()["inspection_period"] == expected
    assert (
        json.loads((target / "project.json").read_text(encoding="utf-8"))["inspection_period"]
        == expected
    )

    reopened = TestClient(create_app(data_dir=data_dir))
    assert open_project(reopened, target).json()["inspection_period"] == expected


def test_default_period_requires_both_ends_and_end_not_before_start(tmp_path: Path) -> None:
    client, target, _ = make_project(tmp_path)

    start_only = save_period(client, target, {"start": "2026-03-05T14:00:00+08:00", "end": None})
    assert start_only.status_code == 422, start_only.text
    payload = start_only.json()
    assert payload["code"] == "project_invalid"
    assert payload["field_path"] == "inspection_period"
    assert payload["issues"][0]["message_key"] == "errors.inspectionPeriod.incomplete"

    end_only = save_period(client, target, {"start": None, "end": "2026-03-05T14:00:00+08:00"})
    assert end_only.status_code == 422, end_only.text
    assert end_only.json()["issues"][0]["message_key"] == "errors.inspectionPeriod.incomplete"

    inverted = save_period(
        client,
        target,
        {"start": "2026-03-05T16:00:00+08:00", "end": "2026-03-05T14:00:00+08:00"},
    )
    assert inverted.status_code == 422, inverted.text
    assert inverted.json()["issues"][0]["message_key"] == "errors.inspectionPeriod.endBeforeStart"

    # 只有日期沒有小時不算期間。
    date_only = save_period(client, target, {"start": "2026-03-05", "end": "2026-03-06"})
    assert date_only.status_code == 422, date_only.text
    assert date_only.json()["issues"][0]["message_key"] == "errors.inspectionPeriod.invalid"

    # 拒絕後既不保存也不代填。
    assert open_project(client, target).json()["inspection_period"] is None
    assert (
        json.loads((target / "project.json").read_text(encoding="utf-8")).get("inspection_period")
        is None
    )


def test_default_period_allows_same_hour_cross_day_and_clearing(tmp_path: Path) -> None:
    client, target, _ = make_project(tmp_path)

    same_hour = save_period(
        client, target, {"start": "2026-03-05T14:00:00+08:00", "end": "2026-03-05T14:00:00+08:00"}
    )
    assert same_hour.status_code == 200, same_hour.text

    cross_day = save_period(
        client,
        target,
        {"start": "2026-03-05T23:00:00+08:00", "end": "2026-03-06T02:00:00+08:00"},
    )
    assert cross_day.status_code == 200, cross_day.text
    assert cross_day.json()["inspection_period"] == {
        "start": "2026-03-05T23:00:00+08:00",
        "end": "2026-03-06T02:00:00+08:00",
    }

    cleared = save_period(client, target, None)
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["inspection_period"] is None
    assert (
        json.loads((target / "project.json").read_text(encoding="utf-8"))["inspection_period"]
        is None
    )


def test_work_period_inherits_default_until_overridden(tmp_path: Path) -> None:
    client, target, data_dir = make_project(tmp_path)
    default_a = {"start": "2026-03-05T14:00:00+08:00", "end": "2026-03-05T18:00:00+08:00"}
    assert save_period(client, target, default_a).status_code == 200

    inherited = read_work(client, target).json()
    assert inherited["period"] is None
    assert inherited["effective_period"] == default_a

    override_b = {"start": "2026-03-07T09:00:00+08:00", "end": "2026-03-07T11:00:00+08:00"}
    overridden = put_work(client, target, inherited["revision"], note="覆寫期間", period=override_b)
    assert overridden.status_code == 200, overridden.text
    assert overridden.json()["period"] == override_b
    assert overridden.json()["effective_period"] == override_b
    assert stored_work(target)["period"] == override_b

    # 重新開啟專案後時區、整點精度、沿用狀態與覆寫值保持一致。
    reopened = TestClient(create_app(data_dir=data_dir))
    reopened_read = read_work(reopened, target).json()
    assert reopened_read["period"] == override_b
    assert reopened_read["effective_period"] == override_b

    # 專案預設期間變更只影響仍沿用預設的作業: 已有覆寫不受影響。
    default_c = {"start": "2026-03-08T08:00:00+08:00", "end": "2026-03-08T20:00:00+08:00"}
    assert save_period(client, target, default_c).status_code == 200
    reread = read_work(client, target).json()
    assert reread["effective_period"] == override_b
    assert reread["period"] == override_b

    # 恢復使用專案預設期間: 清除覆寫值後重新引用預設。
    restored = put_work(client, target, reread["revision"], note="覆寫期間", period=None)
    assert restored.status_code == 200, restored.text
    assert restored.json()["period"] is None
    assert restored.json()["effective_period"] == default_c


def test_work_period_without_default_stays_missing_and_partial_is_rejected(
    tmp_path: Path,
) -> None:
    client, target, _ = make_project(tmp_path)

    body = read_work(client, target).json()
    assert body["period"] is None
    assert body["effective_period"] is None

    partial = put_work(
        client,
        target,
        body["revision"],
        period={"start": "2026-03-07T09:00:00+08:00", "end": None},
    )
    assert partial.status_code == 422, partial.text
    assert partial.json()["code"] == "inspection_work_invalid"
    assert partial.json()["issues"][0]["message_key"] == "errors.inspectionPeriod.incomplete"

    inverted = put_work(
        client,
        target,
        body["revision"],
        period={
            "start": "2026-03-07T11:00:00+08:00",
            "end": "2026-03-07T09:00:00+08:00",
        },
    )
    assert inverted.status_code == 422, inverted.text
    assert inverted.json()["issues"][0]["message_key"] == "errors.inspectionPeriod.endBeforeStart"

    # 缺值不自動代填: 兩次拒絕後仍沒有任何期間。
    assert stored_work(target).get("period") is None
    assert open_project(client, target).json()["inspection_period"] is None


def test_work_save_without_period_key_keeps_existing_override(tmp_path: Path) -> None:
    client, target, _ = make_project(tmp_path)
    body = read_work(client, target).json()
    override = {"start": "2026-03-07T09:00:00+08:00", "end": "2026-03-07T11:00:00+08:00"}
    overridden = put_work(client, target, body["revision"], period=override)
    assert overridden.status_code == 200, overridden.text

    note_only = put_work(
        client, target, overridden.json()["revision"], note="只改備註", period=OMITTED
    )
    assert note_only.status_code == 200, note_only.text
    assert note_only.json()["period"] == override


def test_completed_work_period_is_locked_until_reopened(tmp_path: Path) -> None:
    client, target, _ = make_project(tmp_path)
    default_a = {"start": "2026-03-05T14:00:00+08:00", "end": "2026-03-05T18:00:00+08:00"}
    assert save_period(client, target, default_a).status_code == 200
    read_work(client, target)
    mark_completed(target)

    override_b = {"start": "2026-03-07T09:00:00+08:00", "end": "2026-03-07T11:00:00+08:00"}
    locked = put_work(client, target, 0, period=override_b)
    assert locked.status_code == 409, locked.text
    assert locked.json()["code"] == "inspection_work_period_locked"
    assert stored_work(target).get("period") is None

    # 預設期間變更不影響已完成作業: 凍結它當時的有效期間。
    default_c = {"start": "2026-03-08T08:00:00+08:00", "end": "2026-03-08T20:00:00+08:00"}
    assert save_period(client, target, default_c).status_code == 200
    frozen = read_work(client, target).json()
    assert frozen["status"] == "completed"
    assert frozen["period"] == default_a
    assert frozen["effective_period"] == default_a
    assert stored_work(target)["period"] == default_a

    # 再次變更預設也不動已完成作業; 備註保存 (不帶 period 鍵) 仍被允許。
    default_d = {"start": "2026-03-09T07:00:00+08:00", "end": "2026-03-09T21:00:00+08:00"}
    assert save_period(client, target, default_d).status_code == 200
    after = read_work(client, target).json()
    assert after["period"] == default_a
    assert after["effective_period"] == default_a

    note_only = put_work(client, target, after["revision"], note="完成後備註", period=OMITTED)
    assert note_only.status_code == 200, note_only.text
    assert note_only.json()["period"] == default_a


def test_default_change_keeps_completed_work_without_period_missing(tmp_path: Path) -> None:
    client, target, _ = make_project(tmp_path)
    read_work(client, target)
    mark_completed(target)

    first = {"start": "2026-03-05T14:00:00+08:00", "end": "2026-03-05T18:00:00+08:00"}
    assert save_period(client, target, first).status_code == 200
    frozen = read_work(client, target).json()
    assert frozen["period"] == {"start": None, "end": None}
    assert frozen["effective_period"] is None

    second = {"start": "2026-03-09T07:00:00+08:00", "end": "2026-03-09T21:00:00+08:00"}
    assert save_period(client, target, second).status_code == 200
    after = read_work(client, target).json()
    assert after["period"] == {"start": None, "end": None}
    assert after["effective_period"] is None
    assert stored_work(target)["period"] == {"start": None, "end": None}


def test_split_mode_works_override_periods_independently(tmp_path: Path) -> None:
    client, target, _ = make_project(tmp_path)
    # 6.1.2 預設為分開檢測: UAV 與 GCS 各自保存自己的覆寫期間。
    uav = read_work(client, target, "6.1.2", "UAV").json()
    gcs = read_work(client, target, "6.1.2", "GCS").json()

    uav_override = {
        "start": "2026-03-07T09:00:00+08:00",
        "end": "2026-03-07T11:00:00+08:00",
    }
    gcs_override = {
        "start": "2026-03-07T13:00:00+08:00",
        "end": "2026-03-07T17:00:00+08:00",
    }
    uav_saved = put_work(
        client,
        target,
        uav["revision"],
        period=uav_override,
        test_item_id="6.1.2",
        work_target="UAV",
    )
    assert uav_saved.status_code == 200, uav_saved.text
    gcs_saved = put_work(
        client,
        target,
        gcs["revision"],
        period=gcs_override,
        test_item_id="6.1.2",
        work_target="GCS",
    )
    assert gcs_saved.status_code == 200, gcs_saved.text
    assert uav_saved.json()["effective_period"] == uav_override
    assert gcs_saved.json()["effective_period"] == gcs_override

    # 共同檢測: 只有一份 UAV+GCS 作業保存一組共同期間。
    switched = client.post(
        "/api/inspection-work/mode",
        json={"path": str(target), "test_item_id": "6.1.2", "mode": "joint"},
    )
    assert switched.status_code == 200, switched.text
    joint = read_work(client, target, "6.1.2", "UAV_GCS").json()
    joint_override = {
        "start": "2026-03-10T09:00:00+08:00",
        "end": "2026-03-10T12:00:00+08:00",
    }
    joint_saved = put_work(
        client,
        target,
        joint["revision"],
        period=joint_override,
        test_item_id="6.1.2",
        work_target="UAV_GCS",
    )
    assert joint_saved.status_code == 200, joint_saved.text
    assert joint_saved.json()["effective_period"] == joint_override

    stored = read_stored_work(target)["test_items"]["6.1.2"]["works"]
    assert stored["UAV"]["period"] == uav_override
    assert stored["GCS"]["period"] == gcs_override
    assert stored["UAV_GCS"]["period"] == joint_override


def test_period_fields_are_in_openapi_schema() -> None:
    schema = create_app().openapi()

    save_request = schema["components"]["schemas"]["ProjectSaveRequest"]
    assert "inspection_period" in save_request["properties"]
    open_response = schema["components"]["schemas"]["ProjectOpenResponse"]
    assert "inspection_period" in open_response["properties"]
    work_request = schema["components"]["schemas"]["InspectionWorkSaveRequest"]
    assert "period" in work_request["properties"]
    work_response = schema["components"]["schemas"]["InspectionWorkResponse"]
    assert "period" in work_response["properties"]
    assert "effective_period" in work_response["properties"]
