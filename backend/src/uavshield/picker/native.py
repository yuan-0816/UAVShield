"""Win32 native dialogs for folder and DOCX selection.

The dialogs run on the calling thread. FastAPI invokes the picker endpoints as
sync handlers, so the event loop stays free while the dialog is open.
"""

from __future__ import annotations

import contextlib
import ctypes
from ctypes import wintypes
from typing import Final

DialogResult = dict[str, str | None]

_BIF_RETURNONLYFSDIRS: Final = 0x00000001
_BIF_EDITBOX: Final = 0x00000010
_BIF_NEWDIALOGSTYLE: Final = 0x00000040
_OFN_NOCHANGEDIR: Final = 0x00000008
_OFN_PATHMUSTEXIST: Final = 0x00000800
_OFN_FILEMUSTEXIST: Final = 0x00001000
_OFN_EXPLORER: Final = 0x00080000
_COINIT_APARTMENTTHREADED: Final = 0x2


class _OpenFileNameW(ctypes.Structure):
    _fields_ = [
        ("lStructSize", wintypes.DWORD),
        ("hwndOwner", wintypes.HWND),
        ("hInstance", wintypes.HINSTANCE),
        ("lpstrFilter", wintypes.LPCWSTR),
        ("lpstrCustomFilter", wintypes.LPWSTR),
        ("nMaxCustFilter", wintypes.DWORD),
        ("nFilterIndex", wintypes.DWORD),
        ("lpstrFile", wintypes.LPWSTR),
        ("nMaxFile", wintypes.DWORD),
        ("lpstrFileTitle", wintypes.LPWSTR),
        ("nMaxFileTitle", wintypes.DWORD),
        ("lpstrInitialDir", wintypes.LPCWSTR),
        ("lpstrTitle", wintypes.LPCWSTR),
        ("Flags", wintypes.DWORD),
        ("nFileOffset", wintypes.WORD),
        ("nFileExtension", wintypes.WORD),
        ("lpstrDefExt", wintypes.LPCWSTR),
        ("lCustData", wintypes.LPARAM),
        ("lpfnHook", ctypes.c_void_p),
        ("lpTemplateName", wintypes.LPCWSTR),
        ("pvReserved", ctypes.c_void_p),
        ("dwReserved", wintypes.DWORD),
        ("FlagsEx", wintypes.DWORD),
    ]


class _BrowseInfoW(ctypes.Structure):
    _fields_ = [
        ("hwndOwner", wintypes.HWND),
        ("pidlRoot", ctypes.c_void_p),
        ("pszDisplayName", wintypes.LPWSTR),
        ("lpszTitle", wintypes.LPCWSTR),
        ("ulFlags", wintypes.UINT),
        ("lpfn", ctypes.c_void_p),
        ("lParam", wintypes.LPARAM),
        ("iImage", ctypes.c_int),
    ]


_comdlg32 = ctypes.WinDLL("comdlg32", use_last_error=True)
_shell32 = ctypes.WinDLL("shell32", use_last_error=True)
_ole32 = ctypes.WinDLL("ole32", use_last_error=True)
_user32 = ctypes.WinDLL("user32", use_last_error=True)

_comdlg32.GetOpenFileNameW.argtypes = [ctypes.POINTER(_OpenFileNameW)]
_comdlg32.GetOpenFileNameW.restype = wintypes.BOOL
_comdlg32.CommDlgExtendedError.argtypes = []
_comdlg32.CommDlgExtendedError.restype = wintypes.DWORD
_shell32.SHBrowseForFolderW.argtypes = [ctypes.POINTER(_BrowseInfoW)]
_shell32.SHBrowseForFolderW.restype = ctypes.c_void_p
_shell32.SHGetPathFromIDListW.argtypes = [ctypes.c_void_p, wintypes.LPWSTR]
_shell32.SHGetPathFromIDListW.restype = wintypes.BOOL
_ole32.CoTaskMemFree.argtypes = [ctypes.c_void_p]
_ole32.CoTaskMemFree.restype = None
_ole32.CoInitializeEx.argtypes = [ctypes.c_void_p, wintypes.DWORD]
_ole32.CoInitializeEx.restype = ctypes.c_long
_ole32.CoUninitialize.argtypes = []
_ole32.CoUninitialize.restype = None
_user32.GetForegroundWindow.argtypes = []
_user32.GetForegroundWindow.restype = wintypes.HWND


