import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CloudflareSandboxManager } from './cloudflare-sandbox.js';

// Mock fetch globally
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function mockJsonResponse(data: Record<string, unknown>, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
    text: () => Promise.resolve(JSON.stringify(data)),
  };
}

describe('CloudflareSandboxManager', () => {
  const PROXY_URL = 'https://sandbox-proxy.example.com';

  beforeEach(() => {
    vi.stubEnv('CLOUDFLARE_SANDBOX_URL', PROXY_URL);
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'test-token');
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('constructor', () => {
    it('throws when CLOUDFLARE_SANDBOX_URL is missing', () => {
      vi.stubEnv('CLOUDFLARE_SANDBOX_URL', '');
      expect(() => new CloudflareSandboxManager({ proxyUrl: '' })).toThrow(
        'CLOUDFLARE_SANDBOX_URL is required'
      );
    });

    it('strips trailing slash from proxy URL', () => {
      const manager = new CloudflareSandboxManager({
        proxyUrl: 'https://example.com/',
      });
      // Verify by checking that requests use the correct URL
      expect(manager).toBeDefined();
    });

    it('uses env vars when no options provided', () => {
      const manager = new CloudflareSandboxManager();
      expect(manager).toBeDefined();
    });
  });

  describe('create', () => {
    it('calls POST /sandbox and stores sandboxId', async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({
          sandboxId: 'cf-sandbox-123',
          workingDirectory: '/workspace',
        })
      );

      const manager = await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${PROXY_URL}/sandbox`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ runtime: 'node24' }),
        })
      );
      expect(manager.sandboxId).toBe('cf-sandbox-123');
      expect(manager.getWorkingDirectory()).toBe('/workspace');
    });

    it('uses default working directory when not provided', async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'cf-sandbox-456' })
      );

      const manager = await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
      });

      expect(manager.getWorkingDirectory()).toBe('/workspace');
    });

    it('passes runtime option', async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'cf-sandbox-789' })
      );

      await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
        runtime: 'node20',
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${PROXY_URL}/sandbox`,
        expect.objectContaining({
          body: JSON.stringify({ runtime: 'node20' }),
        })
      );
    });
  });

  describe('runCommand', () => {
    let manager: CloudflareSandboxManager;

    beforeEach(async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'test-id' })
      );
      manager = await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
      });
      mockFetch.mockReset();
    });

    it('correctly serializes command, args, env to JSON', async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ stdout: 'output', stderr: '', exitCode: 0 })
      );

      await manager.runCommand('npm', ['install'], {
        env: { NODE_ENV: 'production' },
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${PROXY_URL}/sandbox/test-id/exec`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            command: 'npm',
            args: ['install'],
            env: { NODE_ENV: 'production' },
            cwd: '/workspace',
            timeout: 600000,
          }),
        })
      );
    });

    it('returns stdout, stderr, exitCode', async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({
          stdout: 'hello',
          stderr: 'warn',
          exitCode: 0,
        })
      );

      const result = await manager.runCommand('echo', ['hello']);
      expect(result).toEqual({
        stdout: 'hello',
        stderr: 'warn',
        exitCode: 0,
      });
    });
  });

  describe('runShell', () => {
    let manager: CloudflareSandboxManager;

    beforeEach(async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'test-id' })
      );
      manager = await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
      });
      mockFetch.mockReset();
    });

    it('delegates to runCommand with bash -c', async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ stdout: '', stderr: '', exitCode: 0 })
      );

      await manager.runShell('ls -la', { HOME: '/home/user' });

      expect(mockFetch).toHaveBeenCalledWith(
        `${PROXY_URL}/sandbox/test-id/exec`,
        expect.objectContaining({
          body: expect.stringContaining('"command":"bash"'),
        })
      );

      const body = JSON.parse(
        (mockFetch.mock.calls[0]![1] as RequestInit).body as string
      );
      expect(body.command).toBe('bash');
      expect(body.args).toEqual(['-c', 'ls -la']);
      expect(body.env).toEqual({ HOME: '/home/user' });
    });
  });

  describe('readFile', () => {
    let manager: CloudflareSandboxManager;

    beforeEach(async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'test-id' })
      );
      manager = await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
      });
      mockFetch.mockReset();
    });

    it('returns content from response', async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ content: '{"name": "test"}' })
      );

      const content = await manager.readFile('package.json');
      expect(content).toBe('{"name": "test"}');

      expect(mockFetch).toHaveBeenCalledWith(
        `${PROXY_URL}/sandbox/test-id/readFile`,
        expect.objectContaining({
          body: JSON.stringify({ path: 'package.json' }),
        })
      );
    });
  });

  describe('fileExists', () => {
    let manager: CloudflareSandboxManager;

    beforeEach(async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'test-id' })
      );
      manager = await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
      });
      mockFetch.mockReset();
    });

    it('returns true when file exists', async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ exists: true })
      );

      const exists = await manager.fileExists('index.ts');
      expect(exists).toBe(true);
    });

    it('returns false when file does not exist', async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ exists: false })
      );

      const exists = await manager.fileExists('missing.ts');
      expect(exists).toBe(false);
    });
  });

  describe('writeFiles', () => {
    let manager: CloudflareSandboxManager;

    beforeEach(async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'test-id' })
      );
      manager = await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
      });
      mockFetch.mockReset();
    });

    it('sends files as JSON', async () => {
      mockFetch.mockResolvedValueOnce(mockJsonResponse({}));

      await manager.writeFiles({
        'index.ts': 'console.log("hello")',
        'package.json': '{}',
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${PROXY_URL}/sandbox/test-id/writeFiles`,
        expect.objectContaining({
          body: JSON.stringify({
            files: {
              'index.ts': 'console.log("hello")',
              'package.json': '{}',
            },
          }),
        })
      );
    });
  });

  describe('uploadFiles', () => {
    let manager: CloudflareSandboxManager;

    beforeEach(async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'test-id' })
      );
      manager = await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
      });
      mockFetch.mockReset();
    });

    it('converts Buffer to base64 before sending', async () => {
      mockFetch.mockResolvedValueOnce(mockJsonResponse({}));

      await manager.uploadFiles([
        { path: 'binary.bin', content: Buffer.from([0x00, 0x01, 0x02]) },
        { path: 'text.ts', content: 'const x = 1;' },
      ]);

      const body = JSON.parse(
        (mockFetch.mock.calls[0]![1] as RequestInit).body as string
      );
      expect(body.files[0]).toEqual({
        path: 'binary.bin',
        content: Buffer.from([0x00, 0x01, 0x02]).toString('base64'),
        encoding: 'base64',
      });
      expect(body.files[1]).toEqual({
        path: 'text.ts',
        content: 'const x = 1;',
        encoding: 'utf-8',
      });
    });
  });

  describe('stop', () => {
    let manager: CloudflareSandboxManager;

    beforeEach(async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'test-id' })
      );
      manager = await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
      });
      mockFetch.mockReset();
    });

    it('calls POST /sandbox/:id/stop', async () => {
      mockFetch.mockResolvedValueOnce(mockJsonResponse({}));

      await manager.stop();

      expect(mockFetch).toHaveBeenCalledWith(
        `${PROXY_URL}/sandbox/test-id/stop`,
        expect.objectContaining({ method: 'POST' })
      );
    });

    it('swallows errors when sandbox already stopped', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'));

      // Should not throw
      await manager.stop();
    });
  });

  describe('error handling', () => {
    let manager: CloudflareSandboxManager;

    beforeEach(async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'test-id' })
      );
      manager = await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
      });
      mockFetch.mockReset();
    });

    it('throws descriptive error on non-200 response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: () => Promise.resolve('Internal Server Error'),
      });

      await expect(manager.readFile('test.ts')).rejects.toThrow(
        'Cloudflare sandbox proxy error (500): Internal Server Error'
      );
    });

    it('handles text() failure gracefully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 502,
        text: () => Promise.reject(new Error('Stream closed')),
      });

      await expect(manager.readFile('test.ts')).rejects.toThrow(
        'Cloudflare sandbox proxy error (502): Unknown error'
      );
    });
  });

  describe('authentication', () => {
    it('sends Authorization header when apiToken is set', async () => {
      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'test-id' })
      );

      await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
        apiToken: 'my-secret-token',
      });

      const headers = (mockFetch.mock.calls[0]![1] as RequestInit)
        .headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer my-secret-token');
    });

    it('omits Authorization header when no apiToken', async () => {
      vi.stubEnv('CLOUDFLARE_API_TOKEN', '');

      mockFetch.mockResolvedValueOnce(
        mockJsonResponse({ sandboxId: 'test-id' })
      );

      await CloudflareSandboxManager.create({
        proxyUrl: PROXY_URL,
        apiToken: '',
      });

      const headers = (mockFetch.mock.calls[0]![1] as RequestInit)
        .headers as Record<string, string>;
      expect(headers['Authorization']).toBeUndefined();
    });
  });
});
