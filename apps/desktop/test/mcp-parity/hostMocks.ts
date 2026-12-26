import { vi } from 'vitest'

// For specs that need only the definitions of the MCP tools: every host behind the tools is empty.
// Import this file before the server.
vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0' },
  BrowserWindow: {},
  nativeImage: {}
}))
vi.mock('../../src/main/settings.compatibility', () => ({ settingsManager: {} }))
vi.mock('../../src/main/lib/agent-artifacts', () => ({}))
vi.mock('../../src/main/lib/agent-capability-host', () => ({ getAgentSettings: vi.fn() }))
vi.mock('../../src/main/lib/agent-chat-runner', () => ({}))
vi.mock('../../src/main/lib/agent-chat-store', () => ({}))
vi.mock('../../src/main/lib/agent-composer', () => ({}))
vi.mock('../../src/main/lib/agent-image-attachments', () => ({}))
vi.mock('../../src/main/lib/agent-management-host', () => ({}))
vi.mock('../../src/main/lib/ai-prompt-runner', () => ({}))
vi.mock('../../src/main/lib/ai-store', () => ({}))
vi.mock('../../src/main/lib/app-report', () => ({}))
vi.mock('../../src/main/lib/auth-client', () => ({}))
vi.mock('../../src/main/lib/cloud-device', () => ({}))
vi.mock('../../src/main/lib/download-facade', () => ({}))
vi.mock('../../src/main/lib/download-metadata', () => ({}))
vi.mock('../../src/main/lib/download-picture', () => ({}))
vi.mock('../../src/main/lib/export-video-subtitles', () => ({}))
vi.mock('../../src/main/lib/extension-cookies', () => ({}))
vi.mock('../../src/main/lib/history-manager', () => ({}))
vi.mock('../../src/main/lib/markdown-pdf', () => ({}))
vi.mock('../../src/main/lib/mermaid-diagrams', () => ({}))
vi.mock('../../src/main/lib/parties/PartyOperations', () => ({}))
vi.mock('../../src/main/lib/settings-host', () => ({}))
vi.mock('../../src/main/lib/share-capture-window', () => ({}))
vi.mock('../../src/main/lib/share-image-split', () => ({}))
vi.mock('../../src/main/lib/subscriptions-host', () => ({}))
vi.mock('../../src/main/lib/task-queue-host', () => ({}))
vi.mock('../../src/main/lib/transcript-host', () => ({}))
vi.mock('../../src/main/lib/ytdlp-kernel-host', () => ({}))
vi.mock('../../src/main/lib/legacy/LocalVideos.driver', () => ({}))
vi.mock('../../src/main/lib/legacy/McpBrowserCookies.entry', () => ({}))
vi.mock('../../src/main/lib/legacy/McpFiles.entry', () => ({}))
vi.mock('../../src/main/lib/legacy/OnlyFansRecovery.entry', () => ({}))
vi.mock('../../src/main/utils/logger', () => ({ scopedLoggers: {} }))
