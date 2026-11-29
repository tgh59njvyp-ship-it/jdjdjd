import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js';

export type PublishProvider = 'vercel' | 'netlify';
export type PublishRepo = { id: number; full_name: string; default_branch: string };
export type StaticZipOptions = {
  repo: PublishRepo;
  branch?: string;
  staticPath?: string;
  githubToken?: string;
  signal?: AbortSignal;
};
export type PublishOptions = StaticZipOptions & {
  provider: PublishProvider;
  token: string;
  teamId?: string;
  siteId?: string;
};
export type VercelDeploymentOptions = {
  token: string;
  deploymentId: string;
  teamId?: string;
  signal?: AbortSignal;
};
export type PublishResult = {
  provider: PublishProvider;
  deploymentId?: string;
  siteId?: string;
  state: string;
  status: 'accepted' | 'pending' | 'ready' | 'failed' | 'canceled';
  message: string;
  url?: string;
  dashboardUrl?: string;
};

export const NETLIFY_DROP_URL = 'https://app.netlify.com/drop';
export const VERCEL_IMPORT_URL = 'https://vercel.com/new';
export const NETLIFY_ZIP_LIMITS = {
  maxFiles: 500,
  maxFileBytes: 10 * 1024 * 1024,
  maxTotalBytes: 40 * 1024 * 1024,
  maxZipBytes: 42 * 1024 * 1024,
} as const;

const GITHUB = 'https://api.github.com';
const NETLIFY = 'https://api.netlify.com/api/v1';
const VERCEL = 'https://api.vercel.com/v13/deployments';
type Service = 'GitHub' | 'Vercel' | 'Netlify';

export class PublishNetworkError extends Error {
  constructor(message: string, public readonly dashboardUrl?: string, public readonly zip?: Blob) {
    super(message);
    this.name = 'PublishNetworkError';
  }
}

function requiredToken(value: string, service: Service): string {
  const token = value.trim();
  if (!token) throw new Error(`設定で${service}のアクセストークンを入力してください。`);
  if (!/^[\x21-\x7e]+$/.test(token)) throw new Error(`${service}のトークンの形式が正しくありません。`);
  return token;
}

