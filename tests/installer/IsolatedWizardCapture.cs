using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

internal static class IsolatedWizardCapture
{
    private const uint DesktopReadObjects = 0x0001;
    private const uint DesktopCreateWindow = 0x0002;
    private const uint DesktopWriteObjects = 0x0080;
    private const uint DesktopEnumerate = 0x0040;
    private const uint CreateSuspended = 0x00000004;
    private const uint KillOnJobClose = 0x00002000;
    private const uint WmGetText = 0x000D;
    private const uint WmCommand = 0x0111;
    private const uint WmPrint = 0x0317;
    private const uint BmGetCheck = 0x00F0;
    private const uint AbortIfHung = 0x0002;
    private static readonly Color Unpainted = Color.FromArgb(255, 13, 199, 77);

    private delegate bool EnumWindow(IntPtr window, IntPtr arg);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        public uint Size;
        public string Reserved, Desktop, Title;
        public uint X, Y, Width, Height, CharsX, CharsY, Fill, Flags;
        public ushort ShowWindow, ReservedBytes;
        public IntPtr ReservedData, StdInput, StdOutput, StdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo
    {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicJobLimits
    {
        public long PerProcessUserTime, PerJobUserTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedJobLimits
    {
        public BasicJobLimits Basic;
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct HighContrast
    {
        public uint Size, Flags;
        public IntPtr Scheme;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect
    {
        public int Left, Top, Right, Bottom;
        public Rectangle AsRectangle()
        {
            return Rectangle.FromLTRB(Left, Top, Right, Bottom);
        }
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateDesktopW(string name, string device, IntPtr mode, uint flags, uint access, IntPtr security);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetThreadDesktop(IntPtr desktop);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")]
    private static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool GetUserObjectInformationW(IntPtr handle, int index, StringBuilder buffer, uint bytes, out uint required);
    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")]
    private static extern bool ReadMotion(uint action, uint size, out int value, uint flags);
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")]
    private static extern bool ReadContrast(uint action, uint size, ref HighContrast value, uint flags);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool EnumDesktopWindows(IntPtr desktop, EnumWindow callback, IntPtr parameter);
    [DllImport("user32.dll")]
    private static extern bool EnumChildWindows(IntPtr parent, EnumWindow callback, IntPtr parameter);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")]
    private static extern IntPtr GetDlgItem(IntPtr window, int item);
    [DllImport("user32.dll")]
    private static extern int GetDlgCtrlID(IntPtr control);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassNameW(IntPtr window, StringBuilder output, int capacity);
    [DllImport("user32.dll")]
    private static extern int GetWindowLongW(IntPtr window, int index);
    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")]
    private static extern bool PrintWindow(IntPtr window, IntPtr destination, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, UIntPtr wParam, StringBuilder text,
        uint flags, uint milliseconds, out UIntPtr result);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")]
    private static extern IntPtr SendMessageValue(IntPtr window, uint message, UIntPtr wParam, IntPtr lParam,
        uint flags, uint milliseconds, out UIntPtr result);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostMessageW(IntPtr window, uint message, UIntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcessW(string executable, StringBuilder command, IntPtr processSecurity,
        IntPtr threadSecurity, bool inheritHandles, uint flags, IntPtr environment, string directory,
        ref StartupInfo startup, out ProcessInfo process);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObjectW(IntPtr security, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int informationClass,
        ref ExtendedJobLimits limits, uint bytes);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll")]
    private static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll")]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint code);

    private sealed class Control
    {
        public IntPtr Handle;
        public int Id, Style;
        public string Caption, WindowClass;
        public Rectangle Bounds;
        public bool Enabled;
    }

    private static string ObjectName(IntPtr handle)
    {
        StringBuilder name = new StringBuilder(256);
        uint required;
        if (!GetUserObjectInformationW(handle, 2, name, 512, out required))
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Cannot identify the desktop or window station.");
        return name.ToString();
    }

    private static void AssertDifferentInputDesktop(string expected)
    {
        IntPtr input = OpenInputDesktop(0, false, DesktopReadObjects);
        if (input == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not verify the original input desktop.");
        try
        {
            if (String.Equals(ObjectName(input), expected, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("The disposable desktop was unexpectedly selected for input.");
        }
        finally { CloseDesktop(input); }
    }

    private static string ClassName(IntPtr window)
    {
        StringBuilder name = new StringBuilder(128);
        GetClassNameW(window, name, name.Capacity);
        return name.ToString();
    }

    private static string Text(IntPtr window)
    {
        StringBuilder text = new StringBuilder(512);
        UIntPtr result;
        SendMessageTimeoutW(window, WmGetText, (UIntPtr)text.Capacity, text, AbortIfHung, 200, out result);
        return text.ToString().Replace("&", "").Trim();
    }

    private static Rectangle WindowBounds(IntPtr window)
    {
        Rect rect;
        return GetWindowRect(window, out rect) ? rect.AsRectangle() : Rectangle.Empty;
    }

    private static List<Control> Controls(IntPtr window)
    {
        List<Control> result = new List<Control>();
        Rectangle bounds = WindowBounds(window);
        EnumChildWindows(window, delegate(IntPtr control, IntPtr unused)
        {
            if (!IsWindowVisible(control)) return true;
            Rectangle relative = WindowBounds(control);
            relative.Offset(-bounds.Left, -bounds.Top);
            result.Add(new Control {
                Handle = control, Id = GetDlgCtrlID(control), Style = GetWindowLongW(control, -16),
                Caption = Text(control), WindowClass = ClassName(control), Enabled = IsWindowEnabled(control), Bounds = relative,
            });
            return true;
        }, IntPtr.Zero);
        return result;
    }

    private static IntPtr ReadyWindow(IntPtr desktop, uint pid, IntPtr process)
    {
        Stopwatch deadline = Stopwatch.StartNew();
        while (deadline.ElapsedMilliseconds < 7000)
        {
            if (WaitForSingleObject(process, 0) == 0) throw new InvalidOperationException("Preview process exited before drawing its wizard.");
            IntPtr ready = IntPtr.Zero;
            EnumDesktopWindows(desktop, delegate(IntPtr current, IntPtr unused)
            {
                uint owner;
                GetWindowThreadProcessId(current, out owner);
                if (owner == pid && IsWindowVisible(current) && ClassName(current) == "#32770" &&
                    GetDlgItem(current, 1) != IntPtr.Zero && WindowBounds(current).Width >= 320)
                {
                    ready = current;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            if (ready != IntPtr.Zero) return ready;
            Thread.Sleep(35);
        }
        throw new TimeoutException("The owned NSIS wizard did not open on the private desktop.");
    }

    private static void AwaitCaption(IntPtr window, string caption)
    {
        Stopwatch timer = Stopwatch.StartNew();
        while (timer.ElapsedMilliseconds < 7000)
        {
            if (Controls(window).Exists(item => item.Caption.IndexOf(caption, StringComparison.OrdinalIgnoreCase) >= 0)) return;
            Thread.Sleep(50);
        }
        throw new TimeoutException("The expected test page did not appear: " + caption + "\nObserved controls: " +
            String.Join(" | ", Controls(window).ConvertAll(item => item.Caption).FindAll(text => text.Length > 0)));
    }

    private static void Advance(IntPtr window)
    {
        IntPtr button = GetDlgItem(window, 1);
        if (button == IntPtr.Zero || !IsWindowVisible(button) || !IsWindowEnabled(button))
            throw new InvalidOperationException("The private preview's Next button is unavailable.");
        if (!PostMessageW(window, WmCommand, (UIntPtr)1, button))
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not advance the isolated preview.");
    }

    private static Bitmap Capture(IntPtr window)
    {
        Rectangle bounds = WindowBounds(window);
        if (bounds.Width < 320 || bounds.Height < 220 || bounds.Width > 1600 || bounds.Height > 1200)
            throw new InvalidOperationException("Unexpected private preview dimensions: " + bounds);
        foreach (int mode in new[] { 2, 0, -1 })
        {
            Bitmap image = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppRgb);
            bool captured;
            using (Graphics graphics = Graphics.FromImage(image))
            {
                graphics.Clear(Unpainted);
                IntPtr hdc = graphics.GetHdc();
                try
                {
                    if (mode >= 0) captured = PrintWindow(window, hdc, (uint)mode);
                    else
                    {
                        UIntPtr ignored;
                        captured = SendMessageValue(window, WmPrint, (UIntPtr)(ulong)hdc.ToInt64(), new IntPtr(31),
                            AbortIfHung, 800, out ignored) != IntPtr.Zero;
                    }
                }
                finally { graphics.ReleaseHdc(hdc); }
            }
            if (captured && HasRaster(image))
            {
                Rectangle painted = PaintedExtent(image);
                if (painted.Width == image.Width && painted.Height == image.Height) return image;
                using (image) return image.Clone(painted, PixelFormat.Format32bppRgb);
            }
            image.Dispose();
        }
        throw new InvalidOperationException("Windows returned an empty raster for the private NSIS window.");
    }

    private static bool HasRaster(Bitmap image)
    {
        HashSet<int> colors = new HashSet<int>();
        for (int y = 28; y < image.Height - 12; y += 9)
        for (int x = 8; x < image.Width - 8; x += 9)
        {
            int pixel = image.GetPixel(x, y).ToArgb();
            if (pixel == Unpainted.ToArgb()) continue;
            colors.Add(pixel);
            if (colors.Count >= 16) return true;
        }
        return false;
    }

    private static Rectangle PaintedExtent(Bitmap image)
    {
        int sentinel = Unpainted.ToArgb();
        int right = 0;
        int bottom = 0;
        for (int x = image.Width - 1; x >= 0 && right == 0; x--)
        for (int y = 12; y < image.Height; y += 11)
            if (image.GetPixel(x, y).ToArgb() != sentinel) { right = x + 1; break; }
        for (int y = image.Height - 1; y >= 0 && bottom == 0; y--)
        for (int x = 8; x < image.Width; x += 11)
            if (image.GetPixel(x, y).ToArgb() != sentinel) { bottom = y + 1; break; }
        if (right < 320 || bottom < 220) throw new InvalidOperationException("The native wizard raster was clipped.");
        return Rectangle.FromLTRB(0, 0, right, bottom);
    }

    private static void ScaleControls(List<Control> controls, Rectangle window, Size raster)
    {
        double horizontal = raster.Width / (double)window.Width;
        double vertical = raster.Height / (double)window.Height;
        foreach (Control control in controls)
        {
            Rectangle bounds = control.Bounds;
            control.Bounds = Rectangle.FromLTRB(
                (int)Math.Round(bounds.Left * horizontal), (int)Math.Round(bounds.Top * vertical),
                (int)Math.Round(bounds.Right * horizontal), (int)Math.Round(bounds.Bottom * vertical));
        }
    }

    private static void PrintRecord(params object[] values)
    {
        string[] columns = Array.ConvertAll(values, value => Convert.ToString(value, CultureInfo.InvariantCulture));
        Console.WriteLine(String.Join("\t", columns));
    }

    private static string Encode(string value)
    {
        return Convert.ToBase64String(Encoding.UTF8.GetBytes(value));
    }

    private static Rectangle AnimationRegion(Bitmap image, List<Control> controls, out bool animationControl)
    {
        Control picture = null;
        foreach (Control control in controls)
            if (control.WindowClass == "Static" && (control.Style & 31) == 14 && control.Bounds.Left > image.Width / 4 &&
                control.Bounds.Top > image.Height / 3 && control.Bounds.Width >= 80 && control.Bounds.Height >= 30 &&
                control.Bounds.Height < image.Height / 3 &&
                (picture == null || control.Bounds.Width > picture.Bounds.Width)) picture = control;
        animationControl = picture != null;
        Rectangle bounds = picture == null
            ? Rectangle.FromLTRB(image.Width / 3, image.Height / 2, image.Width * 94 / 100, image.Height * 83 / 100)
            : picture.Bounds;
        return Rectangle.Intersect(bounds, new Rectangle(Point.Empty, image.Size));
    }

    private static string RegionDigest(Bitmap image, Rectangle bounds)
    {
        using (Bitmap region = image.Clone(bounds, PixelFormat.Format32bppRgb))
        using (MemoryStream bytes = new MemoryStream())
        using (SHA256 hash = SHA256.Create())
        {
            region.Save(bytes, ImageFormat.Bmp);
            return BitConverter.ToString(hash.ComputeHash(bytes.ToArray())).Replace("-", "").ToLowerInvariant();
        }
    }

    private static Rectangle AnimationFootprint(Bitmap frame, Rectangle bounds)
    {
        int firstX = bounds.Right, lastX = bounds.Left - 1;
        int firstY = bounds.Bottom, lastY = bounds.Top - 1;
        for (int y = bounds.Top; y < bounds.Bottom; y++)
        {
            int ink = 0;
            int left = bounds.Right, right = bounds.Left - 1;
            for (int x = bounds.Left; x < bounds.Right; x++)
            {
                Color pixel = frame.GetPixel(x, y);
                if (pixel.ToArgb() == Unpainted.ToArgb() ||
                    Math.Abs(pixel.R - 28) + Math.Abs(pixel.G - 22) + Math.Abs(pixel.B - 53) < 44) continue;
                ink++;
                left = Math.Min(left, x);
                right = Math.Max(right, x);
            }
            if (ink < 4) continue;
            firstX = Math.Min(firstX, left);
            lastX = Math.Max(lastX, right);
            firstY = Math.Min(firstY, y);
            lastY = Math.Max(lastY, y);
        }
        return lastY < firstY ? Rectangle.Empty : Rectangle.FromLTRB(firstX, firstY, lastX + 1, lastY + 1);
    }

    private static double Luminance(Color color)
    {
        return .2126 * Linear(color.R) + .7152 * Linear(color.G) + .0722 * Linear(color.B);
    }

    private static double Linear(int component)
    {
        double srgb = component / 255.0;
        return srgb <= .04045 ? srgb / 12.92 : Math.Pow((srgb + .055) / 1.055, 2.4);
    }

    private static string PixelColor(Color color)
    {
        return color.R.ToString("X2") + color.G.ToString("X2") + color.B.ToString("X2");
    }

    private static void MeasureCheckbox(Bitmap image, Control control)
    {
        Rectangle bounds = Rectangle.Intersect(control.Bounds, new Rectangle(Point.Empty, image.Size));
        int glyphWidth = (int)Math.Ceiling(bounds.Height * .94);
        Rectangle label = Rectangle.FromLTRB(bounds.Left + glyphWidth, bounds.Top + 2, bounds.Right - 2, bounds.Bottom - 2);
        if (label.Width < 40 || label.Height < 10) throw new InvalidOperationException("The checkbox label has no measurable rectangle.");
        Dictionary<int, int> pixels = new Dictionary<int, int>();
        for (int y = label.Top; y < label.Bottom; y++)
        for (int x = label.Left; x < label.Right; x++)
        {
            int pixel = image.GetPixel(x, y).ToArgb();
            if (pixel == Unpainted.ToArgb()) continue;
            int count;
            pixels.TryGetValue(pixel, out count);
            pixels[pixel] = count + 1;
        }
        Color background = Color.Empty;
        int greatest = -1;
        foreach (KeyValuePair<int, int> pixel in pixels)
            if (pixel.Value > greatest) { greatest = pixel.Value; background = Color.FromArgb(pixel.Key); }
        if (background.IsEmpty) throw new InvalidOperationException("The native checkbox label raster is empty.");
        double backgroundLuminance = Luminance(background);
        List<KeyValuePair<Color, double>> inks = new List<KeyValuePair<Color, double>>();
        foreach (KeyValuePair<int, int> pixel in pixels)
        {
            if (pixel.Key == background.ToArgb() || pixel.Value < 6) continue;
            Color ink = Color.FromArgb(pixel.Key);
            double value = Luminance(ink);
            double contrast = (Math.Max(value, backgroundLuminance) + .05) / (Math.Min(value, backgroundLuminance) + .05);
            if (contrast >= 1.05) inks.Add(new KeyValuePair<Color, double>(ink, contrast));
        }
        inks.Sort((left, right) => right.Value.CompareTo(left.Value));
        UIntPtr check;
        SendMessageValue(control.Handle, BmGetCheck, UIntPtr.Zero, IntPtr.Zero, AbortIfHung, 200, out check);
        string fg = inks.Count == 0 ? "" : PixelColor(inks[0].Key);
        double ratio = inks.Count == 0 ? 0 : inks[0].Value;
        PrintRecord("checkbox", Encode(control.Caption), check.ToUInt32(), control.Enabled, bounds.Left, bounds.Top,
            bounds.Width, bounds.Height, PixelColor(background), fg, ratio.ToString("F3", CultureInfo.InvariantCulture));
    }

    private static void SamplePage(IntPtr window, string desktop, string evidence, string stage, bool captureCheckboxes)
    {
        List<Control> controls = null;
        Stopwatch time = Stopwatch.StartNew();
        for (int frame = 0; frame < 7; frame++)
        {
            AssertDifferentInputDesktop(desktop);
            using (Bitmap screenshot = Capture(window))
            {
                if (controls == null)
                {
                    controls = Controls(window);
                    ScaleControls(controls, WindowBounds(window), screenshot.Size);
                }
                bool animationControl;
                Rectangle sidebar = AnimationRegion(screenshot, controls, out animationControl);
                Rectangle footprint = animationControl ? AnimationFootprint(screenshot, sidebar) : Rectangle.Empty;
                Color first = screenshot.GetPixel(sidebar.Left + 6, sidebar.Top + 6);
                Color second = screenshot.GetPixel(sidebar.Left + sidebar.Width / 2, sidebar.Top + sidebar.Height / 2);
                PrintRecord("frame", stage, frame, time.ElapsedMilliseconds, screenshot.Width, screenshot.Height,
                    sidebar.Left, sidebar.Top, sidebar.Width, sidebar.Height, RegionDigest(screenshot, sidebar),
                    PixelColor(first), PixelColor(second), animationControl, footprint.Width, footprint.Height);
                screenshot.Save(Path.Combine(evidence, stage + "-" + frame + ".png"), ImageFormat.Png);
                if (captureCheckboxes && frame == 0)
                    foreach (Control control in controls)
                        if (control.WindowClass == "Button" && ((control.Style & 15) == 2 || (control.Style & 15) == 3))
                            MeasureCheckbox(screenshot, control);
            }
            Thread.Sleep(115);
        }
    }

    private static void StartPreview(IntPtr desktop, string qualifiedDesktop, string executable, string stage, string evidence)
    {
        bool uninstall = stage == "uninstall";
        string command = "\"" + executable + "\"" + (uninstall ? " _?=" + Path.GetDirectoryName(executable) : "");
        StartupInfo startup = new StartupInfo { Size = (uint)Marshal.SizeOf(typeof(StartupInfo)), Desktop = qualifiedDesktop };
        ProcessInfo process;
        if (!CreateProcessW(executable, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, false, CreateSuspended,
            IntPtr.Zero, Path.GetDirectoryName(executable), ref startup, out process))
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not start the inert NSIS fixture.");
        IntPtr job = IntPtr.Zero;
        try
        {
            job = CreateJobObjectW(IntPtr.Zero, null);
            ExtendedJobLimits limits = new ExtendedJobLimits { Basic = new BasicJobLimits { Flags = KillOnJobClose } };
            if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedJobLimits))) ||
                !AssignProcessToJobObject(job, process.Process))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not bound the fixture process to its kill-on-close job.");
            if (ResumeThread(process.Thread) == UInt32.MaxValue)
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not initialize the job-owned fixture process.");
            IntPtr wizard = ReadyWindow(desktop, process.ProcessId, process.Process);
            string desktopName = ObjectName(desktop);
            PrintRecord("wizard", stage, process.ProcessId, Encode(desktopName), Encode(Text(wizard)));
            AwaitCaption(wizard, uninstall ? "Avinstallera Sapifortis" : "Installera Sapifortis");
            SamplePage(wizard, desktopName, evidence, stage + "-welcome", false);
            Advance(wizard);
            AwaitCaption(wizard, uninstall ? "Avslutar avinstallationsguiden" : "Sapifortis är redo");
            SamplePage(wizard, desktopName, evidence, stage + "-finish", !uninstall);
            Advance(wizard);
            if (WaitForSingleObject(process.Process, 4000) != 0)
                throw new TimeoutException("The private wizard did not close after Finish.");
            uint exit;
            GetExitCodeProcess(process.Process, out exit);
            PrintRecord("exit", stage, exit);
            if (exit != 0) throw new InvalidOperationException("The private wizard exited unsuccessfully.");
        }
        finally
        {
            if (job != IntPtr.Zero) CloseHandle(job);
            if (WaitForSingleObject(process.Process, 1200) != 0) TerminateProcess(process.Process, 97);
            CloseHandle(process.Thread);
            CloseHandle(process.Process);
        }
    }

    public static int Main(string[] arguments)
    {
        IntPtr desktop = IntPtr.Zero;
        IntPtr previousDesktop = IntPtr.Zero;
        try
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            if (arguments.Length != 2) throw new ArgumentException("Expected a fixture directory and an evidence directory.");
            string fixture = Path.GetFullPath(arguments[0]);
            string temp = Path.GetFullPath(Path.GetTempPath()).TrimEnd('\\');
            if (!String.Equals(Path.GetDirectoryName(fixture), temp, StringComparison.OrdinalIgnoreCase) ||
                !Path.GetFileName(fixture).StartsWith("sapifortis-nsis-visual-", StringComparison.Ordinal))
                throw new ArgumentException("The fixture must be a dedicated Sapifortis temporary directory.");
            string evidence = Path.GetFullPath(arguments[1]);
            string preview = Path.Combine(fixture, "preview-install.exe");
            if (!File.Exists(preview)) throw new FileNotFoundException("The inert fixture is missing.", preview);
            SetProcessDPIAware();
            string name = "SapifortisPreview-" + Guid.NewGuid().ToString("N");
            string station = ObjectName(GetProcessWindowStation());
            previousDesktop = GetThreadDesktop(GetCurrentThreadId());
            desktop = CreateDesktopW(name, null, IntPtr.Zero, 0,
                DesktopReadObjects | DesktopCreateWindow | DesktopWriteObjects | DesktopEnumerate, IntPtr.Zero);
            if (desktop == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not create the private desktop.");
            if (GetThreadDesktop(GetCurrentThreadId()) != desktop && !SetThreadDesktop(desktop))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not attach the capture thread to its private desktop.");
            AssertDifferentInputDesktop(name);
            int motion;
            HighContrast contrast = new HighContrast { Size = (uint)Marshal.SizeOf(typeof(HighContrast)) };
            PrintRecord("motion", ReadMotion(0x1042, 0, out motion, 0), motion,
                ReadContrast(0x0042, contrast.Size, ref contrast, 0), (contrast.Flags & 1) != 0);
            StartPreview(desktop, station + "\\" + name, preview, "install", evidence);
            StartPreview(desktop, station + "\\" + name, Path.Combine(fixture, "preview-uninstall.exe"), "uninstall", evidence);
            AssertDifferentInputDesktop(name);
            PrintRecord("isolated", true);
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.ToString());
            return 1;
        }
        finally
        {
            if (previousDesktop != IntPtr.Zero) SetThreadDesktop(previousDesktop);
            if (desktop != IntPtr.Zero) CloseDesktop(desktop);
        }
    }
}
