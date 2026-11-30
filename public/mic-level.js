(() => {
  'use strict';
  /*
   * Live voice feedback: while the microphone is open, measure how loud the
   * input is and expose it to CSS as --level (0..1) on the mic button. The
   * rings around the button (styles.css) grow with the voice, so the user can
   * see that Hisaab is hearing them. Purely visual; never touches the audio
   * that is recorded or transcribed.
   */
  const mic = document.getElementById('mic');
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!mic || !AudioCtx) return;

  let ctx = null;
  let source = null;
  let timer = 0;
  let level = 0;

  function stop() {
    clearInterval(timer);
    timer = 0;
    try { source?.disconnect(); } catch (_) {}
    source = null;
    level = 0;
    mic.style.setProperty('--level', '0');
  }

  // Browsers only let audio run after a user gesture, and the mic permission
  // prompt can outlast that window, so start the audio engine on the press itself.
  const wake = () => {
    try {
      ctx = ctx || new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (_) {}
  };
  mic.addEventListener('pointerdown', wake);
  mic.addEventListener('keydown', wake);

  window.addEventListener('hisaab:mic-open', (event) => {
    const stream = event.detail?.stream;
    if (!stream) return;
    stop();
    try {
      ctx = ctx || new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      source = ctx.createMediaStreamSource(stream);
    } catch (_) { return; }
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);

    const tick = () => {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) { const v = (s - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / samples.length);
      // Speech is roughly 0.02-0.25 RMS; ignore the noise floor, rise fast, fall slowly.
      const target = Math.min(1, Math.max(0, (rms - 0.012) * 5));
      level = target > level ? target : level * 0.88;
      mic.style.setProperty('--level', level.toFixed(3));
    };
    // ~20 updates a second; the CSS transition smooths between them.
    timer = setInterval(tick, 50);
  });

  window.addEventListener('hisaab:mic-close', stop);
})();
