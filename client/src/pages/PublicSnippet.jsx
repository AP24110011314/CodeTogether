import { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { getPublicSnippetApi } from '../api/snippets.js';
import { createRoomApi } from '../api/rooms.js';
import { useAuthStore } from '../store/authStore.js';
import { ThemeToggle } from '../components/common/ThemeToggle.jsx';
import { toast } from '../store/toastStore.js';
import { Code2, Copy, Check, ExternalLink, Loader2, AlertCircle, ArrowLeft } from 'lucide-react';

export default function PublicSnippet() {
  const { shareToken } = useParams();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const [snippet, setSnippet] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setIsLoading(true);
    setError('');
    getPublicSnippetApi(shareToken)
      .then((data) => {
        setSnippet(data.snippet);
        document.title = `${data.snippet?.title || 'Snippet'} — CodeTogether`;
      })
      .catch((err) => {
        setError(err.response?.data?.error?.message || 'Shared snippet not found or link expired.');
      })
      .finally(() => setIsLoading(false));
  }, [shareToken]);

  const handleCopy = async () => {
    if (!snippet) return;
    await navigator.clipboard.writeText(snippet.code);
    setCopied(true);
    toast.success('Code copied to clipboard');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleOpenInRoom = async () => {
    if (!snippet) return;
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      const data = await createRoomApi({
        name: `${snippet.title} (Fork)`,
        language: snippet.language || 'javascript',
        visibility: 'public',
        initialCode: snippet.code,
      });
      navigate(`/room/${data.room.slug}`);
    } catch (err) {
      toast.error(err.response?.data?.error?.message || 'Failed to open snippet in room');
    }
  };

  return (
    <div style={styles.page}>
      <header className="glass dashboard-nav" style={styles.nav}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <Link to="/" className="btn-ghost" style={{ padding: '8px', borderRadius: '8px' }} aria-label="Home">
            <ArrowLeft size={18} />
          </Link>
          <div style={styles.logoBadge}>
            <Code2 size={18} style={{ color: '#FFFFFF' }} />
          </div>
          <span style={styles.brand}>CodeTogether Shared Snippet</span>
        </div>
        <ThemeToggle />
      </header>

      <main className="dashboard-main" style={styles.main}>
        {isLoading ? (
          <div className="glass-strong" style={styles.centerCard}>
            <Loader2 size={28} className="spinner" style={{ animation: 'spin 1s linear infinite', color: 'var(--primary)' }} />
            <p style={{ color: 'var(--text-secondary)', marginTop: '10px' }}>Loading shared snippet...</p>
          </div>
        ) : error ? (
          <div className="glass-strong" style={styles.centerCard}>
            <AlertCircle size={32} style={{ color: 'var(--danger)', marginBottom: '10px' }} />
            <h2 style={{ fontSize: '1.125rem', marginBottom: '6px' }}>Snippet Unavailable</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginBottom: '18px' }}>{error}</p>
            <Link to="/" className="btn btn-primary">Back to Home</Link>
          </div>
        ) : (
          <div className="glass-strong" style={styles.card}>
            <div style={styles.cardHeader}>
              <div>
                <h1 style={styles.title}>{snippet.title}</h1>
                <div style={styles.meta}>
                  <span className="badge-glass badge-primary" style={{ textTransform: 'capitalize' }}>
                    {snippet.language}
                  </span>
                  <span style={styles.author}>Shared by {snippet.authorName}</span>
                  {(snippet.tags || []).map((t) => (
                    <span key={t} className="badge-glass">#{t}</span>
                  ))}
                </div>
              </div>
              <div style={styles.actions}>
                <button type="button" onClick={handleCopy} className="btn btn-secondary">
                  {copied ? <Check size={15} style={{ color: 'var(--success)' }} /> : <Copy size={15} />}
                  <span>{copied ? 'Copied' : 'Copy Code'}</span>
                </button>
                <button type="button" onClick={handleOpenInRoom} className="btn btn-primary">
                  <ExternalLink size={15} />
                  <span>{user ? 'Open in Workspace' : 'Sign In to Fork'}</span>
                </button>
              </div>
            </div>

            <pre style={styles.codeBlock}>
              <code>{snippet.code}</code>
            </pre>
          </div>
        )}
      </main>
    </div>
  );
}

const styles = {
  page: {
    minHeight: '100dvh',
    display: 'flex',
    flexDirection: 'column',
  },
  nav: {
    margin: '16px 24px',
    padding: '12px 20px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 'var(--radius-xl)',
  },
  logoBadge: {
    width: '34px',
    height: '34px',
    borderRadius: '10px',
    background: 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brand: {
    fontWeight: '700',
    fontSize: '1rem',
    color: 'var(--text-primary)',
  },
  main: {
    maxWidth: '960px',
    width: '100%',
    margin: '0 auto',
    padding: '12px 24px 48px',
  },
  centerCard: {
    padding: '40px 24px',
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    borderRadius: 'var(--radius-xl)',
  },
  card: {
    padding: '24px',
    borderRadius: 'var(--radius-xl)',
    display: 'flex',
    flexDirection: 'column',
    gap: '18px',
  },
  cardHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '16px',
    flexWrap: 'wrap',
  },
  title: {
    fontSize: '1.375rem',
    fontWeight: '700',
    color: 'var(--text-primary)',
    marginBottom: '8px',
  },
  meta: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  author: {
    fontSize: '0.8125rem',
    color: 'var(--text-secondary)',
  },
  actions: {
    display: 'flex',
    gap: '10px',
    flexWrap: 'wrap',
  },
  codeBlock: {
    padding: '18px',
    borderRadius: 'var(--radius-md)',
    backgroundColor: 'var(--editor-bg)',
    border: '1px solid var(--editor-border)',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.84375rem',
    lineHeight: '1.6',
    color: 'var(--text-primary)',
    overflowX: 'auto',
    maxHeight: '65dvh',
  },
};
