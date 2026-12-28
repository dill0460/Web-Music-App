/* Vimeo behind the same controls as the YouTube player. A video id starting "v:" (v:123456 or v:123456/hash)
   plays on Vimeo; every other id goes to YouTube. Event codes match YouTube's: 0 ended, 1 playing, 2 paused. */
(function (root) {
  'use strict';
  var isVimeo = function (id) { return String(id || '').indexOf('v:') === 0; };
  var url = function (id) { return 'https://vimeo.com/' + String(id).slice(2); };
  function loadLib() {
    return new Promise(function (resolve, reject) {
      if (root.Vimeo) return resolve();
      var s = document.createElement('script'); s.src = 'https://player.vimeo.com/api/player.js';
      s.onload = resolve; s.onerror = function () { s.remove(); reject(new Error('Vimeo could not load')); };
      document.head.appendChild(s);
    });
  }

  // yt: the ready YouTube player. box: the element that holds both players.
  function wrap(yt, box, onState, onError) {
    var on = false, vm = null, el = null, id = '', cur = 0, dur = 0, state = -1, vol = 100, muted = false, rate = 1, seq = 0;
    var quiet = function (p) { if (p && p.catch) p.catch(function () { /* a refused control is not worth an error */ }); };
    function setState(s) { if (state === s) return; state = s; onState({ data: s }); }
    function drop() {
      seq++; on = false; state = -1; cur = dur = 0;
      if (vm) quiet(vm.destroy()); vm = null;
      if (el) el.remove(); el = null; box.classList.remove('vimeo');
    }
    function load(videoId, start) {
      drop(); on = true; id = videoId; var my = seq;
      try { yt.stopVideo(); } catch (e) { /* not started yet */ }
      box.classList.add('vimeo'); el = document.createElement('div'); el.id = 'vmPlayer'; box.appendChild(el);
      loadLib().then(function () {
        if (my !== seq) return;
        vm = new root.Vimeo.Player(el, { url: url(videoId), autoplay: true, playsinline: true });
        var mine = function (f) { return function (d) { if (my === seq) f(d); }; };
        vm.on('loaded', mine(function () {
          quiet(vm.setVolume(vol / 100)); quiet(vm.getDuration().then(function (d) { if (my === seq) dur = d; }));
          if (start > 0) quiet(vm.setCurrentTime(start));
          quiet(vm.play());
        }));
        vm.on('timeupdate', mine(function (d) { cur = d.seconds; dur = d.duration || dur; }));
        vm.on('play', mine(function () { setState(1); }));
        vm.on('pause', mine(function () { if (state !== 0) setState(2); }));
        vm.on('ended', mine(function () { setState(0); }));
        vm.on('error', mine(function (e) { if (!e || !/^(play|setCurrentTime|setVolume|setPlaybackRate)$/.test(e.method || '')) onError({ data: 100 }); }));
      }).catch(function () { if (my === seq) onError({ data: 100 }); });
    }
    return {
      loadVideoById: function (a) {
        var o = typeof a === 'string' ? { videoId: a } : a;
        if (isVimeo(o.videoId)) return load(o.videoId, o.startSeconds || 0);
        drop(); yt.loadVideoById(a);
      },
      playVideo: function () { if (!on) return yt.playVideo(); if (vm) quiet(vm.play()); },
      pauseVideo: function () { if (!on) return yt.pauseVideo(); if (vm) quiet(vm.pause()); },
      stopVideo: function () { if (!on) return yt.stopVideo(); drop(); },
      seekTo: function (t, ahead) { if (!on) return yt.seekTo(t, ahead); cur = t; if (vm) quiet(vm.setCurrentTime(t)); },
      getCurrentTime: function () { return on ? cur : yt.getCurrentTime(); },
      getDuration: function () { return on ? dur : yt.getDuration(); },
      getPlayerState: function () { return on ? state : yt.getPlayerState(); },
      getVideoData: function () { return on ? { video_id: id } : yt.getVideoData(); },
      setVolume: function (v) { vol = v; if (!on) return yt.setVolume(v); if (vm) quiet(vm.setVolume(muted ? 0 : v / 100)); },
      mute: function () { muted = true; if (!on) return yt.mute(); if (vm) quiet(vm.setMuted(true)); },
      unMute: function () { muted = false; if (!on) return yt.unMute(); if (vm) quiet(vm.setMuted(false)); },
      isMuted: function () { return on ? muted : yt.isMuted(); },
      getPlaybackRate: function () { return on ? rate : yt.getPlaybackRate(); },
      setPlaybackRate: function (r) { if (!on) return yt.setPlaybackRate(r); rate = r; if (vm) quiet(vm.setPlaybackRate(r)); },
      loadModule: function (m) { if (!on) yt.loadModule(m); },
      unloadModule: function (m) { if (!on) yt.unloadModule(m); }
    };
  }
  var api = { wrap: wrap, isVimeo: isVimeo, url: url };
  root.SRVimeo = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
