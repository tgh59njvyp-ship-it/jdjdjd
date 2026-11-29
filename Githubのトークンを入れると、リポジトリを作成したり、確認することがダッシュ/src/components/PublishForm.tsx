import { useState } from 'react';
import type { FormEvent } from 'react';
import { Download, ExternalLink, Link2, RefreshCw, Rocket } from 'lucide-react';
import type { Repo } from '../github';
import { getVercelDeployment, NETLIFY_DROP_URL, PublishNetworkError, publish } from '../publish';
import type { PublishProvider, PublishResult } from '../publish';

type Props = { repos: Repo[]; tokens: Record<PublishProvider | 'github', string>; target: string; onTarget: (value: string) => void; onConnect: (service: PublishProvider | 'github') => void };

export default function PublishForm({ repos, tokens, target, onTarget, onConnect }: Props) {
  const [provider, setProvider] = useState<PublishProvider>(tokens.netlify && !tokens.vercel ? 'netlify' : 'vercel');
  const [result, setResult] = useState<PublishResult | null>(null);
  const [teamId, setTeamId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; dashboardUrl?: string; zip?: Blob } | null>(null);
  const repo = repos.find(item => item.full_name === target);
  const service = provider === 'vercel' ? 'Vercel' : 'Netlify';
  function report(error: unknown) {
    setFailure(error instanceof PublishNetworkError ? error : { message: error instanceof Error ? error.message : 'デプロイに失敗しました。' });
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !repo || !tokens[provider]) return;
    const values = new FormData(e.currentTarget);
    setBusy(true); setResult(null); setFailure(null);
    try {
      const next = await publish({ provider, token: tokens[provider], repo, branch: String(values.get('branch')).trim(), teamId: teamId.trim(), siteId: siteId.trim(), staticPath: String(values.get('staticPath') ?? '').trim(), githubToken: tokens.github });
      setResult(next);
      if (next.siteId) setSiteId(next.siteId);
    } catch (error) { report(error); } finally { setBusy(false); }
  }
  async function refreshStatus() {
    if (!result?.deploymentId || result.provider !== 'vercel' || !tokens.vercel) return;
    setBusy(true); setFailure(null);
    try { setResult(await getVercelDeployment({ token: tokens.vercel, deploymentId: result.deploymentId, teamId: teamId.trim() })); }
    catch (error) { report(error); } finally { setBusy(false); }
  }
  function download(zip: Blob) {
    const url = URL.createObjectURL(zip);
    const link = document.createElement('a');
    link.href = url; link.download = 'netlify-deploy.zip'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="panel publish-panel" aria-labelledby="publish-heading">
    <div className="panel-head"><div className="section-icon purple"><Rocket size={20}/></div><div className="section-heading"><h2 id="publish-heading">新しいデプロイ</h2><p>リポジトリと公開先を選択</p></div></div>
    <form className="publish-form" onSubmit={submit}>
      <label>公開先<select value={provider} disabled={busy} onChange={e => { setProvider(e.target.value as PublishProvider); setFailure(null); setResult(null); }}><option value="vercel">Vercel</option><option value="netlify">Netlify</option></select></label>
      <label>リポジトリ<select value={repo ? target : ''} disabled={busy || !repos.length} onChange={e => { onTarget(e.target.value); setResult(null); setFailure(null); setSiteId(''); }} required><option value="">リポジトリを選択</option>{repos.map(item => <option key={item.id} value={item.full_name}>{item.full_name}</option>)}</select></label>
      <label>ブランチ<input key={target} name="branch" placeholder="main" defaultValue={repo?.default_branch ?? ''} disabled={busy || !repo} required/></label>
      {provider === 'vercel' ? <><label>チームID（任意）<input value={teamId} onChange={e => { setTeamId(e.target.value); setResult(null); }} placeholder="team_..." disabled={busy}/></label><p className="form-note">Vercel 側で GitHub を連携し、対象リポジトリへのアクセスを許可してください。</p></> : <><label>公開ディレクトリ（任意）<input name="staticPath" placeholder="例: dist" disabled={busy}/></label><label>既存のサイトID（任意）<input value={siteId} onChange={e => setSiteId(e.target.value)} disabled={busy}/></label><p className="form-note">ビルド済みの静的ファイルが対象です。公開ディレクトリの直下に index.html が必要です。サイトIDが空の場合は新規サイトを作成します。</p></>}
      {repo?.private && <p className="form-note">非公開リポジトリを選択中です。公開先ではファイルに外部からアクセスできる場合があります。</p>}
      <div className="form-actions">{!tokens.github ? <button className="primary" type="button" onClick={() => onConnect('github')}><Link2 size={17}/>GitHub に接続</button> : !tokens[provider] ? <button className="primary" type="button" onClick={() => onConnect(provider)}><Link2 size={17}/>{service} のトークンを設定</button> : <button className="primary" type="submit" disabled={busy || !repo}><Rocket size={17}/>{busy ? '処理中…' : 'デプロイする'}</button>}</div>
      {result && <div className={`deploy-result ${result.status === 'failed' || result.status === 'canceled' ? 'form-error' : ''}`} role="status"><p>{result.message}</p><div className="result-actions">{result.status === 'ready' && result.url && <a href={result.url} target="_blank" rel="noreferrer">公開サイト <ExternalLink size={14}/></a>}{result.dashboardUrl && <a href={result.dashboardUrl} target="_blank" rel="noreferrer">管理画面 <ExternalLink size={14}/></a>}{result.provider === 'vercel' && result.deploymentId && ['accepted', 'pending'].includes(result.status) && <button type="button" className="text-button" disabled={busy || !tokens.vercel} onClick={refreshStatus}><RefreshCw size={15}/>状態を確認</button>}</div></div>}
      {failure && <div className="deploy-result form-error" role="alert"><p>{failure.message}</p><div className="result-actions">{failure.zip && <button type="button" className="text-button" onClick={() => download(failure.zip!)}><Download size={15}/>公開用ZIPをダウンロード</button>}{(failure.dashboardUrl || failure.zip) && <a href={failure.dashboardUrl || NETLIFY_DROP_URL} target="_blank" rel="noreferrer">公開サービスを開く <ExternalLink size={14}/></a>}</div></div>}
    </form>
  </section>;
}
