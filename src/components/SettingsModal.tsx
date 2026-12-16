import { useEffect, useMemo, useState } from 'react';
import { Keyboard, Music, RotateCcw, Settings2, Info, X } from 'lucide-react';
import { useSettingsStore, type ShortcutPreset } from '../store/useSettingsStore';
import { useUiStore } from '../store/useUiStore';
import { COMMANDS, PRESETS, comboFromEvent, currentBindings, prettyCombo } from '../lib/commands';
import { ASPECTS } from '../data/project';

type Tab = 'general' | 'shortcuts' | 'audio' | 'about';

const TABS: { id: Tab; label: string; icon: typeof Keyboard }[] = [
  { id: 'general', label: 'Genel', icon: Settings2 },
  { id: 'shortcuts', label: 'Kısayollar', icon: Keyboard },
  { id: 'audio', label: 'Ses', icon: Music },
  { id: 'about', label: 'Hakkında', icon: Info },
];

/** Uygulama ayarları — menü çubuğunda Open Cut › Ayarlar… (⌘,). */
export function SettingsModal() {
  const [tab, setTab] = useState<Tab>('general');
  const close = () => useUiStore.getState().setSettingsOpen(false);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal settings" role="dialog" aria-modal="true" aria-label="Ayarlar">
        <div className="modal-header">
          <h2>Ayarlar</h2>
          <button className="btn icon ghost" onClick={close} title="Kapat (Esc)">
            <X size={16} />
          </button>
        </div>
        <div className="settings-body">
          <nav className="settings-nav">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
                <t.icon size={14} /> {t.label}
              </button>
            ))}
          </nav>
          <div className="settings-pane">
            {tab === 'general' && <General />}
            {tab === 'shortcuts' && <Shortcuts />}
            {tab === 'audio' && <AudioSettings />}
            {tab === 'about' && <About />}
          </div>
        </div>
      </div>
    </div>
  );
}

function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="set-row">
      <span>
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" className="switch" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function General() {
  const s = useSettingsStore();
  return (
    <>
      <div className="set-row">
        <span>
          <strong>Yeni proje en-boy oranı</strong>
          <small>Boş bir projeyle açılırken kullanılır.</small>
        </span>
        <select value={s.defaultAspect} onChange={(e) => s.set({ defaultAspect: e.target.value as typeof s.defaultAspect })}>
          {ASPECTS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label} — {a.hint}
            </option>
          ))}
        </select>
      </div>
      <Toggle label="Taslağı otomatik kaydet" hint="Uygulama kapansa da son düzenleme geri gelir." value={s.autosave} onChange={(v) => s.set({ autosave: v })} />
      <Toggle label="Dalga formlarını göster" hint="Ses izlerinde gerçek dalga formu çizilir." value={s.showWaveforms} onChange={(v) => s.set({ showWaveforms: v })} />
      <Toggle
        label="Tempo radarı"
        hint="Timeline'ın üstünde izleyicinin sıkılabileceği bölgeleri gösterir."
        value={s.pacingRadar}
        onChange={(v) => s.set({ pacingRadar: v })}
      />
      <button className="btn ghost" onClick={() => confirm('Tüm ayarlar varsayılana dönsün mü?') && s.reset()}>
        <RotateCcw size={14} /> Tüm ayarları sıfırla
      </button>
    </>
  );
}

function AudioSettings() {
  const s = useSettingsStore();
  return (
    <>
      <Toggle
        label="Müziği konuşmada otomatik kıs"
        hint="Yeni eklenen müzikte ducking açık gelir."
        value={s.duckMusic}
        onChange={(v) => s.set({ duckMusic: v })}
      />
      <Toggle
        label="Dışa aktarmada sosyal medya ses seviyesi"
        hint="Çıktı -14 LUFS'a ayarlanır (Instagram, TikTok, YouTube)."
        value={s.normalizeAudio}
        onChange={(v) => s.set({ normalizeAudio: v })}
      />
    </>
  );
}

function About() {
  return (
    <div className="about">
      <h3>Open Cut</h3>
      <p>Hızlı, sade, açık kaynak video düzenleyici. Tauri + React + FFmpeg.</p>
      <p className="lib-note">Ayarlar yalnızca bu bilgisayarda saklanır.</p>
    </div>
  );
}

function Shortcuts() {
  const preset = useSettingsStore((s) => s.shortcutPreset);
  const custom = useSettingsStore((s) => s.customBindings);
  const setS = useSettingsStore((s) => s.set);
  const setBinding = useSettingsStore((s) => s.setBinding);
  const [capture, setCapture] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const bindings = useMemo(() => currentBindings(), [preset, custom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tuş yakalama: bir sonraki tuş kombinasyonu bu komuta atanır (çakışan komuttan kaldırılır).
  useEffect(() => {
    if (!capture) return;
    useUiStore.getState().setCapturingKey(true);
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return setCapture(null);
      const combo = comboFromEvent(e);
      if (!combo) return;
      const all = currentBindings();
      for (const [id, keys] of Object.entries(all)) {
        if (id !== capture && keys.includes(combo)) setBinding(id, keys.filter((k) => k !== combo));
      }
      setBinding(capture, [combo]);
      setCapture(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      useUiStore.getState().setCapturingKey(false);
    };
  }, [capture, setBinding]);

  const q = query.toLocaleLowerCase('tr');
  const groups = [...new Set(COMMANDS.map((c) => c.group))];
  const customCount = Object.keys(custom).length;

  return (
    <>
      <div className="preset-grid">
        {(Object.keys(PRESETS) as ShortcutPreset[]).map((id) => (
          <button
            key={id}
            className={`preset-card${preset === id ? ' active' : ''}`}
            onClick={() => {
              if (customCount > 0 && !confirm('Kendi değiştirdiğin kısayollar sıfırlansın mı?')) {
                setS({ shortcutPreset: id });
                return;
              }
              setS({ shortcutPreset: id, customBindings: {} });
            }}
          >
            <strong>{PRESETS[id].name}</strong>
            <small>{PRESETS[id].hint}</small>
          </button>
        ))}
      </div>
      <div className="sc-toolbar">
        <input className="lib-search" placeholder="Komut ara…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {customCount > 0 && (
          <button className="btn ghost" onClick={() => setS({ customBindings: {} })} title="Şablonun orijinal tuşlarına dön">
            <RotateCcw size={13} /> {customCount} değişikliği sıfırla
          </button>
        )}
      </div>
      <div className="sc-table">
        {groups.map((g) => {
          const cmds = COMMANDS.filter((c) => c.group === g && (!q || c.label.toLocaleLowerCase('tr').includes(q)));
          if (cmds.length === 0) return null;
          return (
            <div key={g} className="sc-group">
              <h3>{g}</h3>
              {cmds.map((c) => {
                const keys = bindings[c.id] ?? [];
                return (
                  <div key={c.id} className={`sc-edit-row${custom[c.id] ? ' custom' : ''}`}>
                    <span>{c.label}</span>
                    <button
                      className={`kbd-btn${capture === c.id ? ' capturing' : ''}`}
                      onClick={() => setCapture(capture === c.id ? null : c.id)}
                      title="Tıkla ve yeni tuş kombinasyonuna bas (Esc: vazgeç)"
                    >
                      {capture === c.id ? 'Tuşa bas…' : keys.length ? keys.map((k) => <kbd key={k}>{prettyCombo(k)}</kbd>) : <em>atanmamış</em>}
                    </button>
                    {custom[c.id] && (
                      <button className="btn icon ghost" title="Şablondaki tuşa dön" onClick={() => setBinding(c.id, null)}>
                        <RotateCcw size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </>
  );
}
