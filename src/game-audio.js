(function (root) {
  'use strict';

  const MASTER_GAIN = 0.72;
  const WALK_STEP_VOLUME = 0.63;
  const SPRINT_STEP_VOLUME = 0.93;
  const DOOR_OPEN_VOLUME = 0.155;
  const DOOR_CLOSE_VOLUME = 0.43;
  const RESTING_BPM = 60;
  const MAX_HEARTBEAT_BPM = 160;
  const RESTING_HEARTBEAT_VOLUME = 0.82;
  const MAX_HEARTBEAT_VOLUME = 1.33;
  const ALERT_BPM = { warning: 94, search: 114, chase: 142 };
  const AudioContext = root.AudioContext || root.webkitAudioContext;

  function loadSample(path) {
    const sample = new Audio(path);
    sample.preload = 'auto';
    return sample;
  }

  function create() {
    const scare = loadSample('assets/legacy/full-golden-freddy-scream.mp3');
    const escape = loadSample('assets/audio/escape-fanfare.wav');
    const impact = loadSample('assets/audio/metal-hit.ogg');
    const latch = loadSample('assets/audio/metal-latch.ogg');
    const doorOpen = loadSample('assets/audio/door-open.mp3');
    const doorClose = loadSample('assets/audio/door-close.wav');
    const heartbeats = Array.from({ length: 2 }, () => loadSample('assets/audio/heartbeat.m4a'));
    const steps = {
      concrete: [loadSample('assets/audio/step-concrete-1.ogg'), loadSample('assets/audio/step-concrete-2.ogg')],
      wood: [loadSample('assets/audio/step-wood-1.ogg'), loadSample('assets/audio/step-wood-2.ogg')],
    };
    const samples = [scare, escape, impact, latch, doorOpen, doorClose, ...heartbeats, ...steps.concrete, ...steps.wood];
    scare.volume = MASTER_GAIN;
    let context;
    let output;
    let noise;
    let roomTone;
    let atmosphere = false;
    let enabled = true;
    let stride = 0.25;
    let stepSide = 0;
    let heartRate = RESTING_BPM;
    let beatProgress = 0;
    let heartbeatIndex = 0;

    async function unlock() {
      if (!enabled || !AudioContext) return false;
      try {
        if (!context) {
          context = new AudioContext();
          output = context.createGain();
          output.gain.value = MASTER_GAIN;
          output.connect(context.destination);
          noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
          const noiseData = noise.getChannelData(0);
          for (let index = 0; index < noiseData.length; index += 1) {
            noiseData[index] = Math.random() * 2 - 1;
          }
          const hum = context.createOscillator();
          const filter = context.createBiquadFilter();
          const air = context.createBufferSource();
          roomTone = context.createGain();
          roomTone.gain.value = atmosphere ? 0.042 : 0;
          hum.frequency.value = 60;
          hum.type = 'triangle';
          air.buffer = noise;
          air.loop = true;
          filter.type = 'lowpass';
          filter.frequency.value = 190;
          air.connect(filter).connect(roomTone);
          hum.connect(roomTone);
          roomTone.connect(output);
          hum.start();
          air.start();
        }
        if (context.state !== 'running') await context.resume();
        return enabled && context.state === 'running';
      } catch {
        return false;
      }
    }

    function setEnabled(value) {
      enabled = Boolean(value);
      if (!enabled) samples.forEach(stopSample);
      stride = 0.25;
      heartRate = RESTING_BPM;
      beatProgress = 0;
      if (!output) return;

      const now = context.currentTime;
      output.gain.cancelScheduledValues(now);
      output.gain.setTargetAtTime(enabled ? MASTER_GAIN : 0, now, 0.012);
      if (enabled && context.state !== 'running') void unlock();
    }

    function stopScare() {
      stopSample(scare);
    }

    function stopEscape() {
      stopSample(escape);
    }

    function stopSample(sample) {
      sample.pause();
      sample.currentTime = 0;
    }

    function playSample(sample, volume, rate = 1) {
      if (!enabled || sample.readyState < 2) return false;
      sample.currentTime = 0;
      sample.volume = volume * MASTER_GAIN;
      sample.playbackRate = rate;
      void sample.play().catch(() => {});
      return true;
    }

    function setAtmosphere(playing) {
      atmosphere = playing;
      if (!playing) {
        heartbeats.forEach(stopSample);
        heartRate = RESTING_BPM;
        beatProgress = 0;
      }
      if (roomTone) roomTone.gain.setTargetAtTime(playing ? 0.042 : 0, context.currentTime, 0.14);
    }

    function ready() {
      return enabled && context?.state === 'running' && noise;
    }

    function voice(nodes, at, attack, duration, volume) {
      const envelope = context.createGain();
      envelope.gain.setValueAtTime(0.0001, at);
      envelope.gain.linearRampToValueAtTime(volume, at + attack);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      nodes.push(envelope);

      for (let index = 1; index < nodes.length; index += 1) nodes[index - 1].connect(nodes[index]);
      envelope.connect(output);
      nodes[0].onended = () => nodes.forEach(node => node.disconnect());
    }

    function noiseVoice(at, duration, attack, volume, pitch, tailPitch) {
      const source = context.createBufferSource();
      const filter = context.createBiquadFilter();
      source.buffer = noise;
      filter.type = 'bandpass';
      filter.Q.value = 0.75;
      filter.frequency.setValueAtTime(pitch, at);
      filter.frequency.exponentialRampToValueAtTime(tailPitch, at + duration);
      voice([source, filter], at, attack, duration, volume);
      source.start(at, Math.random() * (noise.duration - duration));
      source.stop(at + duration);
    }

    function tone(at, duration, volume, pitch, tailPitch, type = 'triangle') {
      const oscillator = context.createOscillator();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(pitch, at);
      oscillator.frequency.exponentialRampToValueAtTime(tailPitch, at + duration);
      voice([oscillator], at, 0.012, duration, volume);
      oscillator.start(at);
      oscillator.stop(at + duration);
    }

    function footstep(sprinting, onWood) {
      const surface = onWood ? steps.wood : steps.concrete;
      const volume = sprinting ? SPRINT_STEP_VOLUME : WALK_STEP_VOLUME;
      stepSide = (stepSide + 1) % surface.length;
      if (playSample(surface[stepSide], volume, 0.95 + Math.random() * 0.10) || !ready()) return;
      const now = context.currentTime + 0.006;
      const pitch = 91 + Math.random() * 15;
      tone(now, 0.092, volume * 0.22, pitch, 49);
      noiseVoice(now + 0.018, 0.102, 0.009, volume * 0.27, 1090, 600);
    }

    function playHeartbeat(volume, interval) {
      // Alternate media elements so a new beat does not cut off the previous tail while seeking.
      const heartbeat = heartbeats[heartbeatIndex];
      const rate = Math.max(1, heartbeat.duration / interval);
      if (playSample(heartbeat, volume, rate)) heartbeatIndex = (heartbeatIndex + 1) % heartbeats.length;
    }

    function updateHeartbeat(alert, sprinting, exhausted, elapsed) {
      const exertion = sprinting ? 120 : exhausted ? 99 : RESTING_BPM;
      const threat = ALERT_BPM[alert] ?? RESTING_BPM;
      const target = alert === 'chase' && sprinting ? MAX_HEARTBEAT_BPM : Math.max(exertion, threat);
      const response = target > heartRate ? 0.5 : 2.2;
      heartRate += (target - heartRate) * (1 - Math.exp(-elapsed / response));
      beatProgress += heartRate * elapsed / 60;
      if (beatProgress < 1) return;

      beatProgress -= 1;
      const intensity = (heartRate - RESTING_BPM) / (MAX_HEARTBEAT_BPM - RESTING_BPM);
      const volume = RESTING_HEARTBEAT_VOLUME * (MAX_HEARTBEAT_VOLUME / RESTING_HEARTBEAT_VOLUME) ** intensity;
      playHeartbeat(volume, 60 / heartRate);
    }

    function update({ speed, sprinting, onWood, exhausted, alert }, dt) {
      if (!ready() || !Number.isFinite(dt) || dt <= 0) return;
      const elapsed = Math.min(dt, 0.1);
      const moving = speed > 0.15;

      if (moving && !sprinting) {
        stride += Math.min(speed, 8) * elapsed / 0.93;
        if (stride >= 1) {
          stride %= 1;
          footstep(false, onWood);
        }
      } else {
        stride = 0.25;
      }

      updateHeartbeat(alert, sprinting, exhausted, elapsed);
    }

    function play(event) {
      if (event === 'escaped') {
        playSample(escape, 0.94);
        return;
      }
      if (event === 'scared') {
        if (enabled) {
          scare.currentTime = 0;
          void scare.play().catch(() => {});
        }
        return;
      }
      if (!ready()) return;
      const now = context.currentTime + 0.006;
      if (event === 'floor') {
        playSample(latch, 0.45, 0.85);
        tone(now, 0.3, 0.041, 121, 54);
      } else if (event === 'caught') {
        playSample(impact, 0.46, 0.82);
        playHeartbeat(MAX_HEARTBEAT_VOLUME, 60 / MAX_HEARTBEAT_BPM);
      }
    }

    function playWorldEvent(event, listener) {
      if (!enabled) return;
      if (event.type === 'sprint') {
        footstep(true, event.onWood);
        return;
      }
      const opening = event.type === 'door-open';
      const distance = Math.hypot(listener.x - event.x, listener.y - event.y);
      const falloff = 1 - distance / 10;
      if (falloff <= 0.05) return;
      const volume = opening ? DOOR_OPEN_VOLUME : DOOR_CLOSE_VOLUME;
      playSample(opening ? doorOpen : doorClose, volume * falloff);
    }

    function playDialogue(character) {
      if (!ready()) return;
      const pitch = 510 + (character.codePointAt(0) % 5) * 100;
      noiseVoice(context.currentTime + 0.006, 0.033, 0.004, 0.037, pitch, pitch * 0.62);
    }

    return { unlock, setEnabled, setAtmosphere, update, play, playWorldEvent, playDialogue, stopScare, stopEscape };
  }

  root.DormAudio = { create };
})(globalThis);
