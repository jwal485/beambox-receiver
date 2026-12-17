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
  let gameModeActive = false;
  let focusedCtrlId = 'tvBtnPlay';
  let dismissedUpNextKey = '';
  let actionFeedbackTimer = null;
  let remoteActionDispatcher = null;

  const CTRL_IDS = [
    'tvBtnPrev',
    'tvBtnBack15',
    'tvBtnPlay',
    'tvBtnFwd30',
    'tvBtnNext',
    'tvBtnSubs',
    'tvBtnEnhance',
  ];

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
    episodeNav: { prev: null, next: null },
    hasSubtitles: false,
    subtitlesOn: false,
    enhancementOn: false,
  };

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function parseTitleParts(raw) {
    if (!raw) return { title: '', subtitle: '' };
    let s = String(raw).replace(/\.[^.]+$/, '').replace(/\[[^\]]*\]/g, ' ').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
    const tvMatch = s.match(/^(.*?)\s+S(\d{1,2})\s*E(\d{1,2})\b/i);
    if (tvMatch && tvMatch[1].trim().length >= 2) {
      const show = tvMatch[1].trim().replace(/[-–:(\s]+$/, '').trim();
      const sNum = Number(tvMatch[2]);
      const eNum = Number(tvMatch[3]);
      return { title: show, subtitle: `Season ${sNum}  •  Episode ${eNum}` };
    }
    const cut = s.search(/\b(2160p|1080p|720p|480p|4k|uhd|web[- ]?dl|webrip|bluray|x264|x265|hevc)\b/i);
    if (cut > 2) s = s.slice(0, cut).trim();
    const yr = s.match(/(?:\(|\b)((?:19|20)\d{2})\)?\s*$/);
    if (yr && yr.index > 1) {
      return { title: s.slice(0, yr.index).replace(/[-–(\s]+$/, '').trim(), subtitle: yr[1] };
    }
    return { title: s, subtitle: '' };
  }

  const TV_ICON_PAUSE = '<svg viewBox="0 0 24 24" width="44" height="44"><rect x="6" y="4" width="4.2" height="16" rx="1.6" fill="currentColor"/><rect x="13.8" y="4" width="4.2" height="16" rx="1.6" fill="currentColor"/></svg>';
  const TV_ICON_PLAY = '<svg viewBox="0 0 24 24" width="44" height="44"><path d="M7.5 4.8C7.5 3.9 8.5 3.3 9.3 3.8L19.4 10.9C20.1 11.4 20.1 12.6 19.4 13.1L9.3 20.2C8.5 20.7 7.5 20.1 7.5 19.2V4.8Z" fill="currentColor"/></svg>';

  function showHudTemporarily(autoHideMs = 4000) {
    clearTimeout(hudHideTimer);
    $('tvHud').classList.add('visible');
    syncControlsUi();
    updateUpNextCard();
    if (autoHideMs > 0 && lastState.playerState === 'PLAYING') {
      hudHideTimer = setTimeout(() => {
        if (lastState.playerState === 'PLAYING') {
          $('tvHud').classList.remove('visible');
          updateUpNextCard();
        }
      }, autoHideMs);
    }
  }

  function flashActionFeedback(text, ms = 1600) {
    const el = $('tvActionFeedback');
    if (!el || !text) return;
    el.textContent = text;
    el.classList.add('visible');
    clearTimeout(actionFeedbackTimer);
    actionFeedbackTimer = setTimeout(() => {
      el.classList.remove('visible');
    }, ms);
  }

  function getVisibleControls() {
    return CTRL_IDS.map((id) => $(id)).filter((el) => el && el.style.display !== 'none');
  }

  function applyControlFocus(targetId) {
    const visible = getVisibleControls();
    if (visible.length === 0) return;
    const match = visible.find((el) => el.id === targetId) || $('tvBtnPlay') || visible[0];
    focusedCtrlId = match.id;
    for (const id of CTRL_IDS) {
      const btn = $(id);
      if (btn) btn.classList.toggle('focused', btn.id === focusedCtrlId);
    }
  }

  function moveControlFocus(dir) {
    const visible = getVisibleControls();
    if (visible.length === 0) return;
    let idx = visible.findIndex((el) => el.id === focusedCtrlId);
    if (idx < 0) idx = Math.max(0, visible.findIndex((el) => el.id === 'tvBtnPlay'));
    const nextIdx = Math.max(0, Math.min(visible.length - 1, idx + dir));
    applyControlFocus(visible[nextIdx].id);
  }

  function syncControlsUi() {
    const isPaused = lastState.playerState === 'PAUSED';
    const playIcon = $('tvBtnPlayIcon');
    const playLabel = $('tvBtnPlayLabel');
    if (playIcon) playIcon.innerHTML = isPaused ? TV_ICON_PLAY : TV_ICON_PAUSE;
    if (playLabel) playLabel.textContent = isPaused ? 'Play' : 'Pause';

    const nav = lastState.episodeNav || {};
    const prevBtn = $('tvBtnPrev');
    const prevLbl = $('tvBtnPrevLabel');
    if (prevBtn) {
      prevBtn.style.display = nav.prev ? '' : 'none';
      if (prevLbl) prevLbl.textContent = nav.prev?.epTag ? `Prev · ${nav.prev.epTag}` : 'Prev';
    }

    const nextBtn = $('tvBtnNext');
    const nextLbl = $('tvBtnNextLabel');
    if (nextBtn) {
      nextBtn.style.display = nav.next ? '' : 'none';
      if (nextLbl) nextLbl.textContent = nav.next?.epTag ? `Next · ${nav.next.epTag}` : 'Next Episode';
    }

    const subsBtn = $('tvBtnSubs');
    if (subsBtn) {
      subsBtn.style.display = lastState.hasSubtitles ? '' : 'none';
      subsBtn.classList.toggle('active', Boolean(lastState.subtitlesOn));
    }

    const enhBtn = $('tvBtnEnhance');
    if (enhBtn) {
      enhBtn.classList.toggle('active', Boolean(lastState.enhancementOn));
    }

    applyControlFocus(focusedCtrlId);
  }

  function getCurrentUpNextKey() {
    return `${lastState.title || ''}|${lastState.episodeNav?.next?.label || ''}`;
  }

  function updateUpNextCard() {
    const card = $('tvUpNextCard');
    if (!card) return;
    const dur = Math.max(0, Number(lastState.duration) || 0);
    const cur = Math.max(0, Number(lastState.currentTime) || 0);
    const rem = dur - cur;
    const nextEp = lastState.episodeNav?.next || null;
    const hudVisible = $('tvHud').classList.contains('visible');
    const splashVisible = $('tvSplash').classList.contains('visible');
    const epKey = getCurrentUpNextKey();

    const shouldShow =
      !gameModeActive &&
      !splashVisible &&
      !hudVisible &&
      Boolean(nextEp) &&
      (lastState.playerState === 'PLAYING' || lastState.playerState === 'PAUSED') &&
      dur > 180 &&
      rem > 0 &&
      rem <= 65 &&
      dismissedUpNextKey !== epKey;

    if (!shouldShow) {
      card.classList.remove('visible');
      return;
    }

    $('tvUpNextTitle').textContent = nextEp.epTag
      ? `${nextEp.epTag}${nextEp.title ? ` · ${nextEp.title}` : ''}`
      : nextEp.label || 'Next Episode';
    $('tvUpNextCountdown').textContent = `in ${Math.max(1, Math.ceil(rem))}s`;
    card.classList.add('visible');
  }

  function triggerRemoteAction(action, extra = {}) {
    if (typeof remoteActionDispatcher === 'function') {
      remoteActionDispatcher(action, extra);
    }
  }

  function activateControlButton(btn) {
    if (!btn) return;
    const action = btn.dataset.action;
    if (!action) return;
    btn.classList.add('pressed');
    setTimeout(() => btn.classList.remove('pressed'), 160);
    const extra = {};
    if (btn.dataset.delta !== undefined) extra.delta = Number(btn.dataset.delta);
    if (action === 'prev') extra.forcePrev = true;
    triggerRemoteAction(action, extra);
  }

  function bindTvRemoteHandlers() {
    $('tvControlsRow')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.tv-ctrl-btn');
      if (!btn) return;
      applyControlFocus(btn.id);
      activateControlButton(btn);
      showHudTemporarily(5500);
    });

    $('tvUpNextCard')?.addEventListener('click', () => {
      flashActionFeedback('Loading Next Episode...');
      triggerRemoteAction('next');
    });

    window.addEventListener(
      'keydown',
      (e) => {
        if (gameModeActive || $('tvSplash').classList.contains('visible')) return;
        const k = e.key || '';
        const kc = e.keyCode || 0;
        const hudVisible = $('tvHud').classList.contains('visible');
        const upNextVisible = $('tvUpNextCard')?.classList.contains('visible');

        if (k === 'MediaPlayPause' || kc === 179) {
          e.preventDefault();
          e.stopPropagation();
          triggerRemoteAction('togglePlay');
          showHudTemporarily(4500);
          return;
        }
        if (k === 'MediaPlay' || kc === 415 || kc === 126) {
          e.preventDefault();
          e.stopPropagation();
          triggerRemoteAction('play');
          showHudTemporarily(4500);
          return;
        }
        if (k === 'MediaPause' || kc === 19 || kc === 127) {
          e.preventDefault();
          e.stopPropagation();
          triggerRemoteAction('pause');
          showHudTemporarily(0);
          return;
        }
        if (k === 'MediaRewind' || kc === 412 || kc === 227) {
          e.preventDefault();
          e.stopPropagation();
          triggerRemoteAction('jump', { delta: -15 });
          showHudTemporarily(4500);
          return;
        }
        if (k === 'MediaFastForward' || kc === 417 || kc === 228) {
          e.preventDefault();
          e.stopPropagation();
          triggerRemoteAction('jump', { delta: 30 });
          showHudTemporarily(4500);
          return;
        }
        if (k === 'MediaTrackNext' || kc === 176 || kc === 87) {
          e.preventDefault();
          e.stopPropagation();
          triggerRemoteAction('next');
          return;
        }
        if (k === 'MediaTrackPrevious' || kc === 177 || kc === 88) {
          e.preventDefault();
          e.stopPropagation();
          triggerRemoteAction('prev', { forcePrev: true });
          return;
        }

        if (k === 'Backspace' || k === 'Escape' || k === 'BrowserBack' || k === 'GoBack' || kc === 8 || kc === 27 || kc === 166) {
          if (hudVisible) {
            e.preventDefault();
            e.stopPropagation();
            clearTimeout(hudHideTimer);
            $('tvHud').classList.remove('visible');
            updateUpNextCard();
          } else if (upNextVisible) {
            e.preventDefault();
            e.stopPropagation();
            dismissedUpNextKey = getCurrentUpNextKey();
            $('tvUpNextCard')?.classList.remove('visible');
          }
          return;
        }

        if (k === 'Enter' || k === 'Select' || k === 'NumpadEnter' || k === ' ' || kc === 13 || kc === 32 || kc === 23) {
          e.preventDefault();
          e.stopPropagation();
          if (upNextVisible && !hudVisible) {
            flashActionFeedback('Loading Next Episode...');
            triggerRemoteAction('next');
          } else if (!hudVisible) {
            applyControlFocus('tvBtnPlay');
            showHudTemporarily(5500);
          } else {
            const activeBtn = $(focusedCtrlId) || $('tvBtnPlay');
            activateControlButton(activeBtn);
            showHudTemporarily(5500);
          }
          return;
        }

        if (k === 'ArrowLeft' || kc === 37 || k === 'ArrowRight' || kc === 39) {
          e.preventDefault();
          e.stopPropagation();
          const dir = k === 'ArrowLeft' || kc === 37 ? -1 : 1;
          if (!hudVisible) {
            if (upNextVisible && dir > 0 && lastState.episodeNav?.next) {
              applyControlFocus('tvBtnNext');
            } else {
              applyControlFocus('tvBtnPlay');
            }
            showHudTemporarily(5500);
          } else {
            moveControlFocus(dir);
            showHudTemporarily(5500);
          }
          return;
        }

        if (k === 'ArrowUp' || kc === 38 || k === 'ArrowDown' || kc === 40) {
          e.preventDefault();
          e.stopPropagation();
          applyControlFocus(focusedCtrlId);
          showHudTemporarily(5500);
        }
      },
      true
    );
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
      updateUpNextCard();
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

    const parsed = parseTitleParts(lastState.title);
    const displayTitle = parsed.title;
    const epTitle = lastState.xray?.episode?.title || '';
    const subParts = [parsed.subtitle, epTitle, ...(lastState.qualityBadges || [])].filter(Boolean);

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

    // Clean TV HUD: Play/Pause icon + Bold Title + Subtitle
    const iconEl = $('tvPlayStateIcon');
    if (iconEl) {
      iconEl.innerHTML = lastState.playerState === 'PAUSED' ? TV_ICON_PLAY : TV_ICON_PAUSE;
    }
    $('hudTitle').textContent = epTitle || displayTitle;
    $('hudSubtitle').textContent = epTitle
      ? [displayTitle, parsed.subtitle].filter(Boolean).join('  •  ')
      : subParts.join('  •  ');

    // Sleek Dual Timeline & Buffer fill
    const dur = Math.max(0, Number(lastState.duration) || 0);
    const cur = Math.max(0, Math.min(dur || Infinity, Number(lastState.currentTime) || 0));
    const buf = Math.max(cur, Math.min(dur || cur, Number(lastState.bufferedUntil) || cur));
    const pct = dur > 0 ? (cur / dur) * 100 : 0;
    const bufPct = dur > 0 ? (buf / dur) * 100 : pct;

    $('tvPlayedFill').style.width = `${pct.toFixed(2)}%`;
    $('tvBufferFill').style.width = `${bufPct.toFixed(2)}%`;

    $('tvElapsed').textContent = formatTime(cur);
    $('tvDuration').textContent = formatTime(dur);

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
    syncControlsUi();
    const jumped = Math.abs(cur - prevTime) > 4;
    if (isPaused || lastState.playerState === 'BUFFERING') {
      showHudTemporarily(0); // Stay visible while paused or buffering
    } else if (prevPlayerState !== 'PLAYING' || jumped) {
      showHudTemporarily(3800); // Glide in briefly on play/seek, then auto-hide!
    } else {
      updateUpNextCard();
    }
  }

  bindTvRemoteHandlers();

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

    const demoEpisodeNav = {
      prev: { label: 'S13 E08 · The Dark Ride', epTag: 'S13 E08', title: 'The Dark Ride' },
      next: { label: 'S13 E10 · Finale Part II', epTag: 'S13 E10', title: 'Finale Part II' },
    };

    remoteActionDispatcher = (action, extra = {}) => {
      if (action === 'togglePlay') {
        const nextPs = lastState.playerState === 'PAUSED' ? 'PLAYING' : 'PAUSED';
        flashActionFeedback(nextPs === 'PAUSED' ? 'Paused' : 'Playing');
        renderHudState({ playerState: nextPs });
      } else if (action === 'play') {
        flashActionFeedback('Playing');
        renderHudState({ playerState: 'PLAYING' });
      } else if (action === 'pause') {
        flashActionFeedback('Paused');
        renderHudState({ playerState: 'PAUSED' });
      } else if (action === 'jump') {
        const d = Number(extra.delta) || 0;
        flashActionFeedback(d >= 0 ? `+${d}s` : `${d}s`);
        renderHudState({ currentTime: Math.max(0, (lastState.currentTime || 0) + d) });
      } else if (action === 'next') {
        flashActionFeedback('Next: S13 E10 · Finale Part II');
      } else if (action === 'prev') {
        flashActionFeedback('Prev: S13 E08 · The Dark Ride');
      } else if (action === 'toggleSubs') {
        const nextSub = !lastState.subtitlesOn;
        flashActionFeedback(nextSub ? 'Subtitles On' : 'Subtitles Off');
        renderHudState({ subtitlesOn: nextSub });
      } else if (action === 'toggleEnhance') {
        const nextEnh = !lastState.enhancementOn;
        flashActionFeedback(nextEnh ? '4K Enhance On' : '4K Enhance Off');
        renderHudState({ enhancementOn: nextEnh });
      }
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
          title: 'From S13 E09 Finale Part I',
          qualityBadges: ['Auto 4K GPU', 'Auto AI 48fps'],
          currentTime: 2530,
          duration: 3200,
          bufferedUntil: 2605,
          aheadSeconds: 75,
          chapters: [{ start: 0 }, { start: 900 }, { start: 1800 }, { start: 2700 }],
          xray: demoXray,
          episodeNav: demoEpisodeNav,
          hasSubtitles: true,
          subtitlesOn: true,
          enhancementOn: true,
        });
        showHudTemporarily(0); // keep visible for preview inspection
      } else if (mode === 'paused') {
        stage.classList.add('visible');
        renderHudState({
          type: 'HUD_STATE',
          playerState: 'PAUSED',
          prebuffering: false,
          switching: false,
          title: 'From S13 E09 Finale Part I',
          qualityBadges: ['Auto 4K GPU', 'Auto AI 48fps'],
          currentTime: 2530,
          duration: 3200,
          bufferedUntil: 2605,
          aheadSeconds: 75,
          chapters: [{ start: 0 }, { start: 900 }, { start: 1800 }, { start: 2700 }],
          xray: demoXray,
          episodeNav: demoEpisodeNav,
          hasSubtitles: true,
          subtitlesOn: false,
          enhancementOn: true,
        });
      } else if (mode === 'upnext') {
        stage.classList.add('visible');
        dismissedUpNextKey = '';
        $('tvHud').classList.remove('visible');
        renderHudState({
          type: 'HUD_STATE',
          playerState: 'PLAYING',
          prebuffering: false,
          switching: false,
          title: 'From S13 E09 Finale Part I',
          qualityBadges: ['Auto 4K GPU'],
          currentTime: 3162,
          duration: 3200,
          bufferedUntil: 3200,
          episodeNav: demoEpisodeNav,
          hasSubtitles: true,
          subtitlesOn: false,
          enhancementOn: true,
        });
        clearTimeout(hudHideTimer);
        $('tvHud').classList.remove('visible');
        updateUpNextCard();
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
        $('gameVideo')?.classList.remove('visible');
        $('gamePill')?.classList.remove('visible');
        $('tvSplash').classList.remove('visible');
        $('tvLoading').classList.remove('visible');
        $('tvHud').classList.remove('visible');
        $('tvSwitchPill').classList.remove('visible');
      } else if (mode === 'game') {
        stage.classList.add('visible');
        $('tvSplash').classList.remove('visible');
        $('tvLoading').classList.remove('visible');
        $('tvHud').classList.remove('visible');
        $('tvSwitchPill').classList.remove('visible');
        $('gamePillText').textContent = 'Beam RT Game · 1080p 60fps · Controller Ready';
        $('gamePill').classList.add('visible');
      }
    };

    $('demoBar').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-demo]');
      if (btn) runDemo(btn.dataset.demo);
    });

    runDemo('splash');
    return;
  }

  // ---- Real Google Cast CAF Receiver Runtime (Direct Native <video> + Custom Cinema HUD) ----
  if (typeof cast === 'undefined' || !cast.framework) {
    return;
  }

  const videoEl = $('tvVideo');
  const context = cast.framework.CastReceiverContext.getInstance();
  const playerManager = context.getPlayerManager();
  playerManager.setMediaElement(videoEl);

  let videoHasStarted = false;
  let currentSeekOffset = 0;
  let activeEpoch = 0;
  let isSeekLoading = false;
  let lastLocalTickAt = 0;
  let lastUpNextTickAt = 0;
  let lastWaitingLogAt = 0;
  let stallNudgeTimer = null;

  const clearStallNudge = () => {
    if (stallNudgeTimer) {
      clearTimeout(stallNudgeTimer);
      stallNudgeTimer = null;
    }
  };

  const handleVideoStallEvent = (evtName) => {
    if (gameModeActive) return;
    if (!videoHasStarted || isSeekLoading || videoEl.paused || videoEl.ended) return;
    const now = Date.now();
    if (now - lastWaitingLogAt >= 5000) {
      lastWaitingLogAt = now;
      sendTelemetry(evtName);
    }
    if (!stallNudgeTimer) {
      stallNudgeTimer = setTimeout(() => {
        stallNudgeTimer = null;
        if (!gameModeActive && !videoEl.paused && !videoEl.ended && videoEl.readyState >= 2) {
          videoEl.play().catch(() => {});
        }
      }, 4500);
    }
  };

  const sendTelemetry = (event, detail = {}) => {
    try {
      context.sendCustomMessage(NAMESPACE, undefined, {
        type: 'RECEIVER_LOG',
        event,
        videoWidth: videoEl.videoWidth || 0,
        videoHeight: videoEl.videoHeight || 0,
        readyState: videoEl.readyState || 0,
        currentTime: Math.round((videoEl.currentTime || 0) * 10) / 10,
        paused: Boolean(videoEl.paused),
        ...detail,
      });
    } catch {
      // ignore if no senders connected
    }
  };

  function sendRemoteCommand(action, extra = {}) {
    if (!action) return;
    const labels = {
      togglePlay: lastState.playerState === 'PAUSED' ? 'Playing' : 'Paused',
      play: 'Playing',
      pause: 'Paused',
      jump: Number(extra.delta) >= 0 ? `+${extra.delta}s` : `${extra.delta}s`,
      next: lastState.episodeNav?.next?.epTag ? `Next: ${lastState.episodeNav.next.epTag}` : 'Next Episode',
      prev: lastState.episodeNav?.prev?.epTag ? `Prev: ${lastState.episodeNav.prev.epTag}` : 'Previous',
      toggleSubs: lastState.subtitlesOn ? 'Subtitles Off' : 'Subtitles On',
      toggleEnhance: lastState.enhancementOn ? '4K Enhance Off' : '4K Enhance On',
    };
    flashActionFeedback(labels[action] || action);
    if (action === 'togglePlay' || action === 'play' || action === 'pause') {
      const wantPause = action === 'pause' || (action === 'togglePlay' && lastState.playerState !== 'PAUSED');
      if (wantPause && !videoEl.paused) {
        videoEl.pause();
      } else if (!wantPause && videoEl.paused) {
        videoEl.play().catch(() => {});
      }
    }
    try {
      context.sendCustomMessage(NAMESPACE, undefined, {
        type: 'TV_REMOTE_CMD',
        action,
        ...extra,
      });
    } catch {
      // ignore if no senders connected
    }
  }
  remoteActionDispatcher = sendRemoteCommand;

  const hideBlockingCurtains = () => {
    $('tvSplash').classList.remove('visible');
    $('tvLoading').classList.remove('visible');
  };

  // Direct HTML5 <video> events — rock-solid on every Android TV / Chromecast!
  videoEl.addEventListener('loadeddata', () => {
    if (gameModeActive) return;
    videoHasStarted = true;
    isSeekLoading = false;
    hideBlockingCurtains();
    sendTelemetry('loadeddata');
  });

  videoEl.addEventListener('playing', () => {
    if (gameModeActive) return;
    clearStallNudge();
    videoHasStarted = true;
    isSeekLoading = false;
    hideBlockingCurtains();
    const trueTime = currentSeekOffset + (videoEl.currentTime || 0);
    renderHudState({
      playerState: 'PLAYING',
      prebuffering: false,
      switching: false,
      currentTime: trueTime,
    });
    sendTelemetry('playing');
  });

  videoEl.addEventListener('timeupdate', () => {
    if (gameModeActive || isSeekLoading) return; // Ignore old-stream ticks while seeking or in Game Mode
    clearStallNudge();
    if (videoEl.currentTime > 0 && !videoEl.paused) {
      videoHasStarted = true;
      hideBlockingCurtains();
      const now = Date.now();
      const trueTime = currentSeekOffset + (videoEl.currentTime || 0);
      if (lastState.prebuffering || lastState.playerState !== 'PLAYING') {
        renderHudState({
          playerState: 'PLAYING',
          prebuffering: false,
          switching: false,
          currentTime: trueTime,
        });
      } else if (now - lastLocalTickAt >= 500 && $('tvHud').classList.contains('visible')) {
        lastLocalTickAt = now;
        lastState.currentTime = trueTime;
        const dur = Math.max(0, Number(lastState.duration) || 0);
        const cur = Math.max(0, Math.min(dur || Infinity, trueTime));
        const pct = dur > 0 ? (cur / dur) * 100 : 0;
        $('tvPlayedFill').style.width = `${pct.toFixed(2)}%`;
        $('tvElapsed').textContent = formatTime(cur);
      } else if (now - lastUpNextTickAt >= 900) {
        lastUpNextTickAt = now;
        lastState.currentTime = trueTime;
        updateUpNextCard();
      }
    }
  });

  videoEl.addEventListener('pause', () => {
    if (gameModeActive || isSeekLoading) return;
    clearStallNudge();
    if (videoHasStarted && !videoEl.ended) {
      hideBlockingCurtains();
      const trueTime = currentSeekOffset + (videoEl.currentTime || 0);
      renderHudState({
        playerState: 'PAUSED',
        prebuffering: false,
        switching: false,
        currentTime: trueTime,
      });
      sendTelemetry('pause');
    }
  });

  videoEl.addEventListener('waiting', () => {
    if (gameModeActive) return;
    if (videoHasStarted && !isSeekLoading) {
      renderHudState({ playerState: 'BUFFERING', prebuffering: false });
      handleVideoStallEvent('waiting');
    }
  });

  videoEl.addEventListener('stalled', () => {
    handleVideoStallEvent('stalled');
  });

  videoEl.addEventListener('ended', () => {
    if (gameModeActive || isSeekLoading) return;
    clearStallNudge();
    videoHasStarted = false;
    renderHudState({ type: 'SPLASH', playerState: 'IDLE', prebuffering: false, title: '' });
    sendTelemetry('ended');
  });

  videoEl.addEventListener('error', () => {
    if (gameModeActive) return;
    const code = videoEl.error?.code || 0;
    const msg = videoEl.error?.message || '';
    sendTelemetry('video_error', { code, msg });
  });

  let gamePc = null;
  let gameDc = null;
  let gameStream = null;
  let gameAudioEl = null;
  let gameStatsTimer = null;
  let gameClientId = `tv_${Math.random().toString(36).slice(2, 8)}`;
  let gamePillTimer = null;
  let gamepadRaf = null;
  let gamepadSeq = 0;
  let lastPadSig = '';
  let lastPadSentAt = 0;

  const gameVideoEl = $('gameVideo');
  let gameVideoListenersBound = false;

  function tryPlayGameVideo() {
    if (!gameVideoEl || !gameModeActive) return;
    gameVideoEl.muted = true;
    gameVideoEl.play().catch((err) => {
      sendTelemetry('game_play_error', { msg: err?.message || String(err) });
    });
  }

  function ensureGameVideoListeners() {
    if (!gameVideoEl || gameVideoListenersBound) return;
    gameVideoListenersBound = true;
    gameVideoEl.addEventListener('loadeddata', () => {
      if (!gameModeActive) return;
      sendTelemetry('game_video_loaded', {
        contentType: `${gameVideoEl.videoWidth || 0}x${gameVideoEl.videoHeight || 0}`,
      });
    });
    gameVideoEl.addEventListener('playing', () => {
      if (!gameModeActive) return;
      sendTelemetry('game_video_playing', {
        contentType: `${gameVideoEl.videoWidth || 0}x${gameVideoEl.videoHeight || 0}`,
      });
    });
    gameVideoEl.addEventListener('resize', () => {
      if (!gameModeActive) return;
      sendTelemetry('game_video_resize', {
        contentType: `${gameVideoEl.videoWidth || 0}x${gameVideoEl.videoHeight || 0}`,
      });
    });
    gameVideoEl.addEventListener('error', () => {
      const code = gameVideoEl.error?.code || 0;
      const msg = gameVideoEl.error?.message || '';
      sendTelemetry('game_video_error', { code, msg });
    });
  }

  function flashGamePill(text, durationMs = 3500) {
    const pill = $('gamePill');
    const txt = $('gamePillText');
    if (!pill || !txt) return;
    txt.textContent = text;
    pill.classList.add('visible');
    clearTimeout(gamePillTimer);
    if (durationMs > 0) {
      gamePillTimer = setTimeout(() => {
        pill.classList.remove('visible');
      }, durationMs);
    }
  }

  function packGamepadBinary(gp, seqNum) {
    const buf = new ArrayBuffer(18);
    const dv = new DataView(buf);
    let mask = 0;
    const btns = gp.buttons || [];
    for (let i = 0; i < Math.min(31, btns.length); i += 1) {
      if (btns[i]?.pressed || btns[i]?.value > 0.5) mask |= 1 << i;
    }
    const ax = gp.axes || [];
    const clampI16 = (v) => Math.max(-32767, Math.min(32767, Math.round((Number(v) || 0) * 32767)));
    const clampU8 = (v) => Math.max(0, Math.min(255, Math.round((Number(v) || 0) * 255)));

    dv.setUint16(0, seqNum & 0xffff, true);
    dv.setUint32(2, mask >>> 0, true);
    dv.setInt16(6, clampI16(ax[0]), true);
    dv.setInt16(8, clampI16(ax[1]), true);
    dv.setInt16(10, clampI16(ax[2]), true);
    dv.setInt16(12, clampI16(ax[3]), true);
    dv.setUint8(14, clampU8(btns[6]?.value));
    dv.setUint8(15, clampU8(btns[7]?.value));
    dv.setUint8(16, gp.index || 0);
    dv.setUint8(17, 1);
    return buf;
  }

  function pollGamepadLoop() {
    if (!gameModeActive) {
      gamepadRaf = null;
      return;
    }
    if (gameDc && gameDc.readyState === 'open' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      let activePad = null;
      for (let i = 0; i < pads.length; i += 1) {
        if (pads[i] && pads[i].connected) {
          activePad = pads[i];
          break;
        }
      }
      if (activePad) {
        const buf = packGamepadBinary(activePad, ++gamepadSeq);
        const dv = new DataView(buf);
        const sig = `${dv.getUint32(2, true)}|${dv.getInt16(6, true)}|${dv.getInt16(8, true)}|${dv.getInt16(10, true)}|${dv.getInt16(12, true)}|${dv.getUint8(14)}|${dv.getUint8(15)}`;
        const now = performance.now();
        if (sig !== lastPadSig || now - lastPadSentAt >= 200) {
          lastPadSig = sig;
          lastPadSentAt = now;
          try {
            gameDc.send(buf);
          } catch {
            // ignore transient closed channel
          }
        }
      }
    }
    gamepadRaf = requestAnimationFrame(pollGamepadLoop);
  }

  function handleGameKey(e, down) {
    if (!gameModeActive || !gameDc || gameDc.readyState !== 'open') return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Backspace', 'Escape'].includes(e.key)) {
      try {
        gameDc.send(JSON.stringify({ t: 'key', code: e.key, down }));
      } catch {
        // ignore
      }
    }
  }

  window.addEventListener('keydown', (e) => handleGameKey(e, true));
  window.addEventListener('keyup', (e) => handleGameKey(e, false));
  window.addEventListener('gamepadconnected', (e) => {
    if (gameModeActive) {
      flashGamePill(`Controller Connected: ${e.gamepad?.id?.slice(0, 32) || 'Gamepad'}`, 3200);
    }
  });
  window.addEventListener('gamepaddisconnected', () => {
    if (gameModeActive) {
      flashGamePill('Controller Disconnected — Use Phone Bridge at /play', 3500);
    }
  });

  function stopGameMode(notifySender = false) {
    gameModeActive = false;
    if (gamepadRaf) {
      cancelAnimationFrame(gamepadRaf);
      gamepadRaf = null;
    }
    if (gameStatsTimer) {
      clearInterval(gameStatsTimer);
      gameStatsTimer = null;
    }
    lastPadSig = '';
    try {
      gameDc?.close();
    } catch {}
    try {
      gamePc?.close();
    } catch {}
    gameDc = null;
    gamePc = null;
    gameStream = null;
    if (gameAudioEl) {
      try {
        gameAudioEl.pause();
        gameAudioEl.srcObject = null;
      } catch {}
      gameAudioEl = null;
    }
    if (gameVideoEl) {
      gameVideoEl.classList.remove('visible');
      gameVideoEl.srcObject = null;
      gameVideoEl.muted = false;
    }
    if (videoEl) {
      videoEl.muted = false;
      videoEl.classList.remove('game-hidden');
    }
    $('gamePill')?.classList.remove('visible');
    if (notifySender) {
      try {
        context.sendCustomMessage(NAMESPACE, undefined, { type: 'GAME_STOPPED' });
      } catch {}
    }
  }

  async function startGameMode(cfg = {}) {
    stopGameMode(false);
    ensureGameVideoListeners();
    gameModeActive = true;
    videoHasStarted = false;
    isSeekLoading = false;
    hideBlockingCurtains();
    $('tvHud')?.classList.remove('visible');
    $('tvSwitchPill')?.classList.remove('visible');

    // Fully stop and unload any active CAF movie stream so its audio & HW decoder are released immediately
    try {
      playerManager.stop();
    } catch {}
    if (videoEl) {
      try {
        videoEl.pause();
        videoEl.muted = true;
        videoEl.removeAttribute('src');
        videoEl.load();
      } catch {}
      videoEl.classList.add('game-hidden');
    }

    gameStream = new MediaStream();
    gameAudioEl = new Audio();
    gameAudioEl.autoplay = true;

    if (gameVideoEl) {
      gameVideoEl.muted = true; // Video-only element (audio plays independently via gameAudioEl)
      gameVideoEl.srcObject = gameStream;
      gameVideoEl.classList.add('visible');
    }
    flashGamePill(`Beam RT Game · ${cfg.width || 1920}×${cfg.height || 1080} @ ${cfg.fps || 60}fps`, 0);

    const pc = new RTCPeerConnection({ iceServers: [] });
    gamePc = pc;
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });

    const dc = pc.createDataChannel('gamepad', { ordered: false, maxRetransmits: 0 });
    dc.binaryType = 'arraybuffer';
    gameDc = dc;
    dc.onopen = () => {
      if (!gamepadRaf) pollGamepadLoop();
    };

    pc.ontrack = (event) => {
      const track = event.track;
      if (event.receiver) {
        const isVideo = track?.kind === 'video';
        if ('playoutDelayHint' in event.receiver) {
          try {
            event.receiver.playoutDelayHint = isVideo ? 0 : 0.015;
          } catch {}
        }
        if ('jitterBufferTarget' in event.receiver) {
          try {
            event.receiver.jitterBufferTarget = isVideo ? 10 : 15;
          } catch {}
        }
      }
      sendTelemetry('game_track', { contentType: track?.kind || 'unknown' });
      if (track?.kind === 'video' && gameVideoEl && gameStream) {
        if (!gameStream.getVideoTracks().includes(track)) {
          gameStream.addTrack(track);
        }
        tryPlayGameVideo();
        flashGamePill('Beam RT Game · Live (Hold LB+RB+Back for Mouse Mode)', 4200);
      } else if (track?.kind === 'audio' && gameAudioEl) {
        try {
          gameAudioEl.srcObject = new MediaStream([track]);
          gameAudioEl.play().catch((err) => {
            sendTelemetry('game_audio_error', { msg: err?.message || String(err) });
          });
        } catch {}
      }
    };

    let lastDec = 0;
    let lastBytes = 0;
    let lastPkt = 0;
    let lastLost = 0;
    let lastJbDelay = 0;
    let lastJbCount = 0;
    let lastDecTime = 0;
    let lastStatAt = Date.now();
    gameStatsTimer = setInterval(async () => {
      if (!gameModeActive || !gamePc) return;
      try {
        const stats = await gamePc.getStats();
        let dec = 0;
        let drop = 0;
        let pkt = 0;
        let lost = 0;
        let bytes = 0;
        let jbDelay = 0;
        let jbCount = 0;
        let decTime = 0;
        let rttMs = 0;
        stats.forEach((rep) => {
          if (rep.type === 'inbound-rtp' && rep.kind === 'video') {
            dec = Number(rep.framesDecoded || 0);
            drop = Number(rep.framesDropped || 0);
            pkt = Number(rep.packetsReceived || 0);
            lost = Number(rep.packetsLost || 0);
            bytes = Number(rep.bytesReceived || 0);
            jbDelay = Number(rep.jitterBufferDelay || 0);
            jbCount = Number(rep.jitterBufferEmittedCount || 0);
            decTime = Number(rep.totalDecodeTime || 0);
          } else if (rep.type === 'candidate-pair' && rep.state === 'succeeded' && Number(rep.currentRoundTripTime) > 0) {
            rttMs = Math.round(Number(rep.currentRoundTripTime) * 1000 * 10) / 10;
          }
        });
        const now = Date.now();
        const dt = Math.max(0.1, (now - lastStatAt) / 1000);
        const dDec = Math.max(0, dec - lastDec);
        const fps = Math.max(0, Math.round((dDec / dt) * 10) / 10);
        const dBytes = Math.max(0, bytes - lastBytes);
        const dPkt = Math.max(0, pkt - lastPkt);
        const dLost = Math.max(0, lost - lastLost);
        const dJbDelay = Math.max(0, jbDelay - lastJbDelay);
        const dJbCount = Math.max(0, jbCount - lastJbCount);
        const dDecTime = Math.max(0, decTime - lastDecTime);
        const jbMs = dJbCount > 0 ? Math.round((dJbDelay / dJbCount) * 1000 * 10) / 10 : 0;
        const decMs = dDec > 0 ? Math.round((dDecTime / dDec) * 1000 * 10) / 10 : 0;
        const rxKbps = Math.round((dBytes * 8) / (dt * 1000));
        const totalD = dPkt + dLost;
        const lossPct = totalD > 0 ? Math.round((dLost / totalD) * 10000) / 100 : 0;

        lastDec = dec;
        lastBytes = bytes;
        lastPkt = pkt;
        lastLost = lost;
        lastJbDelay = jbDelay;
        lastJbCount = jbCount;
        lastDecTime = decTime;
        lastStatAt = now;

        if (gameDc && gameDc.readyState === 'open') {
          try {
            gameDc.send(JSON.stringify({ t: 'stats', rxKbps, lossPct, rttMs, fps, dropped: drop, jbMs, decMs }));
          } catch {}
        }

        sendTelemetry('game_stats', {
          contentType: `dec=${dec} drop=${drop} loss=${lossPct}% rx=${rxKbps}kbps rtt=${rttMs}ms jb=${jbMs}ms decMs=${decMs}ms fps=${fps} ${gameVideoEl?.videoWidth || 0}x${gameVideoEl?.videoHeight || 0}`,
        });
      } catch {}
    }, 3000);

    pc.oniceconnectionstatechange = () => {
      sendTelemetry('game_ice_state', { contentType: pc.iceConnectionState });
      if (!gameModeActive) return;
      if (pc.iceConnectionState === 'failed') {
        flashGamePill('Game Stream Network Blocked — Run Auto-Fix in Settings', 5000);
      } else if (pc.iceConnectionState === 'disconnected') {
        flashGamePill('Game Stream Reconnecting...', 3000);
      }
    };

    pc.onconnectionstatechange = () => {
      sendTelemetry('game_rtc_state', { contentType: pc.connectionState });
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (gameModeActive) {
          flashGamePill('Game Stream Ended', 2500);
        }
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    if (pc.iceGatheringState !== 'complete') {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 900);
        const onState = () => {
          if (pc.iceGatheringState === 'complete') {
            clearTimeout(timer);
            pc.removeEventListener('icegatheringstatechange', onState);
            resolve();
          }
        };
        pc.addEventListener('icegatheringstatechange', onState);
      });
    }

    context.sendCustomMessage(NAMESPACE, undefined, {
      type: 'GAME_OFFER',
      clientId: gameClientId,
      sdp: pc.localDescription?.sdp || offer.sdp,
    });
    if (!gamepadRaf) pollGamepadLoop();
  }

  let loggedFirstHud = false;
  context.addCustomMessageListener(NAMESPACE, (event) => {
    const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
    if (data && typeof data === 'object') {
      if (data.type === 'GAME_START') {
        startGameMode(data).catch((err) => {
          sendTelemetry('game_error', { msg: err?.message || String(err) });
          flashGamePill(`Game Error: ${err?.message || 'WebRTC failed'}`, 4000);
        });
        return;
      }
      if (data.type === 'GAME_ANSWER' && data.sdp && gamePc) {
        gamePc.setRemoteDescription({ type: 'answer', sdp: data.sdp }).catch((err) => {
          flashGamePill(`SDP Error: ${err?.message || 'Answer failed'}`, 4000);
        });
        return;
      }
      if (data.type === 'GAME_STOP') {
        stopGameMode(false);
        renderHudState({ type: 'SPLASH', playerState: 'IDLE', prebuffering: false, title: '' });
        return;
      }
      if (data.type === 'GAME_TOAST' && data.text) {
        flashGamePill(data.text, 2800);
        return;
      }
      if (data.type === 'GAME_ERROR' && data.message) {
        flashGamePill(`Game Error: ${data.message}`, 4000);
        return;
      }
      if (gameModeActive) {
        return; // Block cinema HUD / splash updates from covering active Game Mode
      }
      if (!loggedFirstHud) {
        loggedFirstHud = true;
        sendTelemetry('got_hud', { contentType: `${data.type}:${data.currentTime}/${data.duration}` });
      }
      const msgEpoch = Number(data.loadEpoch) || 0;
      if (msgEpoch > 0 && msgEpoch < activeEpoch) {
        return; // Drop stale packets from previous seek/stream so timeline never bounces!
      }
      if (msgEpoch > activeEpoch) {
        activeEpoch = msgEpoch;
      }

      if (data.type === 'SEEKING') {
        isSeekLoading = true;
        currentSeekOffset = Number(data.seekOffset ?? data.currentTime) || 0;
        renderHudState({
          ...data,
          playerState: 'PLAYING',
          prebuffering: false,
          currentTime: currentSeekOffset,
        });
        showHudTemporarily(3800);
        return;
      }

      if (isSeekLoading && data.type !== 'SPLASH') {
        // Keep thumb locked at target while new stream loads; only update non-time metadata
        delete data.currentTime;
        data.prebuffering = false;
      } else if (videoHasStarted && !videoEl.ended && data.type !== 'SPLASH') {
        data.prebuffering = false;
        // Trust TV's own smooth hardware clock while playing so 2s server polls never jitter timeline!
        const tvClock = currentSeekOffset + (videoEl.currentTime || 0);
        if (tvClock > 0) {
          data.currentTime = tvClock;
        }
        if (videoEl.paused && videoEl.currentTime > 0) {
          data.playerState = 'PAUSED';
        } else if (!videoEl.paused && videoEl.readyState >= 2) {
          data.playerState = 'PLAYING';
        }
      }
      renderHudState(data);
    }
  });

  playerManager.setMessageInterceptor(
    cast.framework.messages.MessageType.LOAD,
    (loadRequestData) => {
      if (gameModeActive) {
        stopGameMode(false);
      }
      if (videoEl) {
        videoEl.muted = false;
      }
      videoHasStarted = false;
      isSeekLoading = true;
      const bb = loadRequestData?.media?.customData?.beambox;
      if (bb) {
        const loadEp = Number(bb.loadEpoch) || 0;
        if (loadEp > activeEpoch) activeEpoch = loadEp;
        currentSeekOffset = Number(bb.seekOffset) || 0;
        renderHudState({
          type: 'HUD_STATE',
          playerState: 'PLAYING',
          prebuffering: false,
          title: bb.title || loadRequestData?.media?.metadata?.title || '',
          currentTime: currentSeekOffset,
          duration: Number(bb.fullDuration) || Number(loadRequestData?.media?.duration) || 0,
          bufferedUntil: currentSeekOffset,
          backdropUrl: bb.backdropUrl || '',
          logoUrl: bb.logoUrl || '',
          chapters: bb.chapters || [],
          qualityBadges: bb.qualityBadges || [],
        });
        showHudTemporarily(3800);
      }
      sendTelemetry('load_request', {
        contentType: loadRequestData?.media?.contentType || '',
        contentId: String(loadRequestData?.media?.contentId || '').slice(0, 80),
      });
      return loadRequestData;
    }
  );

  const MsgType = cast.framework.messages?.MessageType;
  if (MsgType?.QUEUE_NEXT) {
    playerManager.setMessageInterceptor(MsgType.QUEUE_NEXT, () => {
      sendRemoteCommand('next');
      return null;
    });
  }
  if (MsgType?.QUEUE_PREV) {
    playerManager.setMessageInterceptor(MsgType.QUEUE_PREV, () => {
      sendRemoteCommand('prev', { forcePrev: true });
      return null;
    });
  }

  const options = new cast.framework.CastReceiverOptions();
  options.mediaElement = videoEl;
  options.disableIdleTimeout = false;
  options.maxInactivity = 3600;
  options.customNamespaces = {
    [NAMESPACE]: cast.framework.system.MessageType.JSON,
  };
  const Cmd = cast.framework.messages?.Command;
  if (Cmd) {
    options.supportedCommands =
      (Cmd.ALL_BASIC_MEDIA || 0) |
      (Cmd.QUEUE_NEXT || 0) |
      (Cmd.QUEUE_PREV || 0) |
      (Cmd.SEEK || 0) |
      (Cmd.PAUSE || 0);
  }

  context.start(options);
  sendTelemetry('receiver_started_v16_beamrt');
})();
