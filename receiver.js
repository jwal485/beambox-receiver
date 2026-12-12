/**
 * BeamBox Custom Google Cast Web Receiver (CAF v3)
 * - Animated BeamBox TV Splash Screen on connect & idle
 * - Custom On-TV Dual Timeline & Buffer Bar (auto-hides cleanly in 4s!)
 * - Pause X-Ray Cast Strip
 * - Seamless Hot-Swap Indicator
 * - Interactive ?demo=1 browser preview mode
 */

(function () {
  const NAMESPACE = 'urn:x-cast:com.beambox.cast';
  const $ = (id) => document.getElementById(id);

  let hudHideTimer = null;
  let lastState = {
    playerState: 'IDLE',
    currentTime: 0,
    duration: 0,
    bufferedUntil: 0,
    aheadSeconds: 0,
    title: '',
    backdropUrl: '',
    logoUrl: '',
    chapters: [],
    qualityBadges: [],
    xray: null,
    switching: false,
    switchingLabel: '',
  };

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function cleanTitle(raw) {
    if (!raw) return '';
    let s = String(raw).replace(/\.[^.]+$/, '').replace(/\[[^\]]*\]/g, ' ').replace(/[._]+/g, ' ').trim();
    const cut = s.search(/\b(2160p|1080p|720p|480p|4k|uhd|web[- ]?dl|webrip|bluray|x264|x265|hevc)\b/i);
    if (cut > 2) s = s.slice(0, cut).trim();
    return s;
  }

  function showHudTemporarily(autoHideMs = 4000) {
    clearTimeout(hudHideTimer);
    $('tvHud').classList.add('visible');
    if (autoHideMs > 0 && lastState.playerState === 'PLAYING') {
      hudHideTimer = setTimeout(() => {
        if (lastState.playerState === 'PLAYING') {
          $('tvHud').classList.remove('visible');
        }
      }, autoHideMs);
    }
  }

  function renderXray(xray, isPaused) {
    const bar = $('tvXrayBar');
    if (!isPaused || !xray || !Array.isArray(xray.cast) || xray.cast.length === 0) {
      bar.classList.remove('visible');
      return;
    }
    $('tvXrayRating').textContent = xray.rating ? `★ ${xray.rating} IMDb` : '';
    $('tvXrayEp').textContent = xray.episode
      ? `${xray.episode.tag}${xray.episode.title ? ` · ${xray.episode.title}` : ''}`
      : xray.year || '';

    $('tvXrayCast').innerHTML = xray.cast
      .slice(0, 5)
      .map((c) => {
        const initials = (c.name || '?')
          .split(/\s+/)
          .slice(0, 2)
          .map((w) => w[0] || '')
          .join('')
          .toUpperCase();
        const avatar = c.photo
          ? `<img class="tv-xray-avatar" src="${c.photo}" alt="" />`
          : `<div class="tv-xray-avatar">${initials}</div>`;
        return `
          <div class="tv-xray-chip">
            ${avatar}
            <div class="tv-xray-names">
              <span class="tv-xray-actor">${c.name || ''}</span>
              ${c.character ? `<span class="tv-xray-char">${c.character}</span>` : ''}
            </div>
          </div>
        `;
      })
      .join('');
    bar.classList.add('visible');
  }

  function applyHudLogo(imgEl, titleEl, logoUrl, titleText) {
    titleEl.textContent = titleText;
    if (!logoUrl) {
      imgEl.classList.remove('visible');
      titleEl.style.display = '';
      return;
    }
    if (imgEl.dataset.srcLoaded === logoUrl) {
      imgEl.classList.add('visible');
      titleEl.style.display = 'none';
      return;
    }
    imgEl.onload = () => {
      if (imgEl.naturalWidth > 1) {
        imgEl.dataset.srcLoaded = logoUrl;
        imgEl.classList.add('visible');
        titleEl.style.display = 'none';
      }
    };
    imgEl.onerror = () => {
      imgEl.classList.remove('visible');
      titleEl.style.display = '';
    };
    imgEl.src = logoUrl;
  }

  function renderHudState(msg) {
    const prevPlayerState = lastState.playerState;
    const prevTime = lastState.currentTime;
    lastState = { ...lastState, ...msg };

    if (msg.type === 'SPLASH' || (lastState.playerState === 'IDLE' && !lastState.title)) {
      $('splashDeviceLabel').textContent = `${lastState.deviceName || 'TV'} · Ready to cast`;
      $('tvSplash').classList.add('visible');
      $('tvLoading').classList.remove('visible');
      $('tvHud').classList.remove('visible');
      $('tvSwitchPill').classList.remove('visible');
      return;
    }

    $('tvSplash').classList.remove('visible');

    // Hot-swap indicator
    if (msg.type === 'SWITCHING' || msg.switching) {
      $('tvSwitchLabel').textContent = msg.switchingLabel || 'Upgrading GPU stream...';
      $('tvSwitchPill').classList.add('visible');
    } else if (lastState.playerState === 'PLAYING') {
      $('tvSwitchPill').classList.remove('visible');
    }

    const displayTitle = cleanTitle(lastState.title);

    // Loading / prebuffer curtain — NEVER cover active playback or paused video!
    const isActivelyPlayingOrPaused =
      lastState.playerState === 'PLAYING' || lastState.playerState === 'PAUSED';
    const showLoading = Boolean(
      lastState.prebuffering && !msg.switching && !isActivelyPlayingOrPaused
    );
    $('tvLoading').classList.toggle('visible', showLoading);
    if (showLoading) {
      if (lastState.backdropUrl) {
        $('loadingBackdrop').style.backgroundImage = `url("${lastState.backdropUrl}")`;
      }
      applyHudLogo($('loadingLogo'), $('loadingTitle'), lastState.logoUrl, displayTitle || 'Preparing video...');
      $('loadingSub').textContent =
        lastState.qualityBadges?.length > 0
          ? `Preparing ${lastState.qualityBadges.join(' · ')}...`
          : 'Preparing stream...';
    }

    // Logo & title on main HUD
    applyHudLogo($('hudLogo'), $('hudTitle'), lastState.logoUrl, displayTitle);

    // Quality badges
    $('hudBadges').innerHTML = (lastState.qualityBadges || [])
      .map((b) => `<span class="tv-badge ${/4k|ai|gpu/i.test(b) ? 'coral' : 'mint'}">${b}</span>`)
      .join('');

    // Dual Timeline & Buffer fill
    const dur = Math.max(0, Number(lastState.duration) || 0);
    const cur = Math.max(0, Math.min(dur || Infinity, Number(lastState.currentTime) || 0));
    const buf = Math.max(cur, Math.min(dur || cur, Number(lastState.bufferedUntil) || cur));
    const pct = dur > 0 ? (cur / dur) * 100 : 0;
    const bufPct = dur > 0 ? (buf / dur) * 100 : pct;

    $('tvPlayedFill').style.width = `${pct.toFixed(2)}%`;
    $('tvThumb').style.left = `${pct.toFixed(2)}%`;
    $('tvBufferFill').style.width = `${bufPct.toFixed(2)}%`;

    $('tvElapsed').textContent = formatTime(cur);
    $('tvDuration').textContent = formatTime(dur);

    const statusCenter = $('tvStatusCenter');
    if (lastState.playerState === 'PAUSED') {
      statusCenter.textContent = 'Paused';
    } else if (lastState.playerState === 'BUFFERING') {
      statusCenter.textContent = 'Buffering...';
    } else if (lastState.aheadSeconds > 0) {
      statusCenter.textContent = `Buffered +${lastState.aheadSeconds}s ahead`;
    } else {
      statusCenter.textContent = '';
    }

    // Chapter ticks
    const ticksEl = $('tvChapterTicks');
    if (dur > 0 && Array.isArray(lastState.chapters) && lastState.chapters.length > 1) {
      const sig = `${dur}|${lastState.chapters.length}`;
      if (ticksEl.dataset.sig !== sig) {
        ticksEl.dataset.sig = sig;
        ticksEl.innerHTML = lastState.chapters
          .filter((c) => c.start > 5 && c.start < dur - 5)
          .map((c) => `<span class="tv-chapter-tick" style="left:${((c.start / dur) * 100).toFixed(2)}%;"></span>`)
          .join('');
      }
    } else {
      ticksEl.innerHTML = '';
    }

    // X-Ray on Pause
    const isPaused = lastState.playerState === 'PAUSED';
    renderXray(lastState.xray, isPaused);

    // Smart Auto-Hide HUD Logic (NEVER stuck during playback!)
    const jumped = Math.abs(cur - prevTime) > 4;
    if (isPaused || lastState.playerState === 'BUFFERING') {
      showHudTemporarily(0); // Stay visible while paused or buffering
    } else if (prevPlayerState !== 'PLAYING' || jumped) {
      showHudTemporarily(3800); // Glide in briefly on play/seek, then auto-hide!
    }
  }

  // ---- Interactive Browser Preview (?demo=1) ----
  const params = new URLSearchParams(location.search);
  if (params.has('demo')) {
    $('demoBar').style.display = 'flex';
    const stage = $('demoVideoStage');
    const demoXray = {
      title: 'Spider-Man: Brand New Day',
      year: '2026',
      rating: '8.4',
      cast: [
        { name: 'Tom Holland', character: 'Peter Parker / Spider-Man', photo: '' },
        { name: 'Zendaya', character: 'MJ', photo: '' },
        { name: 'Sadie Sink', character: 'Jean Grey', photo: '' },
        { name: 'Jon Bernthal', character: 'Frank Castle', photo: '' },
      ],
    };

    const runDemo = (mode) => {
      if (mode === 'splash') {
        stage.classList.remove('visible');
        renderHudState({ type: 'SPLASH', deviceName: 'Living Room TV', playerState: 'IDLE', title: '' });
      } else if (mode === 'loading') {
        stage.classList.add('visible');
        renderHudState({
          type: 'HUD_STATE',
          playerState: 'BUFFERING',
          prebuffering: true,
          title: 'Spider-Man Brand New Day (2026)',
          qualityBadges: ['Auto 4K GPU', 'Auto AI 48fps'],
          currentTime: 2530,
          duration: 8700,
          bufferedUntil: 2560,
          aheadSeconds: 30,
        });
      } else if (mode === 'playing') {
        stage.classList.add('visible');
        renderHudState({
          type: 'HUD_STATE',
          playerState: 'PLAYING',
          prebuffering: false,
          switching: false,
          title: 'Spider-Man Brand New Day',
          qualityBadges: ['Auto 4K GPU', 'Auto AI 48fps'],
          currentTime: 2530,
          duration: 8700,
          bufferedUntil: 2605,
          aheadSeconds: 75,
          chapters: [{ start: 0 }, { start: 1800 }, { start: 4200 }, { start: 6900 }],
          xray: demoXray,
        });
        showHudTemporarily(0); // keep visible for preview inspection
      } else if (mode === 'paused') {
        stage.classList.add('visible');
        renderHudState({
          type: 'HUD_STATE',
          playerState: 'PAUSED',
          prebuffering: false,
          switching: false,
          title: 'Spider-Man Brand New Day',
          qualityBadges: ['Auto 4K GPU', 'Auto AI 48fps'],
          currentTime: 2530,
          duration: 8700,
          bufferedUntil: 2605,
          aheadSeconds: 75,
          chapters: [{ start: 0 }, { start: 1800 }, { start: 4200 }, { start: 6900 }],
          xray: demoXray,
        });
      } else if (mode === 'switching') {
        stage.classList.add('visible');
        $('tvHud').classList.remove('visible');
        renderHudState({
          type: 'SWITCHING',
          playerState: 'PLAYING',
          prebuffering: false,
          switching: true,
          switchingLabel: 'Enabling Auto 4K GPU...',
          title: 'Spider-Man Brand New Day',
        });
      } else if (mode === 'clean') {
        stage.classList.add('visible');
        $('tvSplash').classList.remove('visible');
        $('tvLoading').classList.remove('visible');
        $('tvHud').classList.remove('visible');
        $('tvSwitchPill').classList.remove('visible');
      }
    };

    $('demoBar').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-demo]');
      if (btn) runDemo(btn.dataset.demo);
    });

    runDemo('splash');
    return;
  }

  // ---- Real Google Cast CAF Receiver Runtime ----
  if (typeof cast === 'undefined' || !cast.framework) {
    return;
  }

  const context = cast.framework.CastReceiverContext.getInstance();
  const playerManager = context.getPlayerManager();

  const hideBlockingCurtains = () => {
    $('tvSplash').classList.remove('visible');
    $('tvLoading').classList.remove('visible');
  };

  context.addCustomMessageListener(NAMESPACE, (event) => {
    const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
    if (data && typeof data === 'object') {
      const cafState = playerManager.getPlayerState?.();
      if (cafState === 'PLAYING' || cafState === 'PAUSED') {
        data.prebuffering = false;
        if (!data.playerState || data.playerState === 'IDLE' || data.playerState === 'BUFFERING') {
          data.playerState = cafState;
        }
      }
      renderHudState(data);
    }
  });

  playerManager.addEventListener(cast.framework.events.EventType.PLAYING, () => {
    hideBlockingCurtains();
    renderHudState({ playerState: 'PLAYING', prebuffering: false, switching: false });
  });

  playerManager.addEventListener(cast.framework.events.EventType.TIME_UPDATE, () => {
    const cafState = playerManager.getPlayerState?.();
    if (cafState === 'PLAYING') {
      hideBlockingCurtains();
      if (lastState.prebuffering || lastState.playerState !== 'PLAYING') {
        renderHudState({ playerState: 'PLAYING', prebuffering: false, switching: false });
      }
    }
  });

  playerManager.addEventListener(cast.framework.events.EventType.PAUSE, () => {
    hideBlockingCurtains();
    renderHudState({ playerState: 'PAUSED', prebuffering: false, switching: false });
  });

  playerManager.addEventListener(cast.framework.events.EventType.BUFFERING, (ev) => {
    if (ev.isBuffering) {
      renderHudState({ playerState: 'BUFFERING' });
    } else if (playerManager.getPlayerState?.() === 'PLAYING') {
      hideBlockingCurtains();
      renderHudState({ playerState: 'PLAYING', prebuffering: false, switching: false });
    }
  });

  playerManager.addEventListener(cast.framework.events.EventType.MEDIA_FINISHED, () => {
    renderHudState({ type: 'SPLASH', playerState: 'IDLE', prebuffering: false, title: '' });
  });

  const options = new cast.framework.CastReceiverOptions();
  options.disableIdleTimeout = false;
  options.maxInactivity = 3600;
  options.customNamespaces = {
    [NAMESPACE]: cast.framework.system.MessageType.JSON,
  };

  context.start(options);
})();
