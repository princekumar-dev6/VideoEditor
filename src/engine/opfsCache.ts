/**
 * Origin Private File System (OPFS) cache manager.
 * Stores processed audio & analysis artifacts locally in the browser
 * so regeneration and export never need to re-run heavy audio passes.
 * Falls back cleanly to an in-memory Map when OPFS is unavailable.
 */

const CACHE_DIR = 'autocut-cache';

class OpfsCacheManager {
  private memoryFallback = new Map<string, ArrayBuffer | string>();
  private opfsAvailable: boolean | null = null;

  async isSupported(): Promise<boolean> {
    if (this.opfsAvailable !== null) return this.opfsAvailable;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
        const root = await navigator.storage.getDirectory();
        await root.getDirectoryHandle(CACHE_DIR, { create: true });
        this.opfsAvailable = true;
        return true;
      }
    } catch {
      // OPFS blocked (e.g., private browsing or restricted iframe)
    }
    this.opfsAvailable = false;
    return false;
  }

  private async getCacheDir(): Promise<FileSystemDirectoryHandle | null> {
    if (!(await this.isSupported())) return null;
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle(CACHE_DIR, { create: true });
  }

  async writeFloat32Array(key: string, data: Float32Array): Promise<void> {
    const dir = await this.getCacheDir();
    const copy = new ArrayBuffer(data.byteLength);
    new Float32Array(copy).set(data);

    if (!dir) {
      this.memoryFallback.set(key, copy);
      return;
    }

    const handle = await dir.getFileHandle(key, { create: true });
    const writable = await handle.createWritable();
    await writable.write(copy);
    await writable.close();
  }

  async readFloat32Array(key: string): Promise<Float32Array | null> {
    const dir = await this.getCacheDir();
    if (!dir) {
      const mem = this.memoryFallback.get(key);
      return mem instanceof ArrayBuffer ? new Float32Array(mem) : null;
    }

    try {
      const handle = await dir.getFileHandle(key);
      const file = await handle.getFile();
      const buffer = await file.arrayBuffer();
      return new Float32Array(buffer);
    } catch {
      return null;
    }
  }

  async writeJson<T>(key: string, value: T): Promise<void> {
    const json = JSON.stringify(value);
    const dir = await this.getCacheDir();
    if (!dir) {
      this.memoryFallback.set(key, json);
      return;
    }

    const handle = await dir.getFileHandle(key, { create: true });
    const writable = await handle.createWritable();
    await writable.write(json);
    await writable.close();
  }

  async readJson<T>(key: string): Promise<T | null> {
    const dir = await this.getCacheDir();
    if (!dir) {
      const mem = this.memoryFallback.get(key);
      return typeof mem === 'string' ? (JSON.parse(mem) as T) : null;
    }

    try {
      const handle = await dir.getFileHandle(key);
      const file = await handle.getFile();
      const text = await file.text();
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  }

  async clearProject(prefix: string): Promise<void> {
    for (const key of Array.from(this.memoryFallback.keys())) {
      if (key.startsWith(prefix)) this.memoryFallback.delete(key);
    }

    const dir = await this.getCacheDir();
    if (!dir) return;

    try {
      // Iterate entries if supported in the browser
      const iterableDir = dir as FileSystemDirectoryHandle & {
        keys?: () => AsyncIterableIterator<string>;
      };
      if (typeof iterableDir.keys === 'function') {
        for await (const name of iterableDir.keys()) {
          if (name.startsWith(prefix)) {
            await dir.removeEntry(name);
          }
        }
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

export const opfsCache = new OpfsCacheManager();
