namespace WarframeCompanion.Desktop;

// Called only on the UI thread. Photino creates the native window before its
// WebView is usable. Updates are complete snapshots, so only the newest matters.
internal sealed class OverlayDelivery<TWindow>(Action<TWindow, string> send) where TWindow : class
{
    public TWindow? Window { get; private set; }
    private string? pending;

    public void Open(TWindow window, string payload)
    {
        Window = window;
        pending = payload;
    }

    public void Update(string payload)
    {
        if (Window is not { } window) return;
        if (pending != null) pending = payload;
        else send(window, payload);
    }

    public bool Ready(TWindow window)
    {
        if (!ReferenceEquals(Window, window) || pending is not { } payload) return false;
        pending = null;
        send(window, payload);
        // Native callbacks can re-enter the UI loop and close the window.
        return ReferenceEquals(Window, window);
    }

    public TWindow? Detach()
    {
        var old = Window;
        Window = null;
        pending = null;
        return old;
    }
}
