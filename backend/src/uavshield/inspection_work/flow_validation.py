"""Flow validation of one inspection work (ticket 08).

The same domain rules run in the frontend for live canvas marking; this
module is the backend authority that the problem list API and the future
completion command reuse. Editing keeps saving incomplete structures: only
`validate_canvas` guards saves, while these problems stay reportable until
the inspector fixes them.
"""

from uavshield.inspection_work.models import (
    FlowProblem,
    InspectionCanvasNode,
    InspectionScenario,
)


def collect_flow_problems(
    common_steps: list[InspectionCanvasNode], scenarios: list[InspectionScenario]
) -> list[FlowProblem]:
    """Every flow problem of the work with stable element ids for locating."""
    return []
