import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Activity, Archive, ArrowRight, BookOpen, Check, ChevronRight, CircleAlert, CloudUpload, ExternalLink, FolderGit2, GitBranch, Github, Globe2, LayoutDashboard, Link2, LockKeyhole, Plus, RefreshCw, Rocket, Search, Settings2, ShieldCheck, X, Zap } from 'lucide-react';
import Pipeline from './components/Pipeline';
import { commitZip, github, listRepos, maxZip } from './github';
import type { Account, Repo } from './github';
import PublishForm from './components/PublishForm';

type Service = 'github' | 'vercel' | 'netlify';
type Tokens = Record<Service, string>;
type View = 'dashboard' | 'repos' | 'upload' | 'publish';
const names = { github: 'GitHub', vercel: 'Vercel', netlify: 'Netlify' };
const titles = { dashboard: 'ダッシュボード', repos: 'リポジトリ', upload: 'ZIP インポート', publish: 'デプロイ' };
const emptyTokens = { github: '', vercel: '', netlify: '' };
const nav = [{ key: 'dashboard', icon: LayoutDashboard }, { key: 'repos', icon: FolderGit2 }, { key: 'upload', icon: Archive }, { key: 'publish', icon: Rocket }] as const;
const errorText = (error: unknown) => error instanceof TypeError ? '通信に失敗しました。ネットワーク接続とサービスのアクセス制限を確認してください。' : error instanceof Error ? error.message : '処理に失敗しました。';

function ServiceIcon({ service }: { service: Service }) {
  if (service === 'github') return <Github size={19}/>;
  if (service === 'vercel') return <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path d="M12 3 22.5 21h-21z" fill="currentColor"/></svg>;
  return <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"><path d="M12 0v6m0 12v6M0 12h6m12 0h6M4 4l4 4m8 8 4 4M4 20l4-4" stroke="currentColor" strokeWidth="1.8"/><path d="m12 7 5 5-5 5-5-5z" fill="currentColor"/></svg>;
}

function Modal({ title, onClose, busy, children }: { title: string; onClose: () => void; busy: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}>
    <div className="dialog-inner"><div className="dialog-title"><h2 id="dialog-title">{title}</h2><button className="icon-button" type="button" onClick={onClose} disabled={busy} title="閉じる" aria-label="閉じる"><X size={20}/></button></div>{children}</div>
  </dialog>;
}

