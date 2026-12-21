"""Sample concurrent macOS process-tree totals outside the measured process."""
import ctypes as c
import sys
from subprocess import TimeoutExpired
import time


class Usage(c.Structure):
    # Darwin sys/resource.h, rusage_info_v0
    _fields_ = [('uuid', c.c_uint8 * 16)] + [
        (key, c.c_uint64) for key in ('user', 'system', 'wakeups', 'interrupts', 'pageins',
                                      'wired', 'resident', 'footprint', 'start', 'exit')]


def monitor(process, start):
    if sys.platform != 'darwin':
        raise RuntimeError('Physical footprint sampling requires macOS')
    lib = c.CDLL('/usr/lib/libproc.dylib', use_errno=True)
    children = (c.c_int * 1024)()
    rows = []
    while process.poll() is None:
        tick = time.perf_counter()
        pending, seen = [process.pid], set()
        footprint = resident = 0
        while pending:
            pid = pending.pop()
            if pid in seen:
                continue
            seen.add(pid)
            usage = Usage()
            if lib.proc_pid_rusage(pid, 0, c.byref(usage)) != 0:
                if c.get_errno() == 3:  # ESRCH, process exited between calls
                    continue
                raise OSError(c.get_errno(), 'proc_pid_rusage')
            footprint += usage.footprint
            resident += usage.resident
            count = lib.proc_listchildpids(pid, children, c.sizeof(children))
            if count >= len(children):
                raise RuntimeError('Child process buffer exhausted')
            pending.extend(children[:max(0, count)])
        rows.append([round(tick - start, 4), len(seen), footprint, resident])
        try:
            process.wait(timeout=max(0, tick + 0.05 - time.perf_counter()))
        except TimeoutExpired:
            pass
    if max(row[1] for row in rows) < 5:
        raise RuntimeError('Failed to observe parallel workers')
    return rows
