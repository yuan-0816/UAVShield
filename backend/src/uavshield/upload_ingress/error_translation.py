"""Shared HTTP translation of resumable upload job failures.

Both the restricted ingress and the loopback local upload API expose the same
job state machine, so both surface its conflicts with the same status codes,
codes, and message keys.
"""

from fastapi.responses import JSONResponse

from uavshield.errors import error_response
from uavshield.upload_ingress.jobs import (
    UploadChunkConflictError,
    UploadDestinationPausedError,
    UploadFileMismatchError,
    UploadJobExpiredError,
    UploadJobNotFoundError,
    UploadJobStateError,
    UploadNotReadyError,
    UploadOffsetConflictError,
)

UPLOAD_JOB_ERROR_TYPES = (
    UploadJobNotFoundError,
    UploadJobExpiredError,
    UploadOffsetConflictError,
    UploadChunkConflictError,
    UploadFileMismatchError,
    UploadNotReadyError,
    UploadJobStateError,
    UploadDestinationPausedError,
)


def upload_job_error_response(error: Exception) -> JSONResponse:
    """The ApiError response for one upload job failure."""
    if isinstance(error, UploadJobNotFoundError):
        return error_response(404, "upload_job_not_found", "errors.uploadIngress.jobNotFound")
    if isinstance(error, UploadJobExpiredError):
        return error_response(410, "upload_job_expired", "errors.uploadIngress.jobExpired")
    if isinstance(error, UploadOffsetConflictError):
        return error_response(
            409,
            "upload_offset_conflict",
            "errors.uploadIngress.offsetConflict",
            params={"expected_offset": str(error.expected_offset)},
        )
    if isinstance(error, UploadChunkConflictError):
        return error_response(409, "upload_chunk_conflict", "errors.uploadIngress.chunkConflict")
    if isinstance(error, UploadFileMismatchError):
        return error_response(409, "upload_file_mismatch", "errors.uploadIngress.fileMismatch")
    if isinstance(error, UploadNotReadyError):
        return error_response(
            409,
            "upload_not_ready",
            "errors.uploadIngress.notReady",
            params={
                "confirmed_offset": str(error.confirmed_offset),
                "size_bytes": str(error.size_bytes),
            },
        )
    if isinstance(error, UploadJobStateError):
        return error_response(409, "upload_job_state", "errors.uploadIngress.jobState")
    if isinstance(error, UploadDestinationPausedError):
        return error_response(
            409,
            "upload_destination_paused",
            "errors.uploadIngress.destinationPaused",
        )
    raise ValueError(f"not an upload job error: {type(error).__name__}")
