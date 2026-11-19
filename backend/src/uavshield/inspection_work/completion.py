"""Completion validation of one inspection work (ticket 22).

The completion command re-validates the saved work on its own and never
trusts the client's problem list: every gap below is recomputed from
stored data, and one failure reports the whole set so the inspector can
fix everything in one pass.

Structural flow problems come from `flow_validation` unchanged. Node
content problems (operation text, decision question and options) are
restricted to the active path, because only the current active path and
the participating scenarios take part in the completion check; branches
no saved answer chose stay editable without blocking completion.

The figure and judgment halves are delegated to their own modules and
converted here, so one rule always lives in one place.
"""

from uavshield.inspection_work.field_tokens import field_ids_in
from uavshield.inspection_work.flow_validation import collect_flow_problems
from uavshield.inspection_work.judgment import validate_judgment_completion
from uavshield.inspection_work.models import (
    CompletionProblem,
    CompletionProblemElementKind,
    CompletionProblemType,
    FlowProblem,
    InspectionCanvasNode,
    InspectionConnection,
    InspectionFieldDefinition,
    InspectionPeriod,
    InspectionScenario,
    InspectionWorkData,
)
from uavshield.projects.validation import ProjectIssue, normalize_single_line, validate_period
from uavshield.standards.models import TestItem

# Flow problems whose subject is a single node: they only count when that
# node sits on the active path. Scenario and connection problems describe
# the whole decision tree and always count.
ACTIVE_PATH_FLOW_TYPES: frozenset[str] = frozenset(
    {
        "operation_blank",
        "decision_question_blank",
        "decision_option_count",
        "decision_option_blank",
        "decision_option_duplicate",
    }
)

JUDGMENT_PROBLEM_TYPES: dict[str, CompletionProblemType] = {
    "errors.inspectionWork.naScenarioRequired": "judgment_na_scenario_required",
    "errors.inspectionWork.naScenarioPathIncomplete": "judgment_na_path_incomplete",
    "errors.inspectionWork.naScenarioResultPass": "judgment_na_result_pass",
    "errors.inspectionWork.naScenarioResultFail": "judgment_na_result_fail",
    "errors.inspectionWork.naScenarioResultBlank": "judgment_na_result_blank",
    "errors.inspectionWork.singleScenarioMismatch": "judgment_single_mismatch",
}


def active_path_walk(scenario: InspectionScenario) -> tuple[list[str], InspectionCanvasNode | None]:
    """Visited node ids in order plus the legal result the walk reached.

    The walk mirrors the frontend active-path projection (ticket 07): it
    starts at the entry, follows saved single-choice answers, and stops at
    the first unanswered decision, broken chain, cycle or result. The
    returned node is the reached result with its type filled in; otherwise
    it is `None` and the visited list still ends at the stopping node so
    the problem can be located there.
    """
    if not scenario.nodes:
        return [], None
    by_id = {node.node_id: node for node in scenario.nodes}
    outgoing: dict[str, list[InspectionConnection]] = {}
    for connection in scenario.connections:
        outgoing.setdefault(connection.source_node_id, []).append(connection)

    visited: list[str] = []
    seen: set[str] = set()
    current_id = scenario.nodes[0].node_id
    node: InspectionCanvasNode | None = None
    while current_id not in seen:
        seen.add(current_id)
        visited.append(current_id)
        node = by_id.get(current_id)
        if node is None or node.kind == "result":
            break
        links = outgoing.get(current_id, [])
        if node.kind == "operation":
            if not links:
                break
            current_id = links[0].target_node_id
            continue
        answer = scenario.answers.get(node.node_id)
        if answer is None:
            break
        chosen = next((link for link in links if link.source_option_id == answer), None)
        if chosen is None:
            break
        current_id = chosen.target_node_id
    if node is not None and node.kind == "result" and node.result_type is not None:
        return visited, node
    return visited, None


def _problem(
    problem_type: CompletionProblemType,
    message_key: str,
    *,
    params: dict[str, str] | None = None,
    scenario_id: str | None = None,
    element_kind: CompletionProblemElementKind,
    element_ids: list[str],
) -> CompletionProblem:
    return CompletionProblem(
        problem_type=problem_type,
        message_key=message_key,
        params=params or {},
        scenario_id=scenario_id,
        element_kind=element_kind,
        element_ids=element_ids,
    )


def _work_problem(
    work: InspectionWorkData,
    problem_type: CompletionProblemType,
    message_key: str,
) -> CompletionProblem:
    """One gap that belongs to the work section instead of a canvas element."""
    return _problem(
        problem_type,
        message_key,
        element_kind="work",
        element_ids=[work.work_id],
    )


def _flow_problem(problem: FlowProblem) -> CompletionProblem:
    return CompletionProblem(
        problem_type=problem.problem_type,
        message_key=problem.message_key,
        params=dict(problem.params),
        scenario_id=problem.scenario_id,
        element_kind=problem.element_kind,
        element_ids=list(problem.element_ids),
    )


