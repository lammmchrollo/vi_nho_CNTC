using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;

internal static class WindowsTaskLauncher
{
    private static int Main(string[] args)
    {
        if (args.Length != 1 || !Path.IsPathRooted(args[0]) ||
            !string.Equals(Path.GetFileName(args[0]), "node.exe", StringComparison.OrdinalIgnoreCase))
        {
            return 2;
        }

        var startInfo = new ProcessStartInfo
        {
            FileName = args[0],
            Arguments = "--env-file-if-exists=.env --env-file-if-exists=.env.casso server.js",
            WorkingDirectory = Environment.CurrentDirectory,
            UseShellExecute = false,
            CreateNoWindow = true
        };

        try
        {
            using (var server = Process.Start(startInfo))
            {
                if (server == null) return 1;
                server.WaitForExit();
                return server.ExitCode;
            }
        }
        catch (Win32Exception)
        {
            return 1;
        }
    }
}