def _set_dpi_awareness() -> None:
    with contextlib.suppress(Exception):
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # type: ignore[attr-defined]


def _owner_window() -> int | None:
    owner = _user32.GetForegroundWindow()
    return owner or None


def pick_folder() -> DialogResult:
    """Open the native folder picker and return a normalized result."""
    _set_dpi_awareness()
    com_initialized = False
    try:
        hr = _ole32.CoInitializeEx(None, _COINIT_APARTMENTTHREADED)
        com_initialized = hr >= 0
        flags = _BIF_RETURNONLYFSDIRS | _BIF_EDITBOX
        if com_initialized:
            flags |= _BIF_NEWDIALOGSTYLE
        display_name = ctypes.create_unicode_buffer(260)
        info = _BrowseInfoW(
            hwndOwner=_owner_window(),
            pidlRoot=None,
            pszDisplayName=ctypes.cast(display_name, wintypes.LPWSTR),
            lpszTitle="選擇資料夾",
            ulFlags=flags,
            lpfn=None,
            lParam=0,
            iImage=0,
        )
        pidl = _shell32.SHBrowseForFolderW(ctypes.byref(info))
        if not pidl:
            return {"status": "canceled", "path": None}
        try:
            path = ctypes.create_unicode_buffer(32768)
            if not _shell32.SHGetPathFromIDListW(pidl, path):
                return {"status": "error", "path": None, "message": "無法取得資料夾路徑"}
            return {"status": "selected", "path": path.value}
        finally:
            _ole32.CoTaskMemFree(pidl)
    except Exception as error:
        return {"status": "error", "path": None, "message": str(error)}
    finally:
        if com_initialized:
            _ole32.CoUninitialize()


def pick_docx() -> DialogResult:
    """Open the native DOCX picker and return a normalized result."""
    _set_dpi_awareness()
    try:
        path = ctypes.create_unicode_buffer(32768)
        info = _OpenFileNameW(
            lStructSize=ctypes.sizeof(_OpenFileNameW),
            hwndOwner=_owner_window(),
            hInstance=None,
            lpstrFilter="Word 文件 (*.docx)\0*.docx\0所有檔案 (*.*)\0*.*\0\0",
            lpstrCustomFilter=None,
            nMaxCustFilter=0,
            nFilterIndex=1,
            lpstrFile=ctypes.cast(path, wintypes.LPWSTR),
            nMaxFile=len(path),
            lpstrFileTitle=None,
            nMaxFileTitle=0,
            lpstrInitialDir=None,
            lpstrTitle="選擇自我宣告表範本",
            Flags=(_OFN_FILEMUSTEXIST | _OFN_PATHMUSTEXIST | _OFN_NOCHANGEDIR | _OFN_EXPLORER),
            nFileOffset=0,
            nFileExtension=0,
            lpstrDefExt="docx",
            lCustData=0,
            lpfnHook=None,
            lpTemplateName=None,
            pvReserved=None,
            dwReserved=0,
            FlagsEx=0,
        )
        if not _comdlg32.GetOpenFileNameW(ctypes.byref(info)):
            error_code = _comdlg32.CommDlgExtendedError()
            if error_code == 0:
                return {"status": "canceled", "path": None}
            return {
                "status": "error",
                "path": None,
                "message": f"檔案選擇器錯誤代碼 {error_code}",
            }
        return {"status": "selected", "path": path.value}
    except Exception as error:
        return {"status": "error", "path": None, "message": str(error)}