def _scenario_display_name(scenario: InspectionScenario) -> str:
    name = normalize_single_line(scenario.name)
    return name if name else scenario.scenario_id


def _missing_field_values(
    text: str,
    work: InspectionWorkData,
    scenario: InspectionScenario | None,
    common_fields: dict[str, InspectionFieldDefinition],
) -> list[tuple[str, str]]:
    """Every referenced field whose stored value is blank, as (id, name)."""
    missing: list[tuple[str, str]] = []
    for field_id in field_ids_in(text):
        if field_id in common_fields:
            definition: InspectionFieldDefinition | None = common_fields[field_id]
            value = work.common_field_values.get(field_id, "")
        elif scenario is not None and field_id in scenario.fields:
            definition = scenario.fields[field_id]
            value = scenario.field_values.get(field_id, "")
        else:
            definition = None
            value = ""
        if value.strip():
            continue
        name = normalize_single_line(definition.name) if definition is not None else ""
        missing.append((field_id, name if name else field_id))
    return missing


def _figure_problem(work: InspectionWorkData, issue: ProjectIssue) -> CompletionProblem:
    """Convert one figure completion issue into a locatable problem.

    `figure_completion_issues` reports stable field paths such as
    `common_steps.0.figure_groups.1.caption` or `scenarios.1.nodes.2.text`;
    they are resolved back to the stored node and group ids here so the
    client can locate the element without parsing paths itself.
    """
    parts = issue.field_path.split(".")
    scenario: InspectionScenario | None = None
    node: InspectionCanvasNode | None = None
    group_id: str | None = None
    if parts[0] == "common_steps" and len(parts) >= 2:
        try:
            index = int(parts[1])
        except ValueError:
            index = -1
        if 0 <= index < len(work.common_steps):
            node = work.common_steps[index]
    elif parts[0] == "scenarios" and len(parts) >= 4 and parts[2] == "nodes":
        try:
            scenario_index, node_index = int(parts[1]), int(parts[3])
        except ValueError:
            scenario_index, node_index = -1, -1
        if 0 <= scenario_index < len(work.scenarios):
            candidate = work.scenarios[scenario_index]
            if 0 <= node_index < len(candidate.nodes):
                scenario = candidate
                node = candidate.nodes[node_index]
    if node is not None and len(parts) >= 5 and parts[-3] == "figure_groups":
        try:
            group_index = int(parts[-2])
        except ValueError:
            group_index = -1
        if 0 <= group_index < len(node.figure_groups):
            group_id = node.figure_groups[group_index].group_id

    scenario_id = scenario.scenario_id if scenario is not None else None
    is_caption = issue.message_key == "errors.inspectionWork.figureCaptionRequired"
    problem_type: CompletionProblemType = (
        "figure_caption_required" if is_caption else "figure_reference_unresolved"
    )
    if is_caption and group_id:
        return _problem(
            problem_type,
            issue.message_key,
            scenario_id=scenario_id,
            element_kind="figure_group",
            element_ids=[group_id],
        )
    if node is not None:
        return _problem(
            problem_type,
            issue.message_key,
            scenario_id=scenario_id,
            element_kind="node",
            element_ids=[node.node_id],
        )
    return _work_problem(work, problem_type, issue.message_key)


def _judgment_problem(work: InspectionWorkData, issue: ProjectIssue) -> CompletionProblem:
    """Convert one judgment completion issue into a locatable problem."""
    problem_type = JUDGMENT_PROBLEM_TYPES.get(issue.message_key, "judgment_single_mismatch")
    params: dict[str, str] = {}
    if issue.field_path.startswith("scenarios."):
        try:
            index = int(issue.field_path.split(".")[1])
        except ValueError:
            index = -1
        if 0 <= index < len(work.scenarios):
            scenario = work.scenarios[index]
            params["name"] = _scenario_display_name(scenario)
            return _problem(
                problem_type,
                issue.message_key,
                params=params,
                scenario_id=scenario.scenario_id,
                element_kind="scenario",
                element_ids=[scenario.scenario_id],
            )
    return _work_problem(work, problem_type, issue.message_key)


