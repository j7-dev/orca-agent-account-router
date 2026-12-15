// Only the parts of Node the worker uses, so the plugin type-checks without @types/node or a
// node_modules folder. The worker runs in Orca's Node process, which has all of these.
declare const process: { env: Record<string, string | undefined>; platform: string; execPath: string }

declare module 'node:child_process' {
  interface Readable {
    on(event: 'data', listener: (chunk: { toString(): string }) => void): void
  }
  interface ChildProcess {
    stdout: Readable
    stderr: Readable
    stdin: { write(data: string): boolean; end(): void } | null
    kill(): boolean
    on(event: 'error', listener: (err: Error) => void): void
    on(event: 'close', listener: (code: number | null) => void): void
  }
  export function spawn(
    command: string,
    args: string[],
    options: { cwd?: string; env?: Record<string, string | undefined>; stdio?: string[]; windowsVerbatimArguments?: boolean }
  ): ChildProcess
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean
}

declare module 'node:fs/promises' {
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function readdir(path: string): Promise<string[]>
  export function mkdtemp(prefix: string): Promise<string>
  export function rm(path: string, options: { recursive?: boolean; force?: boolean }): Promise<void>
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}

declare module 'node:path' {
  interface PlatformPath {
    delimiter: string
    join(...parts: string[]): string
    dirname(path: string): string
  }
  export const delimiter: string
  export function join(...parts: string[]): string
  export function dirname(path: string): string
  /** Windows paths on any platform (testkit's winBox). */
  export const win32: PlatformPath
  export const posix: PlatformPath
}
