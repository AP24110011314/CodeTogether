import { useState, useEffect, useCallback } from 'react';
import { useRoomStore } from '../../store/roomStore.js';
import {
  getRoomSnapshotsApi,
  createRoomSnapshotApi,
  restoreRoomSnapshotApi,
} from '../../api/rooms.js';
import { toast } from '../../store/toastStore.js';
import { History, Plus, RotateCcw, X, Loader2, Clock, User } from 'lucide-react';

export function SnapshotsModal({ isOpen, onClose }) {
  const { room, role } = useRoomStore();
  const [snapshots, setSnapshots] = useState([]);
  const [selected, setSelected] = useState(null);
  const [label, setLabel] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);

  const canEdit = role === 'owner' || role === 'editor';

  const loadSnapshots = useCallback(async () => {
    if (!room?.id) return;
    setIsLoading(true);
    try {
      const data = await getRoomSnapshotsApi(room.id);
      const list = data.snapshots || [];
      setSnapshots(list);
      setSelected((prev) => list.find((s) => s.id === prev?.id) || list[0] || null);
    } catch (err) {
      toast.error(err.response?.data?.error?.message || 'Failed to load snapshots');
    } finally {
      setIsLoading(false);
    }
  }, [room?.id]);

  useEffect(() => {
    if (isOpen) {
      loadSnapshots();
    }
  }, [isOpen, loadSnapshots]);

  if (!isOpen || !room) return null;

  const handleCreate = async (e) => {
    e.preventDefault();
    const trimmed = label.trim();
    if (!trimmed || isSaving) return;
    setIsSaving(true);
    try {
      const data = await createRoomSnapshotApi(room.id, trimmed);
      setLabel('');
      toast.success(`Saved checkpoint "${data.snapshot.label}"`);
      await loadSnapshots();
      setSelected(data.snapshot);
    } catch (err) {
      toast.error(err.response?.data?.error?.message || 'Failed to create snapshot');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRestore = async (snap) => {
    if (!snap || !canEdit || isRestoring) return;
    if (!window.confirm(`Restore checkpoint "${snap.label}"? This replaces the current shared editor content for everyone.`)) {
      return;
    }
    setIsRestoring(true);
    try {
      await restoreRoomSnapshotApi(room.id, snap.id);
      toast.success(`Restored "${snap.label}"`);
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.error?.message || 'Failed to restore snapshot');
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="snapshots-modal-title">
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
              <History size={18} style={{ color: 'var(--primary)' }} />
              <h3 id="snapshots-modal-title" style={styles.title}>Versioned Checkpoints</h3>
            </div>
          </div>
          <button onClick={onClose} className="btn-ghost" style={{ padding: '6px' }} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        {canEdit && (
          <form onSubmit={handleCreate} style={styles.createForm}>
            <input
              type="text"
              className="input-glass"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Checkpoint label (e.g. Before refactor, Passing tests)..."
              maxLength={80}
              aria-label="Checkpoint label"
              style={{ flex: 1, minWidth: 0 }}
            />
            <button type="submit" disabled={!label.trim() || isSaving} className="btn btn-primary">
              {isSaving ? <Loader2 size={15} className="spinner" style={{ animation: 'spin 1s linear infinite' }} /> : <Plus size={15} />}
              <span>Save Checkpoint</span>
            </button>
          </form>
        )}

        <div className="modal-split-grid" style={styles.bodyGrid}>
          <div style={styles.listPane}>
            {isLoading ? (
              <div style={styles.emptyText}>Loading checkpoints...</div>
            ) : snapshots.length === 0 ? (
              <div style={styles.emptyText}>No checkpoints saved yet.</div>
            ) : (
              snapshots.map((s) => {
                const isSelected = selected?.id === s.id;
                return (
                  <div
                    key={s.id}
                    onClick={() => setSelected(s)}
                    className={isSelected ? 'glass' : 'glass-subtle'}
                    style={{
                      ...styles.item,
                      borderColor: isSelected ? 'var(--primary)' : 'var(--glass-border-subtle)',
                    }}
                  >
                    <div style={styles.itemLabel}>{s.label}</div>
                    <div style={styles.itemMeta}>
                      <span><Clock size={11} /> {new Date(s.createdAt).toLocaleTimeString()}</span>
                      <span><User size={11} /> {s.createdBy?.name || 'Member'}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div style={styles.previewPane}>
            {selected ? (
              <>
                <div style={styles.previewHeader}>
                  <span style={styles.previewTitle}>{selected.label}</span>
                  <span className="badge-glass">{selected.language}</span>
                </div>
                <pre style={styles.codePreview}>
                  <code>{selected.code || '(empty document)'}</code>
                </pre>
              </>
            ) : (
              <div style={styles.emptyText}>Select a checkpoint to inspect code</div>
            )}
          </div>
        </div>

        <div style={styles.footer}>
          <button type="button" onClick={onClose} className="btn btn-secondary">
            Close
          </button>
          {canEdit && selected && (
            <button
              type="button"
              onClick={() => handleRestore(selected)}
              disabled={isRestoring}
              className="btn btn-primary"
            >
              {isRestoring ? <Loader2 size={15} className="spinner" style={{ animation: 'spin 1s linear infinite' }} /> : <RotateCcw size={15} />}
              <span>Restore Selected</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const styles = {
  modalBox: {
    width: '100%',
    maxWidth: '780px',
    padding: '24px',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '16px',
    paddingBottom: '12px',
    borderBottom: '1px solid var(--glass-border-subtle)',
  },
  title: {
    fontSize: '1.125rem',
    fontWeight: '700',
    color: 'var(--text-primary)',
    margin: 0,
  },
  createForm: {
    display: 'flex',
    gap: '8px',
    marginBottom: '16px',
    flexWrap: 'wrap',
  },
  bodyGrid: {
    display: 'grid',
    gridTemplateColumns: '250px 1fr',
    gap: '14px',
    height: '320px',
    marginBottom: '18px',
  },
  listPane: {
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    paddingRight: '4px',
  },
  item: {
    padding: '10px 12px',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
  },
  itemLabel: {
    fontSize: '0.8125rem',
    fontWeight: '600',
    color: 'var(--text-primary)',
    marginBottom: '4px',
  },
  itemMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    fontSize: '0.6875rem',
    color: 'var(--text-muted)',
    flexWrap: 'wrap',
  },
  previewPane: {
    borderRadius: 'var(--radius-md)',
    padding: '12px',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: 'var(--editor-bg)',
    border: '1px solid var(--editor-border)',
    overflow: 'hidden',
  },
  previewHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '8px',
  },
  previewTitle: {
    fontSize: '0.875rem',
    fontWeight: '600',
    color: 'var(--text-primary)',
  },
  codePreview: {
    flex: 1,
    margin: 0,
    fontFamily: 'var(--font-mono)',
    fontSize: '0.75rem',
    color: 'var(--text-primary)',
    overflow: 'auto',
  },
  emptyText: {
    padding: '24px 0',
    textAlign: 'center',
    fontSize: '0.8125rem',
    color: 'var(--text-muted)',
  },
  footer: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '10px',
    paddingTop: '14px',
    borderTop: '1px solid var(--glass-border-subtle)',
  },
};
