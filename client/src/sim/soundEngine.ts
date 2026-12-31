export interface BuzzerToneSpec {
  id: string;
  freqHz: number;
  volume: number; // 0..1
}

class LabSoundEngine {
  private ctx: AudioContext | null = null;
  private voices = new Map<string, { osc: OscillatorNode; gain: GainNode }>();
  private muted = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) this.stopAll();
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Syncs active Web Audio buzzer voices smoothly to match the latest simulation state. */
  sync(tones: BuzzerToneSpec[]) {
    if (this.muted || tones.length === 0) {
      this.stopAll();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const nextIds = new Set(tones.map((t) => t.id));

    for (const [id, v] of this.voices.entries()) {
      if (!nextIds.has(id)) {
        try {
          v.gain.gain.cancelScheduledValues(now);
          v.gain.gain.setTargetAtTime(0, now, 0.012);
          v.osc.onended = () => {
            try {
              v.osc.disconnect();
              v.gain.disconnect();
            } catch {
              // ignore already disconnected nodes
            }
          };
          v.osc.stop(now + 0.06);
        } catch {
          // ignore already stopped oscillator
        }
        this.voices.delete(id);
      }
    }

    for (const tone of tones) {
      const freq = Math.min(4000, Math.max(120, tone.freqHz));
      // Comfortable safe headphone volume ceiling
      const gainLevel = Math.min(0.12, Math.max(0.01, tone.volume * 0.1));
      const existing = this.voices.get(tone.id);
      if (existing) {
        existing.osc.frequency.setTargetAtTime(freq, now, 0.015);
        existing.gain.gain.setTargetAtTime(gainLevel, now, 0.012);
      } else {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.setTargetAtTime(gainLevel, now, 0.012);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        this.voices.set(tone.id, { osc, gain });
      }
    }
  }

  stopAll() {
    if (!this.ctx) {
      this.voices.clear();
      return;
    }
    const now = this.ctx.currentTime;
    for (const v of this.voices.values()) {
      try {
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setTargetAtTime(0, now, 0.01);
        v.osc.onended = () => {
          try {
            v.osc.disconnect();
            v.gain.disconnect();
          } catch {
            // ignore already disconnected nodes
          }
        };
        v.osc.stop(now + 0.05);
      } catch {
        // ignore already stopped oscillator
      }
    }
    this.voices.clear();
  }
}

export const soundEngine = new LabSoundEngine();
