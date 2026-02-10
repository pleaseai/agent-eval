/**
 * Cloudflare Sandbox backend implementation.
 * Communicates with a user-deployed Cloudflare Worker proxy
 * that wraps the @cloudflare/sandbox SDK.
 */

import type { Sandbox } from './types.js';
import type { CommandResult, SandboxFile } from './sandbox.js';

/**
 * Default working directory in Cloudflare containers.
 */
const CF_WORKDIR = '/workspace';

/**
 * Default timeout for HTTP requests to the proxy (30 seconds).
 */
const DEFAULT_REQUEST_TIMEOUT = 30000;

/**
 * Default timeout for command execution (10 minutes).
 */
const DEFAULT_COMMAND_TIMEOUT = 600000;

/**
 * Options for creating a Cloudflare sandbox.
 */
export interface CloudflareSandboxOptions {
  /** Timeout in milliseconds */
  timeout?: number;
  /** Runtime environment */
  runtime?: 'node20' | 'node24';
  /** Base URL of the Cloudflare Worker proxy */
  proxyUrl?: string;
  /** API token for authenticating with the proxy */
  apiToken?: string;
}

/**
 * Cloudflare Sandbox manager.
 * Communicates with a Cloudflare Worker proxy to manage sandbox containers.
 */
export class CloudflareSandboxManager implements Sandbox {
  private proxyUrl: string;
  private apiToken: string;
  private _sandboxId: string = '';
  private _workingDirectory: string = CF_WORKDIR;
  private timeout: number;

  constructor(options: CloudflareSandboxOptions = {}) {
    this.proxyUrl = (
      options.proxyUrl ?? process.env.CLOUDFLARE_SANDBOX_URL ?? ''
    ).replace(/\/$/, '');
    this.apiToken =
      options.apiToken ?? process.env.CLOUDFLARE_API_TOKEN ?? '';
    this.timeout = options.timeout ?? DEFAULT_COMMAND_TIMEOUT;

    if (!this.proxyUrl) {
      throw new Error(
        'CLOUDFLARE_SANDBOX_URL is required (set env var or pass proxyUrl option)'
      );
    }
  }

  /**
   * Create and initialize a new Cloudflare sandbox.
   */
  static async create(
    options: CloudflareSandboxOptions = {}
  ): Promise<CloudflareSandboxManager> {
    const manager = new CloudflareSandboxManager(options);
    await manager.initialize(options.runtime ?? 'node24');
    return manager;
  }

  /**
   * Initialize the sandbox by requesting a new container from the proxy.
   */
  private async initialize(runtime: string): Promise<void> {
    const response = await this.request('/sandbox', { runtime }) as {
      sandboxId: string;
      workingDirectory?: string;
    };
    this._sandboxId = response.sandboxId;
    if (response.workingDirectory) {
      this._workingDirectory = response.workingDirectory;
    }
  }

  /**
   * Get the sandbox ID.
   */
  get sandboxId(): string {
    return this._sandboxId;
  }

  /**
   * Run a command in the sandbox.
   */
  async runCommand(
    command: string,
    args: string[] = [],
    options: { env?: Record<string, string> } = {}
  ): Promise<CommandResult> {
    const response = await this.request(`/sandbox/${this._sandboxId}/exec`, {
      command,
      args,
      env: options.env,
      cwd: this._workingDirectory,
      timeout: this.timeout,
    }) as { stdout: string; stderr: string; exitCode: number };
    return response;
  }

  /**
   * Run a shell command (through bash).
   */
  async runShell(
    command: string,
    env?: Record<string, string>
  ): Promise<CommandResult> {
    return this.runCommand('bash', ['-c', command], { env });
  }

  /**
   * Read a file from the sandbox.
   */
  async readFile(path: string): Promise<string> {
    const response = await this.request(
      `/sandbox/${this._sandboxId}/readFile`,
      { path }
    ) as { content: string };
    return response.content;
  }

  /**
   * Check if a file exists in the sandbox.
   */
  async fileExists(path: string): Promise<boolean> {
    const response = await this.request(
      `/sandbox/${this._sandboxId}/exists`,
      { path }
    ) as { exists: boolean };
    return response.exists;
  }

  /**
   * Write files to the sandbox.
   */
  async writeFiles(files: Record<string, string>): Promise<void> {
    await this.request(`/sandbox/${this._sandboxId}/writeFiles`, {
      files,
    });
  }

  /**
   * Upload files to the sandbox.
   * Converts Buffer contents to base64 for HTTP transport.
   */
  async uploadFiles(files: SandboxFile[]): Promise<void> {
    const serializedFiles = files.map((f) => ({
      path: f.path,
      content:
        typeof f.content === 'string'
          ? f.content
          : Buffer.from(f.content).toString('base64'),
      encoding: typeof f.content === 'string' ? 'utf-8' : 'base64',
    }));
    await this.request(`/sandbox/${this._sandboxId}/uploadFiles`, {
      files: serializedFiles,
    });
  }

  /**
   * Get the working directory.
   */
  getWorkingDirectory(): string {
    return this._workingDirectory;
  }

  /**
   * Stop and clean up the sandbox.
   */
  async stop(): Promise<void> {
    try {
      await this.request(`/sandbox/${this._sandboxId}/stop`, {});
    } catch {
      // Sandbox may already be stopped
    }
  }

  /**
   * Make an authenticated request to the Cloudflare Worker proxy.
   */
  private async request(
    path: string,
    body: unknown
  ): Promise<Record<string, unknown>> {
    const url = `${this.proxyUrl}${path}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (this.apiToken) {
      headers['Authorization'] = `Bearer ${this.apiToken}`;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(
        path.includes('/exec') ? this.timeout + 5000 : DEFAULT_REQUEST_TIMEOUT
      ),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => 'Unknown error');
      throw new Error(
        `Cloudflare sandbox proxy error (${response.status}): ${errorText}`
      );
    }

    return (await response.json()) as Record<string, unknown>;
  }
}
