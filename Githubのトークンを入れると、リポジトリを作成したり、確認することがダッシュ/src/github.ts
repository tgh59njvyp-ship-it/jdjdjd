import { BlobReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';

export type Repo = { id: number; full_name: string; name: string; description: string | null; private: boolean; html_url: string; default_branch: string; updated_at: string };
export type Account = { login: string };

export async function github<T>(token: string, path: string, method = 'GET', body?: object): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    method, redirect: 'error', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401) throw new Error('GitHubトークンが無効です。接続設定を確認してください。');
    if (res.status === 403) throw new Error('GitHubへのアクセスが拒否されました。トークンの権限やAPIの利用上限を確認してください。');
    if (res.status === 409) throw new Error('空のリポジトリには先にGitHubでREADMEなどを追加してください。ブランチがある場合は、最新状態を取得してからもう一度お試しください。');
    throw new Error(`GitHub（${res.status}）: ${data.errors?.[0]?.message ?? data.message ?? '操作に失敗しました。'}`);
  }
  return data as T;
}

export async function listRepos(token: string) {
  const repos: Repo[] = [];
  for (let page = 1; ; page += 1) {
    const batch = await github<Repo[]>(token, `/user/repos?sort=updated&per_page=100&page=${page}`);
    repos.push(...batch);
    if (batch.length < 100) return repos;
  }
}

export const maxZip = 20 * 1024 * 1024;

function base64(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x4000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  return btoa(binary);
}

export async function commitZip(token: string, repo: Repo, file: File, stripRoot: boolean, message: string, onProgress: (text: string) => void) {
  if (!/\.zip$/i.test(file.name) || file.size > maxZip) throw new Error('20 MB以下のZIPファイルを選んでください。');
  const reader = new ZipReader(new BlobReader(file));
  try {
    const entries = (await reader.getEntries()).filter(entry => !entry.directory && !entry.filename.split('/').some(part => part === '__MACOSX' || part === '.DS_Store'));
    if (entries.length === 0 || entries.length > 500) throw new Error('ZIPには1〜500個のファイルを含めてください。');
    const shared = entries[0].filename.split('/')[0];
    const removeRoot = stripRoot && entries.every(entry => entry.filename.startsWith(`${shared}/`));
    const seen = new Set<string>();
    let total = 0;
    const files = entries.map(entry => {
      const raw = entry.filename;
      const path = removeRoot ? raw.slice(shared.length + 1) : raw;
      if (/^[a-z]:/i.test(raw) || /[\\\u0000-\u001f]/.test(raw) || raw.split('/').some(part => !part || ['.', '..', '.git'].includes(part.toLowerCase())) || seen.has(path)) throw new Error('ZIPに無効なパス、または重複するパスがあります。');
      if (entry.encrypted) throw new Error('パスワード付きのZIPは取り込めません。');
      seen.add(path);
      total += entry.uncompressedSize;
      if (total > 40 * 1024 * 1024) throw new Error('ZIPの展開後の合計は40 MB以下にしてください。');
      return { path, entry };
    });
    if (files.some(({path}) => path.split('/').some((_, i, parts) => i > 0 && seen.has(parts.slice(0, i).join('/'))))) throw new Error('ZIP内でフォルダ名とファイル名が重複しています。');

    const root = `/repos/${repo.full_name.split('/').map(encodeURIComponent).join('/')}`;
    const ref = `/git/refs/heads/${repo.default_branch.split('/').map(encodeURIComponent).join('/')}`;
    const head = await github<{ object: { sha: string } }>(token, root + ref.replace('/refs/', '/ref/'));
    const parent = head.object.sha;
    const { tree } = await github<{ tree: { sha: string } }>(token, `${root}/git/commits/${parent}`);
    const blobs = [];
    let inflated = 0;
    for (const { entry, path } of files) {
      onProgress(`${blobs.length + 1} / ${files.length} ファイルを取り込み中…`);
      const data = await entry.getData!(new Uint8ArrayWriter(), { useWebWorkers: false, checkSignature: true, onprogress: (written) => {
        if (inflated + written > 40 * 1024 * 1024) throw new Error('展開後のサイズ上限を超えました。');
      } });
      inflated += data.length;
      if (inflated > 40 * 1024 * 1024) throw new Error('展開後のサイズ上限を超えました。');
      const { sha } = await github<{ sha: string }>(token, `${root}/git/blobs`, 'POST', { content: base64(data), encoding: 'base64' });
      blobs.push({ path, sha, mode: '100644', type: 'blob' });
    }
    onProgress('コミットを作成中…');
    const newTree = await github<{ sha: string }>(token, `${root}/git/trees`, 'POST', { base_tree: tree.sha, tree: blobs });
    const commit = await github<{ sha: string }>(token, `${root}/git/commits`, 'POST', { message, tree: newTree.sha, parents: [parent] });
    await github(token, root + ref, 'PATCH', { sha: commit.sha, force: false });
    return { count: files.length, sha: commit.sha };
  } finally {
    await reader.close();
  }
}
