"""Opening a project clears upload staging that no live job owns.

A process restart loses the in-memory jobs but leaves their ``.part`` files in
the project. Reopening the project must remove those orphans without touching
the staging of a job that is still alive in the same process.
"""

from pathlib import Path

from test_local_material_uploads import create_job, send_chunk
from test_upload_ingress import make_harness, open_project

JOBS_DIR = Path("inspection-materials") / ".upload-jobs"


def test_open_removes_orphaned_staging_when_no_job_is_alive(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    jobs_dir = harness.project / JOBS_DIR
    jobs_dir.mkdir(parents=True)
    orphan = jobs_dir / "orphan.part"
    orphan.write_bytes(b"stale bytes")

    open_project(harness)

    assert not orphan.exists()


def test_open_keeps_the_staging_of_a_live_job(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)
    upload_id = create_job(harness, size_bytes=10).json()["upload_id"]
    assert send_chunk(harness, upload_id, 0, b"hello").status_code == 200
    staged = harness.project / JOBS_DIR / f"{upload_id}.part"
    assert staged.read_bytes() == b"hello"

    # Reopening the same project keeps the fixed session and its live work.
    open_project(harness)

    assert staged.exists()
    assert staged.read_bytes() == b"hello"
