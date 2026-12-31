import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.toolverse.app',
  appName: 'Toolverse',
  webDir: 'out',
  backgroundColor: '#0f172a',
  android: {
    backgroundColor: '#0f172a',
    allowMixedContent: true,
  },
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
    StatusBar: {
      backgroundColor: '#070a14',
    },
  },
};

export default config;