export default function App() {
  const [view, setView] = useState<View>('dashboard');
  const [tokens, setTokens] = useState<Tokens>(emptyTokens);
  const [account, setAccount] = useState<Account | null>(null);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [query, setQuery] = useState('');
  const [settings, setSettings] = useState<Service | null>(null);
  const [draft, setDraft] = useState('');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean; url?: string } | null>(null);
  const [dialogError, setDialogError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const active = repos.find(repo => repo.full_name === target);
  const connected = Object.values(tokens).filter(Boolean).length;
  const filtered = repos.filter(repo => `${repo.full_name} ${repo.description ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  const date = new Intl.DateTimeFormat('ja-JP', { month: 'short', day: 'numeric' });
  function switchView(next: View) { setView(next); window.scrollTo(0, 0); }
  function openSettings(service: Service) { setSettings(service); setDraft(tokens[service]); setDialogError(''); }
  function openCreate() { if (!account) { openSettings('github'); return; } setDialogError(''); setCreating(true); }
  async function saveConnection(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (!settings) return;
    const token = draft.trim();
    if (!token) return;
    setBusy('接続中…'); setDialogError('');
    try {
      if (settings === 'github') {
        const [user, list] = await Promise.all([github<Account>(token, '/user'), listRepos(token)]);
        setAccount(user); setRepos(list); setTarget('');
      }
      setTokens(previous => ({ ...previous, [settings]: token }));
      setNotice({ text: `${names[settings]}${settings === 'github' ? 'に接続しました。' : 'のトークンを設定しました。'}` });
      setSettings(null); setDraft('');
    } catch (error) { setDialogError(errorText(error)); } finally { setBusy(''); }
  }
  function disconnect(service: Service) {
    setTokens(previous => ({ ...previous, [service]: '' }));
    if (service === 'github') { setAccount(null); setRepos([]); setTarget(''); }
    setSettings(null); setDraft(''); setNotice({ text: `${names[service]}の設定を解除しました。` });
  }
  async function refresh() {
    if (!tokens.github) return;
    setBusy('更新中…');
    try { setRepos(await listRepos(tokens.github)); setNotice({ text: 'リポジトリ一覧を更新しました。' }); }
    catch (error) { setNotice({ text: errorText(error), error: true }); } finally { setBusy(''); }
  }
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const values = new FormData(e.currentTarget);
    setBusy('作成中…'); setDialogError('');
    try {
      const repo = await github<Repo>(tokens.github, '/user/repos', 'POST', { name: String(values.get('name')).trim(), description: String(values.get('description')).trim(), private: values.get('visibility') === 'private', auto_init: true });
      setRepos(previous => [repo, ...previous]); setTarget(repo.full_name); setCreating(false); setQuery('');
      setNotice({ text: `${repo.full_name} を作成しました。`, url: repo.html_url });
    } catch (error) { setDialogError(errorText(error)); } finally { setBusy(''); }
  }
  function choose(file?: File) {
    if (!file) return;
    if (!/\.zip$/i.test(file.name) || file.size > maxZip) { setNotice({ text: '20 MB以下のZIPファイルを選んでください。', error: true }); return; }
    setFile(file); setNotice(null);
  }
  function requestImport() {
    if (!file) return;
    if (!account) { openSettings('github'); return; }
    if (!repos.length) { openCreate(); return; }
    setDialogError(''); setImporting(true);
  }
  async function upload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (!file || !active) return;
    const values = new FormData(e.currentTarget);
    setBusy('ZIPを確認中…'); setDialogError('');
    try {
      const result = await commitZip(tokens.github, active, file, values.get('strip') === 'on', String(values.get('message')).trim() || 'ZIPファイルをインポート', setBusy);
      setNotice({ text: `${result.count} ファイルを ${active.full_name} にコミットしました。`, url: `${active.html_url}/commit/${result.sha}` });
      setFile(null); setImporting(false);
    } catch (error) { setDialogError(errorText(error)); } finally { setBusy(''); }
  }

  const repositoryPanel = <section className="panel repos-panel" aria-labelledby="repos-heading">
    <div className="panel-head"><div className="section-icon purple"><FolderGit2 size={20}/></div><div className="section-heading"><h2 id="repos-heading">リポジトリ</h2><p>GitHub リポジトリの管理</p></div><button type="button" className="icon-button" onClick={refresh} disabled={!account || !!busy} title="一覧を更新" aria-label="一覧を更新"><RefreshCw size={17}/></button></div>
    <div className="search-wrap"><Search size={17}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="リポジトリを検索…" aria-label="リポジトリを検索"/></div>
    {filtered.length ? <ul className="repo-list">{filtered.map(repo => <li key={repo.id}><div className="repo-meta"><a href={repo.html_url} target="_blank" rel="noreferrer"><BookOpen size={17}/><strong>{repo.name}</strong><ExternalLink size={13}/></a>{repo.description && <p>{repo.description}</p>}<div className="repo-details"><span><GitBranch size={13}/>{repo.default_branch}</span><span><time dateTime={repo.updated_at}>{date.format(new Date(repo.updated_at))}</time></span><span><LockKeyhole size={13}/>{repo.private ? '非公開' : '公開'}</span></div></div><button className="icon-button" type="button" onClick={() => { setTarget(repo.full_name); switchView('publish'); }} aria-label={`${repo.name} をデプロイ`} title="デプロイ"><Rocket size={16}/></button></li>)}</ul> : <div className="empty"><div className="empty-art"><span className="empty-orbit orbit-one"/><span className="empty-orbit orbit-two"/><div><FolderGit2 size={29} strokeWidth={1.55}/></div><span className="spark spark-one">+</span><span className="spark spark-two">+</span></div><h3>{!account ? 'GitHub に接続しましょう' : query ? '一致するリポジトリがありません' : 'リポジトリがありません'}</h3><p>{!account ? '接続すると、リポジトリがここに表示されます。' : query ? '別のキーワードで検索してください。' : '新しいリポジトリを作成できます。'}</p>{!account ? <button type="button" className="primary" onClick={() => openSettings('github')}><Github size={17}/>GitHub に接続<ArrowRight size={16}/></button> : !query && <button type="button" className="primary" onClick={openCreate}><Plus size={17}/>新規リポジトリ</button>}</div>}
    <div className="panel-footer"><span><GitBranch size={15}/>{filtered.length} 件のリポジトリ</span><button type="button" className="text-button" onClick={openCreate}><Plus size={15}/>作成する</button></div>
  </section>;

  const connectionsPanel = <section className="panel" aria-labelledby="connections-heading"><div className="panel-head"><div className="section-icon green"><Link2 size={20}/></div><div className="section-heading"><h2 id="connections-heading">サービス接続</h2><p>トークンと接続状況</p></div></div><div className="service-list">{(['github', 'vercel', 'netlify'] as const).map(service => <button key={service} className="service-row" type="button" onClick={() => openSettings(service)}><span className={`service-logo ${service}`}><ServiceIcon service={service}/></span><span className="service-name">{names[service]}{service === 'github' && account && <small>@{account.login}</small>}</span><span className={`status ${tokens[service] ? 'online' : ''}`}><i/>{tokens[service] ? service === 'github' ? '接続済み' : '設定済み' : '未接続'}</span><ChevronRight size={15} className="service-arrow"/></button>)}</div></section>;

  const uploadPanel = <section className="panel upload-panel" aria-labelledby="upload-heading"><div className="panel-head"><div className="section-icon amber"><Archive size={20}/></div><div className="section-heading"><h2 id="upload-heading">ZIP インポート</h2><p>ファイルをリポジトリに追加</p></div></div><input type="file" accept=".zip,application/zip" hidden ref={input} onChange={e => { choose(e.target.files?.[0]); e.target.value = ''; }}/><button type="button" className={`dropzone ${dragging ? 'dragging' : ''}`} onClick={() => input.current?.click()} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); choose(e.dataTransfer.files[0]); }}><CloudUpload size={25}/><strong>{file ? file.name : 'ZIP をドロップ、または選択'}</strong><small>{file ? `${(file.size / 1024).toLocaleString('ja-JP', { maximumFractionDigits: 1 })} KB • クリックで変更` : '.zip ファイル · 最大 20 MB'}</small></button>{file && <div className="upload-actions"><button type="button" className="subtle" onClick={() => setFile(null)}>選択を解除</button><button type="button" className="primary" onClick={requestImport}><CloudUpload size={17}/>取り込み先を選択</button></div>}</section>;

  return <div className="shell">
    <aside className="sidebar"><button type="button" className="brand" onClick={() => switchView('dashboard')}><span className="brand-logo"><Zap size={23} fill="currentColor"/></span><span><strong>RepoPort</strong><small>開発ワークスペース</small></span></button>
      <div className="nav-block"><p>ワークスペース</p><nav aria-label="ワークスペース">{nav.map(({key, icon: Icon}) => <button type="button" key={key} aria-current={view === key ? 'page' : undefined} className={view === key ? 'selected' : ''} onClick={() => switchView(key)}><Icon size={19}/><span>{titles[key]}</span></button>)}</nav></div>
      <div className="nav-block settings-nav"><p>設定</p><nav aria-label="設定"><button type="button" onClick={() => openSettings('github')}><Settings2 size={19}/><span>接続設定</span></button></nav></div>
      <div className="sidebar-foot"><span className="security-icon"><ShieldCheck size={17}/></span><div><strong>セッションモード</strong><small>トークンは保存しません</small></div></div>
    </aside>
    <div className="workspace"><header className="topbar"><div className="crumb"><span>ワークスペース</span><ChevronRight size={14}/><strong>{titles[view]}</strong></div><button type="button" className="top-status" onClick={() => openSettings('github')}><Github size={16}/><span>{account ? `@${account.login}` : 'GitHub 未接続'}</span><i className={account ? 'live' : ''}/></button></header>
    <main className="main"><div className="page-head"><div><h1>{titles[view]}</h1><p>{view === 'dashboard' ? 'ソースコードの管理から公開まで。' : view === 'repos' ? '接続中の GitHub アカウントのリポジトリ' : view === 'upload' ? 'ZIP ファイルから GitHub へ' : 'GitHub リポジトリの公開'}</p></div><button type="button" className="primary new-button" onClick={openCreate}><Plus size={19}/>新規リポジトリ</button></div>
    {notice && <div className={`notice ${notice.error ? 'notice-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.error ? <CircleAlert size={18}/> : <Check size={18}/>}<span>{notice.text}{notice.url && <a href={notice.url} target="_blank" rel="noreferrer"> GitHub で開く <ExternalLink size={13}/></a>}</span><button type="button" aria-label="通知を閉じる" className="icon-button" onClick={() => setNotice(null)}><X size={17}/></button></div>}
    {view === 'dashboard' && <><section className="banner" aria-label="ワークフロー"><div className="banner-copy"><div className="banner-kicker"><span/> ワークフロー</div><h2>リポジトリから、公開へ。</h2><p>GitHub <b>→</b> Vercel / Netlify</p></div><Pipeline/></section>
      <div className="stats"><div className="stat"><span className="section-icon purple"><FolderGit2 size={20}/></span><div><span>リポジトリ</span><strong>{repos.length}</strong></div></div><div className="stat"><span className="section-icon green"><Link2 size={20}/></span><div><span>設定済みサービス</span><strong>{connected}<small> / 3</small></strong></div></div><div className="stat"><span className="section-icon amber"><Globe2 size={20}/></span><div><span>公開先</span><strong>{Number(!!tokens.vercel) + Number(!!tokens.netlify)}<small> / 2</small></strong></div></div></div>
      <div className="dash-grid">{repositoryPanel}<div className="side-panels">{connectionsPanel}{uploadPanel}</div></div></>}
    {view === 'repos' && repositoryPanel}
    {view === 'upload' && <div className="dash-grid">{uploadPanel}{connectionsPanel}</div>}
    {view === 'publish' && <div className="dash-grid"><PublishForm repos={repos} tokens={tokens} target={target} onTarget={setTarget} onConnect={openSettings}/>{connectionsPanel}</div>}
    <footer className="footer"><span><Zap size={14}/> RepoPort</span><span><Activity size={14}/> {connected ? 'ワークスペース' : '接続待ち'}</span></footer>
    </main></div>
    {settings && <Modal title="接続設定" onClose={() => { setSettings(null); setDraft(''); }} busy={!!busy}><div className="service-tabs">{(['github', 'vercel', 'netlify'] as const).map(service => <button type="button" key={service} disabled={!!busy} aria-pressed={service === settings} onClick={() => openSettings(service)}><ServiceIcon service={service}/>{names[service]}</button>)}</div><form onSubmit={saveConnection}><label>{names[settings]} のアクセストークン<input type="password" autoComplete="off" spellCheck={false} value={draft} onChange={e => setDraft(e.target.value)} required/></label><p className="form-note">{settings === 'github' ? '一覧の取得と作成・更新に必要なリポジトリ権限を付けてください。' : 'デプロイ先のアカウントにアクセスできるトークンを入力してください。'}</p><p className="form-note"><ShieldCheck size={16}/> トークンはこのページを開いている間だけ保持します。</p>{dialogError && <p className="form-error" role="alert">{dialogError}</p>}<div className="form-actions">{tokens[settings] && <button type="button" className="subtle" disabled={!!busy} onClick={() => disconnect(settings)}>設定を解除</button>}<button className="primary" disabled={!!busy} type="submit"><Link2 size={17}/>{busy || (settings === 'github' ? 'GitHub に接続' : 'トークンを設定')}</button></div></form></Modal>}
    {creating && <Modal title="新規リポジトリ" onClose={() => setCreating(false)} busy={!!busy}><form onSubmit={create}><label>リポジトリ名<input name="name" placeholder="my-project" required pattern="[A-Za-z0-9._\-]+" maxLength={100}/></label><label>説明（任意）<input name="description" maxLength={350}/></label><label>公開範囲<select name="visibility" defaultValue="private"><option value="private">非公開</option><option value="public">公開</option></select></label>{dialogError && <p className="form-error" role="alert">{dialogError}</p>}<div className="form-actions"><button type="button" className="subtle" disabled={!!busy} onClick={() => setCreating(false)}>キャンセル</button><button className="primary" disabled={!!busy} type="submit"><Plus size={17}/>{busy || '作成する'}</button></div></form></Modal>}
    {importing && <Modal title="ZIP インポート" onClose={() => setImporting(false)} busy={!!busy}><form onSubmit={upload}><p className="file-chip"><Archive size={17}/>{file?.name}</p><label>取り込み先<select value={target} onChange={e => setTarget(e.target.value)} required><option value="">リポジトリを選択</option>{repos.map(repo => <option key={repo.id} value={repo.full_name}>{repo.full_name}</option>)}</select></label><label>コミットメッセージ<input name="message" defaultValue="ZIPファイルをインポート" maxLength={160}/></label><label className="checkbox"><input type="checkbox" name="strip" defaultChecked/>共通の最上位フォルダを除く</label><p className="form-note">{active ? `「${active.default_branch}」ブランチに追加します。同名のファイルは上書きされます。` : '取り込み先の既定ブランチにコミットします。'}</p>{dialogError && <p className="form-error" role="alert">{dialogError}</p>}<div className="form-actions"><button type="button" className="subtle" disabled={!!busy} onClick={() => setImporting(false)}>キャンセル</button><button className="primary" disabled={!!busy || !active} type="submit"><CloudUpload size={17}/>{busy || 'コミットする'}</button></div></form></Modal>}
  </div>;
}
