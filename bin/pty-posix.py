#!/usr/bin/env python3
"""Zero-dependency POSIX PTY bridge for Session Switcher (macOS arm64/x64 & Linux).

Usage: python3 pty-posix.py <cols> <rows> <shell> [args...]

Stdin protocol (binary framed so any byte including NUL/arrows/UTF-8 passes cleanly):
  0x00 + uint32_be(len) + <len raw input bytes>  -> written to PTY master
  0x01 + uint16_be(cols) + uint16_be(rows)       -> TIOCSWINSZ resize + SIGWINCH
Stdout: raw unbuffered bytes straight from the PTY master.
"""
import errno
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios


def set_winsize(fd, rows, cols):
    rows = max(1, min(500, int(rows)))
    cols = max(2, min(500, int(cols)))
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    except OSError:
        pass


def main():
    if len(sys.argv) < 4:
        sys.stderr.write("Usage: pty-posix.py <cols> <rows> <shell> [args...]\n")
        sys.exit(2)

    cols = int(sys.argv[1])
    rows = int(sys.argv[2])
    shell_argv = sys.argv[3:]

    master_fd, slave_fd = pty.openpty()
    set_winsize(slave_fd, rows, cols)

    pid = os.fork()
    if pid == 0:
        os.close(master_fd)
        os.setsid()
        try:
            fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
        except OSError:
            pass
        os.dup2(slave_fd, 0)
        os.dup2(slave_fd, 1)
        os.dup2(slave_fd, 2)
        if slave_fd > 2:
            os.close(slave_fd)
        env = os.environ.copy()
        env.setdefault("TERM", "xterm-256color")
        env.setdefault("COLORTERM", "truecolor")
        env.setdefault("LANG", "en_US.UTF-8")
        try:
            os.execvpe(shell_argv[0], shell_argv, env)
        except OSError as exc:
            sys.stderr.write(f"Failed to launch {shell_argv[0]}: {exc}\n")
            os._exit(127)

    os.close(slave_fd)
    stdin_fd = sys.stdin.fileno()
    stdout_fd = sys.stdout.fileno()

    # Non-blocking reads on stdin and master_fd.
    for fd in (master_fd, stdin_fd):
        flags = fcntl.fcntl(fd, fcntl.F_GETFL)
        fcntl.fcntl(fd, fcntl.F_SETFL, flags | os.O_NONBLOCK)

    in_buf = bytearray()
    stdin_open = True
    exit_code = 0

    def handle_term(_signum, _frame):
        try:
            os.killpg(pid, signal.SIGTERM)
        except OSError:
            pass

    signal.signal(signal.SIGTERM, handle_term)
    signal.signal(signal.SIGINT, handle_term)

    def write_all(fd, data):
        view = memoryview(data)
        total = 0
        while total < len(view):
            try:
                n = os.write(fd, view[total:])
                if n <= 0:
                    return
                total += n
            except BlockingIOError:
                select.select([], [fd], [], 0.1)
            except OSError:
                return

    def parse_frames():
        while in_buf:
            op = in_buf[0]
            if op == 0:
                if len(in_buf) < 5:
                    return
                length = struct.unpack(">I", in_buf[1:5])[0]
                if len(in_buf) < 5 + length:
                    return
                payload = bytes(in_buf[5:5 + length])
                del in_buf[:5 + length]
                if payload:
                    write_all(master_fd, payload)
            elif op == 1:
                if len(in_buf) < 5:
                    return
                c, r = struct.unpack(">HH", in_buf[1:5])
                del in_buf[:5]
                set_winsize(master_fd, r, c)
                try:
                    os.killpg(pid, signal.SIGWINCH)
                except OSError:
                    pass
            else:
                del in_buf[:1]

    while True:
        rlist = [master_fd] + ([stdin_fd] if stdin_open else [])
        try:
            ready, _, _ = select.select(rlist, [], [], 0.15)
        except InterruptedError:
            continue
        except OSError:
            break

        if master_fd in ready:
            try:
                chunk = os.read(master_fd, 16384)
                if not chunk:
                    break
                write_all(stdout_fd, chunk)
            except BlockingIOError:
                pass
            except OSError as exc:
                if exc.errno in (errno.EIO, errno.EBADF):
                    break
                break

        if stdin_open and stdin_fd in ready:
            try:
                chunk = os.read(stdin_fd, 16384)
                if not chunk:
                    stdin_open = False
                    try:
                        os.killpg(pid, signal.SIGHUP)
                    except OSError:
                        pass
                else:
                    in_buf.extend(chunk)
                    parse_frames()
            except BlockingIOError:
                pass
            except OSError:
                stdin_open = False

        try:
            wpid, status = os.waitpid(pid, os.WNOHANG)
            if wpid == pid:
                # Drain any remaining buffered output from master_fd.
                while True:
                    try:
                        tail = os.read(master_fd, 16384)
                        if not tail:
                            break
                        write_all(stdout_fd, tail)
                    except OSError:
                        break
                if os.WIFEXITED(status):
                    exit_code = os.WEXITSTATUS(status)
                elif os.WIFSIGNALED(status):
                    exit_code = 128 + os.WTERMSIG(status)
                break
        except ChildProcessError:
            break

    try:
        os.close(master_fd)
    except OSError:
        pass
    sys.exit(exit_code)


if __name__ == "__main__":
    main()