def collect_completion_problems(
    item: TestItem,
    work: InspectionWorkData,
    common_fields: dict[str, InspectionFieldDefinition],
    effective: InspectionPeriod | None,
    figure_issues: list[ProjectIssue],
) -> list[CompletionProblem]:
    """Every completion gap of one saved work, in a stable order (ticket 22).

    `effective` is the resolved period (work override or project default)
    and `figure_issues` come from `figure_completion_issues(work)` so the
    figure rules stay in their own module.
    """
    problems: list[CompletionProblem] = []
    participating = [scenario for scenario in work.scenarios if not scenario.excluded]
    walks = {scenario.scenario_id: active_path_walk(scenario) for scenario in participating}
    active_ids = {scenario_id: set(visited) for scenario_id, (visited, _) in walks.items()}

    # 1. Structural flow problems; node content only on the active path.
    flow_problems = collect_flow_problems(work.common_steps, work.scenarios)
    # A scenario without any reachable result already says why the path
    # cannot finish; one problem per root cause is enough.
    without_result = {
        flow.scenario_id
        for flow in flow_problems
        if flow.problem_type == "result_missing" and flow.scenario_id is not None
    }
    for flow in flow_problems:
        if flow.problem_type in ACTIVE_PATH_FLOW_TYPES and flow.scenario_id is not None:
            visited_nodes = active_ids.get(flow.scenario_id, set())
            if not flow.element_ids or flow.element_ids[0] not in visited_nodes:
                continue
        problems.append(_flow_problem(flow))

    # 2. At least one currently participating scenario.
    missing_scenario = not participating
    if missing_scenario:
        problems.append(
            _work_problem(
                work, "scenario_missing", "errors.inspectionWork.completionScenarioRequired"
            )
        )

    # 3. Participating scenario names are complete and unique.
    seen_names: set[str] = set()
    for scenario in participating:
        key = normalize_single_line(scenario.name).casefold()
        if not key:
            problems.append(
                _problem(
                    "scenario_name_blank",
                    "errors.inspectionWork.completionScenarioNameBlank",
                    scenario_id=scenario.scenario_id,
                    element_kind="scenario",
                    element_ids=[scenario.scenario_id],
                )
            )
            continue
        if key in seen_names:
            problems.append(
                _problem(
                    "scenario_name_duplicate",
                    "errors.inspectionWork.duplicateScenarioName",
                    scenario_id=scenario.scenario_id,
                    element_kind="scenario",
                    element_ids=[scenario.scenario_id],
                )
            )
        seen_names.add(key)

    # 4. Shared steps always participate: referenced common fields need values.
    seen_fields: set[tuple[str | None, str]] = set()
    for step in work.common_steps:
        for field_id, name in _missing_field_values(step.text, work, None, common_fields):
            if (None, field_id) in seen_fields:
                continue
            seen_fields.add((None, field_id))
            problems.append(
                _problem(
                    "field_value_missing",
                    "errors.inspectionWork.completionFieldValueMissing",
                    params={"name": name},
                    element_kind="field",
                    element_ids=[field_id],
                )
            )

    # 5. Each participating scenario: active path, result description, values.
    for scenario in participating:
        visited, reached = walks[scenario.scenario_id]
        # In not-applicable mode the judgment rules own the path check for
        # every participating scenario; reporting it twice helps nobody.
        open_path = (
            scenario.nodes
            and reached is None
            and not work.not_applicable
            and scenario.scenario_id not in without_result
        )
        if open_path:
            stopping_node = visited[-1] if visited else scenario.scenario_id
            problems.append(
                _problem(
                    "active_path_incomplete",
                    "errors.inspectionWork.completionPathIncomplete",
                    scenario_id=scenario.scenario_id,
                    element_kind="node" if visited else "scenario",
                    element_ids=[stopping_node],
                )
            )
        elif reached is not None and not reached.text.strip():
            # The not-applicable half of the judgment rules reports its own
            # blank NA description; avoid saying it twice.
            if not (work.not_applicable and reached.result_type == "not_applicable"):
                problems.append(
                    _problem(
                        "result_description_blank",
                        "errors.inspectionWork.completionResultBlank",
                        scenario_id=scenario.scenario_id,
                        element_kind="node",
                        element_ids=[reached.node_id],
                    )
                )
        by_id = {node.node_id: node for node in scenario.nodes}
        for node_id in visited:
            node = by_id.get(node_id)
            if node is None:
                continue
            for field_id, name in _missing_field_values(node.text, work, scenario, common_fields):
                if (scenario.scenario_id, field_id) in seen_fields:
                    continue
                seen_fields.add((scenario.scenario_id, field_id))
                problems.append(
                    _problem(
                        "field_value_missing",
                        "errors.inspectionWork.completionFieldValueMissing",
                        params={"name": name},
                        scenario_id=scenario.scenario_id,
                        element_kind="field",
                        element_ids=[field_id],
                    )
                )

    # 6. Tool state is confirmed.
    if work.tools_state == "unconfirmed":
        problems.append(
            _work_problem(
                work, "tools_unconfirmed", "errors.inspectionWork.completionToolsUnconfirmed"
            )
        )

    # 7. A valid work period exists.
    if effective is None or effective.start is None or effective.end is None:
        problems.append(
            _work_problem(work, "period_missing", "errors.inspectionWork.completionPeriodMissing")
        )
    else:
        _, period_issues = validate_period(effective.start, effective.end, "period")
        for issue in period_issues:
            problems.append(_work_problem(work, "period_invalid", issue.message_key))

    # 8. Figure captions and references of the participating content.
    for issue in figure_issues:
        problems.append(_figure_problem(work, issue))

    # 9. Judgment rules (not-applicable conditions, single-scenario match).
    for issue in validate_judgment_completion(item, work):
        if issue.message_key == "errors.inspectionWork.naScenarioRequired" and missing_scenario:
            continue
        problems.append(_judgment_problem(work, issue))
    return problems
