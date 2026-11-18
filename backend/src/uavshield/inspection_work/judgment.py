"""Judgment conditions, working result and completion rules (ticket 20).

The working result is a live projection only: the inspector sees it while
editing, and nothing here writes a formal result. Completion validation
(ticket 22) calls `validate_judgment_completion` against saved data.
"""

from uavshield.inspection_work.models import (
    InspectionCanvasNode,
    InspectionConnection,
    InspectionScenario,
    InspectionWorkData,
    ResultType,
)
from uavshield.projects.validation import ProjectIssue
from uavshield.standards.models import CriterionLogic, TestItem


def compute_working_result(
    criteria: list[str],
    criteria_logic: CriterionLogic,
    condition_values: dict[str, bool],
    not_applicable: bool,
) -> ResultType:
    """Live working result of one work (ticket 20).

    The independent not-applicable choice wins so AND/OR logic can never
    derive it. Otherwise every criterion of the bound test item is combined
    with the stored checkbox state; an unchecked box counts as not met,
    which is exactly the state the inspector sees on screen.
    """
    if not_applicable:
        return "not_applicable"
    values = [condition_values.get(str(index), False) for index in range(len(criteria))]
    if criteria_logic == "AND":
        return "pass" if all(values) else "fail"
    return "pass" if any(values) else "fail"


def validate_condition_values(
    criteria: list[str], condition_values: dict[str, bool]
) -> list[ProjectIssue]:
    """Checkbox keys must address the bound test item's criteria list.

    The standard structure is locked once a project uses it, so an unknown
    key means the saved work no longer matches its standard and the client
    must reload instead of silently dropping the state.
    """
    valid = {str(index) for index in range(len(criteria))}
    if any(key not in valid for key in condition_values):
        return [ProjectIssue("condition_values", "errors.inspectionWork.conditionUnknown")]
    return []


def scenario_path_outcome(scenario: InspectionScenario) -> InspectionCanvasNode | None:
    """Result node reached by the scenario's active path, or None if open.

    The walk mirrors the frontend active-path projection (ticket 07): start
    at the entry node, follow saved single-choice answers, and stop. An
    unanswered decision, a missing branch link or an empty frame leaves the
    path without an outcome; excluded data never changes the walk.
    """
    entry = scenario.nodes[0] if scenario.nodes else None
    if entry is None:
        return None
    outgoing: dict[str, list[InspectionConnection]] = {}
    for connection in scenario.connections:
        outgoing.setdefault(connection.source_node_id, []).append(connection)
    by_id = {node.node_id: node for node in scenario.nodes}

    current = entry
    visited: set[str] = set()
    while current.node_id not in visited:
        visited.add(current.node_id)
        if current.kind == "result":
            return current
        links = outgoing.get(current.node_id, [])
        if current.kind == "operation":
            target = by_id.get(links[0].target_node_id) if links else None
            if target is None:
                return None
            current = target
            continue
        answer = scenario.answers.get(current.node_id)
        if answer is None:
            return None
        chosen = next((link for link in links if link.source_option_id == answer), None)
        target = by_id.get(chosen.target_node_id) if chosen is not None else None
        if target is None:
            return None
        current = target
    return None


def _participating(work: InspectionWorkData) -> list[tuple[int, InspectionScenario]]:
    return [
        (index, scenario) for index, scenario in enumerate(work.scenarios) if not scenario.excluded
    ]


def validate_judgment_completion(item: TestItem, work: InspectionWorkData) -> list[ProjectIssue]:
    """Judgment half of the completion rules (ticket 20, used by ticket 22).

    Not-applicable completion needs at least one currently participating
    scenario, and every one of them must walk its active path to a
    not-applicable result whose description is filled in. A work with a
    single participating scenario must also agree with itself: the reached
    result has to equal the AND/OR working result, or the legal
    not-applicable choice. Multi-scenario works mix freely.
    """
    participating = _participating(work)
    if work.not_applicable:
        if not participating:
            return [ProjectIssue("not_applicable", "errors.inspectionWork.naScenarioRequired")]
        issues: list[ProjectIssue] = []
        for index, scenario in participating:
            field = f"scenarios.{index}"
            reached = scenario_path_outcome(scenario)
            if reached is None or reached.result_type is None:
                issues.append(ProjectIssue(field, "errors.inspectionWork.naScenarioPathIncomplete"))
            elif reached.result_type == "pass":
                issues.append(ProjectIssue(field, "errors.inspectionWork.naScenarioResultPass"))
            elif reached.result_type == "fail":
                issues.append(ProjectIssue(field, "errors.inspectionWork.naScenarioResultFail"))
            elif not reached.text.strip():
                issues.append(ProjectIssue(field, "errors.inspectionWork.naScenarioResultBlank"))
        return issues

    if len(participating) != 1:
        return []
    index, scenario = participating[0]
    reached = scenario_path_outcome(scenario)
    if reached is None or reached.result_type is None:
        # An open path is a flow problem, not a judgment mismatch.
        return []
    working = compute_working_result(
        item.criteria, item.criteria_logic, work.condition_values, work.not_applicable
    )
    if reached.result_type != working:
        return [ProjectIssue(f"scenarios.{index}", "errors.inspectionWork.singleScenarioMismatch")]
    return []
