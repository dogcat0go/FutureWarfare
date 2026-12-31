const ASSET_FETCH_RETRIES = 3;
const ASSET_FETCH_TIMEOUT_MS = 8000;
const ASSET_RETRY_GAP_MS = 200;
const HTTP_NOT_FOUND = 404;
const VERSION_PATH = '/version.json';

export interface AssetGateResult {
  ok: boolean;
  skipped: boolean;
  reason?: string;
}

interface ManifestFile {
  sha256: string;
  size: number;
}

interface VersionManifest {
  version: string;
  files: Record<string, ManifestFile>;
}

function cdnBase(): string {
  const configured = import.meta.env.VITE_CDN_BASE;
  if (configured) return configured.replace(/\/$/, '');
  return '';
}

function urlFor(rel: string): string {
  const base = cdnBase();
  const path = rel.startsWith('/') ? rel : `/${rel}`;
  return `${base}${path}`;
}

async function fetchWithRetry(url: string): Promise<Response> {
  let lastError = '请求失败';
  for (let attempt = 0; attempt < ASSET_FETCH_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), ASSET_FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
      window.clearTimeout(timer);
      if (response.ok) return response;
      lastError = `${url} 返回 ${response.status}`;
    } catch (err) {
      window.clearTimeout(timer);
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((resolve) => window.setTimeout(resolve, ASSET_RETRY_GAP_MS * (attempt + 1)));
  }
  throw new Error(lastError);
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function setLobbyStatus(text: string): void {
  const el = document.getElementById('lobby-status');
  if (el) el.textContent = text;
}

/**
 * 若源站提供 version.json，则按清单校验哈希与大小。
 * 开发服没有这份清单时直接跳过，不影响 npm run dev。
 */
export async function verifyPublishedAssets(): Promise<AssetGateResult> {
  const manifestUrl = urlFor(VERSION_PATH);
  let probe: Response;
  try {
    probe = await fetch(manifestUrl, { cache: 'no-store' });
  } catch {
    return { ok: true, skipped: true };
  }
  if (probe.status === HTTP_NOT_FOUND) return { ok: true, skipped: true };
  const contentType = probe.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) return { ok: true, skipped: true };
  if (!probe.ok) {
    const reason = `版本清单加载失败（${probe.status}）`;
    setLobbyStatus(reason);
    return { ok: false, skipped: false, reason };
  }

  setLobbyStatus('正在校验资源…');
  let manifest: VersionManifest;
  try {
    manifest = await probe.json() as VersionManifest;
  } catch {
    const reason = '版本清单无法解析';
    setLobbyStatus(reason);
    return { ok: false, skipped: false, reason };
  }
  if (!manifest.files || typeof manifest.files !== 'object') {
    const reason = '版本清单缺少 files';
    setLobbyStatus(reason);
    return { ok: false, skipped: false, reason };
  }

  for (const [rel, meta] of Object.entries(manifest.files)) {
    try {
      const response = await fetchWithRetry(urlFor(rel));
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== meta.size) {
        const reason = `${rel} 大小与清单不符`;
        setLobbyStatus(reason);
        return { ok: false, skipped: false, reason };
      }
      const hash = await sha256Hex(buffer);
      if (hash !== meta.sha256) {
        const reason = `${rel} 校验失败，请刷新重试`;
        setLobbyStatus(reason);
        return { ok: false, skipped: false, reason };
      }
    } catch (err) {
      const reason = `${rel} 加载失败：${err instanceof Error ? err.message : String(err)}`;
      setLobbyStatus(reason);
      return { ok: false, skipped: false, reason };
    }
  }

  setLobbyStatus('资源校验通过');
  return { ok: true, skipped: false };
}
