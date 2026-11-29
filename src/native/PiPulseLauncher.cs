using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("PiPulse Studio")]
[assembly: AssemblyDescription("PiPulse Studio — Windows Desktop Control Center for Raspberry Pi")]
[assembly: AssemblyCompany("PiPulse Studio")]
[assembly: AssemblyProduct("PiPulse Studio")]
[assembly: AssemblyVersion("2.0.0.0")]
[assembly: AssemblyFileVersion("2.0.0.0")]

namespace PiPulseStudio
{
    public class PiPulseTrayContext : ApplicationContext
    {
        private readonly string _baseDir;
        private readonly string _serverUrl = "http://127.0.0.1:3847";
        private readonly int _port = 3847;
        private NotifyIcon _trayIcon;
        private Process _nodeProcess;
        private bool _startedByUs;

        public PiPulseTrayContext(string baseDir, bool noTray)
        {
            _baseDir = baseDir;

            EnsureBackendRunning();
            LaunchAppWindow();

            if (noTray)
            {
                return;
            }

            InitializeTrayIcon();
        }

        private void InitializeTrayIcon()
        {
            Icon appIcon = null;
            try
            {
                appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                string icoPath = Path.Combine(_baseDir, "assets", "pipulse.ico");
                if (File.Exists(icoPath))
                {
                    appIcon = new Icon(icoPath);
                }
            }

            ContextMenu menu = new ContextMenu();
            MenuItem openItem = new MenuItem("Open PiPulse Studio Window", (s, e) => LaunchAppWindow());
            openItem.DefaultItem = true;

            MenuItem browserItem = new MenuItem("Open in Default Browser", (s, e) =>
            {
                try
                {
                    EnsureBackendRunning();
                    Process.Start(_serverUrl);
                }
                catch { }
            });

            MenuItem restartItem = new MenuItem("Restart Backend Server", (s, e) =>
            {
                StopBackendServer();
                Thread.Sleep(250);
                EnsureBackendRunning();
                if (_trayIcon != null)
                {
                    _trayIcon.ShowBalloonTip(2000, "PiPulse Studio", "Backend server restarted on port 3847.", ToolTipIcon.Info);
                }
            });

            MenuItem exitItem = new MenuItem("Exit PiPulse Studio (Stop Server)", (s, e) =>
            {
                ExitApplication();
            });

            menu.MenuItems.Add(openItem);
            menu.MenuItems.Add(browserItem);
            menu.MenuItems.Add("-");
            menu.MenuItems.Add(restartItem);
            menu.MenuItems.Add("-");
            menu.MenuItems.Add(exitItem);

            _trayIcon = new NotifyIcon
            {
                Icon = appIcon ?? SystemIcons.Application,
                Text = "PiPulse Studio — Raspberry Pi Control Center",
                ContextMenu = menu,
                Visible = true
            };

            _trayIcon.DoubleClick += (s, e) => LaunchAppWindow();
        }

        public bool IsBackendListening()
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(_serverUrl + "/api/status");
                req.Method = "GET";
                req.Timeout = 600;
                req.ReadWriteTimeout = 600;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        private string ResolveNodeExecutable()
        {
            string[] candidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe")
            };

            foreach (string candidate in candidates)
            {
                if (!string.IsNullOrEmpty(candidate) && File.Exists(candidate))
                {
                    return candidate;
                }
            }

            return "node.exe";
        }

        public void EnsureBackendRunning()
        {
            if (IsBackendListening())
            {
                return;
            }

            string serverScript = Path.Combine(_baseDir, "src", "backend", "server.js");
            if (!File.Exists(serverScript))
            {
                MessageBox.Show(
                    "Could not find src\\backend\\server.js in:\n" + _baseDir,
                    "PiPulse Studio Error",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = ResolveNodeExecutable(),
                    Arguments = "\"" + serverScript + "\"",
                    WorkingDirectory = _baseDir,
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    WindowStyle = ProcessWindowStyle.Hidden
                };

                _nodeProcess = Process.Start(psi);
                _startedByUs = true;
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Failed to start Node.js backend:\n" + ex.Message,
                    "PiPulse Studio Error",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }

            // Wait up to 4 seconds (polling every 100ms) for port 3847 to respond
            for (int i = 0; i < 40; i++)
            {
                if (IsBackendListening())
                {
                    break;
                }
                Thread.Sleep(100);
            }
        }

