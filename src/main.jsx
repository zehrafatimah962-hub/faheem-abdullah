import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Editor from '@monaco-editor/react';
import { marked } from 'marked';
import {
  AppWindow, Bell, Bot, Box, ChevronRight, CirclePlus, Clock3, Cloud, Code2,
  Download, ExternalLink, File, Folder, FolderOpen, Github, LayoutPanelLeft,
  Maximize2, Menu, MessageSquare, Monitor, MoreHorizontal, PanelBottom,
  Play, Plus, RefreshCw, Search, Settings, Smartphone, SquareTerminal,
  Trash2, X
} from 'lucide-react';
import './styles.css';

const api = async (url, options = {}) => {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
};

function LanguageIcon({ name }) {
  const ext = name?.split('.').pop()?.toLowerCase();
  const map = { html: 'H', css: 'C', js: 'JS', jsx: 'R', ts: 'TS', tsx: 'R', json: '{}', md: 'M', py: 'PY' };
  return <span className={`language-icon ${ext || ''}`}>{map[ext] || '·'}</span>;
}

function Tree({ nodes, depth = 0, openFolders, setOpenFolders, openFile }) {
  return nodes.map((node) => {
    const open = openFolders[node.path];
    if (node.type === 'folder') {
      return (
        <div key={node.path}>
          <button className="tree-row folder-row" style={{ paddingLeft: 10 + depth * 12 }} onClick={() => setOpenFolders((v) => ({ ...v, [node.path]: !open }))}>
            <ChevronRight size={12} className={open ? 'chevron open' : 'chevron'} />
            {open ? <FolderOpen size={14} /> : <Folder size={14} />}
            <span>{node.name}</span>
          </button>
          {open && <Tree nodes={node.children || []} depth={depth + 1} openFolders={openFolders} setOpenFolders={setOpenFolders} openFile={openFile} />}
        </div>
      );
    }
    return (
      <button key={node.path} className="tree-row" style={{ paddingLeft: 24 + depth * 12 }} onClick={() => openFile(node)}>
        <LanguageIcon name={node.name} />
        <span>{node.name}</span>
      </button>
    );
  });
}