async function apiJson<T>(service: Service, url: string | URL, token: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Accept', service === 'GitHub' ? 'application/vnd.github+json' : 'application/json');
  if (service === 'GitHub') headers.set('X-GitHub-Api-Version', '2022-11-28');
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(url, {
      ...options, headers, mode: 'cors', credentials: 'omit', redirect: 'error', cache: 'no-store',
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    const advice = service === 'Vercel'
      ? 'VercelのダッシュボードからGitHubリポジトリをインポートできます。'
      : service === 'Netlify'
        ? '再送信する前にNetlifyのダッシュボードでデプロイ履歴を確認してください。ZIPを展開して手動で公開することもできます。'
        : 'ネットワーク接続を確認してからやり直してください。';
    throw new PublishNetworkError(
      `${service}のAPIから応答を取得できませんでした（通信エラーまたはブラウザーのCORS制限）。${advice}`,
      service === 'Vercel' ? VERCEL_IMPORT_URL : undefined,
    );
  }

  if (!response.ok) {
    const advice = response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
      ? 'APIの利用上限に達しました。時間をおいて再試行してください。'
      : response.status === 401 || response.status === 403
        ? '設定でトークンとアクセス権限を確認してください。'
        : service === 'GitHub' && response.status === 404
          ? 'リポジトリ、ブランチ名、トークンの読み取り権限を確認してください。'
          : service === 'Vercel'
            ? 'VercelのGitHub連携、対象リポジトリへのアクセス、チームIDとプロジェクト設定を確認してください。'
            : '対象サイトとAPI設定を確認してください。';
    throw new Error(`${service} APIエラー（HTTP ${response.status}）。${advice}`);
  }
  try {
    return await response.json() as T;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error(`${service} APIの応答を読み取れませんでした。`);
  }
}

function repoParts(repo: PublishRepo): [string, string] {
  const parts = /^([\w-]+)\/([\w.-]+)$/.exec(repo.full_name);
  if (!parts || parts[2] === '.' || parts[2] === '..') throw new Error('GitHubのリポジトリ名が正しくありません。');
  return [parts[1], parts[2]];
}

function branchName({ repo, branch }: StaticZipOptions): string {
  const ref = (branch?.trim() || repo.default_branch.trim()).replace(/^refs\/heads\//, '');
  if (!ref || ref.includes('..') || ref.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.lock')) || /[\s~^:?*\[\\\x00-\x1f\x7f]/.test(ref) || ref.endsWith('.')) {
    throw new Error('有効なGitHubブランチ名を入力してください。');
  }
  return ref;
}

function safeHttps(value?: string, allowHostname = false): string | undefined {
  if (!value) return;
  try {
    const url = new URL(allowHostname && /^[\w.-]+$/.test(value) ? `https://${value}` : value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* Ignore invalid links in API responses. */ }
}

function vercelEndpoint(teamId?: string, deploymentId?: string): URL {
  const url = new URL(deploymentId ? `${VERCEL}/${encodeURIComponent(deploymentId)}` : VERCEL);
  if (teamId?.trim()) url.searchParams.set('teamId', teamId.trim());
  return url;
}

type VercelPayload = { id?: string; readyState?: string; url?: string; inspectorUrl?: string };
function vercelResult(data: VercelPayload, accepted: boolean): PublishResult {
  if (!data.id) throw new Error('Vercelの応答にデプロイIDがありません。ダッシュボードで履歴を確認してください。');
  const state = data.readyState || 'UNKNOWN';
  const status = state === 'READY' ? 'ready' : state === 'ERROR' ? 'failed' : state === 'CANCELED' ? 'canceled' : accepted ? 'accepted' : 'pending';
  const message = status === 'ready' ? 'Vercelのデプロイが完了しました。'
    : status === 'failed' ? 'Vercelのデプロイに失敗しました。ダッシュボードでログを確認してください。'
    : status === 'canceled' ? 'Vercelのデプロイはキャンセルされました。'
    : accepted ? 'Vercelがデプロイのリクエストを受け付けました。'
    : 'Vercelのデプロイはまだ完了していません。';
  return { provider: 'vercel', deploymentId: data.id, state, status, message,
    url: safeHttps(data.url, true), dashboardUrl: safeHttps(data.inspectorUrl) || 'https://vercel.com/dashboard' };
}

async function deployVercel(options: PublishOptions): Promise<PublishResult> {
  const token = requiredToken(options.token, 'Vercel');
  const [, repoName] = repoParts(options.repo);
  if (!Number.isSafeInteger(options.repo.id) || options.repo.id <= 0) throw new Error('GitHubのリポジトリIDが正しくありません。');
  const ref = branchName(options);
  const name = repoName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/---+/g, '-').replace(/^[._-]+|[._-]+$/g, '').slice(0, 100).replace(/[._-]+$/, '') || `github-${options.repo.id}`;
  const data = await apiJson<VercelPayload>('Vercel', vercelEndpoint(options.teamId), token, {
    method: 'POST', signal: options.signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, target: 'production', gitSource: { type: 'github', repoId: options.repo.id, ref }, projectSettings: {} }),
  });
  return vercelResult(data, true);
}

/** One status request; the caller controls polling and can cancel it via signal. */
export async function getVercelDeployment(options: VercelDeploymentOptions): Promise<PublishResult> {
  const id = options.deploymentId.trim();
  if (!/^[\w-]+$/.test(id)) throw new Error('有効なVercelのデプロイIDを入力してください。');
  const data = await apiJson<VercelPayload>('Vercel', vercelEndpoint(options.teamId, id), requiredToken(options.token, 'Vercel'), { signal: options.signal });
  return vercelResult(data, false);
}

function safeZipPath(path: string): boolean {
  return path.length <= 1024 && !/[\\:\x00-\x1f\x7f]/.test(path) && path === path.trim() && path.split('/').every(part =>
    part && !part.endsWith('.') && !part.endsWith(' ') && !/^\.git$/i.test(part));
}

