import React from 'react';
import { X } from 'lucide-react';

export interface AutomixTelemetrySnapshot {
  state?: 'idle' | 'arming' | 'lapping';
  active?: boolean;
  crossfading?: boolean;
  outgoingTrackId?: string | null;
  incomingTrackId?: string | null;
  outgoingTitle?: string | null;
  incomingTitle?: string | null;
  progress?: number;
  outgoingRms?: number;
  incomingRms?: number;
  mode?: 'auto' | 'loop_mix' | 'bass_swap' | 'equal_power';
  bpmCurrent?: number;
  bpmTarget?: number;
  beatPhase?: number;
  vocalClashAvoided?: boolean;
}

export interface MixWaveformPillProps {
  telemetry?: AutomixTelemetrySnapshot | null;
  fallbackActive?: boolean;
  fallbackTargetTitle?: string | null;
  onAbort?: () => void;
  className?: string;
}

function formatMixMode(mode?: string): string {
  switch (mode) {
    case 'loop_mix':
      return 'LoopMix';
    case 'bass_swap':
      return 'BassSwap';
    case 'equal_power':
      return 'EqualPower';
    default:
      return 'SmartMix';
  }
}

export const MixWaveformPill: React.FC<MixWaveformPillProps> = ({
  telemetry,
  fallbackActive = false,
  fallbackTargetTitle = null,
  onAbort,
  className = '',
}) => {
  const isCrossfading = Boolean(telemetry?.active && telemetry?.crossfading) || fallbackActive;
  if (!isCrossfading) {
    return null;
  }

  const outRms = Math.max(0.12, Math.min(1, Number(telemetry?.outgoingRms ?? 0.55)));
  const inRms = Math.max(0.12, Math.min(1, Number(telemetry?.incomingRms ?? 0.45)));
  const progress = Math.max(0, Math.min(1, Number(telemetry?.progress ?? 0.35)));
  const modeLabel = formatMixMode(telemetry?.mode);
  const bpmCur = Number(telemetry?.bpmCurrent ?? 0);
  const bpmTarget = Number(telemetry?.bpmTarget ?? 0);
  const nextTitle =
    (telemetry?.incomingTitle || fallbackTargetTitle || 'Next track').trim() || 'Next track';

  return (
    <div
      data-testid="mix-waveform-pill"
      className={`w-fit max-w-sm rounded-full px-3.5 py-1.5 border border-white/15 bg-black/70 backdrop-blur-xl shadow-xl flex items-center gap-2.5 text-[11px] text-white select-none ${className}`}
    >
      {/* Dual outgoing/incoming RMS mini-bars */}
      <div className="flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
        <span
          className="w-1 rounded-full bg-rose-400 transition-all duration-75"
          style={{ height: `${Math.round(outRms * 100)}%` }}
        />
        <span
          className="w-1 rounded-full bg-emerald-400 transition-all duration-75"
          style={{ height: `${Math.round(inRms * 100)}%` }}
        />
      </div>

      {/* Mode badge */}
      <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px] font-semibold tracking-wide shrink-0">
        {modeLabel}
      </span>

      {/* BPM ramp readout when beat-locked */}
      {bpmCur > 30 && bpmTarget > 30 && (
        <span className="text-[10px] font-mono text-white/80 shrink-0">
          {Math.round(bpmCur)}
          {Math.round(bpmCur) !== Math.round(bpmTarget) ? `->${Math.round(bpmTarget)}` : ''} BPM
        </span>
      )}

      {/* Title + thin progress gauge */}
      <div className="flex flex-col min-w-0 max-w-[140px]">
        <span className="truncate font-medium text-white/95 leading-tight">{nextTitle}</span>
        <div className="w-full h-0.5 mt-0.5 rounded-full bg-white/15 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-rose-400 to-emerald-400 transition-all duration-100"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      </div>

      {onAbort && (
        <button
          type="button"
          data-testid="automix-abort-btn"
          onClick={onAbort}
          title="Abort Automix transition"
          className="ml-0.5 p-0.5 rounded-full text-white/65 hover:text-white hover:bg-white/15 transition-colors shrink-0"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
};
