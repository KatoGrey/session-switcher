// Zero-dependency Windows ConPTY bridge for Session Switcher (Windows 10/11).
// Compiled once on demand into dataDir/bin/ using Windows' built-in .NET Framework csc.exe.
//
// Usage: pty-win.exe <cols> <rows> <commandLine>
// Stdin protocol (binary framed):
//   0x00 + uint32_be(len) + <len raw bytes> -> written to ConPTY input pipe
//   0x01 + uint16_be(cols) + uint16_be(rows) -> ResizePseudoConsole
// Stdout: raw unbuffered bytes from ConPTY output pipe.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32.SafeHandles;

internal static class PtyWin
{
    private const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
    private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
    private const int PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016;
    private const uint INFINITE = 0xFFFFFFFF;
    private const uint HANDLE_FLAG_INHERIT = 0x00000001;
    private const int STARTF_USESTDHANDLES = 0x00000100;

    [StructLayout(LayoutKind.Sequential)]
    private struct COORD
    {
        public short X;
        public short Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SECURITY_ATTRIBUTES
    {
        public int nLength;
        public IntPtr lpSecurityDescriptor;
        public int bInheritHandle;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct STARTUPINFOEX
    {
        public STARTUPINFO StartupInfo;
        public IntPtr lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CreatePipe(out SafeFileHandle hReadPipe, out SafeFileHandle hWritePipe, ref SECURITY_ATTRIBUTES lpPipeAttributes, int nSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetHandleInformation(SafeFileHandle hObject, uint dwMask, uint dwFlags);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern int CreatePseudoConsole(COORD size, SafeFileHandle hInput, SafeFileHandle hOutput, uint dwFlags, out IntPtr phPC);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern int ResizePseudoConsole(IntPtr hPC, COORD size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern void ClosePseudoConsole(IntPtr hPC);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr lpAttributeList, uint dwFlags, IntPtr Attribute, IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcessW(
        string lpApplicationName,
        string lpCommandLine,
        IntPtr lpProcessAttributes,
        IntPtr lpThreadAttributes,
        bool bInheritHandles,
        uint dwCreationFlags,
        IntPtr lpEnvironment,
        string lpCurrentDirectory,
        ref STARTUPINFOEX lpStartupInfo,
        out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    private static bool ReadExact(Stream s, byte[] buf, int offset, int count)
    {
        int got = 0;
        while (got < count)
        {
            int n = s.Read(buf, offset + got, count - got);
            if (n <= 0) return false;
            got += n;
        }
        return true;
    }

    public static int Main(string[] args)
    {
        if (args.Length < 3)
        {
            Console.Error.WriteLine("Usage: pty-win.exe <cols> <rows> <commandLine>");
            return 2;
        }

        short cols = (short)Math.Max(2, Math.Min(500, int.Parse(args[0])));
        short rows = (short)Math.Max(1, Math.Min(500, int.Parse(args[1])));
        string cmdLine = args[2];

        Environment.SetEnvironmentVariable("TERM", "xterm-256color");
        Environment.SetEnvironmentVariable("COLORTERM", "truecolor");

        var sa = new SECURITY_ATTRIBUTES { nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)), bInheritHandle = 1 };
        SafeFileHandle ptyInRead, ptyInWrite, ptyOutRead, ptyOutWrite;
        if (!CreatePipe(out ptyInRead, out ptyInWrite, ref sa, 0) || !CreatePipe(out ptyOutRead, out ptyOutWrite, ref sa, 0))
        {
            Console.Error.WriteLine("CreatePipe failed: " + Marshal.GetLastWin32Error());
            return 1;
        }
        SetHandleInformation(ptyInWrite, HANDLE_FLAG_INHERIT, 0);
        SetHandleInformation(ptyOutRead, HANDLE_FLAG_INHERIT, 0);

        IntPtr hPC;
        int hr = CreatePseudoConsole(new COORD { X = cols, Y = rows }, ptyInRead, ptyOutWrite, 0, out hPC);
        if (hr != 0)
        {
            Console.Error.WriteLine("CreatePseudoConsole failed: 0x" + hr.ToString("X"));
            return 1;
        }

        // ConPTY duplicated these ends internally; close ours so EOF propagates cleanly.
        ptyInRead.Dispose();
        ptyOutWrite.Dispose();

        IntPtr attrSize = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attrSize);
        IntPtr attrList = Marshal.AllocHGlobal(attrSize);
        var pi = new PROCESS_INFORMATION();

        try
        {
            if (!InitializeProcThreadAttributeList(attrList, 1, 0, ref attrSize))
            {
                Console.Error.WriteLine("InitializeProcThreadAttributeList failed: " + Marshal.GetLastWin32Error());
                return 1;
            }
            if (!UpdateProcThreadAttribute(attrList, 0, (IntPtr)PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, hPC, (IntPtr)IntPtr.Size, IntPtr.Zero, IntPtr.Zero))
            {
                Console.Error.WriteLine("UpdateProcThreadAttribute failed: " + Marshal.GetLastWin32Error());
                return 1;
            }

            var si = new STARTUPINFOEX();
            si.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
            si.lpAttributeList = attrList;
            // Without this the shell takes this helper's own stdin pipe as its input and reads the
            // framed bytes meant for the loop below: typed keys never run and resizes show as junk.
            si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;

            if (!CreateProcessW(null, cmdLine, IntPtr.Zero, IntPtr.Zero, false, EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT, IntPtr.Zero, Environment.CurrentDirectory, ref si, out pi))
            {
                Console.Error.WriteLine("CreateProcessW failed: " + Marshal.GetLastWin32Error());
                return 1;
            }
        }
        finally
        {
            DeleteProcThreadAttributeList(attrList);
            Marshal.FreeHGlobal(attrList);
        }

        CloseHandle(pi.hThread);
        object pcLock = new object();
        bool pcClosed = false;

        var outStream = new FileStream(ptyOutRead, FileAccess.Read, 16384, false);
        var inStream = new FileStream(ptyInWrite, FileAccess.Write, 4096, false);
        var stdOut = Console.OpenStandardOutput();
        var stdIn = Console.OpenStandardInput();

        var outThread = new Thread(() =>
        {
            byte[] buf = new byte[16384];
            try
            {
                int n;
                while ((n = outStream.Read(buf, 0, buf.Length)) > 0)
                {
                    stdOut.Write(buf, 0, n);
                    stdOut.Flush();
                }
            }
            catch { }
        }) { IsBackground = true };
        outThread.Start();

        var inThread = new Thread(() =>
        {
            byte[] hdr = new byte[5];
            try
            {
                while (true)
                {
                    int op = stdIn.ReadByte();
                    if (op < 0)
                    {
                        try { TerminateProcess(pi.hProcess, 1); } catch { }
                        break;
                    }
                    if (op == 0)
                    {
                        if (!ReadExact(stdIn, hdr, 0, 4)) break;
                        int len = (hdr[0] << 24) | (hdr[1] << 16) | (hdr[2] << 8) | hdr[3];
                        if (len < 0 || len > 1048576) break;
                        if (len == 0) continue;
                        byte[] data = new byte[len];
                        if (!ReadExact(stdIn, data, 0, len)) break;
                        inStream.Write(data, 0, len);
                        inStream.Flush();
                    }
                    else if (op == 1)
                    {
                        if (!ReadExact(stdIn, hdr, 0, 4)) break;
                        short c = (short)Math.Max(2, Math.Min(500, (hdr[0] << 8) | hdr[1]));
                        short r = (short)Math.Max(1, Math.Min(500, (hdr[2] << 8) | hdr[3]));
                        lock (pcLock)
                        {
                            if (!pcClosed) ResizePseudoConsole(hPC, new COORD { X = c, Y = r });
                        }
                    }
                }
            }
            catch { }
        }) { IsBackground = true };
        inThread.Start();

        WaitForSingleObject(pi.hProcess, INFINITE);
        uint exitCode = 0;
        GetExitCodeProcess(pi.hProcess, out exitCode);
        CloseHandle(pi.hProcess);

        lock (pcLock)
        {
            pcClosed = true;
            ClosePseudoConsole(hPC);
        }

        // Wait briefly for remaining ConPTY output to flush.
        outThread.Join(500);
        try { inStream.Dispose(); } catch { }
        try { outStream.Dispose(); } catch { }
        return (int)exitCode;
    }
}