        public void LaunchAppWindow()
        {
            EnsureBackendRunning();

            // 1. Check local Electron binary first
            string electronExe = Path.Combine(_baseDir, "node_modules", "electron", "dist", "electron.exe");
            if (File.Exists(electronExe))
            {
                try
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = electronExe,
                        Arguments = "\"" + _baseDir + "\"",
                        WorkingDirectory = _baseDir,
                        UseShellExecute = false
                    });
                    return;
                }
                catch { }
            }

            // 2. Check Microsoft Edge App Mode (Chromium desktop window, no URL bar)
            string[] edgePaths = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft", "Edge", "Application", "msedge.exe")
            };

            foreach (string edgeExe in edgePaths)
            {
                if (File.Exists(edgeExe))
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = edgeExe,
                            Arguments = "--app=" + _serverUrl + " --window-size=1440,900",
                            UseShellExecute = false
                        });
                        return;
                    }
                    catch { }
                }
            }

            // 3. Check Google Chrome App Mode
            string[] chromePaths = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Google", "Chrome", "Application", "chrome.exe")
            };

            foreach (string chromeExe in chromePaths)
            {
                if (File.Exists(chromeExe))
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = chromeExe,
                            Arguments = "--app=" + _serverUrl + " --window-size=1440,900",
                            UseShellExecute = false
                        });
                        return;
                    }
                    catch { }
                }
            }

            // 4. Fallback to default browser
            try
            {
                Process.Start(_serverUrl);
            }
            catch { }
        }

        public void StopBackendServer()
        {
            try
            {
                if (_nodeProcess != null && !_nodeProcess.HasExited)
                {
                    _nodeProcess.Kill();
                    _nodeProcess.WaitForExit(1500);
                }
            }
            catch { }

            // Also ensure any listener on port 3847 is stopped if requested
            if (_startedByUs)
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = "cmd.exe",
                        Arguments = "/c for /f \"tokens=5\" %a in ('netstat -aon ^| findstr :" + _port + " ^| findstr LISTENING') do taskkill /F /PID %a >nul 2>&1",
                        CreateNoWindow = true,
                        UseShellExecute = false,
                        WindowStyle = ProcessWindowStyle.Hidden
                    };
                    using (Process p = Process.Start(psi))
                    {
                        if (p != null) p.WaitForExit(1500);
                    }
                }
                catch { }
            }
        }

        private void ExitApplication()
        {
            if (_trayIcon != null)
            {
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
                _trayIcon = null;
            }

            StopBackendServer();
            Application.Exit();
        }
    }

    public static class Program
    {
        [STAThread]
        public static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool noTray = false;
            if (args != null)
            {
                foreach (string arg in args)
                {
                    if (string.Equals(arg, "--no-tray", StringComparison.OrdinalIgnoreCase))
                    {
                        noTray = true;
                    }
                }
            }

            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');

            bool createdNew = false;
            using (Mutex mutex = new Mutex(true, "Local\\PiPulseStudioTrayAppMutex", out createdNew))
            {
                if (noTray || !createdNew)
                {
                    // Either --no-tray was requested or tray instance is already running:
                    // ensure server is up, launch a new app window, and exit this launcher process cleanly.
                    new PiPulseTrayContext(baseDir, true);
                    return;
                }

                PiPulseTrayContext ctx = new PiPulseTrayContext(baseDir, false);
                Application.Run(ctx);
            }
        }
    }
}
