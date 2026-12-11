class ChaosSoundManager {
    constructor() {
        this.ctx = null;
        this.masterGain = null;
        this.bgmGain = null;
        this.sfxGain = null;

        this.settings = this.loadSettings();
        this.isBgmPlaying = false;
        this.bgmTimer = null;
        this.bgmStep = 0;
    }

    loadSettings() {
        try {
            const raw = localStorage.getItem('chaosMarbleAudioSettings');
            if (raw) {
                const parsed = JSON.parse(raw);
                return {
                    master: typeof parsed.master === 'number' ? parsed.master : 0.7,
                    bgm: typeof parsed.bgm === 'number' ? parsed.bgm : 0.45,
                    sfx: typeof parsed.sfx === 'number' ? parsed.sfx : 0.8,
                    muted: !!parsed.muted
                };
            }
        } catch (e) {}
        return { master: 0.7, bgm: 0.45, sfx: 0.8, muted: false };
    }

    saveSettings() {
        try {
            localStorage.setItem('chaosMarbleAudioSettings', JSON.stringify(this.settings));
        } catch (e) {}
    }

    ensureContext() {
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            this.ctx = new AudioCtx();

            this.masterGain = this.ctx.createGain();
            this.bgmGain = this.ctx.createGain();
            this.sfxGain = this.ctx.createGain();

            this.bgmGain.connect(this.masterGain);
            this.sfxGain.connect(this.masterGain);
            this.masterGain.connect(this.ctx.destination);

            this.applyVolumes();
        }
        if (this.ctx.state === 'suspended') {
            this.ctx.resume();
        }
    }

    applyVolumes() {
        if (!this.ctx) return;
        const now = this.ctx.currentTime;
        const masterVal = this.settings.muted ? 0 : this.settings.master;
        this.masterGain.gain.setValueAtTime(masterVal, now);
        this.bgmGain.gain.setValueAtTime(this.settings.bgm * 0.35, now);
        this.sfxGain.gain.setValueAtTime(this.settings.sfx, now);
    }

    setVolume(channel, value0to100) {
        const clamped = Math.max(0, Math.min(1, value0to100 / 100));
        this.settings[channel] = clamped;
        this.applyVolumes();
        this.saveSettings();
    }

    toggleMute() {
        this.settings.muted = !this.settings.muted;
        this.applyVolumes();
        this.saveSettings();
        return this.settings.muted;
    }

    startBgm() {
        this.ensureContext();
        if (this.isBgmPlaying) return;
        this.isBgmPlaying = true;

        // 경쾌한 파티 보드게임 루프 멜로디 (C Major 펜타토닉 기반)
        const melody = [
            523.25, 0, 659.25, 783.99, 659.25, 0, 587.33, 659.25,
            523.25, 0, 392.00, 440.00, 523.25, 587.33, 659.25, 0,
            698.46, 0, 880.00, 783.99, 659.25, 523.25, 587.33, 0,
            783.99, 659.25, 587.33, 493.88, 523.25, 0, 523.25, 0
        ];
        const bass = [
            130.81, 0, 196.00, 0, 130.81, 0, 196.00, 0,
            110.00, 0, 164.81, 0, 110.00, 0, 164.81, 0,
            174.61, 0, 220.00, 0, 130.81, 0, 196.00, 0,
            196.00, 0, 146.83, 0, 130.81, 0, 196.00, 0
        ];

        const playStep = () => {
            if (!this.isBgmPlaying) return;
            this.ensureContext();
            const now = this.ctx.currentTime;
            const idx = this.bgmStep % melody.length;

            const mFreq = melody[idx];
            if (mFreq > 0) {
                const osc = this.ctx.createOscillator();
                const gain = this.ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(mFreq, now);
                gain.gain.setValueAtTime(0.001, now);
                gain.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
                osc.connect(gain);
                gain.connect(this.bgmGain);
                osc.start(now);
                osc.stop(now + 0.22);
            }

            const bFreq = bass[idx];
            if (bFreq > 0) {
                const bOsc = this.ctx.createOscillator();
                const bGain = this.ctx.createGain();
                bOsc.type = 'sine';
                bOsc.frequency.setValueAtTime(bFreq, now);
                bGain.gain.setValueAtTime(0.001, now);
                bGain.gain.exponentialRampToValueAtTime(0.28, now + 0.02);
                bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
                bOsc.connect(bGain);
                bGain.connect(this.bgmGain);
                bOsc.start(now);
                bOsc.stop(now + 0.25);
            }

            this.bgmStep += 1;
        };

        playStep();
        this.bgmTimer = setInterval(playStep, 230);
    }

    playTone(freq, duration = 0.12, type = 'sine', volume = 0.3, delay = 0, endFreq = null) {
        this.ensureContext();
        const start = this.ctx.currentTime + delay;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, start);
        if (endFreq) {
            osc.frequency.exponentialRampToValueAtTime(endFreq, start + duration);
        }

        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, start + duration);

        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(start);
        osc.stop(start + duration + 0.01);
    }

    playClick() {
        this.playTone(620, 0.06, 'sine', 0.22, 0, 820);
    }

    playDiceTick() {
        const randFreq = 260 + Math.random() * 220;
        this.playTone(randFreq, 0.045, 'square', 0.16, 0, randFreq * 0.7);
    }

    playDiceResult(isDouble = false, isTriple = false) {
        if (isTriple) {
            [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
                this.playTone(f, 0.16, 'triangle', 0.36, i * 0.06);
            });
        } else if (isDouble) {
            [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
                this.playTone(f, 0.14, 'triangle', 0.32, i * 0.06);
            });
        } else {
            this.playTone(440, 0.09, 'triangle', 0.25, 0);
            this.playTone(587.33, 0.12, 'triangle', 0.28, 0.07);
        }
    }

    playStepHop() {
        this.playTone(480, 0.07, 'sine', 0.24, 0, 680);
    }

    playCoinGain() {
        this.playTone(987.77, 0.08, 'sine', 0.3, 0);
        this.playTone(1318.51, 0.22, 'sine', 0.34, 0.07);
    }

    playTollPay() {
        this.playTone(392.00, 0.12, 'sawtooth', 0.2, 0, 293.66);
        this.playTone(261.63, 0.2, 'sawtooth', 0.2, 0.11, 196.00);
    }

    playBuyLand() {
        [392.00, 493.88, 587.33, 783.99].forEach((f, i) => {
            this.playTone(f, 0.13, 'triangle', 0.3, i * 0.055);
        });
    }

    playAugmentSelect() {
        [587.33, 739.99, 880.00, 1174.66].forEach((f, i) => {
            this.playTone(f, 0.16, 'sine', 0.3, i * 0.05);
        });
    }

    playJailAlarm() {
        this.playTone(329.63, 0.18, 'sawtooth', 0.24, 0, 246.94);
        this.playTone(246.94, 0.28, 'sawtooth', 0.26, 0.18, 164.81);
    }
}

const soundFX = new ChaosSoundManager();

// 사용자 첫 클릭/터치 시 자동으로 BGM 시작
window.addEventListener('pointerdown', () => {
    soundFX.startBgm();
}, { once: true });