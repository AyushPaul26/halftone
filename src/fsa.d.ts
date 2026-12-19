// Browser APIs Halftone uses that TypeScript's DOM lib doesn't describe yet (Chromium-only today).
// Every use is feature-checked at run time.
interface FilePickerAcceptType { description?: string; accept: Record<string, string[]>; }
interface OpenFilePickerOptions { multiple?: boolean; types?: FilePickerAcceptType[]; excludeAcceptAllOption?: boolean; id?: string; startIn?: FileSystemHandle | string; }
interface SaveFilePickerOptions { suggestedName?: string; types?: FilePickerAcceptType[]; excludeAcceptAllOption?: boolean; id?: string; startIn?: FileSystemHandle | string; }
interface FileSystemHandlePermissionDescriptor { mode?: 'read' | 'readwrite'; }

interface FileSystemHandle {
  queryPermission?(d?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
  requestPermission?(d?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
}
interface Window {
  showOpenFilePicker?(o?: OpenFilePickerOptions): Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?(o?: SaveFilePickerOptions): Promise<FileSystemFileHandle>;
  launchQueue?: { setConsumer(fn: (p: { files: readonly FileSystemHandle[] }) => void): void };
}
interface DataTransferItem {
  getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
}
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
