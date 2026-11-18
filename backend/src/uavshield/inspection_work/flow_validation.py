"""Flow validation of one inspection work (ticket 08).

The same domain rules run in the frontend for live canvas marking; this
module is the backend authority that the problem list API and the future
completion command reuse. Editing keeps saving incomplete structures: only
`validate_canvas` guards saves, while these problems stay reportable until
the inspector fixes them.
"""

from uavshield.inspection_work.models import (
    FlowProblem,
    FlowProblemElementKind,
    FlowProblemType,
    InspectionCanvasNode,
    InspectionScenario,
)

MESSAGE_KEYS: dict[FlowProblemType, str] = {
    "scenario_entry_missing": "inspectionWork.flow.entryMissing",
    "operation_blank": "inspectionWork.flow.operationBlank",
    "result_missing": "inspectionWork.flow.resultMissing",
    "result_unreachable": "inspectionWork.flow.resultUnreachable",
    "connection_cycle": "inspectionWork.flow.connectionCycle",
    "connection_cross_scenario": "inspectionWork.flow.connectionCrossScenario",
    "connection_endpoint_invalid": "inspectionWork.flow.connectionEndpointInvalid",
    "connection_duplicate_successor": "inspectionWork.flow.connectionDuplicateSuccessor",
    "decision_question_blank": "inspectionWork.flow.decisionQuestionBlank",
    "decision_option_count": "inspectionWork.flow.decisionOptionCount",
    "decision_option_blank": "inspectionWork.flow.decisionOptionBlank",
    "decision_option_duplicate": "inspectionWork.flow.decisionOptionDuplicate",
}


def _problem(
    problem_type: FlowProblemType,
    scenario_id: str | None,
    element_kind: FlowProblemElementKind,
    element_ids: list[str],
) -> FlowProblem:
    return FlowProblem(
        problem_type=problem_type,
        message_key=MESSAGE_KEYS[problem_type],
        scenario_id=scenario_id,
        element_kind=element_kind,
        element_ids=element_ids,
    )


def _reachable_node_ids(scenario: InspectionScenario) -> set[str]:
    """Nodes the entry can reach, ignoring saved answers (structural walk)."""
    node_ids = {node.node_id for node in scenario.nodes}
    if not node_ids:
        return set()
    outgoing: dict[str, list[str]] = {}
    for connection in scenario.connections:
        if connection.source_node_id in node_ids and connection.target_node_id in node_ids:
            outgoing.setdefault(connection.source_node_id, []).append(
                connection.target_node_id
            )
    entry = scenario.nodes[0].node_id
    reachable = {entry}
    queue = [entry]
    while queue:
        current = queue.pop()
        for successor in outgoing.get(current, []):
            if successor not in reachable:
                reachable.add(successor)
                queue.append(successor)
    return reachable


def collect_flow_problems(
    common_steps: list[InspectionCanvasNode], scenarios: list[InspectionScenario]
) -> list[FlowProblem]:
    """Every flow problem of the work with stable element ids for locating."""
    problems: list[FlowProblem] = []
    for step in common_steps:
        if step.text.strip() == "":
            problems.append(_problem("operation_blank", None, "node", [step.node_id]))
    for scenario in scenarios:
        if scenario.excluded:
            continue
        if not scenario.nodes:
            problems.append(
                _problem(
                    "scenario_entry_missing",
                    scenario.scenario_id,
                    "scenario",
                    [scenario.scenario_id],
                )
            )
            continue
        reachable = _reachable_node_ids(scenario)
        for node in scenario.nodes:
            if (
                node.kind == "operation"
                and node.node_id in reachable
                and node.text.strip() == ""
            ):
                problems.append(
                    _problem(
                        "operation_blank",
                        scenario.scenario_id,
                        "node",
                        [node.node_id],
                    )
                )
        results = [node for node in scenario.nodes if node.kind == "result"]
        if not any(node.node_id in reachable for node in results):
            problems.append(
                _problem(
                    "result_missing",
                    scenario.scenario_id,
                    "scenario",
                    [scenario.scenario_id],
                )
            )
        for node in results:
            if node.node_id not in reachable:
                problems.append(
                    _problem(
                        "result_unreachable",
                        scenario.scenario_id,
                        "node",
                        [node.node_id],
                    )
                )
    return problems
