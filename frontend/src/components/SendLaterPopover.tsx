import { useState } from 'react';
import { Calendar, Clock, Globe } from 'lucide-react';
import {
  formatDetailTimestamp,
  formatLocalDateTimeInput,
  getLocalTimeZoneLabel,
  getTomorrowAt,
} from '../utils/date';

interface SendLaterPopoverProps {
  selectedUtcIso: string | null;
  onApply: (utcIso: string | null) => void;
  onClose: () => void;
}

export function SendLaterPopover({
  selectedUtcIso,
  onApply,
  onClose,
}: SendLaterPopoverProps) {
  const initialDate = selectedUtcIso ? new Date(selectedUtcIso) : getTomorrowAt(10, 0);
  const [localInput, setLocalInput] = useState<string>(formatLocalDateTimeInput(initialDate));
  const [error, setError] = useState<string | null>(null);

  const presets = [
    { label: 'Tomorrow', date: getTomorrowAt(9, 0) },
    { label: 'Tomorrow, 10:00 AM', date: getTomorrowAt(10, 0) },
    { label: 'Tomorrow, 11:00 AM', date: getTomorrowAt(11, 0) },
    { label: 'Tomorrow, 3:00 PM', date: getTomorrowAt(15, 0) },
  ];

  function handlePresetClick(presetDate: Date) {
    setError(null);
    setLocalInput(formatLocalDateTimeInput(presetDate));
  }

  function handleDone() {
    const parsed = new Date(localInput);
    if (Number.isNaN(parsed.getTime())) {
      setError('Please choose a valid date and time.');
      return;
    }
    onApply(parsed.toISOString());
    onClose();
  }

  const tzLabel = getLocalTimeZoneLabel();

  return (
    <div
      role="region"
      aria-label="Send Later schedule picker"
      className="absolute right-0 top-full mt-2 w-80 rounded-2xl bg-white border border-slate-200 shadow-xl p-4 z-30"
    >
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-1.5">
          <Clock className="w-4 h-4 text-[#00A651]" />
          <h2 className="text-sm font-bold text-slate-900">Send Later</h2>
        </div>
        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
          <Globe className="w-3 h-3" />
          {tzLabel}
        </span>
      </div>

      <div className="mb-3">
        <label htmlFor="send-later-dt" className="block text-xs font-medium text-slate-600 mb-1">
          Pick date &amp; time
        </label>
        <div className="relative flex items-center">
          <Calendar className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
          <input
            id="send-later-dt"
            type="datetime-local"
            value={localInput}
            onChange={(e) => {
              setError(null);
              setLocalInput(e.target.value);
            }}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 py-2 text-xs text-slate-800 focus:bg-white focus:border-emerald-600 focus:outline-none"
          />
        </div>
        {error && <p className="mt-1 text-[11px] text-red-600">{error}</p>}
      </div>

      <div className="space-y-1 mb-4">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
          Quick Presets
        </div>
        {presets.map((preset) => {
          const presetIsoInput = formatLocalDateTimeInput(preset.date);
          const isSelected = localInput === presetIsoInput;
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => handlePresetClick(preset.date)}
              className={`w-full flex items-center justify-between rounded-lg px-3 py-2 text-xs transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-emerald-50 text-emerald-800 font-semibold border border-emerald-200'
                  : 'text-slate-700 hover:bg-slate-50 border border-transparent'
              }`}
            >
              <span>{preset.label}</span>
              <span className="text-[11px] text-slate-400">
                {formatDetailTimestamp(preset.date.toISOString())}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between pt-3 border-t border-slate-100">
        <button
          type="button"
          onClick={() => {
            onApply(null);
            onClose();
          }}
          className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
        >
          Send now
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleDone}
            className="rounded-lg bg-[#00A651] hover:bg-[#008f45] text-white px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
