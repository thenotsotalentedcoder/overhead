import type { CapacitorConfig } from '@capacitor/cli';

// The Android app: the same display, with the tracker running inside it (web/local/hub.ts).
const config: CapacitorConfig = {
  appId: 'app.overhead.display',
  appName: 'Overhead',
  webDir: 'dist',
  android: {
    // the display is pure black; no white flash while the page loads
    backgroundColor: '#000000',
  },
  plugins: {
    // FR24 and weather are called through CapacitorHttp explicitly (local/hub.ts); the page's own fetch stays
    // untouched so bundled files and jsDelivr keep loading the normal way.
    CapacitorHttp: { enabled: false },
    // Draw edge to edge, under the camera cut-out. The page keeps its own margins (wider than any cut-out), so
    // Capacitor must not pad the window: on older WebViews (e.g. 116 on a Galaxy A10) that padding showed as a bar.
    SystemBars: { insetsHandling: 'disable', hidden: true },
  },
};

export default config;
