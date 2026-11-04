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


class _Guid(ctypes.Structure):
    _fields_ = [
        ("Data1", wintypes.DWORD),
        ("Data2", wintypes.WORD),
        ("Data3", wintypes.WORD),
        ("Data4", ctypes.c_ubyte * 8),
    ]


_CLSID_FILE_OPEN_DIALOG = _Guid(
    0xDC1C5A9C, 0xE88A, 0x4DDE, (0xA5, 0xA1, 0x60, 0xF8, 0x2A, 0x20, 0xAE, 0xF7)
)
_IID_IFILE_DIALOG = _Guid(
    0x42F85136, 0xDB7E, 0x439C, (0x85, 0xF1, 0xE4, 0x07, 0x5D, 0x13, 0x5F, 0xC8)
)
_CLSCTX_INPROC_SERVER: Final = 0x1
_FOS_NOCHANGEDIR: Final = 0x8
_FOS_PICKFOLDERS: Final = 0x20
_FOS_FORCEFILESYSTEM: Final = 0x40
_FOS_PATHMUSTEXIST: Final = 0x800
_SIGDN_FILESYSPATH: Final = 0x80058000
_HRESULT_CANCELLED: Final = 0x800704C7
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


_comdlg32 = ctypes.WinDLL("comdlg32", use_last_error=True)
_ole32 = ctypes.WinDLL("ole32", use_last_error=True)
_user32 = ctypes.WinDLL("user32", use_last_error=True)

_comdlg32.GetOpenFileNameW.argtypes = [ctypes.POINTER(_OpenFileNameW)]
_comdlg32.GetOpenFileNameW.restype = wintypes.BOOL
_comdlg32.CommDlgExtendedError.argtypes = []
_comdlg32.CommDlgExtendedError.restype = wintypes.DWORD
_ole32.CoCreateInstance.argtypes = [
    ctypes.POINTER(_Guid),
    ctypes.c_void_p,
    wintypes.DWORD,
    ctypes.POINTER(_Guid),
    ctypes.POINTER(ctypes.c_void_p),
]
_ole32.CoCreateInstance.restype = ctypes.c_long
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


def _com_call(dialog: int, index: int, argtypes: list[object], *args: object) -> int:
    """Invoke a COM vtable slot and return the HRESULT as an int."""
    vtbl = ctypes.cast(dialog, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
    func_type = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *argtypes)  # type: ignore[arg-type]
    func = func_type(vtbl[index])
    return int(func(dialog, *args))


# IFileDialog / IShellItem vtable slots (IUnknown occupies 0-2).
_VT_SET_OPTIONS: Final = 9
_VT_SET_TITLE: Final = 17
_VT_SHOW: Final = 3
_VT_GET_RESULT: Final = 20
_VT_GET_DISPLAY_NAME: Final = 5
_VT_RELEASE: Final = 2


def _check(hr: int, what: str) -> None:
    if hr < 0:
        raise OSError(f"{what} (code {hr & 0xFFFFFFFF:#010x})")


def _show_system_folder_dialog(owner: int | None) -> str | None:
    """Open the modern IFileDialog folder picker; None means canceled."""
    ppv = ctypes.c_void_p()
    hr = _ole32.CoCreateInstance(
        ctypes.byref(_CLSID_FILE_OPEN_DIALOG),
        None,
        _CLSCTX_INPROC_SERVER,
        ctypes.byref(_IID_IFILE_DIALOG),
        ctypes.byref(ppv),
    )
    _check(hr, "建立資料夾對話框失敗")
    dialog = ppv.value
    if dialog is None:
        raise OSError("建立資料夾對話框失敗")
    try:
        options = _FOS_PICKFOLDERS | _FOS_FORCEFILESYSTEM | _FOS_NOCHANGEDIR | _FOS_PATHMUSTEXIST
        _check(
            _com_call(dialog, _VT_SET_OPTIONS, [wintypes.DWORD], options),
            "設定資料夾對話框失敗",
        )
        _check(
            _com_call(dialog, _VT_SET_TITLE, [wintypes.LPCWSTR], "選擇資料夾"),
            "設定資料夾對話框失敗",
        )
        hr = _com_call(dialog, _VT_SHOW, [wintypes.HWND], owner or 0)
        if hr == 0:
            pass
        elif hr & 0xFFFFFFFF == _HRESULT_CANCELLED:
            return None
        else:
            raise OSError(f"資料夾對話框失敗 (code {hr & 0xFFFFFFFF:#010x})")
        item = ctypes.c_void_p()
        _check(
            _com_call(
                dialog, _VT_GET_RESULT, [ctypes.POINTER(ctypes.c_void_p)], ctypes.byref(item)
            ),
            "取得資料夾結果失敗",
        )
        if not item.value:
            raise OSError("取得資料夾結果為空")
        try:
            name = ctypes.c_void_p()
            _check(
                _com_call(
                    item.value,
                    _VT_GET_DISPLAY_NAME,
                    [wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p)],
                    _SIGDN_FILESYSPATH,
                    ctypes.byref(name),
                ),
                "取得資料夾路徑失敗",
            )
            if not name.value:
                raise OSError("取得資料夾路徑為空")
            try:
                return str(ctypes.wstring_at(name.value))
            finally:
                _ole32.CoTaskMemFree(name)
        finally:
            _com_call(item.value, _VT_RELEASE, [])
    finally:
        _com_call(dialog, _VT_RELEASE, [])


def pick_folder() -> DialogResult:
    """Open the native folder picker and return a normalized result."""
    _set_dpi_awareness()
    com_initialized = False
    try:
        hr = _ole32.CoInitializeEx(None, _COINIT_APARTMENTTHREADED)
        com_initialized = hr >= 0
        path = _show_system_folder_dialog(_owner_window())
        if path is None:
            return {"status": "canceled", "path": None}
        return {"status": "selected", "path": path}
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
