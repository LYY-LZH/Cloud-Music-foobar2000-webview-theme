/* ============================================
 * CloudMusic ui-discover.js — 发现页与搜索
 * 每日推荐 / 随机专辑 / 最近添加 / 随机曲目
 * 媒体库搜索页
 * ============================================ */

(function() {
  'use strict';
  var CM = window.CloudMusic;
  var els = CM.els, state = CM.state, esc = CM.escHtml;

  /* ============================================
   * 发现页
   * ============================================ */
  CM.renderDiscover = function() {
    var d = new Date();
    var week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    els.heroDate.textContent = d.getFullYear() + ' / ' + (d.getMonth() + 1) + ' / ' + d.getDate() + ' ' + week[d.getDay()];
    CM.renderDiscoverAlbums();
    CM.renderDiscoverRecent();
    CM.renderDiscoverRandom();
  };

  CM.renderDiscoverAlbums = function() {
    els.discoverAlbums.innerHTML = CM.loadingHTML('加载中...', 'grid-column:1/-1');
    // 不传 includeCover 避免阻塞 UI（getAlbums+cover 耗时 1000ms+）；改用 fillArtworkBatch 懒加载
    CM.api('library.getAlbums', { limit: 200 }).then(function(r) {
      if (!r || r.success === false) {
        els.discoverAlbums.innerHTML = '<div class="section-error" style="grid-column:1/-1">' + CM.icons.error + '<span>媒体库不可用</span></div>';
        return;
      }
      var albums = r.albums || [];
      if (!albums.length) {
        els.discoverAlbums.innerHTML = CM.emptyHTML('媒体库为空，请在 foobar2000 中添加音乐文件夹', null, 'grid-column:1/-1');
        return;
      }
      // Fisher-Yates 洗牌取前12
      for (var i = albums.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = albums[i]; albums[i] = albums[j]; albums[j] = tmp;
      }
      albums = albums.slice(0, 12);
      var parts = [];
      albums.forEach(function(al) {
        parts.push(CM._renderAlbumCard(al));
      });
      els.discoverAlbums.innerHTML = parts.join('');
      // 异步批量加载封面（不阻塞 UI）：先取每张专辑首曲路径，再批量请求封面
      CM._loadAlbumCovers(els.discoverAlbums, albums, 320);
      CM._bindAlbumCards(els.discoverAlbums);
    });
  };

  CM.renderDiscoverRecent = function() {
    els.discoverRecent.innerHTML = CM.loadingHTML();
    CM.api('library.getRecentlyAdded', { limit: 8 }).then(function(r) {
      var recent = CM.respTracks(r);
      CM.renderTrackRows(els.discoverRecent, recent, '暂无最近添加的曲目', 0, { tracks: recent, title: '最近添加' });
    });
  };

  /* 随机推荐默认折叠到前 10 行（30 行全铺把发现页拖得过长）；
     折叠只是 display:none —— 行的 data-i 与 _cmTracks 上下文仍是完整 30 首，
     双击可见行照常按整批切上下文。展开态只在页面运行期内保持（不落盘），换一批/重画后不变。 */
  CM.DAILY_PREVIEW_COUNT = 10;

  CM.renderDiscoverRandom = function() {
    els.discoverRandom.innerHTML = CM.loadingHTML();
    CM.api('library.getRandomTracks', { count: 30 }).then(function(r) {
      var random = CM.respTracks(r);
      // 每日推荐的「播放全部」播的就是这里展示的这批 —— 抽样只发生在区块渲染时
      // （换一批/库就绪重画），hero 点击时取当前批次。旧实现 hero 自己另抽 30 首，
      // 播的与看到的无关，"播放全部"名不副实
      state.dailyTracks = random;
      if (random.length && els.heroSub) {
        els.heroSub.textContent = '根据你的媒体库，为你随机挑选 ' + random.length + ' 首歌曲';
      }
      CM.renderTrackRows(els.discoverRandom, random, '媒体库为空', 0, { tracks: random, title: '随机推荐' });
      var overflow = random.length > CM.DAILY_PREVIEW_COUNT;
      els.discoverRandom.classList.toggle('collapsed', overflow && !state.dailyExpanded);
      if (overflow) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'daily-toggle';
        btn.textContent = state.dailyExpanded ? '收起' : ('展开全部 ' + random.length + ' 首');
        btn.addEventListener('click', function() {
          state.dailyExpanded = !state.dailyExpanded;
          var collapsed = !state.dailyExpanded;
          els.discoverRandom.classList.toggle('collapsed', collapsed);
          btn.textContent = collapsed ? ('展开全部 ' + random.length + ' 首') : '收起';
        });
        els.discoverRandom.appendChild(btn);
      }
    });
  };

  // 每日推荐：播放「随机推荐」区里展示的这批（所见即所播）。
  // 区块还没画出来（极端：启动直点/加载失败）才兜底现抽一批
  CM.playDaily = function() {
    var tracks = state.dailyTracks;
    if (tracks && tracks.length) {
      CM.playAllTracks(tracks, '每日推荐', function(ok) {
        if (ok) CM.showToast('每日推荐', '已加载 ' + tracks.length + ' 首并开始播放', 'success');
      });
      return;
    }
    var resetBtn = CM.setBtnLoading(els.btnPlayDaily, '加载中...');
    CM.api('library.getRandomTracks', { count: 30 }).then(function(r) {
      tracks = CM.respTracks(r);
      if (!tracks.length) { CM.showToast('媒体库为空', '请先在 foobar2000 中配置媒体库', 'error'); resetBtn(); return; }
      state.dailyTracks = tracks;
      CM.playAllTracks(tracks, '每日推荐', function(ok) {
        resetBtn();
        if (ok) CM.showToast('每日推荐', '已加载 ' + tracks.length + ' 首并开始播放', 'success');
      });
    });
  };

  /* ============================================
   * 搜索
   * ============================================ */
  CM._searchLoadId = 0;
  CM.doSearch = function(query) {
    query = (query || '').trim();
    if (!query) {
      els.searchResults._cmTracks = null;
      els.searchResults.innerHTML =
        CM.emptyHTML('输入关键词搜索媒体库', '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>');
      return;
    }
    // 竞态防护：连续输入/回车会并发多次搜索，旧响应后到会覆盖新结果
    // （输入框显示"ab"、列表却是"a"的结果），用递增 loadId 只认最新一次
    var loadId = ++CM._searchLoadId;
    els.searchResults.innerHTML = CM.loadingHTML('搜索中...');
    CM.api('library.search', { query: query, limit: 200 }).then(function(r) {
      if (loadId !== CM._searchLoadId) return;
      if (!r || r.success === false) {
        els.searchResults.innerHTML = '<div class="section-error">' + CM.icons.error + '<span>搜索失败，媒体库可能未就绪</span></div>';
        return;
      }
      var tracks = CM.respTracks(r);
      if (!tracks.length) {
        els.searchResults._cmTracks = null;
        els.searchResults.innerHTML = '<div class="search-empty">没有找到与「' + esc(query) + '」相关的结果</div>';
        return;
      }
      var curPath = CM.trackPath(CM.currentTrack);
      state.searchTracks = tracks;
      // 搜索结果也是可播放的"视图列表"：双击/右键播放按它切播放上下文
      // （详见 playback-model.js 的 playContextList）
      els.searchResults._cmTracks = tracks;
      els.searchResults._cmTitle = '搜索：' + query;
      var total = r.total != null ? r.total : tracks.length;
      var parts = [
        '<div style="display:flex;align-items:center;gap:12px;margin:4px 0 14px">' +
        '<div class="library-section-title" style="margin:0">共 ' + total + ' 条结果</div>' +
        '<button class="pl-btn" id="searchAddAllBtn" style="margin-left:auto">' +
        '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg><span>添加全部到歌单</span></button>' +
        '</div>'
      ];
      tracks.forEach(function(t, i) {
        var p = CM.trackPath(t);
        parts.push(
          '<div class="search-result-item fade-in' + (curPath && p === curPath ? ' playing' : '') + '" data-path="' + esc(p) + '" data-i="' + i + '">' +
          '<div class="search-result-art" data-art-path="' + esc(p) + '">' + CM.icons.note + '</div>' +
          '<div class="search-result-info">' +
          '<div class="search-result-title">' + esc(CM.trackName(t)) + '</div>' +
          '<div class="search-result-sub">' + esc(CM.trackArtist(t)) + (t.album ? ' · ' + esc(t.album) : '') + '</div>' +
          '</div>' +
          '<span class="search-result-dur">' + CM.formatTime(t.duration) + '</span>' +
          '</div>'
        );
      });
      els.searchResults.innerHTML = parts.join('');
      CM.fillArtworkBatch(els.searchResults, 120);
      var addAllBtn = els.searchResults.querySelector('#searchAddAllBtn');
      if (addAllBtn) {
        addAllBtn.addEventListener('click', function(e) {
          CM.addToPlaylistMenu(tracks, e.clientX, e.clientY);
        });
      }
      CM._ensureMainContentDelegation(); // 搜索结果事件由 mainContent 统一委托
    });
  };
})();
