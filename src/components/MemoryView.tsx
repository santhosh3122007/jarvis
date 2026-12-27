import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, Copy, Download, Trash2 } from 'lucide-react';
import type {
  FactItem,
  JarvisSettings,
  NoteItem,
  ReminderItem,
  UnknownMessageItem,
} from '../shared/types';
import { memoryRepo, notesRepo, remindersRepo, unknownRepo } from '../services/storage';

interface MemoryViewProps {
  settings: JarvisSettings;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onBack: () => void;
}

type MemoryTab = 'facts' | 'notes' | 'reminders' | 'unknown';

function toLocalDateTimeInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function downloadJsonFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const MemoryView: React.FC<MemoryViewProps> = ({
  settings,
  onUpdateSettings,
  onBack,
}) => {
  const [tab, setTab] = useState<MemoryTab>('facts');
  const [query, setQuery] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [exportJsonText, setExportJsonText] = useState<string | null>(null);
  const [copiedExport, setCopiedExport] = useState(false);
  const [copiedCsv, setCopiedCsv] = useState(false);
  const [confirmForgetOpen, setConfirmForgetOpen] = useState(false);

  const [factModal, setFactModal] = useState<{
    open: boolean;
    key: string;
    value: string;
    isEdit: boolean;
  }>({ open: false, key: '', value: '', isEdit: false });

  const [noteModal, setNoteModal] = useState<{
    open: boolean;
    id: number | null;
    text: string;
  }>({ open: false, id: null, text: '' });

  const [reminderModal, setReminderModal] = useState<{
    open: boolean;
    id: number | null;
    text: string;
    whenLocal: string;
  }>({ open: false, id: null, text: '', whenLocal: '' });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFactModal({ open: false, key: '', value: '', isEdit: false });
        setNoteModal({ open: false, id: null, text: '' });
        setReminderModal({ open: false, id: null, text: '', whenLocal: '' });
        setExportJsonText(null);
        setConfirmForgetOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const reload = () => setRefreshTick((t) => t + 1);

  void refreshTick;
  const facts: FactItem[] = memoryRepo.search(query);
  const notes: NoteItem[] = notesRepo.search(query);
  const reminders: ReminderItem[] = remindersRepo.search(query);
  const qLower = query.trim().toLowerCase();
  const unknownMessages: UnknownMessageItem[] = unknownRepo
    .listAll()
    .filter((u) => !qLower || u.message.toLowerCase().includes(qLower));

  const handleExport = () => {
    const payload = JSON.stringify(
      {
        facts: memoryRepo.listAll(),
        notes: notesRepo.listAll(),
        reminders: remindersRepo.listAll(),
        unknownMessages: unknownRepo.listAll(),
      },
      null,
      2
    );
    setCopiedExport(false);
    setExportJsonText(payload);
  };

  const handleCopyExport = async () => {
    if (!exportJsonText) return;
    try {
      await navigator.clipboard.writeText(exportJsonText);
      setCopiedExport(true);
      window.setTimeout(() => setCopiedExport(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handleCopyUnknownCsv = async () => {
    if (unknownMessages.length === 0) return;
    const csv = [
      'text,intent,confidence',
      ...unknownMessages.map(
        (u) => `"${u.message.replace(/"/g, '""')}",unknown,${u.confidence.toFixed(3)}`
      ),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(csv);
      setCopiedCsv(true);
      window.setTimeout(() => setCopiedCsv(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleForgetAll = () => {
    memoryRepo.clear();
    notesRepo.clear();
    remindersRepo.clear();
    unknownRepo.clear();
    setConfirmForgetOpen(false);
    reload();
  };

  return (
    <div className="flex flex-col h-full bg-black text-[#E6E6E6]">
      {/* AppBar + Tabs */}
      <header className="border-b border-[#1F1F1F] bg-black shrink-0">
        <div className="h-14 px-3 sm:px-4 flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="p-1.5 text-[#E6E6E6] hover:text-[#00E5FF] cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" strokeWidth={1.75} />
          </button>
          <span className="font-mono-jarvis text-[13px] tracking-wider">MEMORY</span>
        </div>

        <div className="grid grid-cols-4 border-t border-[#1F1F1F] max-w-3xl mx-auto">
          {(['facts', 'notes', 'reminders', 'unknown'] as MemoryTab[]).map((t) => {
            const active = tab === t;
            const count =
              t === 'facts'
                ? facts.length
                : t === 'notes'
                ? notes.length
                : t === 'reminders'
                ? reminders.length
                : unknownMessages.length;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`py-2.5 font-mono-jarvis text-[10px] tracking-wider border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#00E5FF] text-[#E6E6E6]'
                    : 'border-transparent text-[#6B6B6B] hover:text-[#E6E6E6]'
                }`}
              >
                {t.toUpperCase()}
                {count > 0 ? ` (${count})` : ''}
              </button>
            );
          })}
        </div>
      </header>

      {/* Search + Memory Toggle */}
      <div className="p-3 sm:px-6 border-b border-[#1F1F1F]">
        <div className="max-w-3xl mx-auto flex items-center gap-3">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="SEARCH"
            className="flex-1 h-9 px-3 bg-[#0A0A0A] border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[13px] text-[#E6E6E6] placeholder:font-mono-jarvis placeholder:text-[10px] placeholder:text-[#6B6B6B]"
          />
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <span className="font-mono-jarvis text-[10px] text-[#6B6B6B]">
              {settings.memoryEnabled ? 'ON' : 'OFF'}
            </span>
            <input
              type="checkbox"
              checked={settings.memoryEnabled}
              onChange={(e) => onUpdateSettings({ memoryEnabled: e.target.checked })}
              className="accent-[#00E5FF] w-4 h-4 cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* Tab Content */}
      <main className="flex-1 overflow-y-auto px-3 sm:px-6 py-3">
        <div className="max-w-3xl mx-auto h-full flex flex-col">
          {tab === 'facts' && (
            <div className="flex-1 flex flex-col gap-2">
              {facts.length === 0 ? (
                <div className="flex-1 flex items-center justify-center font-mono-jarvis text-[10px] text-[#6B6B6B]">
                  NO FACTS
                </div>
              ) : (
                facts.map((row) => (
                  <div
                    key={row.key}
                    className="flex items-center justify-between px-3 py-2.5 bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px]"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setFactModal({
                          open: true,
                          key: row.key,
                          value: row.value,
                          isEdit: true,
                        })
                      }
                      className="flex-1 text-left cursor-pointer"
                    >
                      <div className="font-mono-jarvis text-[11px] text-[#00E5FF]">
                        {row.key}
                      </div>
                      <div className="text-[13px] text-[#E6E6E6] mt-0.5">{row.value}</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        memoryRepo.deleteByKey(row.key);
                        reload();
                      }}
                      aria-label={`Delete ${row.key}`}
                      className="p-1.5 text-[#6B6B6B] hover:text-[#FF4D4D] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
              <div className="pt-2 flex justify-center">
                <button
                  type="button"
                  onClick={() =>
                    setFactModal({ open: true, key: '', value: '', isEdit: false })
                  }
                  className="px-4 py-2 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#E6E6E6] cursor-pointer"
                >
                  ADD FACT
                </button>
              </div>
            </div>
          )}

          {tab === 'notes' && (
            <div className="flex-1 flex flex-col gap-2">
              {notes.length === 0 ? (
                <div className="flex-1 flex items-center justify-center font-mono-jarvis text-[10px] text-[#6B6B6B]">
                  NO NOTES
                </div>
              ) : (
                notes.map((row) => (
                  <div
                    key={row.id}
                    className="flex items-center justify-between px-3 py-2.5 bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px]"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setNoteModal({ open: true, id: row.id, text: row.text })
                      }
                      className="flex-1 text-left text-[13px] text-[#E6E6E6] cursor-pointer"
                    >
                      {row.text}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        notesRepo.delete(row.id);
                        reload();
                      }}
                      aria-label="Delete note"
                      className="p-1.5 text-[#6B6B6B] hover:text-[#FF4D4D] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
              <div className="pt-2 flex justify-center">
                <button
                  type="button"
                  onClick={() => setNoteModal({ open: true, id: null, text: '' })}
                  className="px-4 py-2 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#E6E6E6] cursor-pointer"
                >
                  ADD NOTE
                </button>
              </div>
            </div>
          )}

          {tab === 'reminders' && (
            <div className="flex-1 flex flex-col gap-2">
              {reminders.length === 0 ? (
                <div className="flex-1 flex items-center justify-center font-mono-jarvis text-[10px] text-[#6B6B6B]">
                  NO REMINDERS
                </div>
              ) : (
                reminders.map((row) => (
                  <div
                    key={row.id}
                    className="flex items-center justify-between px-3 py-2.5 bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px]"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setReminderModal({
                          open: true,
                          id: row.id,
                          text: row.text,
                          whenLocal: toLocalDateTimeInput(row.whenAt),
                        })
                      }
                      className="flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <div className="text-[13px] text-[#E6E6E6]">{row.text}</div>
                        {row.isAlarm && (
                          <span className="px-1.5 py-0.5 border border-[#00E5FF]/50 rounded-[2px] font-mono-jarvis text-[8px] text-[#00E5FF]">
                            ALARM
                          </span>
                        )}
                        {row.fired && (
                          <span className="px-1.5 py-0.5 border border-[#333333] rounded-[2px] font-mono-jarvis text-[8px] text-[#6B6B6B]">
                            FIRED
                          </span>
                        )}
                      </div>
                      <div className="font-mono-jarvis text-[9px] text-[#6B6B6B] mt-0.5">
                        {new Date(row.whenAt).toLocaleString()}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        remindersRepo.delete(row.id);
                        reload();
                      }}
                      aria-label="Delete reminder"
                      className="p-1.5 text-[#6B6B6B] hover:text-[#FF4D4D] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
              <div className="pt-2 flex justify-center">
                <button
                  type="button"
                  onClick={() =>
                    setReminderModal({
                      open: true,
                      id: null,
                      text: '',
                      whenLocal: toLocalDateTimeInput(
                        new Date(Date.now() + 3600000).toISOString()
                      ),
                    })
                  }
                  className="px-4 py-2 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#E6E6E6] cursor-pointer"
                >
                  ADD REMINDER
                </button>
              </div>
            </div>
          )}

          {tab === 'unknown' && (
            <div className="flex-1 flex flex-col gap-2">
              {unknownMessages.length === 0 ? (
                <div className="flex-1 flex items-center justify-center font-mono-jarvis text-[10px] text-[#6B6B6B] text-center leading-relaxed">
                  NO UNKNOWN MESSAGES
                  <br />
                  LOW-CONFIDENCE COMMANDS ARE LOGGED HERE FOR RETRAINING
                </div>
              ) : (
                unknownMessages.map((row) => (
                  <div
                    key={row.id}
                    className="flex items-center justify-between px-3 py-2.5 bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px]"
                  >
                    <div className="flex-1 min-w-0 pr-3">
                      <div className="text-[13px] text-[#E6E6E6] break-words">
                        {row.message}
                      </div>
                      <div className="font-mono-jarvis text-[9px] text-[#6B6B6B] mt-0.5">
                        CONF {(row.confidence * 100).toFixed(1)}% //{' '}
                        {new Date(row.createdAt).toLocaleString()}
                      </div>
                    </div>
                  </div>
                ))
              )}
              {unknownMessages.length > 0 && (
                <div className="pt-2 flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyUnknownCsv}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#E6E6E6] cursor-pointer"
                  >
                    {copiedCsv ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#00E5FF]" /> COPIED CSV
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" /> COPY CSV
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      unknownRepo.clear();
                      reload();
                    }}
                    className="px-3.5 py-2 border border-[#1F1F1F] hover:border-[#FF4D4D] rounded-[2px] font-mono-jarvis text-[10px] text-[#E6E6E6] hover:text-[#FF4D4D] cursor-pointer"
                  >
                    CLEAR LOG
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Bottom Action Bar */}
      <footer className="p-3 sm:px-6 border-t border-[#1F1F1F] shrink-0">
        <div className="max-w-3xl mx-auto grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="py-2 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#E6E6E6] cursor-pointer"
          >
            EXPORT JSON
          </button>
          <button
            type="button"
            onClick={() => setConfirmForgetOpen(true)}
            className="py-2 border border-[#1F1F1F] hover:border-[#FF4D4D] rounded-[2px] font-mono-jarvis text-[10px] text-[#E6E6E6] hover:text-[#FF4D4D] cursor-pointer"
          >
            FORGET ALL
          </button>
        </div>
      </footer>

      {/* Fact Modal */}
      {factModal.open && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-4">
            <h2 className="font-mono-jarvis text-[12px] text-[#E6E6E6] mb-3">
              {factModal.isEdit ? 'EDIT FACT' : 'ADD FACT'}
            </h2>
            <input
              type="text"
              value={factModal.key}
              onChange={(e) => setFactModal((s) => ({ ...s, key: e.target.value }))}
              placeholder="KEY"
              className="w-full h-9 px-3 mb-2 bg-black border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[13px]"
            />
            <input
              type="text"
              value={factModal.value}
              onChange={(e) => setFactModal((s) => ({ ...s, value: e.target.value }))}
              placeholder="VALUE"
              className="w-full h-9 px-3 mb-4 bg-black border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[13px]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFactModal({ open: false, key: '', value: '', isEdit: false })}
                className="px-3 py-1.5 border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={() => {
                  if (factModal.key.trim()) {
                    memoryRepo.setValue(factModal.key.trim(), factModal.value.trim());
                    reload();
                  }
                  setFactModal({ open: false, key: '', value: '', isEdit: false });
                }}
                className="px-3 py-1.5 border border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#00E5FF] cursor-pointer"
              >
                SAVE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Note Modal */}
      {noteModal.open && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-4">
            <h2 className="font-mono-jarvis text-[12px] text-[#E6E6E6] mb-3">
              {noteModal.id === null ? 'ADD NOTE' : 'EDIT NOTE'}
            </h2>
            <input
              type="text"
              value={noteModal.text}
              onChange={(e) => setNoteModal((s) => ({ ...s, text: e.target.value }))}
              placeholder="NOTE"
              className="w-full h-9 px-3 mb-4 bg-black border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[13px]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteModal({ open: false, id: null, text: '' })}
                className="px-3 py-1.5 border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={() => {
                  if (noteModal.text.trim()) {
                    if (noteModal.id === null) notesRepo.add(noteModal.text.trim());
                    else notesRepo.update(noteModal.id, noteModal.text.trim());
                    reload();
                  }
                  setNoteModal({ open: false, id: null, text: '' });
                }}
                className="px-3 py-1.5 border border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#00E5FF] cursor-pointer"
              >
                SAVE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reminder Modal */}
      {reminderModal.open && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-4">
            <h2 className="font-mono-jarvis text-[12px] text-[#E6E6E6] mb-3">
              {reminderModal.id === null ? 'ADD REMINDER' : 'EDIT REMINDER'}
            </h2>
            <input
              type="text"
              value={reminderModal.text}
              onChange={(e) => setReminderModal((s) => ({ ...s, text: e.target.value }))}
              placeholder="REMINDER"
              className="w-full h-9 px-3 mb-2 bg-black border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[13px]"
            />
            <input
              type="datetime-local"
              value={reminderModal.whenLocal}
              onChange={(e) =>
                setReminderModal((s) => ({ ...s, whenLocal: e.target.value }))
              }
              className="w-full h-9 px-3 mb-4 bg-black border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[12px] font-mono-jarvis text-[#E6E6E6] [color-scheme:dark]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  setReminderModal({ open: false, id: null, text: '', whenLocal: '' })
                }
                className="px-3 py-1.5 border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={() => {
                  if (reminderModal.text.trim()) {
                    const parsed = reminderModal.whenLocal
                      ? new Date(reminderModal.whenLocal)
                      : new Date(Date.now() + 3600000);
                    const when = Number.isNaN(parsed.getTime())
                      ? new Date(Date.now() + 3600000)
                      : parsed;
                    if (reminderModal.id === null) {
                      remindersRepo.add(reminderModal.text.trim(), when);
                    } else {
                      remindersRepo.update(reminderModal.id, reminderModal.text.trim(), when);
                    }
                    reload();
                  }
                  setReminderModal({ open: false, id: null, text: '', whenLocal: '' });
                }}
                className="px-3 py-1.5 border border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#00E5FF] cursor-pointer"
              >
                SAVE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export JSON Modal */}
      {exportJsonText !== null && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-4">
            <h2 className="font-mono-jarvis text-[12px] text-[#00E5FF] mb-3">
              EXPORT JSON
            </h2>
            <pre className="max-h-72 overflow-auto p-3 bg-black border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[11px] text-[#E6E6E6]">
              {exportJsonText}
            </pre>
            <div className="flex flex-wrap justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={handleCopyExport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                {copiedExport ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#00E5FF]" /> COPIED
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> COPY
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => downloadJsonFile('jarvis-memory.json', exportJsonText)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#00E5FF] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> DOWNLOAD
              </button>
              <button
                type="button"
                onClick={() => setExportJsonText(null)}
                className="px-3 py-1.5 border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                CLOSE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Forget All Modal */}
      {confirmForgetOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-4">
            <h2 className="font-mono-jarvis text-[12px] text-[#E6E6E6] mb-2">
              FORGET EVERYTHING
            </h2>
            <p className="text-[13px] text-[#6B6B6B] mb-4">
              Remove facts, notes, reminders, and unknown message logs?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmForgetOpen(false)}
                className="px-3 py-1.5 border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={handleForgetAll}
                className="px-3 py-1.5 border border-[#FF4D4D] rounded-[2px] font-mono-jarvis text-[10px] text-[#FF4D4D] cursor-pointer"
              >
                FORGET
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
