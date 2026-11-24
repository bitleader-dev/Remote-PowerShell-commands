export {}

declare module 'orca' {
  interface PluginRequests {
    ping: { output: { version: string } }
  }
}
