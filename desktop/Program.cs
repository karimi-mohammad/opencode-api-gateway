namespace OpenCodeGateway;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();

        try
        {
            Application.Run(new MainForm());
        }
        catch (Exception error)
        {
            MessageBox.Show(
                $"The gateway window could not start:\n\n{error.Message}",
                "OpenCode API Gateway",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }
}
