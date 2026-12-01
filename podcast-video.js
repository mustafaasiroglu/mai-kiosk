const PodcastVideo = {
  format() {
    if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream || !(window.AudioContext || window.webkitAudioContext)) {
      throw new Error('Bu tarayıcı canlı video oluşturmayı desteklemiyor. Güncel Chrome veya Safari kullan. Demo videosunu yine izleyebilirsin.');
    }
    const format = ['video/mp4;codecs=avc1.42001F,mp4a.40.2', 'video/webm;codecs=vp8,opus', 'video/mp4'].find(type => MediaRecorder.isTypeSupported(type));
    if (!format) throw new Error('Bu tarayıcı sesli video kaydı için uygun bir kodek sunmuyor.');
    return format;
  },
  drawFrame(canvas, picture, time, grain, duration = 1, sceneIndex = 0) {
    const g = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const progress = Math.max(0, Math.min(1, time / duration)), eased = progress * progress * (3 - 2 * progress);
    const direction = sceneIndex % 2 ? -1 : 1;
    const zoom = reduced ? 1 : 1.08 + .12 * (direction === 1 ? eased : 1 - eased);
    const x = reduced ? 0 : w * .028 * (2 * eased - 1) * (sceneIndex === 0 ? -1 : direction);
    const y = reduced ? 0 : h * .022 * (2 * eased - 1) * direction;
    g.save(); g.filter = 'sepia(.85) saturate(.45) contrast(.95)';
    g.drawImage(picture, (w - w * zoom) / 2 + x, (h - h * zoom) / 2 + y, w * zoom, h * zoom);
    g.filter = 'none';
    if (grain) {
      const tick = Math.floor(time * 8);
      if (grain.tick !== tick) {
        grain.tick = tick;
        const noise = grain.getContext('2d'), pixels = noise.createImageData(grain.width, grain.height);
        for (let i = 0; i < pixels.data.length; i += 4) {
          const value = Math.floor(Math.random() * 256);
          pixels.data[i] = value; pixels.data[i + 1] = value; pixels.data[i + 2] = value; pixels.data[i + 3] = 255;
        }
        noise.putImageData(pixels, 0, 0);
      }
      g.globalAlpha = .035; g.drawImage(grain, 0, 0, w, h);
    }
    g.restore();
  },
  timeline(durations) {
    if (!Array.isArray(durations) || durations.length !== 3 || durations.some(value => !Number.isFinite(value) || value <= 0)) throw new Error('Üç sahnenin ses süreleri geçerli olmalı.');
    const gap = .16, memorySpeech = durations[1] + durations[2] + gap;
    if (durations[0] > 10) throw new Error('Gazete seslendirmesi 10 saniyeyi aşıyor. Daha kısa bir girişle yeniden dene.');
    if (memorySpeech > 20) throw new Error('İki anı cümlesinin seslendirmesi 20 saniyeyi aşıyor. Daha kısa bir anıyla yeniden dene.');
    const newspaper = Math.max(9, durations[0]), memory = Math.max(18, memorySpeech);
    const padding = (memory - memorySpeech) / 2;
    return { starts: [0, newspaper, newspaper + durations[1] + gap + padding], duration: newspaper + memory };
  },
  waitUntilVisible(signal) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        document.removeEventListener('visibilitychange', visible);
        signal?.removeEventListener('abort', abort);
      };
      const visible = () => {
        if (document.hidden) return;
        cleanup();
        resolve();
      };
      const abort = () => { cleanup(); reject(signal.reason); };
      document.addEventListener('visibilitychange', visible);
      signal?.addEventListener('abort', abort, { once: true });
      visible();
    });
  },
  async inForeground(signal, operation) {
    for (;;) {
      if (document.hidden) await this.waitUntilVisible(signal);
      signal?.throwIfAborted();
      const hidden = new AbortController();
      const attempt = signal ? AbortSignal.any([signal, hidden.signal]) : hidden.signal;
      const checkVisibility = () => { if (document.hidden) hidden.abort(); };
      document.addEventListener('visibilitychange', checkVisibility);
      try {
        checkVisibility();
        attempt.throwIfAborted();
        const result = await operation(attempt);
        checkVisibility();
        attempt.throwIfAborted();
        return result;
      } catch (error) {
        signal?.throwIfAborted();
        if (!hidden.signal.aborted || error !== hidden.signal.reason) throw error;
      } finally {
        document.removeEventListener('visibilitychange', checkVisibility);
      }
    }
  },
  resumeAudio(context, signal) {
    signal.throwIfAborted();
    if (context.state === 'running') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const fail = () => new Error('Video sesi başlatılamadı. Oluştur düğmesine basarak yeniden dene.');
      const finish = (settle, value) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        settle(value);
      };
      const abort = () => finish(reject, signal.reason);
      const timer = setTimeout(() => finish(reject, fail()), 5000);
      signal.addEventListener('abort', abort, { once: true });
      context.resume().then(
        () => context.state === 'running' ? finish(resolve) : finish(reject, fail()),
        error => finish(reject, error),
      );
    });
  },
  prepare(signal) {
    signal?.throwIfAborted();
    const mimeType = this.format();
    const AudioContextType = window.AudioContext || window.webkitAudioContext;
    const context = new AudioContextType();
    const lifetime = new AbortController();
    const ready = this.inForeground(signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal,
      attempt => this.resumeAudio(context, attempt));
    let disposed = false;
    return {
      context, mimeType, ready,
      async dispose() {
        if (disposed) return;
        disposed = true;
        lifetime.abort();
        await context.close();
      },
    };
  },
  async render({ scenes, signal, session, music }) {
    signal?.throwIfAborted();
    if (!Array.isArray(scenes) || scenes.length !== 3 || scenes.some((scene, index) => scene.kind !== ['context', 'memory', 'ending'][index] || !scene.audio || !scene.image)) throw new Error('Video üç sıralı sahne, görsel ve ses içermeli.');
    await session.ready;
    signal?.throwIfAborted();
    const decode = async data => {
      const bytes = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), char => char.charCodeAt(0));
      return session.context.decodeAudioData(bytes.buffer);
    };
    const [audio, pictures, bed] = await Promise.all([
      Promise.all(scenes.map(scene => decode(scene.audio))), Promise.all(scenes.map(scene => loadImage(scene.image))), session.context.decodeAudioData(music.slice(0)),
    ]);
    signal?.throwIfAborted();
    const context = session.context, timeline = this.timeline(audio.map(clip => clip.duration));
    const buffer = context.createBuffer(1, Math.ceil(timeline.duration * context.sampleRate), context.sampleRate);
    const starts = timeline.starts.map(time => Math.round(time * context.sampleRate) / context.sampleRate);
    for (const [index, clip] of audio.entries()) {
      buffer.copyToChannel(clip.getChannelData(0), 0, Math.round(starts[index] * context.sampleRate));
    }
    PodcastMusic.mix(buffer, bed);
    if (!Number.isFinite(buffer.duration) || buffer.duration <= 0 || buffer.duration > 180) throw new Error('Video için ses süresi geçersiz veya çok uzun.');
    const canvas = document.createElement('canvas'); canvas.width = 720; canvas.height = 900;
    const grain = document.createElement('canvas'); grain.width = 144; grain.height = 180;
    this.drawFrame(canvas, pictures[0], 0);
    const videoPoster = canvas.toDataURL('image/png');
    // Hidden tabs can stop producing canvas frames. Retry only local recording, using the same decoded scenes and audio.
    const video = await this.inForeground(signal, async attempt => {
      await this.resumeAudio(context, attempt);
      return this.record({ canvas, grain, pictures, starts, buffer, session, signal: attempt });
    });
    await this.validate(video);
    signal?.throwIfAborted();
    return { video, videoPoster, sceneStartTimes: starts, videoDuration: buffer.duration };
  },
  async record({ canvas, grain, pictures, starts, buffer, session, signal }) {
    signal.throwIfAborted();
    const context = session.context;
    this.drawFrame(canvas, pictures[0], 0);
    const destination = context.createMediaStreamDestination();
    const source = context.createBufferSource(); source.buffer = buffer;
    source.connect(destination);
    const stream = canvas.captureStream(24);
    destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
    const chunks = [];
    let recorder, frame, timer, stopTimer, abort, started = false, completed = false;
    try {
      recorder = new MediaRecorder(stream, { mimeType: session.mimeType, videoBitsPerSecond: 2000000, audioBitsPerSecond: 128000 });
      return await new Promise((resolve, reject) => {
        const finish = () => {
          if (recorder.state === 'inactive') {
            reject(new Error('Video kaydı beklenmedik şekilde durdu.'));
            return;
          }
          completed = true;
          try { recorder.stop(); }
          catch (error) { reject(error); }
        };
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        recorder.onerror = event => reject(event.error || new Error('Video kodlama başarısız.'));
        recorder.onstop = () => {
          if (!completed) reject(new Error('Video kaydı tamamlanamadı.'));
          else resolve(new Blob(chunks, { type: session.mimeType.split(';')[0] }));
        };
        const startAt = context.currentTime + .12;
        const draw = () => {
          const time = Math.max(0, context.currentTime - startAt);
          const index = time >= starts[2] ? 2 : time >= starts[1] ? 1 : 0;
          const duration = (index < 2 ? starts[index + 1] : buffer.duration) - starts[index];
          this.drawFrame(canvas, pictures[index], time - starts[index], grain, duration, index);
          frame = requestAnimationFrame(draw);
        };
        source.onended = () => { stopTimer = setTimeout(finish, 160); };
        recorder.start(1000);
        source.start(startAt); started = true; draw();
        timer = setTimeout(() => reject(new Error('Video kodlama zaman aşımına uğradı. Yeniden dene.')), (buffer.duration + 10) * 1000);
      });
    } finally {
      clearTimeout(timer); clearTimeout(stopTimer); cancelAnimationFrame(frame);
      signal.removeEventListener('abort', abort);
      if (recorder) recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
      source.onended = null; if (started) source.stop(); source.disconnect();
      stream.getTracks().forEach(track => track.stop());
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    }
  },
  async validate(blob) {
    const bytes = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    const mp4 = blob.type.startsWith('video/mp4') && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp';
    const webm = blob.type.startsWith('video/webm') && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
    if (blob.size < 1024 || !(mp4 || webm)) throw new Error('Geçerli, sesli bir video oluşturulamadı.');
    return blob;
  },
};