function App() {
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState(null);
  const [tree, setTree] = useState([]);
  const [openFolders, setOpenFolders] = useState({});
  const [tabs, setTabs] = useState([]);
  const [activeFile, setActiveFile] = useState(null);
  const [content, setContent] = useState('');
  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [terminal, setTerminal] = useState('FAHEEM ABDULLAH terminal\n$ ');
  const [command, setCommand] = useState('');
  const [settings, setSettings] = useState({ provider: 'openai', model: '', endpoint: '', apiKey: '', hasApiKey: false });
  const [showSettings, setShowSettings] = useState(false);
  const [previewMode, setPreviewMode] = useState('desktop');
  const [previewKey, setPreviewKey] = useState(0);
  const [mobileView, setMobileView] = useState('chat');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const saveTimer = useRef(null);

  useEffect(() => {
    api('/api/projects').then(setProjects).catch(console.error);
    api('/api/settings').then(setSettings).catch(console.error);
  }, []);

  useEffect(() => {
    if (!project) return;
    api(`/api/projects/${project.id}/files`).then(setTree).catch(console.error);
    setMessages((project.conversations || []).map((item) => ({ role: item.role === 'agent' ? 'assistant' : 'user', content: item.content })));
  }, [project?.id]);

  const refreshFiles = () => project && api(`/api/projects/${project.id}/files`).then(setTree);

  const createProject = async () => {
    const created = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'Untitled project' }) });
    setProjects((items) => [created, ...items]);
    setProject(created);
  };

  const openFile = async (node) => {
    if (!project) return;
    const data = await api(`/api/projects/${project.id}/files/content?path=${encodeURIComponent(node.path)}`);
    setActiveFile(node);
    setTabs((items) => items.some((item) => item.path === node.path) ? items : [...items, node]);
    setContent(data.content);
  };

  const closeTab = (path) => {
    const remaining = tabs.filter((tab) => tab.path !== path);
    setTabs(remaining);
    if (activeFile?.path === path) {
      if (remaining.length) openFile(remaining[remaining.length - 1]);
      else { setActiveFile(null); setContent(''); }
    }
  };

  const saveContent = (value) => {
    setContent(value);
    if (!project || !activeFile) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      await api(`/api/projects/${project.id}/files/content`, {
        method: 'PUT',
        body: JSON.stringify({ path: activeFile.path, content: value })
      }).then(() => setPreviewKey((key) => key + 1)).catch(console.error);
    }, 500);
  };

  const sendMessage = async () => {
    if (!message.trim()) return;
    let target = project;
    if (!target) {
      target = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'Untitled project' }) });
      setProjects((items) => [target, ...items]);
      setProject(target);
    }
    if (!target) return;
    const prompt = message.trim();
    setMessages((items) => [...items, { role: 'user', content: prompt }]);
    setMessage('');
    setBusy(true);
    try {
      const result = await api(`/api/projects/${target.id}/chat`, { method: 'POST', body: JSON.stringify({ message: prompt }) });
      setMessages((items) => [...items, { role: 'assistant', content: result.content }]);
    } catch (error) {
      setMessages((items) => [...items, { role: 'assistant', content: `**Could not complete the request.**\n\n${error.message}`, error: true }]);
    } finally {
      setBusy(false);
      refreshFiles();
    }
  };

  const runCommand = async () => {
    if (!project || !command.trim()) return;
    const raw = command.trim();
    setTerminal((text) => `${text}${raw}\n`);
    setCommand('');
    try {
      const result = await api(`/api/projects/${project.id}/command`, { method: 'POST', body: JSON.stringify({ command: raw }) });
      setTerminal((text) => `${text}${result.output || '(no output)'}\n$ `);
    } catch (error) {
      setTerminal((text) => `${text}Error: ${error.message}\n$ `);
    }
  };

  const saveSettings = async () => {
    const result = await api('/api/settings', { method: 'PUT', body: JSON.stringify(settings) });
    setSettings((value) => ({ ...value, ...result }));
    setShowSettings(false);
  };

  const deleteProject = async (id) => {
    if (!confirm('Delete this project and all of its files?')) return;
    await api(`/api/projects/${id}`, { method: 'DELETE' });
    setProjects((items) => items.filter((item) => item.id !== id));
    if (project?.id === id) setProject(null);
  };

  const previewUrl = project ? `/api/preview/${project.id}/index.html?v=${previewKey}` : '';
  const activeLanguage = useMemo(() => {
    const ext = activeFile?.name?.split('.').pop();
    return ({ js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', json: 'json', css: 'css', html: 'html', md: 'markdown', py: 'python' }[ext] || 'plaintext');
  }, [activeFile]);

  return (
    <div className="app-shell">
      <aside className={`rail ${sidebarOpen ? 'mobile-open' : ''}`}>
        <div className="brand-mark"><Bot size={20} /></div>
        <nav className="rail-nav">
          <button className="rail-button active" title="Workspace"><LayoutPanelLeft size={18} /></button>
          <button className="rail-button" title="Projects"><Folder size={18} /></button>
          <button className="rail-button" title="Cloud"><Cloud size={18} /></button>
        </nav>
        <div className="rail-bottom">
          <button className="rail-button" title="Settings" onClick={() => setShowSettings(true)}><Settings size={18} /></button>
          <div className="avatar">FA</div>
        </div>
      </aside>

      <aside className="project-sidebar">
        <div className="sidebar-brand">
          <div>
            <strong>FAHEEM ABDULLAH</strong>
            <span>AI SOFTWARE ENGINEERING</span>
          </div>
          <button className="icon-button" onClick={() => setSidebarOpen(false)}><X size={16} /></button>
        </div>
        <button className="new-project" onClick={createProject}><Plus size={16} /> New project</button>
        <div className="project-label"><span>Projects</span><span>{projects.length}</span></div>
        <div className="project-list">
          {projects.map((item) => (
            <button key={item.id} className={`project-item ${project?.id === item.id ? 'active' : ''}`} onClick={() => { setProject(item); setSidebarOpen(false); }}>
              <div className="project-icon"><Code2 size={15} /></div>
              <div className="project-meta"><strong>{item.name}</strong><span>{new Date(item.updatedAt).toLocaleDateString()}</span></div>
              <span className="project-menu" onClick={(event) => { event.stopPropagation(); deleteProject(item.id); }}><Trash2 size={13} /></span>
            </button>
          ))}
        </div>
        <div className="sidebar-footer">
          <button onClick={() => setShowSettings(true)}><Settings size={15} /> Settings</button>
          <button title="Notifications"><Bell size={15} /></button>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <button className="mobile-menu" onClick={() => setSidebarOpen(true)}><Menu size={19} /></button>
          <div className="breadcrumb">
            <span>Projects</span><ChevronRight size={12} />
            <strong>{project?.name || 'Select a project'}</strong>
          </div>
          <div className="top-actions">
            {project && <a className="text-button" href={`/api/projects/${project.id}/export`}><Download size={14} /> Export</a>}
            <button className="icon-button" title="Preview" onClick={() => setPreviewKey((key) => key + 1)}><RefreshCw size={15} /></button>
            <button className="icon-button" title="More"><MoreHorizontal size={16} /></button>
          </div>
        </header>

        <div className={`workgrid mobile-${mobileView}`}>
          <section className="chat-panel panel">
            <div className="panel-heading">
              <div><Bot size={15} /><span>Agent</span></div>
              <span className="status"><i /> Ready</span>
            </div>
            <div className="chat-scroll">
              {messages.length === 0 ? (
                <div className="empty-chat">
                  <div className="agent-orbit"><Bot size={24} /></div>
                  <h2>What should we build?</h2>
                  <p>Describe a website or application. I’ll inspect the project, plan the implementation, and work in your files.</p>
                  <div className="suggestions">
                    {['Build a modern portfolio', 'Create a SaaS dashboard', 'Make an e-commerce store'].map((text) => (
                      <button key={text} onClick={() => setMessage(text)}>{text}<ChevronRight size={13} /></button>
                    ))}
                  </div>
                </div>
              ) : messages.map((item, index) => (
                <div key={index} className={`message ${item.role}`}>
                  {item.role === 'assistant' && <div className="message-avatar"><Bot size={14} /></div>}
                  <div className={`message-body ${item.error ? 'error' : ''}`} dangerouslySetInnerHTML={{ __html: marked.parse(item.content) }} />
                </div>
              ))}
              {busy && <div className="message assistant"><div className="message-avatar"><Bot size={14} /></div><div className="typing"><i /><i /><i /></div></div>}
            </div>
            <div className="prompt-wrap">
              <textarea value={message} onChange={(event) => setMessage(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage(); } }} placeholder="Ask FAHEEM to build, edit, or explain…" />
              <div className="prompt-tools">
                <button className="attach-button" title="Context"><Plus size={15} /></button>
                <button className="send-button" onClick={sendMessage} disabled={busy || !message.trim()}><Play size={14} fill="currentColor" /></button>
              </div>
            </div>
          </section>

          <section className="editor-area panel">
            <div className="editor-top">
              <div className="explorer-pane">
                <div className="explorer-heading"><span>Explorer</span><div><CirclePlus size={13} /><MoreHorizontal size={13} /></div></div>
                <div className="tree">
                  {project ? <Tree nodes={tree} openFolders={openFolders} setOpenFolders={setOpenFolders} openFile={openFile} /> : <div className="explorer-empty">No project open</div>}
                </div>
              </div>
              <div className="code-pane">
                <div className="tabs">
                  {tabs.map((tab) => (
                    <button key={tab.path} className={`tab ${activeFile?.path === tab.path ? 'active' : ''}`} onClick={() => openFile(tab)}>
                      <LanguageIcon name={tab.name} /><span>{tab.name}</span><X size={11} onClick={(event) => { event.stopPropagation(); closeTab(tab.path); }} />
                    </button>
                  ))}
                </div>
                <div className="editor-wrap">
                  {activeFile ? (
                    <Editor
                      height="100%"
                      language={activeLanguage}
                      value={content}
                      theme="vs-dark"
                      onChange={(value) => saveContent(value || '')}
                      options={{ automaticLayout: true, fontSize: 13, fontFamily: '"SFMono-Regular", Consolas, monospace', minimap: { enabled: false }, padding: { top: 12 }, scrollBeyondLastLine: false, lineNumbersMinChars: 3, tabSize: 2 }}
                    />
                  ) : (
                    <div className="editor-empty"><Code2 size={28} /><span>Select a file to begin editing</span></div>
                  )}
                </div>
              </div>
            </div>
            <div className="terminal-pane">
              <div className="terminal-heading">
                <button className="active"><SquareTerminal size={13} /> Terminal</button>
                <button>Problems</button>
                <button>Output</button>
                <button className="terminal-clear" onClick={() => setTerminal('$ ')}>Clear</button>
              </div>
              <pre>{terminal}</pre>
              {project && (
                <form className="terminal-input" onSubmit={(event) => { event.preventDefault(); runCommand(); }}>
                  <span>$</span><input value={command} onChange={(event) => setCommand(event.target.value)} placeholder="Enter command" />
                </form>
              )}
            </div>
          </section>

          <section className="preview-panel panel">
            <div className="preview-heading">
              <div><AppWindow size={14} /><span>Preview</span></div>
              <div className="preview-controls">
                <button className={previewMode === 'desktop' ? 'active' : ''} onClick={() => setPreviewMode('desktop')} title="Desktop"><Monitor size={13} /></button>
                <button className={previewMode === 'mobile' ? 'active' : ''} onClick={() => setPreviewMode('mobile')} title="Mobile"><Smartphone size={13} /></button>
                <button title="Open in new tab" disabled={!project} onClick={() => window.open(previewUrl, '_blank')}><ExternalLink size={13} /></button>
              </div>
            </div>
            <div className="preview-stage">
              {project ? (
                <div className={`preview-frame ${previewMode}`}>
                  <iframe key={previewKey} src={previewUrl} title="Project preview" sandbox="allow-scripts allow-forms allow-modals" />
                </div>
              ) : (
                <div className="preview-empty"><div><AppWindow size={28} /></div><h3>No preview available</h3><p>Create or open a project to start building.</p></div>
              )}
            </div>
          </section>
        </div>

        <nav className="mobile-nav">
          {[['chat', MessageSquare, 'Chat'], ['files', Folder, 'Files'], ['preview', AppWindow, 'Preview']].map(([id, Icon, label]) => (
            <button key={id} className={mobileView === id ? 'active' : ''} onClick={() => setMobileView(id)}><Icon size={17} /><span>{label}</span></button>
          ))}
        </nav>
      </main>

      {showSettings && (
        <div className="modal-backdrop" onMouseDown={() => setShowSettings(false)}>
          <div className="settings-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-heading"><div><Settings size={17} /><strong>AI Provider Settings</strong></div><button onClick={() => setShowSettings(false)}><X size={16} /></button></div>
            <div className="settings-body">
              <label>Provider<select value={settings.provider} onChange={(event) => setSettings((v) => ({ ...v, provider: event.target.value }))}><option value="openai">OpenAI-compatible</option><option value="gemini">Google Gemini</option></select></label>
              <label>Model<input value={settings.model} onChange={(event) => setSettings((v) => ({ ...v, model: event.target.value }))} placeholder={settings.provider === 'gemini' ? 'gemini-2.0-flash' : 'gpt-4o-mini'} /></label>
              <label>API endpoint<input value={settings.endpoint} onChange={(event) => setSettings((v) => ({ ...v, endpoint: event.target.value }))} placeholder={settings.provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://api.openai.com/v1'} /></label>
              <label>API key<input type="password" value={settings.apiKey || ''} onChange={(event) => setSettings((v) => ({ ...v, apiKey: event.target.value }))} placeholder={settings.hasApiKey ? 'Stored key — enter to replace' : 'Enter server-side API key'} /><small>Stored on the server and never sent to the browser in responses.</small></label>
            </div>
            <div className="modal-actions"><button onClick={() => setShowSettings(false)}>Cancel</button><button className="primary" onClick={saveSettings}>Save settings</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