function staticDirectory(path?: string): string {
  const input = path?.trim() || '.';
  if (input === '.' || input === './') return '';
  const directory = input.replace(/^\.\//, '').replace(/\/$/, '');
  if (!safeZipPath(directory)) throw new Error('公開フォルダをリポジトリ内の相対パスで指定してください（例: dist または .）。');
  return directory;
}

type TreeEntry = { path: string; mode: string; type: string; sha: string; size?: number };
const isSha = (value: string | undefined): value is string => typeof value === 'string' && /^[0-9a-f]{40}$/i.test(value);

/** Package committed static output; does not run builds or resolve Git LFS. */
export async function buildStaticZip(options: StaticZipOptions): Promise<Blob> {
  const [owner, name] = repoParts(options.repo);
  const root = `${GITHUB}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const branch = branchName(options);
  const directory = staticDirectory(options.staticPath);
  const prefix = directory ? `${directory}/` : '';
  const token = options.githubToken?.trim() ? requiredToken(options.githubToken, 'GitHub') : '';
  const read = <T>(path: string) => apiJson<T>('GitHub', root + path, token, { signal: options.signal });
  const head = await read<{ commit?: { commit?: { tree?: { sha?: string } } } }>(`/branches/${encodeURIComponent(branch)}`);
  const treeSha = head.commit?.commit?.tree?.sha;
  if (!isSha(treeSha)) throw new Error('GitHubのブランチからファイル一覧を取得できませんでした。');
  const data = await read<{ tree: TreeEntry[]; truncated: boolean }>(`/git/trees/${treeSha}?recursive=1`);
  if (data.truncated) throw new Error('GitHubのファイル一覧が上限を超えたため、完全なZIPを作成できません。');

  const files: { path: string; sha: string; size: number }[] = [];
  const paths = new Set<string>();
  let total = 0;
  for (const entry of data.tree) {
    if (!entry.path.startsWith(prefix) || entry.type === 'tree') continue;
    const path = entry.path.slice(prefix.length);
    if (!safeZipPath(path) || paths.has(path)) throw new Error('公開フォルダに無効または重複したファイルパスがあります。');
    if (path.split('/').some(part => /^\.env(?:\.|$)/i.test(part))) {
      throw new Error('公開フォルダに .env ファイルがあります。公開用のビルド出力だけを指定してください。');
    }
    if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) {
      throw new Error('公開フォルダにはシンボリックリンクやサブモジュールを含められません。');
    }
    const size = entry.size;
    if (!isSha(entry.sha) || size === undefined || !Number.isSafeInteger(size) || size < 0) throw new Error('GitHubのファイル情報が正しくありません。');
    if (size > NETLIFY_ZIP_LIMITS.maxFileBytes) throw new Error('公開ファイルは1個あたり10 MiB以下にしてください。');
    total += size;
    if (total > NETLIFY_ZIP_LIMITS.maxTotalBytes) throw new Error('公開ファイルは合計40 MiB以下にしてください。');
    if (files.length >= NETLIFY_ZIP_LIMITS.maxFiles) throw new Error('公開ファイルは500個以下にしてください。');
    paths.add(path);
    files.push({ path, sha: entry.sha, size });
  }
  if (!paths.has('index.html')) throw new Error('公開フォルダの直下に index.html がありません。ビルド済みのファイルをGitHubにコミットしてください。');

  // Store entries without compression to avoid worker/WASM requirements in Sandpack.
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  let zip: Blob;
  try {
    for (const { path, sha, size } of files) {
      const blob = await read<{ encoding: string; content: string }>(`/git/blobs/${sha}`);
      if (blob.encoding !== 'base64' || typeof blob.content !== 'string') throw new Error('GitHubのファイル形式に対応していません。');
      const base64 = blob.content.replace(/\s/g, '');
      if (base64.length !== Math.ceil(size / 3) * 4) throw new Error('GitHubのファイルサイズが一覧の情報と一致しません。');
      let binary: string;
      try { binary = atob(base64); }
      catch { throw new Error('GitHubのファイルを読み取れませんでした。'); }
      if (binary.length !== size) throw new Error('GitHubのファイルサイズが一覧の情報と一致しません。');
      if (binary.startsWith('version https://git-lfs.github.com/spec/v1\n')) throw new Error('公開フォルダにGit LFSのファイルがあります。通常のGitファイルとして公開用のビルド出力をコミットしてください。');
      const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
      try {
        await writer.add(path, new Uint8ArrayReader(bytes), { level: 0, useWebWorkers: false, signal: options.signal });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        throw new Error('公開用ZIPにファイルを追加できませんでした。');
      }
    }
    zip = await writer.close();
  } catch (error) {
    await writer.close().catch(() => undefined);
    throw error;
  }
  if (zip.size > NETLIFY_ZIP_LIMITS.maxZipBytes) throw new Error('公開用ZIPは42 MiB以下にしてください。');
  return zip;
}

type NetlifyPayload = {
  id?: string; site_id?: string; deploy_id?: string; state?: string;
  ssl_url?: string; url?: string; deploy_ssl_url?: string; deploy_url?: string;
  admin_url?: string; deploy?: NetlifyPayload; published_deploy?: NetlifyPayload;
};

async function deployNetlify(options: PublishOptions): Promise<PublishResult> {
  const token = requiredToken(options.token, 'Netlify');
  const siteId = options.siteId?.trim();
  if (siteId && (!/^[a-z0-9][a-z0-9.-]*$/i.test(siteId) || siteId.includes('..'))) throw new Error('有効なNetlifyのサイトIDを入力してください。');
  const zip = await buildStaticZip(options);
  // Netlify accepts the ZIP on /sites itself to create and deploy in one request.
  const endpoint = siteId ? `${NETLIFY}/sites/${encodeURIComponent(siteId)}/deploys` : `${NETLIFY}/sites`;
  const dashboard = siteId?.endsWith('.netlify.app')
    ? `https://app.netlify.com/projects/${encodeURIComponent(siteId.slice(0, -'.netlify.app'.length))}/deploys`
    : 'https://app.netlify.com/';
  let data: NetlifyPayload;
  try {
    data = await apiJson<NetlifyPayload>('Netlify', endpoint, token, {
      method: 'POST', signal: options.signal, headers: { 'Content-Type': 'application/zip' }, body: zip,
    });
  } catch (error) {
    if (error instanceof PublishNetworkError) throw new PublishNetworkError(error.message, siteId ? dashboard : NETLIFY_DROP_URL, zip);
    throw error;
  }
  const deploy = siteId ? data : data.deploy ?? (data.deploy_id && data.published_deploy?.id === data.deploy_id ? data.published_deploy : undefined);
  const state = deploy?.state || 'unknown';
  const status = state === 'ready' ? 'ready' : ['error', 'failed', 'rejected'].includes(state) ? 'failed' : ['canceled', 'cancelled'].includes(state) ? 'canceled' : 'accepted';
  const message = status === 'ready' ? 'Netlifyのデプロイが完了しました。'
    : status === 'failed' ? 'Netlifyのデプロイに失敗しました。ダッシュボードでログを確認してください。'
    : status === 'canceled' ? 'Netlifyのデプロイはキャンセルされました。'
    : 'Netlifyがデプロイのリクエストを受け付けました。ダッシュボードで公開状況を確認してください。';
  return { provider: 'netlify', deploymentId: deploy?.id || data.deploy_id, siteId: siteId ? data.site_id || siteId : data.site_id || data.id,
    state, status, message, url: safeHttps(deploy?.deploy_ssl_url || deploy?.deploy_url || data.ssl_url || data.url),
    dashboardUrl: safeHttps(data.admin_url) || dashboard };
}

export function publish(options: PublishOptions): Promise<PublishResult> {
  return options.provider === 'vercel' ? deployVercel(options) : deployNetlify(options);
}
