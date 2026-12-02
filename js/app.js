/* ============================================
   千享社群萬用小幫手 — Main Application
   ============================================ */

(function () {
  'use strict';

  // ---- Config ----
  // 請將此 Client ID 替換為你在 Google Cloud Console 建立的 OAuth 2.0 Client ID
  const GOOGLE_CLIENT_ID = '320319664058-8tgd999jbe1fq3b63b9m0u8nm50mg13g.apps.googleusercontent.com';
  const ALLOWED_DOMAINS = ['cm-media.com.tw', 'csii.com.tw'];

  // Facebook App ID — 請替換為你在 Meta for Developers 建立的 App ID
  const FB_APP_ID = '2198522584074852';
  // Set to the deployed Worker origin to enable shared community features.
  const COMMUNITY_API_BASE = window.COMMUNITY_API_BASE || '';

  // ---- State ----
  const state = {
    platform: 'facebook',
    raffleType: 'social',
    participants: [],
    socialParticipants: [],
    manualParticipants: [],
    filtered: [],
    excluded: [],
    winners: [],
    prizes: [{ name: '獎品 1', count: 1 }],
    user: null,
    googleCredential: '',
    fbPages: [],
    communityFbPages: [],
    communityPages: [],
    communityRules: [],
    communityEvents: [],
    activeCommunityPageId: '',
    isAdmin: false,
    currentView: 'dashboard',
  };
  let googleIdentityInitialized = false;

  // ---- DOM Refs ----
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  // ---- Init ----
  document.addEventListener('DOMContentLoaded', init);

  function init() {
    initGoogleAuth();
    initFacebookSDK();
    bindLogout();
    bindPlatformTabs();
    bindCardToggles();
    bindPrizeControls();
    bindImport();
    bindFilters();
    bindDraw();
    bindHelp();
    bindTokenToggle();
    bindFileDrop();
    bindFbLogin();
    bindPostUrlClear();
    bindPagePickerDismiss();
    bindCommunity();
  }

  // ---- Google Auth ----
  function initGoogleAuth() {
    // Check if already logged in this session
    try {
      const saved = sessionStorage.getItem('lottery_user');
      if (saved) {
        const user = JSON.parse(saved);
        if (user && user.email && isDomainAllowed(user.email)) {
          onLoginSuccess(user);
        }
      }
    } catch (e) {}

    // Wait for Google Identity Services to load
    if (typeof google === 'undefined' || !google.accounts) {
      window.addEventListener('load', () => {
        setTimeout(renderGoogleButton, 500);
      });
    } else {
      renderGoogleButton();
    }
  }

  function renderGoogleButton() {
    if (window.location.protocol === 'file:') {
      showLoginError('請從正式網站 https://summercsii.github.io/lottery-helper/ 開啟，直接開啟電腦中的 HTML 檔案無法使用 Google 登入。');
      return;
    }

    if (typeof google === 'undefined' || !google.accounts) {
      setTimeout(renderGoogleButton, 500);
      return;
    }

    if (!googleIdentityInitialized) {
      google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleCredential,
        auto_select: false,
      });
      googleIdentityInitialized = true;
    }

    const buttonContainer = $('#googleSignInBtn');
    if (!buttonContainer) return;
    buttonContainer.replaceChildren();
    google.accounts.id.renderButton(
      buttonContainer,
      {
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'rectangular',
        width: 300,
        locale: 'zh_TW',
      }
    );
  }

  function handleGoogleCredential(response) {
    const payload = parseJwt(response.credential);
    if (!payload) {
      showLoginError('登入失敗，請重試。');
      return;
    }

    const email = payload.email || '';
    if (!isDomainAllowed(email)) {
      const domain = email.split('@')[1] || '未知';
      showLoginError(`此帳號 (${email}) 不屬於公司網域。僅限 @cm-media.com.tw 及 @csii.com.tw 帳號使用。`);
      return;
    }

    const user = {
      name: payload.name || email.split('@')[0],
      email: email,
      picture: payload.picture || '',
    };
    state.googleCredential = response.credential;

    try {
      sessionStorage.setItem('lottery_user', JSON.stringify(user));
      sessionStorage.setItem('lottery_google_credential', response.credential);
    } catch (e) {}

    onLoginSuccess(user);
    logActivity('login', { platform: 'google' }, 'system');
  }

  function isDomainAllowed(email) {
    const domain = (email || '').split('@')[1];
    return domain && ALLOWED_DOMAINS.includes(domain.toLowerCase());
  }

  function onLoginSuccess(user) {
    state.user = user;
    try { state.googleCredential = state.googleCredential || sessionStorage.getItem('lottery_google_credential') || ''; } catch (e) {}

    // Hide login overlay
    $('#loginOverlay').classList.add('hidden');

    // Show user info in header
    const userInfo = $('#userInfo');
    userInfo.hidden = false;
    $('#userName').textContent = user.name;
    if (user.picture) {
      $('#userAvatar').src = user.picture;
      $('#userAvatar').style.display = '';
    } else {
      $('#userAvatar').style.display = 'none';
    }
    const dashboardUser = $('#dashboardUser');
    if (dashboardUser) dashboardUser.textContent = user.name;
    showView('dashboard');
    refreshSessionProfile();
  }

  function showLoginError(msg) {
    const el = $('#loginError');
    el.textContent = msg;
    el.hidden = false;
  }

  function bindLogout() {
    $('#btnLogout').addEventListener('click', async () => {
      try {
        await communityApi('/api/audit', { method: 'POST', body: JSON.stringify({ module: 'system', action: 'logout' }) });
      } catch (_) {}
      try { sessionStorage.removeItem('lottery_user'); } catch (e) {}
      try { sessionStorage.removeItem('lottery_google_credential'); } catch (e) {}
      state.googleCredential = '';
      state.user = null;
      $('#userInfo').hidden = true;
      $('#loginError').hidden = true;
      $('#loginOverlay').classList.remove('hidden');

      if (typeof google !== 'undefined' && google.accounts) {
        google.accounts.id.disableAutoSelect();
      }
      // Always render (and wait for GIS if needed). A restored session may
      // have skipped rendering the button before the user logs out.
      renderGoogleButton();
    });
  }

  function parseJwt(token) {
    try {
      const base64Url = token.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(
        atob(base64).split('').map(function (c) {
          return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
        }).join('')
      );
      return JSON.parse(jsonPayload);
    } catch (e) {
      return null;
    }
  }

  // ---- Facebook SDK ----
  function initFacebookSDK() {
    window.fbAsyncInit = function () {
      FB.init({
        appId: FB_APP_ID,
        cookie: true,
        xfbml: false,
        version: 'v21.0',
      });
    };
    handleFbRedirect();
  }

  function handleFbRedirect() {
    const hash = window.location.hash;
    console.log('[FB] handleFbRedirect, hash:', hash ? hash.substring(0, 50) + '...' : '(none)');
    if (hash && hash.includes('access_token=')) {
      const params = new URLSearchParams(hash.substring(1));
      const accessToken = params.get('access_token');
      console.log('[FB] Got access_token from hash, length:', accessToken ? accessToken.length : 0);
      if (accessToken) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
        sessionStorage.setItem('fb_access_token', accessToken);
        const purpose = sessionStorage.getItem('fb_auth_purpose') || 'raffle';
        sessionStorage.setItem('fb_access_token_' + purpose, accessToken);
        waitForLogin(function () { onFbTokenObtained(accessToken, purpose); });
      }
    } else {
      const purpose = sessionStorage.getItem('fb_auth_purpose') || 'raffle';
      const saved = sessionStorage.getItem('fb_access_token_' + purpose) || sessionStorage.getItem('fb_access_token');
      console.log('[FB] No hash token, saved token:', saved ? 'exists (length ' + saved.length + ')' : 'none');
      if (saved) {
        waitForLogin(function () { onFbTokenObtained(saved, purpose); });
      }
    }
  }

  function waitForLogin(callback) {
    const overlay = $('#loginOverlay');
    const isHidden = !overlay || overlay.classList.contains('hidden');
    console.log('[FB] waitForLogin, overlay hidden:', isHidden);
    if (isHidden) { callback(); return; }
    const observer = new MutationObserver(function () {
      if (overlay.classList.contains('hidden')) {
        console.log('[FB] Login overlay now hidden, firing FB callback');
        observer.disconnect();
        callback();
      }
    });
    observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
  }

  function getFbAuthUrl(purpose, reauth) {
    const scopes = purpose === 'community'
      ? 'pages_show_list,pages_manage_metadata'
      : 'pages_show_list,pages_read_engagement,pages_read_user_content,instagram_basic,instagram_manage_comments';
    const redirectUri = encodeURIComponent(window.location.origin + window.location.pathname);
    sessionStorage.setItem('fb_auth_purpose', purpose);
    return 'https://www.facebook.com/v21.0/dialog/oauth?' +
      'client_id=' + FB_APP_ID +
      '&redirect_uri=' + redirectUri +
      '&scope=' + encodeURIComponent(scopes) +
      '&response_type=token' +
      (reauth ? '&auth_type=rerequest' : '');
  }

  function bindFbLogin() {
    const btn = $('#btnFbLogin');
    if (!btn) return;
    btn.addEventListener('click', () => {
      window.location.href = getFbAuthUrl('raffle', false);
    });

    const reauthBtn = $('#btnReauth');
    if (reauthBtn) reauthBtn.addEventListener('click', () => {
      sessionStorage.removeItem('fb_access_token_raffle');
      sessionStorage.removeItem('fb_access_token');
      $('#accessToken').value = '';
      state.fbPages = [];
      window.location.href = getFbAuthUrl('raffle', true);
    });

    const communityAuthBtn = $('#btnCommunityAuth');
    if (communityAuthBtn) communityAuthBtn.addEventListener('click', () => {
      window.location.href = getFbAuthUrl('community', true);
    });

    const communityReauthBtn = $('#btnCommunityReauth');
    if (communityReauthBtn) communityReauthBtn.addEventListener('click', () => {
      // Clear only the community token; raffle authorization stays intact.
      sessionStorage.removeItem('fb_access_token_community');
      state.communityFbPages = [];
      const select = $('#communityPageSelect');
      if (select) select.innerHTML = '<option value="">請重新授權並選擇粉絲專頁</option>';
      const connectArea = $('#communityPageConnect');
      if (connectArea) connectArea.hidden = true;
      $('#connectedPageStatus').textContent = '';
      window.location.href = getFbAuthUrl('community', true);
    });
  }

  function bindPostUrlClear() {
    const input = $('#postUrl');
    if (!input) return;
    input.addEventListener('input', function () {
      state._selectedPostId = null;
      const sel = document.querySelector('#fbPostPicker .post-item.selected');
      if (sel) sel.classList.remove('selected');
    });
  }

  async function getBusinessPages(accessToken) {
    try {
      const debugResp = await fetch(
        'https://graph.facebook.com/v21.0/debug_token?input_token=' + accessToken + '&access_token=' + accessToken
      );
      const debugData = await debugResp.json();
      const granular = debugData && debugData.data && debugData.data.granular_scopes;
      if (!granular) return [];

      const pageIds = new Set();
      granular.forEach(function (s) {
        if (s.target_ids) s.target_ids.forEach(function (id) { pageIds.add(id); });
      });

      if (pageIds.size === 0) return [];
      console.log('[FB] Found page IDs from granular_scopes:', Array.from(pageIds));

      const pages = [];
      for (const pid of pageIds) {
        try {
          const pResp = await fetch(
            'https://graph.facebook.com/v21.0/' + pid + '?fields=name,id,access_token&access_token=' + accessToken
          );
          const pData = await pResp.json();
          if (pData.name && pData.id) {
            pages.push({ name: pData.name, id: pData.id, access_token: pData.access_token || accessToken });
          }
        } catch (e) {}
      }
      console.log('[FB] Resolved pages:', pages.map(function (p) { return p.name; }));
      return pages;
    } catch (e) {
      console.error('[FB] getBusinessPages error:', e);
      return [];
    }
  }

  async function onFbTokenObtained(accessToken, purpose) {
    purpose = purpose || 'raffle';
    const statusEl = $('#fbStatus');
    console.log('[FB] onFbTokenObtained called, token length:', accessToken ? accessToken.length : 0);

    try {
      const meResp = await fetch('https://graph.facebook.com/v21.0/me?fields=name&access_token=' + accessToken);
      const me = await meResp.json();
      console.log('[FB] /me response:', JSON.stringify(me));
      if (me && !me.error && statusEl) {
        statusEl.textContent = '✓ 已登入：' + (me.name || 'Facebook');
        statusEl.classList.add('fb-connected');
        if (purpose === 'raffle') {
          const reauthBtn = $('#btnReauth');
          if (reauthBtn) reauthBtn.classList.remove('hidden');
        }
      } else if (me && me.error) {
        console.error('[FB] /me error:', me.error.message);
        if (statusEl) {
          statusEl.textContent = '⚠ Token 已過期，請重新登入';
          statusEl.classList.add('fb-connected');
        }
        sessionStorage.removeItem('fb_access_token');
        showToast('Facebook Token 已過期，請重新點擊「用 Facebook 登入取得」。', 'warning');
        return;
      }
    } catch (e) {
      console.error('[FB] /me fetch error:', e);
      if (statusEl) {
        statusEl.textContent = '✓ 已取得 Token';
        statusEl.classList.add('fb-connected');
      }
    }

    try {
      const acctResp = await fetch('https://graph.facebook.com/v21.0/me/accounts?fields=name,access_token,id,picture{url}&access_token=' + accessToken);
      const acctData = await acctResp.json();
      console.log('[FB] /me/accounts response:', JSON.stringify(acctData).substring(0, 500));
      if (acctData.data && acctData.data.length > 0) {
        acceptFacebookPages(acctData.data, purpose);
      } else {
        console.log('[FB] /me/accounts empty, trying debug_token for granular_scopes...');
        const pages = await getBusinessPages(accessToken);
        if (pages.length > 0) {
          acceptFacebookPages(pages, purpose);
        } else if (acctData.error) {
          if (purpose === 'raffle') $('#accessToken').value = accessToken;
          showToast('取得粉專列表失敗：' + acctData.error.message, 'error');
        } else {
          if (purpose === 'raffle') $('#accessToken').value = accessToken;
          showToast('已取得 User Token（無管理粉專權限，部分功能可能受限）。', 'info');
        }
      }
    } catch (e) {
      console.error('[FB] /me/accounts fetch error:', e);
      if (purpose === 'raffle') $('#accessToken').value = accessToken;
      showToast('已取得 Access Token，但無法取得粉專列表。', 'info');
    }
  }

  function acceptFacebookPages(pages, purpose) {
    if (purpose === 'community') {
      state.communityFbPages = pages;
      renderCommunityPageOptions(pages);
      $('#btnCommunityReauth').classList.remove('hidden');
      showView('community');
      showToast('社群管理授權完成，請選擇要連結的粉專。', 'success');
      return;
    }
    state.fbPages = pages;
    showPagePicker(pages);
    showView('raffle');
  }

  function renderCommunityPageOptions(pages) {
    const select = $('#communityPageSelect');
    const wrap = $('#communityPageConnect');
    if (!select || !wrap) return;
    select.innerHTML = '<option value="">選擇粉絲專頁</option>' + pages.map((page, index) =>
      '<option value="' + index + '">' + escapeHtml(page.name) + '</option>'
    ).join('');
    wrap.hidden = pages.length === 0;
  }

  function getPagePicUrl(page) {
    if (page.picture && page.picture.data && page.picture.data.url) return page.picture.data.url;
    return 'https://graph.facebook.com/' + page.id + '/picture?type=small';
  }

  function showPagePicker(pages) {
    const existing = $('#fbPagePicker');
    if (existing) existing.remove();

    const wrapper = document.createElement('div');
    wrapper.id = 'fbPagePicker';
    wrapper.className = 'fb-page-picker';

    const pagesHtml = pages.map(function (p, i) {
      return '<button type="button" class="page-menu-item' + (i === 0 ? ' selected' : '') + '" role="option" aria-selected="' + (i === 0 ? 'true' : 'false') + '" data-index="' + i + '">' +
        '<img class="page-option-pic" src="' + escapeHtml(getPagePicUrl(p)) + '" alt="" referrerpolicy="no-referrer">' +
        '<span class="page-option-name">' + escapeHtml(p.name) + '</span>' +
        '<span class="page-option-check" aria-hidden="true">✓</span>' +
        '</button>';
    }).join('');
    const firstPic = escapeHtml(getPagePicUrl(pages[0]));

    wrapper.innerHTML = '<label>選擇粉絲專頁</label>' +
      '<div class="page-picker-row">' +
      '<div class="page-select-container">' +
      '<button type="button" class="page-select-wrap" id="fbPageSelect" data-index="0" aria-label="選擇粉絲專頁" aria-haspopup="listbox" aria-expanded="false" aria-controls="fbPageMenu">' +
      '<img class="page-select-pic" id="fbSelectedPagePic" src="' + firstPic + '" alt="" referrerpolicy="no-referrer">' +
      '<span class="page-select-name" id="fbSelectedPageName">' + escapeHtml(pages[0].name) + '</span>' +
      '<svg class="page-select-chevron" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m7 10 5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      '</button>' +
      '<div class="page-menu" id="fbPageMenu" role="listbox" aria-label="粉絲專頁" hidden>' + pagesHtml + '</div>' +
      '</div>' +
      '<button class="btn btn-sm btn-outline" id="btnPickPost" title="選擇此粉專的貼文">' +
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/></svg>' +
      ' 選擇貼文</button>' +
      '</div>';

    const tokenGroup = $('#accessToken').closest('.form-group');
    tokenGroup.appendChild(wrapper);

    $('#accessToken').value = pages[0].access_token;
    showToast('已取得粉專 Page Token，可直接抓取留言！', 'success');

    fetchIgAccountId(pages[0].id, pages[0].access_token);

    $('#fbPageSelect').addEventListener('click', function () {
      setPageMenuOpen(this.getAttribute('aria-expanded') !== 'true');
    });

    wrapper.querySelectorAll('.page-menu-item').forEach(function (option) {
      option.addEventListener('click', function () {
        const index = parseInt(option.dataset.index, 10);
        const page = pages[index];
        if (!page) return;
        const selectButton = $('#fbPageSelect');
        selectButton.dataset.index = String(index);
        $('#fbSelectedPagePic').src = getPagePicUrl(page);
        $('#fbSelectedPageName').textContent = page.name;
        wrapper.querySelectorAll('.page-menu-item').forEach(function (item) {
          const selected = item === option;
          item.classList.toggle('selected', selected);
          item.setAttribute('aria-selected', selected ? 'true' : 'false');
        });
        setPageMenuOpen(false);
        selectButton.focus();
        $('#accessToken').value = page.access_token;
        const existingPostPicker = $('#fbPostPicker');
        if (existingPostPicker) existingPostPicker.remove();
        state._selectedPostId = null;
        state._selectedPostIsIg = false;
        fetchIgAccountId(page.id, page.access_token);
        showToast('已切換至「' + page.name + '」的 Token。', 'info');
      });
    });

    $('#btnPickPost').addEventListener('click', function () {
      if (state.platform === 'instagram') {
        loadIgPosts();
      } else {
        loadPagePosts();
      }
    });
  }

  function setPageMenuOpen(open) {
    const trigger = $('#fbPageSelect');
    const menu = $('#fbPageMenu');
    if (!trigger || !menu) return;
    trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    menu.hidden = !open;
  }

  function bindPagePickerDismiss() {
    document.addEventListener('click', function (event) {
      const picker = $('#fbPagePicker');
      if (picker && !picker.contains(event.target)) setPageMenuOpen(false);
    });
    document.addEventListener('keydown', function (event) {
      const menu = $('#fbPageMenu');
      if (event.key === 'Escape' && menu && !menu.hidden) {
        setPageMenuOpen(false);
        $('#fbPageSelect').focus();
      }
    });
  }

  async function fetchIgAccountId(pageId, token) {
    try {
      const resp = await fetch('https://graph.facebook.com/v21.0/' + pageId + '?fields=instagram_business_account&access_token=' + token);
      const data = await resp.json();
      if (data.instagram_business_account) {
        state.igAccountId = data.instagram_business_account.id;
        console.log('[IG] Connected IG account:', state.igAccountId);
        try {
          const profileResp = await fetch('https://graph.facebook.com/v21.0/' + state.igAccountId + '?fields=username,profile_picture_url&access_token=' + token);
          const profileData = await profileResp.json();
          state.igAccountUsername = profileData.username || null;
          state.igAccountPicture = profileData.profile_picture_url || '';
          console.log('[IG] Account username:', state.igAccountUsername);
        } catch (_e) {
          state.igAccountUsername = null;
          state.igAccountPicture = '';
        }
      } else {
        state.igAccountId = null;
        state.igAccountUsername = null;
        state.igAccountPicture = '';
        console.log('[IG] No IG business account connected to this page');
      }
    } catch (e) {
      state.igAccountId = null;
      state.igAccountUsername = null;
      state.igAccountPicture = '';
      console.error('[IG] Failed to get IG account:', e);
    }
  }

  function getSelectedPage() {
    const el = $('#fbPageSelect');
    if (!el || el.dataset.index == null) return null;
    const idx = parseInt(el.dataset.index, 10);
    return state.fbPages[idx] || null;
  }

  async function loadPagePosts(nextUrl) {
    const page = getSelectedPage();
    if (!page) return;
    const token = page.access_token;
    const pageId = page.id;
    const pageName = page.name;
    const btn = $('#btnPickPost');
    const loadMoreBtn = $('#btnLoadMorePosts');
    const isLoadMore = !!nextUrl;

    if (isLoadMore && loadMoreBtn) {
      loadMoreBtn.disabled = true;
      loadMoreBtn.innerHTML = '<span class="spinner"></span> 載入中...';
    } else {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> 載入中...';
    }

    try {
      const apiUrl = nextUrl || ('https://graph.facebook.com/v21.0/' + pageId +
        '/feed?fields=id,message,created_time,full_picture,permalink_url&limit=25&access_token=' + token);
      const resp = await fetch(apiUrl);
      const data = await resp.json();

      if (data.error) throw new Error(data.error.message || '載入貼文失敗');
      if (!data.data || data.data.length === 0) {
        showToast('沒有更多貼文了。', 'info');
        if (loadMoreBtn) loadMoreBtn.remove();
        return;
      }

      const nextPageUrl = data.paging && data.paging.next ? data.paging.next : null;

      if (isLoadMore) {
        appendPostPicker(data.data, nextPageUrl);
      } else {
        showPostPicker(data.data, pageName, nextPageUrl);
      }
    } catch (err) {
      showToast('載入貼文失敗：' + err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/></svg>' +
        ' 選擇貼文';
    }
  }

  function formatPostDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function truncateText(text, max) {
    if (!text) return '（無文字內容）';
    return text.length > max ? text.substring(0, max) + '…' : text;
  }

  function buildPostItemHtml(p) {
    return '<div class="post-item" data-post-id="' + p.id + '"' +
      (p.permalink_url ? ' data-permalink="' + escapeHtml(p.permalink_url) + '"' : '') + '>' +
      (p.full_picture ? '<img class="post-thumb" src="' + escapeHtml(p.full_picture) + '" alt="">' : '') +
      '<div class="post-info">' +
      '<div class="post-text">' + escapeHtml(truncateText(p.message, 80)) + '</div>' +
      '<div class="post-date">' + formatPostDate(p.created_time) + '</div>' +
      '</div></div>';
  }

  function bindPostItemClick(item) {
    item.addEventListener('click', function () {
      const wrapper = item.closest('.fb-post-picker');
      if (wrapper) wrapper.querySelectorAll('.post-item').forEach(function (el) { el.classList.remove('selected'); });
      item.classList.add('selected');
      const postId = item.dataset.postId;
      $('#postUrl').value = item.dataset.permalink || postId;
      state._selectedPostId = postId;
      state._selectedPostIsIg = false;
      showToast('已選擇貼文，可直接點「抓留言」或「抓心情」。', 'success');
    });
  }

  function showPostPicker(posts, pageName, nextPageUrl) {
    const existing = $('#fbPostPicker');
    if (existing) existing.remove();

    const wrapper = document.createElement('div');
    wrapper.id = 'fbPostPicker';
    wrapper.className = 'fb-post-picker';

    wrapper.innerHTML = '<label>「' + escapeHtml(pageName) + '」的貼文</label>' +
      '<div class="post-list" id="postListContainer">' +
      posts.map(buildPostItemHtml).join('') +
      '</div>' +
      (nextPageUrl ? '<button class="btn btn-sm btn-outline" id="btnLoadMorePosts" style="margin-top:8px;width:100%">載入更多貼文</button>' : '');

    const picker = $('#fbPagePicker');
    if (picker) {
      picker.after(wrapper);
    } else {
      const tokenGroup = $('#accessToken').closest('.form-group');
      tokenGroup.appendChild(wrapper);
    }

    wrapper.querySelectorAll('.post-item').forEach(bindPostItemClick);

    if (nextPageUrl) {
      const loadMoreBtn = $('#btnLoadMorePosts');
      if (loadMoreBtn) {
        loadMoreBtn.addEventListener('click', function () {
          loadPagePosts(nextPageUrl);
        });
      }
    }
  }

  function appendPostPicker(posts, nextPageUrl) {
    const container = $('#postListContainer');
    if (!container) return;

    const fragment = document.createDocumentFragment();
    const temp = document.createElement('div');
    temp.innerHTML = posts.map(buildPostItemHtml).join('');
    while (temp.firstChild) {
      const item = temp.firstChild;
      fragment.appendChild(item);
    }
    container.appendChild(fragment);
    container.querySelectorAll('.post-item:not([data-bound])').forEach(function (item) {
      item.dataset.bound = '1';
      bindPostItemClick(item);
    });

    const oldBtn = $('#btnLoadMorePosts');
    if (oldBtn) oldBtn.remove();

    if (nextPageUrl) {
      const wrapper = $('#fbPostPicker');
      if (wrapper) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-sm btn-outline';
        btn.id = 'btnLoadMorePosts';
        btn.style.cssText = 'margin-top:8px;width:100%';
        btn.textContent = '載入更多貼文';
        btn.addEventListener('click', function () {
          loadPagePosts(nextPageUrl);
        });
        wrapper.appendChild(btn);
      }
    }
  }

  async function loadIgPosts(nextUrl) {
    const page = getSelectedPage();
    if (!page) return;
    const token = page.access_token;
    const pageName = page.name;
    const btn = $('#btnPickPost');
    const loadMoreBtn = $('#btnLoadMorePosts');
    const isLoadMore = !!nextUrl;

    if (!isLoadMore && !state.igAccountId) {
      showToast('此粉專尚未綁定 Instagram 商業帳號，請先至 Meta Business Suite 連結。', 'warning');
      return;
    }

    if (isLoadMore && loadMoreBtn) {
      loadMoreBtn.disabled = true;
      loadMoreBtn.innerHTML = '<span class="spinner"></span> 載入中...';
    } else {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> 載入中...';
    }

    try {
      const apiUrl = nextUrl || ('https://graph.facebook.com/v21.0/' + state.igAccountId +
        '/media?fields=id,shortcode,caption,timestamp,permalink,media_url,media_type,thumbnail_url&limit=25&access_token=' + token);
      const resp = await fetch(apiUrl);
      const data = await resp.json();

      if (data.error) throw new Error(data.error.message || '載入 IG 貼文失敗');
      if (!data.data || data.data.length === 0) {
        showToast('沒有更多貼文了。', 'info');
        if (loadMoreBtn) loadMoreBtn.remove();
        return;
      }

      const nextPageUrl = data.paging && data.paging.next ? data.paging.next : null;

      if (isLoadMore) {
        appendIgPostPicker(data.data, nextPageUrl);
      } else {
        showIgPostPicker(data.data, pageName, nextPageUrl);
      }
    } catch (err) {
      showToast('載入 IG 貼文失敗：' + err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/></svg>' +
        ' 選擇貼文';
    }
  }

  function buildIgPostItemHtml(p) {
    const thumb = p.media_type === 'VIDEO' ? (p.thumbnail_url || '') : (p.media_url || '');
    const typeLabel = p.media_type === 'VIDEO' ? ' 🎬' : (p.media_type === 'CAROUSEL_ALBUM' ? ' 📸' : '');
    return '<div class="post-item" data-post-id="' + p.id + '"' +
      (p.permalink ? ' data-permalink="' + escapeHtml(p.permalink) + '"' : '') +
      (p.shortcode ? ' data-shortcode="' + escapeHtml(p.shortcode) + '"' : '') + '>' +
      (thumb ? '<img class="post-thumb" src="' + escapeHtml(thumb) + '" alt="">' : '') +
      '<div class="post-info">' +
      '<div class="post-text">' + escapeHtml(truncateText(p.caption, 80)) + typeLabel + '</div>' +
      '<div class="post-date">' + formatPostDate(p.timestamp) + '</div>' +
      '</div></div>';
  }

  function bindIgPostItemClick(item) {
    item.addEventListener('click', function () {
      const wrapper = item.closest('.fb-post-picker');
      if (wrapper) wrapper.querySelectorAll('.post-item').forEach(function (el) { el.classList.remove('selected'); });
      item.classList.add('selected');
      const postId = item.dataset.postId;
      $('#postUrl').value = item.dataset.permalink || postId;
      state._selectedPostId = postId;
      state._selectedPostIsIg = true;
      showToast('已選擇 IG 貼文，可直接點「抓留言」。', 'success');
    });
  }

  function showIgPostPicker(posts, pageName, nextPageUrl) {
    const existing = $('#fbPostPicker');
    if (existing) existing.remove();

    const wrapper = document.createElement('div');
    wrapper.id = 'fbPostPicker';
    wrapper.className = 'fb-post-picker';

    wrapper.innerHTML = '<label>「' + escapeHtml(pageName) + '」的 IG 貼文</label>' +
      '<div class="post-list" id="postListContainer">' +
      posts.map(buildIgPostItemHtml).join('') +
      '</div>' +
      (nextPageUrl ? '<button class="btn btn-sm btn-outline" id="btnLoadMorePosts" style="margin-top:8px;width:100%">載入更多貼文</button>' : '');

    const picker = $('#fbPagePicker');
    if (picker) {
      picker.after(wrapper);
    } else {
      const tokenGroup = $('#accessToken').closest('.form-group');
      tokenGroup.appendChild(wrapper);
    }

    wrapper.querySelectorAll('.post-item').forEach(bindIgPostItemClick);

    if (nextPageUrl) {
      const loadMoreBtn = $('#btnLoadMorePosts');
      if (loadMoreBtn) {
        loadMoreBtn.addEventListener('click', function () {
          loadIgPosts(nextPageUrl);
        });
      }
    }
  }

  function appendIgPostPicker(posts, nextPageUrl) {
    const container = $('#postListContainer');
    if (!container) return;

    const temp = document.createElement('div');
    temp.innerHTML = posts.map(buildIgPostItemHtml).join('');
    while (temp.firstChild) {
      const item = temp.firstChild;
      container.appendChild(item);
      bindIgPostItemClick(item);
    }

    const oldBtn = $('#btnLoadMorePosts');
    if (oldBtn) oldBtn.remove();

    if (nextPageUrl) {
      const wrapper = $('#fbPostPicker');
      if (wrapper) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-sm btn-outline';
        btn.id = 'btnLoadMorePosts';
        btn.style.cssText = 'margin-top:8px;width:100%';
        btn.textContent = '載入更多貼文';
        btn.addEventListener('click', function () {
          loadIgPosts(nextPageUrl);
        });
        wrapper.appendChild(btn);
      }
    }
  }

  // ---- Platform Tabs ----
  function bindPlatformTabs() {
    $$('.platform-switch-btn[data-platform]').forEach((tab) => {
      tab.addEventListener('click', () => {
        switchRaffleType('social');
        showView('raffle');
        $$('.platform-switch-btn[data-platform]').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        state.platform = tab.dataset.platform;
        updatePlatformUI();
      });
    });
    const closeNavigation = () => {
      $('#raffleNavMenu').hidden = true;
      $('#navRaffle').setAttribute('aria-expanded', 'false');
      $('#mainNav').classList.remove('is-open');
      $('#mobileNavToggle').setAttribute('aria-expanded', 'false');
    };
    $('#navDashboard').addEventListener('click', () => { showView('dashboard'); closeNavigation(); });
    const raffleToggle = $('#navRaffle');
    const raffleMenu = $('#raffleNavMenu');
    raffleToggle.addEventListener('click', () => {
      const isOpen = raffleToggle.getAttribute('aria-expanded') === 'true';
      raffleToggle.setAttribute('aria-expanded', String(!isOpen));
      raffleMenu.hidden = isOpen;
    });
    $('#mobileNavToggle').addEventListener('click', () => {
      const isOpen = $('#mainNav').classList.toggle('is-open');
      $('#mobileNavToggle').setAttribute('aria-expanded', String(isOpen));
    });
    document.addEventListener('click', (event) => {
      if (!$('#raffleNavGroup').contains(event.target)) {
        raffleToggle.setAttribute('aria-expanded', 'false');
        raffleMenu.hidden = true;
      }
      if (!$('#mainNav').contains(event.target) && !$('#mobileNavToggle').contains(event.target)) {
        $('#mainNav').classList.remove('is-open');
        $('#mobileNavToggle').setAttribute('aria-expanded', 'false');
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        raffleToggle.setAttribute('aria-expanded', 'false');
        raffleMenu.hidden = true;
        $('#mainNav').classList.remove('is-open');
        $('#mobileNavToggle').setAttribute('aria-expanded', 'false');
      }
    });
    $('#navCommunity').addEventListener('click', () => { showView('community'); closeNavigation(); refreshCommunity(); });
    $('#navAudit').addEventListener('click', () => { showView('audit'); closeNavigation(); loadAuditLog().catch(err => showToast(err.message, 'error')); });
    $$('[data-open-view]').forEach((button) => button.addEventListener('click', (event) => {
      event.preventDefault();
      const view = button.dataset.openView;
      showView(view);
      closeNavigation();
      if (view === 'community') refreshCommunity();
      if (view === 'audit') loadAuditLog().catch(err => showToast(err.message, 'error'));
    }));
    $('#btnRefreshAudit').addEventListener('click', () => loadAuditLog().catch(err => showToast(err.message, 'error')));
  }

  function showView(view) {
    const isRaffleView = view === 'raffle' || view === 'generalRaffle';
    $('#dashboardView').hidden = view !== 'dashboard';
    $('#raffleView').hidden = !isRaffleView;
    $('#communityView').hidden = view !== 'community';
    $('#auditView').hidden = view !== 'audit';
    if (view === 'raffle') switchRaffleType('social');
    if (view === 'generalRaffle') switchRaffleType('manual');
    state.currentView = view;
    $$('[data-view].nav-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.view === view));
    const raffleActive = view === 'raffle' || view === 'generalRaffle';
    $('#navRaffle').classList.toggle('active', raffleActive);
    $('#socialPlatformSwitch').hidden = view !== 'raffle';
    $('#navAudit').hidden = false;
    if (view === 'raffle') {
      const active = document.querySelector('.platform-switch-btn[data-platform="' + state.platform + '"]');
      if (active) active.classList.add('active');
    }
    $$('#raffleNavMenu [data-open-view]').forEach((item) => item.classList.toggle('active', item.dataset.openView === view));
    if (view === 'audit') loadAuditLog().catch(err => showToast(err.message, 'error'));
  }

  function switchRaffleType(type) {
    const nextType = type === 'manual' ? 'manual' : 'social';
    if (state.raffleType === nextType) {
      $('#raffleView').dataset.raffleType = nextType;
      return;
    }
    if (state.raffleType === 'manual') state.manualParticipants = state.participants;
    else state.socialParticipants = state.participants;
    state.raffleType = nextType;
    state.participants = nextType === 'manual' ? state.manualParticipants : state.socialParticipants;
    $('#raffleView').dataset.raffleType = nextType;
    $('#modeUrl').classList.toggle('active', nextType === 'social');
    $('#modeManual').classList.toggle('active', nextType === 'manual');
    updatePlatformUI();
    applyFilters();
    renderParticipants();
  }

  async function refreshSessionProfile() {
    if (!COMMUNITY_API_BASE || !state.googleCredential) return;
    try {
      const profile = await communityApi('/api/me', { method: 'GET' });
      state.isAdmin = !!profile.isAdmin;
      $('#auditHeading').textContent = state.isAdmin ? '全員操作紀錄' : '我的操作紀錄';
      $('#auditDescription').textContent = state.isAdmin
        ? '管理員可檢視公司同仁的模組操作歷程。'
        : '此處僅顯示你自己的操作歷程。';
      const dashboardUser = $('#dashboardUser');
      if (dashboardUser) dashboardUser.textContent = state.user.name + (state.isAdmin ? ' · 管理員' : '');
    } catch (err) {
      console.warn('[Audit] 無法取得使用者角色：', err.message);
    }
  }

  // ---- Community workspace ----
  function communityApi(path, options = {}) {
    if (!COMMUNITY_API_BASE) return Promise.reject(new Error('社群管理後端尚未設定'));
    if (!state.googleCredential) return Promise.reject(new Error('登入憑證已失效，請登出後重新登入'));
    const headers = Object.assign({
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + state.googleCredential,
    }, options.headers || {});
    return fetch(COMMUNITY_API_BASE.replace(/\/$/, '') + path, Object.assign({}, options, { headers }))
      .then(async (resp) => {
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || '後端請求失敗 (' + resp.status + ')');
        return data;
      });
  }

  function bindCommunity() {
    const status = $('#communityStatus');
    const statusText = status.querySelector('span');
    if (COMMUNITY_API_BASE) {
      status.classList.add('is-configured');
      status.querySelector('strong').textContent = '正在連線社群管理後端';
      statusText.textContent = '每個粉專的機器人狀態、回覆規則與執行紀錄會分開管理。';
      communityApi('/api/health', { method: 'GET' }).then(() => {
        status.querySelector('strong').textContent = '社群管理後端已連線';
        status.classList.add('is-online');
      }).catch((err) => {
        status.querySelector('strong').textContent = '後端尚未連線';
        statusText.textContent = err.message;
      });
    }
    $('#communityBotGrid').addEventListener('click', (event) => {
      const button = event.target.closest('[data-community-bot]');
      if (button) selectCommunityBot(button.dataset.communityBot);
    });
    $('#ruleList').addEventListener('click', async (event) => {
      const button = event.target.closest('[data-rule-action]');
      if (!button) return;
      const action = button.dataset.ruleAction;
      try {
        await communityApi('/api/rules/' + encodeURIComponent(button.dataset.id), {
          method: action === 'delete' ? 'DELETE' : 'PATCH',
          body: action === 'delete' ? undefined : JSON.stringify({ enabled: action === 'enable' }),
        });
        await loadCommunityRules();
      } catch (err) { showToast(err.message, 'error'); }
    });
    $('#btnConnectPage').addEventListener('click', async () => {
      if ($('#communityPageSelect').value === '') {
        showToast('請先選擇粉絲專頁。', 'warning');
        return;
      }
      const selectedIndex = Number($('#communityPageSelect').value);
      const selectedPage = state.communityFbPages[selectedIndex];
      const pageToken = selectedPage && selectedPage.access_token;
      if (!selectedPage || !pageToken) {
        showToast('請先完成社群管理授權並選擇粉專。', 'warning');
        return;
      }
      try {
        const result = await communityApi('/api/pages/connect', { method: 'POST', body: JSON.stringify({
          pageId: selectedPage.id, pageName: selectedPage.name, pageToken,
        }) });
        const subscriptions = [result.subscribed ? 'FB 已訂閱' : 'FB 訂閱未成功'];
        if (result.igLinked) subscriptions.push(result.igSubscribed ? 'IG 已訂閱' : 'IG 訂閱未成功');
        const details = [result.subscribeMessage, result.igSubscribeMessage].filter(Boolean).join('；');
        $('#connectedPageStatus').textContent = '✓ 已加密連結：' + selectedPage.name + ' · ' + subscriptions.join(' · ') + (details ? ' · ' + details : '');
        await loadCommunityPages();
        showToast('粉專已安全連結至社群管理。', 'success');
      } catch (err) { showToast(err.message, 'error'); }
    });
    $('#ruleForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = $('#btnSaveRule'); button.disabled = true;
      try {
        await communityApi('/api/rules', { method: 'POST', body: JSON.stringify({
          platform: $('#rulePlatform').value, action: $('#ruleAction').value,
          pageId: $('#rulePage').value, postId: $('#rulePostId').value.trim(), postUrl: $('#rulePostUrl').value.trim(),
          keywords: $('#ruleKeywords').value.split(/[,，\n]/).map(s => s.trim()).filter(Boolean),
          reply: $('#ruleReply').value.trim(), enabled: $('#ruleEnabled').checked,
        }) });
        $('#ruleForm').reset();
        if (state.activeCommunityPageId) $('#rulePage').value = state.activeCommunityPageId;
        await loadCommunityRules(); showToast('回覆規則已新增。', 'success');
      } catch (err) { showToast(err.message, 'error'); }
      finally { button.disabled = false; }
    });
    $('#ruleAction').addEventListener('change', () => {
      $('#ruleReply').placeholder = $('#ruleAction').value === 'private_reply'
        ? '私訊內容，可放置桌布下載連結或活動說明'
        : '公開回覆內容，可放置桌布下載連結或活動說明';
    });
  }

  function refreshCommunity() {
    if (!COMMUNITY_API_BASE) return;
    loadCommunityRules().catch(err => showToast(err.message, 'error'));
    loadCommunityPages().catch(err => showToast(err.message, 'error'));
    loadCommunityEvents().catch(err => showToast(err.message, 'error'));
  }

  async function loadCommunityPages() {
    const { pages = [] } = await communityApi('/api/pages', { method: 'GET' });
    state.communityPages = pages;
    if (state.activeCommunityPageId && !pages.some(p => p.pageId === state.activeCommunityPageId)) state.activeCommunityPageId = '';
    const reauthButton = $('#btnCommunityReauth');
    if (reauthButton && pages.length > 0) reauthButton.classList.remove('hidden');
    $('#rulePage').innerHTML = '<option value="">選擇已連結粉專</option>' + pages.map(p =>
      '<option value="' + escapeHtml(p.pageId) + '">' + escapeHtml(p.pageName) + '</option>'
    ).join('');
    $('#rulePage').disabled = true;
    if (state.activeCommunityPageId) $('#rulePage').value = state.activeCommunityPageId;
    renderCommunityBots();
  }

  async function loadCommunityEvents() {
    const { events = [] } = await communityApi('/api/events', { method: 'GET' });
    state.communityEvents = events;
    renderCommunityEvents();
  }

  async function loadAuditLog() {
    if (!COMMUNITY_API_BASE) return;
    const { logs = [], isAdmin = false } = await communityApi('/api/audit', { method: 'GET' });
    state.isAdmin = isAdmin;
    const label = (entry) => ({
      comments_fetched: '抓取留言', reactions_fetched: '抓取心情', draw_completed: '完成抽獎',
      csv_exported: '匯出 CSV', image_exported: '匯出抽獎圖片', manual_list_imported: '匯入參與名單',
      page_connected: '連結粉專', rule_created: '建立自動回覆規則', rule_enabled: '啟用自動回覆規則',
      rule_disabled: '停用自動回覆規則', rule_deleted: '刪除自動回覆規則', auto_reply_sent: '自動回覆已送出',
      auto_reply_failed: '自動回覆失敗',
    })[entry.action] || entry.action;
    const render = (items) => items.length ? items.map(entry => {
      let details = entry.details || {};
      const detailText = [details.platform, details.participantCount ? details.participantCount + ' 位參與者' : '', details.winnerCount ? details.winnerCount + ' 位得獎者' : '', details.pageName || ''].filter(Boolean).join(' · ');
      return '<article class="community-entry audit-entry"><div class="community-entry-head"><strong>' + escapeHtml(entry.name || entry.email || '系統') + '</strong><span>' + escapeHtml(label(entry)) + '</span></div>' +
        '<small>' + escapeHtml(entry.createdAt) + ' · ' + escapeHtml(entry.module) + (detailText ? ' · ' + escapeHtml(detailText) : '') + '</small></article>';
    }).join('') : '<p class="empty-state">目前還沒有操作紀錄。</p>';
    const auditList = $('#auditList');
    if (auditList) auditList.innerHTML = render(logs);
    $('#auditHeading').textContent = isAdmin ? '全員操作紀錄' : '我的操作紀錄';
    $('#auditDescription').textContent = isAdmin ? '管理員可檢視公司同仁的模組操作歷程。' : '此處僅顯示你自己的操作歷程。';
  }

  function logActivity(action, details = {}, module = 'raffle') {
    if (!COMMUNITY_API_BASE || !state.googleCredential) return;
    communityApi('/api/audit', { method: 'POST', body: JSON.stringify({ module, action, details }) })
      .then(() => {
        if (state.currentView === 'audit') loadAuditLog().catch(() => {});
      })
      .catch((err) => console.warn('[Audit] 操作紀錄寫入失敗：', err.message));
  }

  async function loadCommunityRules() {
    const { rules = [] } = await communityApi('/api/rules', { method: 'GET' });
    state.communityRules = rules;
    renderCommunityBots();
    renderCommunityRules();
  }

  function renderCommunityBots() {
    const grid = $('#communityBotGrid');
    if (!grid) return;
    if (!state.communityPages.length) {
      grid.innerHTML = '<article class="community-bot-empty"><div class="community-bot-empty-icon">＋</div><strong>尚未連結粉絲專頁</strong><p>先完成上方社群授權，再把要管理的粉專連結進來。</p></article>';
      return;
    }
    grid.innerHTML = state.communityPages.map(page => {
      const rules = state.communityRules.filter(rule => String(rule.pageId) === String(page.pageId));
      const enabledCount = rules.filter(rule => rule.enabled).length;
      const fbStatus = page.fbWebhookSubscribed ? 'FB 通知已連結' : 'FB 通知待設定';
      const igStatus = page.igAccountId ? (page.igWebhookSubscribed ? 'IG 已連結' : 'IG 通知待設定') : '未綁定 IG';
      const isActive = String(state.activeCommunityPageId) === String(page.pageId);
      return '<article class="community-bot-card ' + (isActive ? 'is-active' : '') + '">' +
        '<div class="community-bot-card-head"><div class="community-bot-avatar" aria-hidden="true">' + escapeHtml((page.pageName || '粉').slice(0, 1)) + '</div><div class="community-bot-title"><h3>' + escapeHtml(page.pageName) + '</h3><span>Facebook 粉絲專頁機器人</span></div><span class="community-bot-dots" aria-hidden="true">•••</span></div>' +
        '<div class="community-bot-card-body"><div class="community-bot-platforms"><span class="bot-platform-chip ' + (page.fbWebhookSubscribed ? 'is-ready' : '') + '">' + escapeHtml(fbStatus) + '</span><span class="bot-platform-chip ' + (page.igWebhookSubscribed ? 'is-ready' : '') + '">' + escapeHtml(igStatus) + '</span></div>' +
        '<div class="community-bot-summary"><strong>' + rules.length + '</strong> 條自動回覆規則 <span>·</span> <strong>' + enabledCount + '</strong> 條啟用中</div>' +
        '<button class="btn btn-primary community-bot-manage" type="button" data-community-bot="' + escapeHtml(page.pageId) + '">' + (isActive ? '正在管理此機器人' : '管理機器人') + ' <span aria-hidden="true">›</span></button></div></article>';
    }).join('');
  }

  function selectCommunityBot(pageId) {
    const page = state.communityPages.find(item => String(item.pageId) === String(pageId));
    if (!page) return;
    state.activeCommunityPageId = String(pageId);
    $('#rulePage').value = String(pageId);
    $('#rulePage').disabled = true;
    $('#communityBotSettingsTitle').textContent = page.pageName + '｜機器人設定';
    renderCommunityBots();
    renderCommunityRules();
    renderCommunityEvents();
    $('#communityBotSettings').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderCommunityRules() {
    const list = $('#ruleList');
    if (!list) return;
    const rules = state.activeCommunityPageId
      ? state.communityRules.filter(rule => String(rule.pageId) === state.activeCommunityPageId)
      : [];
    list.innerHTML = rules.length ? rules.map((r) =>
      '<article class="community-entry"><div class="community-entry-head"><strong>' + escapeHtml(r.platform.toUpperCase()) + ' · ' + (r.action === 'private_reply' ? '私訊' : '公開回覆') + '</strong><span class="rule-state ' + (r.enabled ? 'enabled' : '') + '">' + (r.enabled ? '啟用中' : '停用') + '</span></div>' +
      '<p>關鍵字：' + escapeHtml((r.keywords || []).join('、')) + '</p><small>' + escapeHtml(r.postUrl) + '</small><div class="community-entry-actions"><button class="btn btn-sm btn-outline" data-rule-action="' + (r.enabled ? 'disable' : 'enable') + '" data-id="' + escapeHtml(r.id) + '">' + (r.enabled ? '停用' : '啟用') + '</button><button class="btn btn-sm btn-outline btn-danger-outline" data-rule-action="delete" data-id="' + escapeHtml(r.id) + '">刪除</button></div></article>'
    ).join('') : '<p class="empty-state">請先從上方選擇「管理機器人」，這裡會只顯示該粉專的規則。</p>';
  }

  function renderCommunityEvents() {
    const list = $('#automationLogList');
    if (!list) return;
    const events = state.activeCommunityPageId
      ? state.communityEvents.filter(event => String(event.pageId) === state.activeCommunityPageId)
      : [];
    list.innerHTML = events.length ? events.map(e =>
      '<article class="community-entry"><div class="community-entry-head"><strong class="rule-state ' + (e.result === 'sent' ? 'enabled' : '') + '">' + (e.result === 'sent' ? '已送出' : e.result === 'failed' ? '送出失敗' : '處理中') + '</strong><span>' + escapeHtml(e.createdAt) + '</span></div><small>' + escapeHtml(e.pageName || '') + (e.pageName ? ' · ' : '') + '留言 ID：' + escapeHtml(e.commentId) + (e.errorMessage ? '<br>原因：' + escapeHtml(e.errorMessage) : '') + '</small></article>'
    ).join('') : '<p class="empty-state">目前沒有這個粉專的自動化事件。</p>';
  }

  function updatePlatformUI() {
    const isManual = state.raffleType === 'manual';
    const isFB = state.platform === 'facebook';
    $('#platformTitle').textContent = isManual ? '一般名單抽獎' : (isFB ? 'Facebook 抽獎' : 'Instagram 抽獎');
    $('#platformDesc').textContent = isManual
      ? '貼上參加者名單或匯入檔案，設定獎項與資格後即可抽獎。'
      : isFB
      ? '讀取粉絲專頁貼文留言，由系統透過隨機演算法公平抽出得獎者。'
      : '讀取 Instagram 貼文留言，由系統透過隨機演算法公平抽出得獎者。';
    const sourceTitle = $('#cardSource .card-header h2');
    if (sourceTitle) sourceTitle.lastChild.textContent = isManual ? ' 參加者名單' : ' 資料來源';
    $('#postUrl').placeholder = isFB
      ? '請貼上 Facebook 貼文網址'
      : '請貼上 Instagram 貼文網址';
    $('#urlHint').textContent = isFB
      ? '支援格式：https://www.facebook.com/...'
      : '支援格式：https://www.instagram.com/p/... 或 /reel/...';

    $$('[data-fb-only]').forEach((el) => {
      el.style.display = !isManual && isFB ? '' : 'none';
    });
    $('#modeUrl').classList.toggle('active', !isManual);
    $('#modeManual').classList.toggle('active', isManual);

    state._selectedPostId = null;
    state._selectedPostIsIg = false;
    const existingPostPicker = $('#fbPostPicker');
    if (existingPostPicker) existingPostPicker.remove();
  }

  // ---- Card Toggles ----
  function bindCardToggles() {
    $$('.card-header[data-toggle]').forEach((header) => {
      header.addEventListener('click', () => {
        const body = $('#' + header.dataset.toggle);
        header.classList.toggle('collapsed');
        body.classList.toggle('collapsed');
      });
    });
  }

  // ---- Prize Controls ----
  function bindPrizeControls() {
    $('#btnAddPrize').addEventListener('click', () => {
      syncPrizesFromInputs();
      const idx = state.prizes.length;
      state.prizes.push({ name: `獎品 ${idx + 1}`, count: 1 });
      renderPrizes();
    });
    $('#btnRemovePrize').addEventListener('click', () => {
      syncPrizesFromInputs();
      if (state.prizes.length > 1) {
        state.prizes.pop();
        renderPrizes();
      }
    });

    $('#btnBatchPrize').addEventListener('click', () => {
      const area = $('#batchPrizeArea');
      area.hidden = !area.hidden;
    });

    $('#btnCancelBatch').addEventListener('click', () => {
      $('#batchPrizeArea').hidden = true;
      $('#batchPrizeInput').value = '';
    });

    $('#btnApplyBatch').addEventListener('click', () => {
      const text = $('#batchPrizeInput').value.trim();
      if (!text) return;
      const lines = text.split('\n').filter(l => l.trim());
      const parsed = [];
      lines.forEach(line => {
        line = line.trim();
        var m = line.match(/^(.+?)\s*[xX×]\s*(\d+)$/);
        if (m) {
          parsed.push({ name: m[1].trim(), count: parseInt(m[2]) || 1 });
        } else {
          m = line.match(/^(.+?)[,，]\s*(\d+)$/);
          if (m) {
            parsed.push({ name: m[1].trim(), count: parseInt(m[2]) || 1 });
          } else {
            parsed.push({ name: line, count: 1 });
          }
        }
      });
      if (parsed.length > 0) {
        state.prizes = parsed;
        renderPrizes();
        $('#batchPrizeArea').hidden = true;
        $('#batchPrizeInput').value = '';
        showToast('已套用 ' + parsed.length + ' 個獎項！', 'success');
      }
    });
  }

  function renderPrizes() {
    const container = $('#prizeList');
    container.innerHTML = state.prizes
      .map(
        (p, i) => `
      <div class="prize-row" data-index="${i}">
        <input type="text" class="input prize-name" aria-label="第 ${i + 1} 個獎項名稱" placeholder="獎品名稱（可編輯）" value="${escapeHtml(p.name)}">
        <input type="number" class="input prize-count" aria-label="第 ${i + 1} 個獎項名額" min="1" value="${p.count}" title="中獎人數">
        <span class="prize-count-label">名</span>
      </div>`
      )
      .join('');

    container.querySelectorAll('.prize-row input').forEach(input => {
      input.addEventListener('input', syncPrizesFromInputs);
      input.addEventListener('change', syncPrizesFromInputs);
    });
  }

  function syncPrizesFromInputs() {
    const rows = $$('#prizeList .prize-row');
    if (!rows.length) return;
    state.prizes = Array.from(rows).map(row => ({
      name: row.querySelector('.prize-name').value,
      count: Math.max(1, parseInt(row.querySelector('.prize-count').value, 10) || 1),
    }));
  }

  // ---- Import ----
  function bindImport() {
    $('#btnFetchComments').addEventListener('click', fetchComments);
    $('#btnFetchReactions').addEventListener('click', fetchReactions);
    $('#btnImport').addEventListener('click', importManual);
  }

  async function fetchComments() {
    const url = $('#postUrl').value.trim();
    const token = $('#accessToken').value.trim();

    if (!url && !state._selectedPostId) {
      showToast('請輸入貼文網址，或使用「選擇貼文」功能。', 'warning');
      return;
    }
    if (!token) {
      showToast('請輸入 Access Token 才能自動抓取留言，或使用手動匯入。', 'warning');
      return;
    }

    let postIdRaw = state._selectedPostId || null;
    if (!postIdRaw && url) {
      postIdRaw = extractPostId(url);
      if (!postIdRaw) {
        showToast('無法解析貼文網址，請確認格式或改用「選擇貼文」。', 'error');
        return;
      }
    }

    const btn = $('#btnFetchComments');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 抓取中...';

    try {
      const isIg = state.platform === 'instagram' || state._selectedPostIsIg;

      if (isIg) {
        let igMediaId = state._selectedPostId || null;

        if (!igMediaId && postIdRaw) {
          const shortcode = typeof postIdRaw === 'string' ? postIdRaw : null;
          if (shortcode && state.igAccountId) {
            igMediaId = await resolveIgShortcode(shortcode, token);
          }
        }

        if (!igMediaId) {
          showToast('無法取得 IG 貼文 ID，請使用「選擇貼文」功能。', 'error');
          return;
        }

        const apiUrl = `https://graph.facebook.com/v21.0/${igMediaId}/comments?fields=id,text,username,timestamp&limit=500&access_token=${token}`;
        let allComments = [];
        let nextUrl = apiUrl;

        while (nextUrl) {
          const resp = await fetch(nextUrl);
          const data = await resp.json();

          if (data.error) {
            throw new Error(data.error.message || '抓取 IG 留言失敗');
          }

          if (data.data) {
            allComments = allComments.concat(data.data);
          }

          nextUrl = data.paging && data.paging.next ? data.paging.next : null;
        }

        state.participants = allComments.map((c) => {
          const isOwner = state.igAccountUsername && c.username === state.igAccountUsername;
          return {
            id: c.id || Math.random().toString(36).slice(2),
            name: c.username || '匿名用戶',
            picture: isOwner ? (state.igAccountPicture || '') : '',
            comment: c.text || '',
            commentImage: '',
            tagCount: c.text ? (c.text.match(/@/g) || []).length : 0,
            time: c.timestamp || '',
            hidden: false,
            source: 'ig_comment',
          };
        });

        applyFilters();
        renderParticipants();
        logActivity('comments_fetched', { platform: 'instagram', participantCount: allComments.length, postId: igMediaId });
        showToast(`成功抓取 ${allComments.length} 筆 IG 留言！`, 'success');

      } else {
        const postId = await resolvePostId(postIdRaw, token);
        if (!postId) {
          showToast('無法解析貼文 ID', 'error');
          return;
        }

        try {
          const dtResp = await fetch('https://graph.facebook.com/v21.0/debug_token?input_token=' + token + '&access_token=' + token);
          const dtData = await dtResp.json();
          console.log('[FB DEBUG] Token type:', dtData && dtData.data ? dtData.data.type : 'unknown');
          console.log('[FB DEBUG] Token scopes:', dtData && dtData.data ? JSON.stringify(dtData.data.scopes) : 'N/A');
          console.log('[FB DEBUG] Token profile_id:', dtData && dtData.data ? dtData.data.profile_id : 'N/A');
        } catch(e) { console.warn('[FB DEBUG] debug_token failed:', e); }

        console.log('[FB DEBUG] postId:', postId);
        const apiUrl = `https://graph.facebook.com/v21.0/${postId}/comments?fields=id,from{id,name,picture},message,message_tags,created_time,is_hidden,attachment&limit=500&access_token=${token}`;
        let allComments = [];
        let nextUrl = apiUrl;

        while (nextUrl) {
          const resp = await fetch(nextUrl);
          const data = await resp.json();

          if (data.error) {
            throw new Error(data.error.message || '抓取失敗');
          }

          if (data.data) {
            allComments = allComments.concat(data.data);
          }

          nextUrl = data.paging && data.paging.next ? data.paging.next : null;
        }

        state.participants = allComments.map((c) => {
          const uid = c.from ? c.from.id : (c.id || Math.random().toString(36).slice(2));
          const attachImg = c.attachment && c.attachment.media && c.attachment.media.image;
          return {
            id: uid,
            name: c.from && c.from.name ? c.from.name : '留言者 #' + (c.id ? c.id.split('_').pop().slice(-6) : '?'),
            picture: c.from ? 'https://graph.facebook.com/' + uid + '/picture?type=small&access_token=' + token : '',
            comment: c.message || '',
            commentImage: attachImg ? attachImg.src : '',
            tagCount: c.message_tags
              ? c.message_tags.filter(function(t) { return !t.name || !t.name.startsWith('#'); }).length
              : (c.message ? (c.message.match(/@/g) || []).length : 0),
            time: c.created_time || '',
            hidden: c.is_hidden || false,
            source: 'comment',
          };
        });

        if (allComments.length > 0) {
          console.log('[FB DEBUG] 第一筆留言原始資料:', JSON.stringify(allComments[0]));
          console.log('[FB DEBUG] 有 from 的留言數:', allComments.filter(c => c.from).length, '/', allComments.length);
          const withFrom = allComments.find(c => c.from);
          if (withFrom) console.log('[FB DEBUG] 有 from 的範例:', JSON.stringify(withFrom.from));
        }

        const withPic = state.participants.filter(p => p.picture).length;
        console.log('[FB] 留言大頭貼統計: 共 ' + state.participants.length + ' 筆, 有大頭貼 ' + withPic + ' 筆, 無大頭貼 ' + (state.participants.length - withPic) + ' 筆');

        applyFilters();
        renderParticipants();
        logActivity('comments_fetched', { platform: 'facebook', participantCount: allComments.length, postId });
        showToast(`成功抓取 ${allComments.length} 筆留言！`, 'success');
      }
    } catch (err) {
      showToast(`抓取失敗：${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/></svg> 抓留言';
    }
  }

  async function fetchReactions() {
    const url = $('#postUrl').value.trim();
    const token = $('#accessToken').value.trim();

    if (!url && !state._selectedPostId) {
      showToast('請輸入貼文網址，或使用「選擇貼文」功能。', 'warning');
      return;
    }
    if (!token) {
      showToast('請輸入 Access Token 才能自動抓取心情。', 'warning');
      return;
    }

    let postIdRaw = state._selectedPostId || null;
    if (!postIdRaw && url) {
      postIdRaw = extractPostId(url);
      if (!postIdRaw) {
        showToast('無法解析貼文網址，請確認格式或改用「選擇貼文」。', 'error');
        return;
      }
    }

    const btn = $('#btnFetchReactions');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 抓取中...';

    try {
      const postId = await resolvePostId(postIdRaw, token);
      if (!postId) {
        showToast('無法解析貼文 ID', 'error');
        return;
      }
      const apiUrl = `https://graph.facebook.com/v21.0/${postId}/reactions?fields=id,name,type&limit=500&access_token=${token}`;
      let allReactions = [];
      let nextUrl = apiUrl;

      while (nextUrl) {
        const resp = await fetch(nextUrl);
        const data = await resp.json();

        if (data.error) {
          throw new Error(data.error.message || '抓取失敗');
        }
        if (data.data) {
          allReactions = allReactions.concat(data.data);
        }
        nextUrl = data.paging && data.paging.next ? data.paging.next : null;
      }

      state.participants = allReactions.map((r) => ({
        id: r.id,
        name: r.name || '未知使用者',
        comment: `按了 ${r.type || '讚'}`,
        time: '',
        hidden: false,
        source: 'reaction',
      }));

      applyFilters();
      renderParticipants();
      logActivity('reactions_fetched', { platform: 'facebook', participantCount: allReactions.length, postId });
      showToast(`成功抓取 ${allReactions.length} 筆心情！`, 'success');
    } catch (err) {
      showToast(`抓取失敗：${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg> 抓心情';
    }
  }

  function importManual() {
    const raw = $('#manualData').value.trim();
    if (!raw) {
      showToast('請貼上參加者名單或選擇 CSV／TXT 檔案', 'warning');
      return;
    }

    const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/).map(line => line.replace(/\\\s*$/, '').trim()).filter(Boolean);
    const splitCells = (line) => {
      if (line.includes('\t')) return line.split('\t').map(value => value.trim());
      if (line.includes(',') || line.includes('，')) return line.split(/[,，]/).map(value => value.trim());
      const idMatch = line.match(/^(\S+)\s+([0-9a-f]{8}-[0-9a-f-]{27,})\s+(.+)$/i);
      if (idMatch) return [idMatch[1], idMatch[2], idMatch[3].trim()];
      if (/^(兌換碼|兌換代碼|用戶識別|用戶識別碼|用戶ID|姓名|名稱|參加者)(\s|$)/i.test(line)) {
        return line.split(/\s+/).map(value => value.trim());
      }
      if (/\s{2,}/.test(line)) return line.split(/\s{2,}/).map(value => value.trim());
      return [line];
    };
    const rows = lines.map(splitCells);
    const normalizeHeader = value => value.toLowerCase().replace(/[\s_\-]/g, '');
    const aliases = {
      code: ['兌換碼', '兌換代碼', '優惠碼', 'code', 'redeemcode'],
      userId: ['用戶識別', '用戶識別碼', '用戶id', '使用者id', '識別碼', 'userid', 'useridentifier', 'uid'],
      name: ['姓名', '名稱', '參加者', '得獎者', 'name', 'username'],
    };
    const header = rows[0] || [];
    const headerIndexes = {};
    Object.keys(aliases).forEach(key => {
      headerIndexes[key] = header.findIndex(cell => aliases[key].includes(normalizeHeader(cell)));
    });
    const hasHeader = Object.values(headerIndexes).some(index => index >= 0);
    const dataRows = hasHeader ? rows.slice(1) : rows;

    state.participants = dataRows.map((parts, i) => {
      let code = '';
      let userIdentifier = '';
      let name = '';
      let comment = '';
      if (hasHeader) {
        code = headerIndexes.code >= 0 ? (parts[headerIndexes.code] || '') : '';
        userIdentifier = headerIndexes.userId >= 0 ? (parts[headerIndexes.userId] || '') : '';
        name = headerIndexes.name >= 0 ? (parts[headerIndexes.name] || '') : '';
        comment = parts.filter((_, index) => !Object.values(headerIndexes).includes(index)).join(', ');
      } else if (parts.length >= 3 && /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(parts[1])) {
        [code, userIdentifier, name] = parts;
        comment = parts.slice(3).join(', ');
      } else {
        name = parts[0] || '';
        comment = parts.slice(1).join(', ');
      }
      name = name || code || userIdentifier || `參加者 ${i + 1}`;
      const uniqueKey = userIdentifier || code || name;
      return {
        id: 'manual_' + uniqueKey.toLocaleLowerCase(),
        name,
        redemptionCode: code,
        userIdentifier,
        comment,
        time: '',
        hidden: false,
        source: 'manual',
      };
    }).filter(person => person.name);
    state.manualParticipants = state.participants;

    applyFilters();
    renderParticipants();
    logActivity('manual_list_imported', { participantCount: state.participants.length, platform: 'manual' });
    if (!state.participants.length) {
      showToast('沒有讀到有效的參加者資料，請確認表格包含姓名欄或每行一筆資料。', 'warning');
    } else if (!state.filtered.length) {
      showToast(`已匯入 ${state.participants.length} 筆，但目前篩選後為 0 筆，請檢查篩選條件。`, 'warning');
    } else {
      showToast(`成功匯入 ${state.participants.length} 筆參加者！`, 'success');
    }
  }

  function extractPostId(url) {
    // Facebook post URL patterns — numeric IDs
    const fbPatterns = [
      /facebook\.com\/[^/]+\/posts\/(\d+)/,
      /facebook\.com\/permalink\.php\?story_fbid=(\d+)/,
      /facebook\.com\/.*\/photos\/[^/]+\/(\d+)/,
      /facebook\.com\/photo\.php\?fbid=(\d+)/,
      /facebook\.com\/[^/]+\/videos\/(\d+)/,
      /facebook\.com\/(\d+)\/posts\/(\d+)/,
      /facebook\.com\/[^/]+\/activity\/(\d+)/,
    ];

    for (const pattern of fbPatterns) {
      const match = url.match(pattern);
      if (match) {
        if (match[2]) return `${match[1]}_${match[2]}`;
        return match[1];
      }
    }

    // Facebook pfbid format — needs Graph API resolution
    if (/facebook\.com\/.+\/posts\/pfbid/.test(url) || /facebook\.com\/.+\/pfbid/.test(url)) {
      return { type: 'pfbid', url: url.split('?')[0].split('#')[0] };
    }

    // Instagram post URL patterns
    const igPatterns = [
      /instagram\.com\/p\/([A-Za-z0-9_-]+)/,
      /instagram\.com\/reel\/([A-Za-z0-9_-]+)/,
    ];

    for (const pattern of igPatterns) {
      const match = url.match(pattern);
      if (match) return match[1];
    }

    return null;
  }

  async function resolvePostId(postIdOrObj, token) {
    if (typeof postIdOrObj === 'string') return postIdOrObj;
    if (postIdOrObj && postIdOrObj.type === 'pfbid') {
      const resp = await fetch(
        'https://graph.facebook.com/v21.0/?id=' + encodeURIComponent(postIdOrObj.url) + '&access_token=' + token
      );
      const data = await resp.json();
      if (data.error) throw new Error(data.error.message || '無法解析 pfbid 網址');
      if (data.id) return data.id;
      throw new Error('無法從此網址取得貼文 ID，請改用「選擇粉專貼文」功能。');
    }
    return null;
  }

  async function resolveIgShortcode(shortcode, token) {
    if (!state.igAccountId) return null;
    try {
      const apiUrl = 'https://graph.facebook.com/v21.0/' + state.igAccountId +
        '/media?fields=id,shortcode&limit=50&access_token=' + token;
      let nextUrl = apiUrl;
      while (nextUrl) {
        const resp = await fetch(nextUrl);
        const data = await resp.json();
        if (data.error) break;
        if (data.data) {
          const found = data.data.find(function (m) { return m.shortcode === shortcode; });
          if (found) return found.id;
        }
        nextUrl = data.paging && data.paging.next ? data.paging.next : null;
      }
    } catch (e) {
      console.error('[IG] Failed to resolve shortcode:', e);
    }
    return null;
  }

  // ---- Filters ----
  function bindFilters() {
    const filterInputs = [
      '#filterDuplicate',
      '#filterRepeatWinner',
      '#filterHidden',
      '#filterExcludePage',
      '#filterRequireImage',
      '#filterKeyword',
      '#filterTagMin',
      '#filterMinLength',
      '#filterExcludeUsers',
    ];
    filterInputs.forEach((sel) => {
      const el = $(sel);
      if (el) {
        el.addEventListener('change', () => {
          applyFilters();
          renderParticipants();
        });
        el.addEventListener('input', () => {
          applyFilters();
          renderParticipants();
        });
      }
    });
  }

  function applyFilters() {
    const isManual = state.raffleType === 'manual';
    const removeDuplicates = $('#filterDuplicate').checked;
    const removeHidden = $('#filterHidden').checked;
    const excludePage = $('#filterExcludePage').checked;
    const requireImage = $('#filterRequireImage').checked;
    const keyword = $('#filterKeyword').value.trim().toLowerCase();
    const tagMin = parseInt($('#filterTagMin').value) || 0;
    const minLength = parseInt($('#filterMinLength').value) || 0;
    const excludeUsersRaw = $('#filterExcludeUsers').value.trim();
    const excludeUsers = excludeUsersRaw
      ? excludeUsersRaw.split(/[,，]/).map((s) => s.trim().toLowerCase())
      : [];

    let list = [...state.participants];
    const excludedItems = [];

    // Exclude page's own comments
    if (!isManual && excludePage && state.fbPages && state.fbPages.length > 0) {
      const pageIds = new Set(state.fbPages.map(function(p) { return p.id; }));
      list = list.filter((p) => {
        if (pageIds.has(p.id)) {
          excludedItems.push(p);
          return false;
        }
        return true;
      });
    }

    // Require attached image
    if (!isManual && requireImage) {
      list = list.filter((p) => {
        if (!p.commentImage) {
          excludedItems.push(p);
          return false;
        }
        return true;
      });
    }

    // Remove hidden
    if (!isManual && removeHidden) {
      list = list.filter((p) => {
        if (p.hidden) {
          excludedItems.push(p);
          return false;
        }
        return true;
      });
    }

    // Remove duplicates (keep first occurrence, by user ID)
    if (removeDuplicates) {
      const seen = new Set();
      list = list.filter((p) => {
        const key = p.id;
        if (seen.has(key)) {
          excludedItems.push(p);
          return false;
        }
        seen.add(key);
        return true;
      });
    }

    // Keyword filter
    if (keyword) {
      list = list.filter((p) => {
        if (!p.comment.toLowerCase().includes(keyword)) {
          excludedItems.push(p);
          return false;
        }
        return true;
      });
    }

    // Tag friends filter (use message_tags from API, fallback to @ count)
    if (!isManual && tagMin > 0) {
      list = list.filter((p) => {
        const tags = p.tagCount != null ? p.tagCount : (p.comment.match(/@/g) || []).length;
        if (tags < tagMin) {
          excludedItems.push(p);
          return false;
        }
        return true;
      });
    }

    // Min comment length
    if (minLength > 0) {
      list = list.filter((p) => {
        if (p.comment.length < minLength) {
          excludedItems.push(p);
          return false;
        }
        return true;
      });
    }

    // Exclude specific users
    if (excludeUsers.length > 0) {
      list = list.filter((p) => {
        if (excludeUsers.includes(p.name.toLowerCase())) {
          excludedItems.push(p);
          return false;
        }
        return true;
      });
    }

    state.filtered = list;
    state.excluded = excludedItems;
    if (isManual) state.manualParticipants = state.participants;
    else state.socialParticipants = state.participants;
  }

  function renderParticipants() {
    const container = $('#participantList');
    const totalFiltered = state.filtered.length;
    const totalExcluded = state.excluded.length;

    $('#statMatch').textContent = `${totalFiltered} 筆符合`;
    $('#statExclude').textContent = `${totalExcluded} 筆排除`;

    if (totalFiltered === 0 && totalExcluded === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <svg viewBox="0 0 24 24" width="48" height="48" fill="currentColor" opacity="0.2"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/></svg>
          <p>尚無資料</p>
          <small>${state.raffleType === 'manual' ? '請貼上或上傳參加者名單' : '請先選擇貼文並匯入留言資料'}</small>
        </div>`;
      $('#btnDraw').disabled = true;
      return;
    }

    const showTagBadge = state.raffleType !== 'manual' && parseInt($('#filterTagMin').value) > 0;
    const items = state.filtered
      .map(
        (p, i) => `
      <div class="participant-item">
        <span class="p-index">${i + 1}</span>
        ${p.picture ? '<img class="p-avatar" src="' + escapeHtml(p.picture) + '" referrerpolicy="no-referrer" onerror="this.outerHTML=\'<div class=p-avatar>' + escapeHtml(p.name.charAt(0)) + '</div>\'">' : '<div class="p-avatar">' + escapeHtml(p.name.charAt(0)) + '</div>'}
        <span class="p-name">${escapeHtml(p.name)}</span>
        ${showTagBadge && p.tagCount != null ? '<span class="p-tag-badge" title="標記好友數">@' + p.tagCount + '</span>' : ''}
        <span class="p-comment">${escapeHtml(p.comment)}</span>
        ${p.commentImage ? '<img class="p-comment-img" src="' + escapeHtml(p.commentImage) + '" title="留言附圖" referrerpolicy="no-referrer">' : ''}
      </div>`
      )
      .join('');

    container.innerHTML = items;
    if (state.raffleType === 'manual') {
      container.querySelectorAll('.participant-item').forEach((row, index) => {
        const participant = state.filtered[index];
        const details = [participant.redemptionCode ? '兌換碼：' + participant.redemptionCode : '', participant.userIdentifier ? '用戶識別：' + participant.userIdentifier : ''].filter(Boolean).join(' · ');
        if (!details) return;
        const meta = document.createElement('small');
        meta.className = 'p-meta';
        meta.textContent = details;
        row.querySelector('.p-name').insertAdjacentElement('afterend', meta);
      });
    }
    $('#btnDraw').disabled = totalFiltered === 0;
  }

  // ---- Draw ----
  function bindDraw() {
    $('#btnDraw').addEventListener('click', startDraw);
    $('#modalClose').addEventListener('click', closeDrawModal);
    $('#btnReveal').addEventListener('click', revealWinner);
    $('#btnFinishDrawNow').addEventListener('click', finishDrawImmediately);
    $('#btnRedraw').addEventListener('click', redraw);
    $('#btnExportCSV').addEventListener('click', exportCSV);
    $('#btnExportImage').addEventListener('click', exportImage);
    const animationToggle = $('#enableDrawAnimation');
    try {
      animationToggle.checked = localStorage.getItem('lottery_draw_animation') !== 'false';
      animationToggle.addEventListener('change', () => localStorage.setItem('lottery_draw_animation', String(animationToggle.checked)));
    } catch (_e) {}
  }

  let currentPrizeIndex = 0;
  let currentWinnerIndex = 0;
  let drawPool = [];
  let allWinners = [];
  let slotInterval = null;

  function startDraw() {
    // Read prizes from DOM
    state.prizes = [];
    $$('.prize-row').forEach((row) => {
      state.prizes.push({
        name: row.querySelector('.prize-name').value || '獎品',
        count: Math.max(1, parseInt(row.querySelector('.prize-count').value) || 1),
      });
    });

    const totalNeeded = state.prizes.reduce((sum, p) => sum + p.count, 0);
    if (state.filtered.length < totalNeeded) {
      showToast(`符合條件的人數 (${state.filtered.length}) 不足以抽出 ${totalNeeded} 位得獎者`, 'warning');
      if (state.filtered.length === 0) return;
    }

    drawPool = [...state.filtered];
    allWinners = [];
    state._drawAuditLogged = false;
    currentPrizeIndex = 0;
    currentWinnerIndex = 0;
    state.winners = [];

    $('#drawResults').hidden = true;
    if ($('#enableDrawAnimation').checked) {
      openDrawModal();
      preparePrizeDraw();
    } else {
      finishDrawImmediately();
    }
  }

  function finishDrawImmediately() {
    clearInterval(slotInterval);
    for (let prizeIndex = currentPrizeIndex; prizeIndex < state.prizes.length; prizeIndex++) {
      const prize = state.prizes[prizeIndex];
      const firstWinner = prizeIndex === currentPrizeIndex ? currentWinnerIndex : 0;
      for (let winnerIndex = firstWinner; winnerIndex < prize.count && drawPool.length > 0; winnerIndex++) {
        const idx = Math.floor(Math.random() * drawPool.length);
        const winner = drawPool.splice(idx, 1)[0];
        allWinners.push({ prize: prize.name, name: winner.name, redemptionCode: winner.redemptionCode || '', userIdentifier: winner.userIdentifier || '', comment: winner.comment, picture: winner.picture || '', commentImage: winner.commentImage || '' });
      }
    }
    showResults();
  }

  function preparePrizeDraw() {
    const prize = state.prizes[currentPrizeIndex];
    if (!prize || drawPool.length === 0) {
      showResults();
      return;
    }

    $('#drawStage').hidden = false;
    $('#drawResults').hidden = true;
    $('#drawTitle').textContent = '抽獎進行中';
    $('#drawPrizeName').textContent = `${prize.name} — 第 ${currentWinnerIndex + 1}/${prize.count} 位`;
    $('#btnReveal').disabled = false;
    $('#btnReveal').textContent = '揭曉得獎者';

    startSlotAnimation();
  }

  function startSlotAnimation() {
    const slotInner = $('#slotInner');
    const pool = drawPool.length > 0 ? drawPool : [{ name: '—' }];

    // Build slot items
    let items = '';
    for (let i = 0; i < 40; i++) {
      const p = pool[i % pool.length];
      items += `<div class="slot-item">${escapeHtml(p.name)}</div>`;
    }
    slotInner.innerHTML = items;

    let offset = 0;
    const speed = 3;
    const itemHeight = 80;
    const totalHeight = 40 * itemHeight;

    clearInterval(slotInterval);
    slotInterval = setInterval(() => {
      offset = (offset + speed) % totalHeight;
      slotInner.style.transform = `translateY(-${offset}px)`;
    }, 16);
  }

  function revealWinner() {
    clearInterval(slotInterval);

    const prize = state.prizes[currentPrizeIndex];
    if (!prize || drawPool.length === 0) {
      showResults();
      return;
    }

    // Random selection
    const idx = Math.floor(Math.random() * drawPool.length);
    const winner = drawPool[idx];

    // Animate to winner
    const slotInner = $('#slotInner');
    slotInner.innerHTML = `<div class="slot-item winner">${escapeHtml(winner.name)}</div>`;
    slotInner.style.transform = 'translateY(0)';
    slotInner.style.transition = 'none';

    // Record winner
    allWinners.push({ prize: prize.name, name: winner.name, redemptionCode: winner.redemptionCode || '', userIdentifier: winner.userIdentifier || '', comment: winner.comment, picture: winner.picture || '', commentImage: winner.commentImage || '' });

    // Remove from pool
    if ($('#filterRepeatWinner').checked) {
      drawPool = drawPool.filter((p) => p.id !== winner.id);
    } else {
      drawPool.splice(idx, 1);
    }

    currentWinnerIndex++;
    if (currentWinnerIndex >= prize.count) {
      currentPrizeIndex++;
      currentWinnerIndex = 0;
    }

    // Check if more draws needed
    const nextPrize = state.prizes[currentPrizeIndex];
    const hasMore = nextPrize && drawPool.length > 0;

    if (!hasMore) {
      $('#btnReveal').textContent = '查看結果';
      $('#btnReveal').onclick = showResults;
    } else {
      $('#btnReveal').textContent = '繼續抽獎';
      $('#btnReveal').onclick = () => {
        preparePrizeDraw();
        $('#btnReveal').onclick = revealWinner;
      };
    }
  }

  function showResults() {
    clearInterval(slotInterval);
    $('#drawStage').hidden = true;
    $('#drawResults').hidden = false;
    closeDrawModal();
    if (!state._drawAuditLogged && allWinners.length > 0) {
      state._drawAuditLogged = true;
      logActivity('draw_completed', { platform: state.raffleType === 'manual' ? 'manual' : state.platform, winnerCount: allWinners.length, participantCount: state.filtered.length });
    }

    const activityName = $('#activityName').value.trim() || '抽獎結果';
    $('#resultsActivityName').textContent = activityName;

    // Group winners by prize
    const grouped = {};
    allWinners.forEach((w) => {
      if (!grouped[w.prize]) grouped[w.prize] = [];
      grouped[w.prize].push(w);
    });

    let html = '';
    for (const [prizeName, winners] of Object.entries(grouped)) {
      html += `<div class="result-prize">
        <div class="result-prize-title">🏆 ${escapeHtml(prizeName)}</div>`;
      winners.forEach((w, i) => {
        const avatarHtml = w.picture
          ? `<img class="rw-avatar" src="${escapeHtml(w.picture)}" referrerpolicy="no-referrer" onerror="this.outerHTML='<div class=rw-avatar>' + '${escapeHtml(w.name.charAt(0))}' + '</div>'">`
          : `<div class="rw-avatar">${escapeHtml(w.name.charAt(0))}</div>`;
        const commentHtml = w.comment ? `<span class="rw-comment">${escapeHtml(w.comment)}</span>` : '';
        const manualMeta = [w.redemptionCode ? '兌換碼：' + w.redemptionCode : '', w.userIdentifier ? '用戶識別：' + w.userIdentifier : ''].filter(Boolean).join(' · ');
        const metaHtml = manualMeta ? `<small class="rw-meta">${escapeHtml(manualMeta)}</small>` : '';
        const imgHtml = w.commentImage ? `<img class="rw-comment-img" src="${escapeHtml(w.commentImage)}" referrerpolicy="no-referrer" title="留言附圖">` : '';
        html += `<div class="result-winner" style="animation-delay:${i * 0.1}s">
          <div class="rw-rank">${i + 1}</div>
          ${avatarHtml}
          <div class="rw-info">
            <span class="rw-name">${escapeHtml(w.name)}</span>
            ${metaHtml}
            ${commentHtml}
          </div>
          ${imgHtml}
        </div>`;
      });
      html += '</div>';
    }

    $('#resultsList').innerHTML = html;
    state.winners = allWinners;

    if ($('#enableDrawAnimation').checked) launchConfetti();
    else removeConfetti();
    $('#drawResults').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function redraw() {
    closeDrawModal();
    setTimeout(() => startDraw(), 300);
  }

  function openDrawModal() {
    $('#modalClose').hidden = true;
    $('#drawModal').classList.add('show');
    document.body.style.overflow = 'hidden';
  }

  function closeDrawModal() {
    $('#drawModal').classList.remove('show');
    document.body.style.overflow = '';
    clearInterval(slotInterval);
    removeConfetti();
    $('#modalClose').hidden = false;
  }

  // ---- Export ----
  function exportCSV() {
    if (allWinners.length === 0) return;

    const csvCell = value => '"' + String(value || '').replace(/"/g, '""') + '"';
    const header = '獎品,得獎者,兌換碼,用戶識別,留言內容\n';
    const rows = allWinners
      .map((w) => [w.prize, w.name, w.redemptionCode, w.userIdentifier, w.comment].map(csvCell).join(','))
      .join('\n');

    const activityName = $('#activityName').value.trim() || '抽獎結果';
    downloadFile(header + rows, `${activityName}.csv`, 'text/csv;charset=utf-8');
    logActivity('csv_exported', { platform: state.raffleType === 'manual' ? 'manual' : state.platform, winnerCount: allWinners.length });
    showToast('CSV 已匯出', 'success');
  }

  function exportImage() {
    const resultsList = $('#resultsList');
    if (!resultsList || allWinners.length === 0) return;

    const activityName = $('#activityName').value.trim() || '抽獎結果';
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    const padding = 40;
    const lineHeight = 36;
    const headerHeight = 80;
    const prizeHeaderHeight = 44;

    // Calculate height
    const grouped = {};
    allWinners.forEach((w) => {
      if (!grouped[w.prize]) grouped[w.prize] = [];
      grouped[w.prize].push(w);
    });

    const prizeCount = Object.keys(grouped).length;
    const totalLines = allWinners.length;
    const height = padding * 2 + headerHeight + prizeCount * (prizeHeaderHeight + 12) + totalLines * lineHeight + 40;

    canvas.width = 600;
    canvas.height = height;

    // Background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Header bar
    const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
    grad.addColorStop(0, '#1e3a5f');
    grad.addColorStop(1, '#2563eb');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, headerHeight);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`🎉 ${activityName}`, canvas.width / 2, 36);
    ctx.font = '13px "Noto Sans TC", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(`千享社群萬用小幫手 — ${new Date().toLocaleDateString('zh-TW')}`, canvas.width / 2, 60);

    // Winners
    ctx.textAlign = 'left';
    let y = headerHeight + padding;

    for (const [prizeName, winners] of Object.entries(grouped)) {
      ctx.fillStyle = '#2563eb';
      ctx.font = 'bold 16px "Noto Sans TC", sans-serif';
      ctx.fillText(`🏆 ${prizeName}`, padding, y);
      y += 8;
      ctx.fillStyle = '#dbeafe';
      ctx.fillRect(padding, y, canvas.width - padding * 2, 2);
      y += prizeHeaderHeight - 20;

      winners.forEach((w, i) => {
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(padding + 12, y - 5, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${i + 1}`, padding + 12, y - 1);
        ctx.textAlign = 'left';

        ctx.fillStyle = '#1e293b';
        ctx.font = '15px "Noto Sans TC", sans-serif';
        ctx.fillText(w.name, padding + 34, y);
        y += lineHeight;
      });

      y += 12;
    }

    canvas.toBlob((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activityName}.png`;
      a.click();
      URL.revokeObjectURL(url);
      logActivity('image_exported', { platform: state.raffleType === 'manual' ? 'manual' : state.platform, winnerCount: allWinners.length });
    });

    showToast('圖片已匯出', 'success');
  }

  function downloadFile(content, filename, type) {
    const BOM = '﻿';
    const blob = new Blob([BOM + content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---- Confetti ----
  function launchConfetti() {
    removeConfetti();
    const canvas = document.createElement('canvas');
    canvas.id = 'confettiCanvas';
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ['#f59e0b', '#2563eb', '#ef4444', '#22c55e', '#a855f7', '#ec4899'];
    const particles = [];

    for (let i = 0; i < 120; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height - canvas.height,
        w: Math.random() * 8 + 4,
        h: Math.random() * 4 + 2,
        color: colors[Math.floor(Math.random() * colors.length)],
        vx: (Math.random() - 0.5) * 3,
        vy: Math.random() * 3 + 2,
        rot: Math.random() * 360,
        rotSpeed: (Math.random() - 0.5) * 10,
      });
    }

    let frameId;
    function animate() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;

      particles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.rotSpeed;
        p.vy += 0.05;

        if (p.y < canvas.height + 20) alive = true;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rot * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });

      if (alive) {
        frameId = requestAnimationFrame(animate);
      } else {
        removeConfetti();
      }
    }

    frameId = requestAnimationFrame(animate);
    canvas._frameId = frameId;
  }

  function removeConfetti() {
    const c = $('#confettiCanvas');
    if (c) {
      cancelAnimationFrame(c._frameId);
      c.remove();
    }
  }

  // ---- Help ----
  function bindHelp() {
    $('#btnHelp').addEventListener('click', () => {
      $('#helpModal').classList.add('show');
      document.body.style.overflow = 'hidden';
    });
    $('#helpClose').addEventListener('click', () => {
      $('#helpModal').classList.remove('show');
      document.body.style.overflow = '';
    });
    $('#helpModal').addEventListener('click', (e) => {
      if (e.target === $('#helpModal')) {
        $('#helpModal').classList.remove('show');
        document.body.style.overflow = '';
      }
    });
    const tokenHelp = $('#tokenHelp');
    if (tokenHelp) {
      tokenHelp.addEventListener('click', (e) => {
        e.preventDefault();
        $('#helpModal').classList.add('show');
        document.body.style.overflow = 'hidden';
      });
    }
  }

  // ---- Token Toggle ----
  function bindTokenToggle() {
    $('#toggleToken').addEventListener('click', () => {
      const input = $('#accessToken');
      input.type = input.type === 'password' ? 'text' : 'password';
    });
  }

  // ---- File Drop ----
  function bindFileDrop() {
    const drop = $('#fileDrop');
    const fileInput = $('#fileInput');

    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.classList.add('dragover');
    });
    drop.addEventListener('dragleave', () => {
      drop.classList.remove('dragover');
    });
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('dragover');
      const file = e.dataTransfer.files[0];
      if (file) handleFile(file);
    });
    drop.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      if (fileInput.files[0]) handleFile(fileInput.files[0]);
    });
  }

  function handleFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();

    if (ext === 'csv' || ext === 'txt') {
      const reader = new FileReader();
      reader.onload = (e) => {
        $('#manualData').value = e.target.result;
        showToast(`已載入 ${file.name}`, 'success');
      };
      reader.readAsText(file, 'UTF-8');
    } else {
      showToast('目前僅支援 .csv 和 .txt 格式', 'warning');
    }
  }

  // ---- Toast ----
  function showToast(message, type = 'info') {
    const container = $('#toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(100%)';
      toast.style.transition = 'all .3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 3500);
  }

  // ---- Helpers ----
  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }
})();
