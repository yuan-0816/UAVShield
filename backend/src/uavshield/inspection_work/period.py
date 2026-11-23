"""Period resolution and freezing rules for inspection works.

These helpers only depend on the inspection work models so both services can
share them without widening the module dependency graph.
"""

from uavshield.inspection_work.models import (
    InspectionPeriod,
    InspectionWorkDocument,
)


def has_period_values(period: InspectionPeriod | None) -> bool:
    """True when a period carries at least one end, i.e. real recorded content."""
    return period is not None and (period.start is not None or period.end is not None)


def effective_period(
    work_period: InspectionPeriod | None,
    default_period: InspectionPeriod | None,
) -> InspectionPeriod | None:
    """Resolve one work's period: its own override wins, else the project default.

    An override whose both ends are absent means "explicitly no period" (the
    frozen state written for completed works) and never falls back to the
    default; the result is reported as a missing period.
    """
    period = work_period if work_period is not None else default_period
    if period is not None and period.start is None and period.end is None:
        return None
    return period


def freeze_completed_works(
    document: InspectionWorkDocument, old_default: InspectionPeriod | None
) -> InspectionWorkDocument:
    """Pin completed works that still inherit, so a default change cannot move them.

    The frozen value is the period the work had before the change: the old
    project default, or an explicit empty period when there was none. Works
    that already carry their own override are already independent and stay
    untouched.
    """
    entries = dict(document.test_items)
    changed = False
    for test_item_id, entry in entries.items():
        works = dict(entry.works)
        entry_changed = False
        for target, work in works.items():
            if work.status != "completed" or work.period is not None:
                continue
            frozen = old_default.model_copy() if old_default is not None else InspectionPeriod()
            works[target] = work.model_copy(update={"period": frozen})
            entry_changed = True
        if entry_changed:
            entries[test_item_id] = entry.model_copy(update={"works": works})
            changed = True
    if not changed:
        return document
    return document.model_copy(update={"test_items": entries})
