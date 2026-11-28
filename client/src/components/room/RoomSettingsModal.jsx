import { useState, useEffect } from 'react';
import { useRoomStore } from '../../store/roomStore.js';
import { updateRoomApi } from '../../api/rooms.js';
import { SUPPORTED_LANGUAGES } from '../editor/LanguageSelect.jsx';
import { toast } from '../../store/toastStore.js';
import { Settings, X, Loader2, Save, Globe, Lock } from 'lucide-react';

export function RoomSettingsModal({ isOpen, onClose }) {
  const { room, role, setRoom } = useRoomStore();
  const [name, setName] = useState('');
  const [language, setLanguage] = useState('javascript');
  const [visibility, setVisibility] = useState('public');
  const [defaultRole, setDefaultRole] = useState('editor');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen && room) {
      setName(room.name || '');
      setLanguage(room.language || 'javascript');
      setVisibility(room.visibility || 'public');
      setDefaultRole(room.defaultRole || 'editor');
      setError('');
    }
  }, [isOpen, room]);

  if (!isOpen || !room || role !== 'owner') return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Workspace name is required');
      return;
    }

    setIsSaving(true);
    setError('');
    try {
      const data = await updateRoomApi(room.id, {
        name: trimmed,
        language,
        visibility,
        defaultRole,
      });
      setRoom({ ...room, ...data.room, id: room.id }, role);
      toast.success('Workspace settings updated');
      onClose();
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Failed to update room settings');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="room-settings-title">
      <div
        className="glass-strong modal-content"
        onClick={(e) => e.stopPropagation()}
        style={styles.modalBox}
      >
        <div style={styles.header}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div className="mac-traffic-lights">
              <span className="mac-dot mac-dot-close" onClick={onClose} style={{ cursor: 'pointer' }} />
              <span className="mac-dot mac-dot-min" />
              <span className="mac-dot mac-dot-max" />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Settings size={18} style={{ color: 'var(--primary)' }} />
              <h3 id="room-settings-title" style={styles.title}>Workspace Settings</h3>
            </div>
          </div>
          <button onClick={onClose} className="btn-ghost" style={styles.closeBtn} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        {error && (
          <div role="alert" style={styles.errorBox}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} style={styles.form}>
          <div style={styles.field}>
            <label htmlFor="room-settings-name" style={styles.label}>Workspace Name</label>
            <input
              id="room-settings-name"
              type="text"
              className="input-glass"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              required
              autoFocus
            />
          </div>

          <div style={styles.field}>
            <label htmlFor="room-settings-lang" style={styles.label}>Default Language</label>
            <select
              id="room-settings-lang"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="input-glass"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.id} value={lang.id} style={{ background: 'var(--bg-base)' }}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

          <div style={styles.field}>
            <label style={styles.label}>Visibility</label>
            <div style={styles.visibilityRow}>
              <button
                type="button"
                onClick={() => setVisibility('public')}
                className={visibility === 'public' ? 'btn btn-primary' : 'btn btn-secondary'}
                style={styles.visBtn}
              >
                <Globe size={15} />
                <span>Public</span>
              </button>
              <button
                type="button"
                onClick={() => setVisibility('private')}
                className={visibility === 'private' ? 'btn btn-primary' : 'btn btn-secondary'}
                style={styles.visBtn}
              >
                <Lock size={15} />
                <span>Private</span>
              </button>
            </div>
          </div>

          <div style={styles.field}>
            <label htmlFor="room-settings-role" style={styles.label}>Default Join Role (Public)</label>
            <select
              id="room-settings-role"
              value={defaultRole}
              onChange={(e) => setDefaultRole(e.target.value)}
              className="input-glass"
            >
              <option value="editor" style={{ background: 'var(--bg-base)' }}>Editor (Edit, Run & Chat)</option>
              <option value="viewer" style={{ background: 'var(--bg-base)' }}>Viewer (Read-Only & Chat)</option>
            </select>
          </div>

          <div style={styles.actions}>
            <button type="button" onClick={onClose} className="btn btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={isSaving} className="btn btn-primary">
              {isSaving ? (
                <>
                  <Loader2 size={15} className="spinner" style={{ animation: 'spin 1s linear infinite' }} />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Save size={15} />
                  <span>Save Changes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const styles = {
  modalBox: {
    width: '100%',
    maxWidth: '480px',
    padding: '24px',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '18px',
    paddingBottom: '12px',
    borderBottom: '1px solid var(--glass-border-subtle)',
  },
  title: {
    fontSize: '1.125rem',
    fontWeight: '700',
    color: 'var(--text-primary)',
    margin: 0,
  },
  closeBtn: {
    padding: '6px',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-muted)',
    minWidth: '36px',
    minHeight: '36px',
  },
  errorBox: {
    padding: '10px 14px',
    borderRadius: 'var(--radius-md)',
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    border: '1px solid rgba(239, 68, 68, 0.3)',
    color: 'var(--danger)',
    fontSize: '0.8125rem',
    marginBottom: '14px',
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  label: {
    fontSize: '0.8125rem',
    fontWeight: '600',
    color: 'var(--text-primary)',
  },
  visibilityRow: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '10px',
  },
  visBtn: {
    justifyContent: 'center',
    minHeight: '42px',
  },
  actions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '10px',
    marginTop: '8px',
    paddingTop: '14px',
    borderTop: '1px solid var(--glass-border-subtle)',
  },
};
