import { useRoomStore } from '../../store/roomStore.js';

export const SUPPORTED_LANGUAGES = [
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'python', label: 'Python' },
  { id: 'java', label: 'Java' },
  { id: 'c', label: 'C' },
  { id: 'cpp', label: 'C++' },
  { id: 'sql', label: 'SQL (SQLite)' },
];

export function LanguageSelect({ value, onChange, disabled }) {
  const { availableLanguages } = useRoomStore();

  // Prefer server-probed runtimes when loaded so only working languages appear
  const serverLangs = Array.isArray(availableLanguages) && availableLanguages.length > 0
    ? availableLanguages.map((l) => {
        const known = SUPPORTED_LANGUAGES.find((s) => s.id === l.id.toLowerCase());
        return {
          id: l.id.toLowerCase(),
          label: known ? known.label : l.name,
        };
      })
    : SUPPORTED_LANGUAGES;

  const options = value && !serverLangs.some((l) => l.id === value)
    ? [...serverLangs, { id: value, label: `${value} (No runtime)` }]
    : serverLangs;

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      className="input-glass"
      aria-label="Programming language"
      style={{
        padding: '5px 10px',
        fontSize: '0.8125rem',
        cursor: disabled ? 'not-allowed' : 'pointer',
        height: '32px',
        width: 'auto',
      }}
    >
      {options.map((lang) => (
        <option
          key={lang.id}
          value={lang.id}
          style={{ background: 'var(--bg-base)', color: 'var(--text-primary)' }}
        >
          {lang.label}
        </option>
      ))}
    </select>
  );
}
