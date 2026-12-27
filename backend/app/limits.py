"""Caps a worker process's memory, and makes sure it dies with the engine."""
import sys

if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    _k = ctypes.WinDLL("kernel32", use_last_error=True)

    class _Basic(ctypes.Structure):
        _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                    ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                    ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                    ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                    ("SchedulingClass", wintypes.DWORD)]

    class _Extended(ctypes.Structure):
        _fields_ = [("Basic", _Basic), ("Io", ctypes.c_uint64 * 6), ("ProcessMemoryLimit", ctypes.c_size_t),
                    ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                    ("PeakJobMemoryUsed", ctypes.c_size_t)]

    _k.CreateJobObjectW.restype = wintypes.HANDLE
    _k.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    _k.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    _k.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    _k.CloseHandle.argtypes = [wintypes.HANDLE]

    def confine(proc, memory_mb: int):
        """Puts the process in a job object. Closing the returned handle ends the process."""
        job = _k.CreateJobObjectW(None, None)
        if not job:
            raise ctypes.WinError(ctypes.get_last_error())
        info = _Extended()
        info.Basic.LimitFlags = 0x100 | 0x200 | 0x2000  # process memory, job memory, kill on close
        info.ProcessMemoryLimit = info.JobMemoryLimit = memory_mb * 1024 * 1024
        ok = _k.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info))
        ok = ok and _k.AssignProcessToJobObject(job, int(proc._handle))
        if not ok:
            error = ctypes.WinError(ctypes.get_last_error())
            _k.CloseHandle(job)
            raise error
        return job

    def release(job) -> None:
        if job:
            _k.CloseHandle(job)

    def confine_self(memory_mb: int) -> None:
        pass

else:
    def confine(proc, memory_mb: int):
        return None

    def release(job) -> None:
        pass

    def confine_self(memory_mb: int) -> None:
        # macOS does not enforce RLIMIT_AS; the time limit still applies there.
        import resource
        try:
            resource.setrlimit(resource.RLIMIT_AS, (memory_mb * 1024 * 1024,) * 2)
        except (ValueError, OSError):
            pass
