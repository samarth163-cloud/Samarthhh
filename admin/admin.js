/**
 * SAMARTH ADMIN CONTROL SUITE - LOGIC ENGINE
 * Complete state manager, dynamic UI generator, live synchronizer, and exporter.
 */

(function () {
  const STORAGE_KEY = "samarth_portfolio_data";
  const LEGACY_KEY = "samarth_portfolio_data_v1";
  const DATA_URL = "/data/portfolio-data.json";
  const CHANNEL_NAME = "samarth_portfolio_sync";

  let broadcastChannel = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      broadcastChannel = new BroadcastChannel(CHANNEL_NAME);
    }
  } catch (e) {
    console.warn("BroadcastChannel unavailable", e);
  }

  // =========================================================================
  // SUPABASE REALTIME CLOUD CONFIGURATION, AUTH & SYNC ENGINE
  // =========================================================================
  const DEFAULT_SUPABASE_URL = "https://npzqpcagdtnfuqhyngro.supabase.co";
  const DEFAULT_SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5wenFwY2FnZHRuZnVxaHluZ3JvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMxMjEzOTEsImV4cCI6MjEwODY5NzM5MX0.N20yyXXnX-ddUDo43ynQOe6f0r6ZoeK4w1MUpPzs37Y";
  const SUPABASE_STORAGE_URL_KEY = "samarth_supabase_url";
  const SUPABASE_STORAGE_KEY = "samarth_supabase_key";
  const AUTH_SESSION_KEY = "samarth_supabase_auth_session";

  function getSupabaseConfig() {
    return {
      url: (localStorage.getItem(SUPABASE_STORAGE_URL_KEY) || DEFAULT_SUPABASE_URL).trim(),
      key: (localStorage.getItem(SUPABASE_STORAGE_KEY) || DEFAULT_SUPABASE_KEY).trim(),
    };
  }

  function getActiveAuthSession() {
    try {
      const raw = localStorage.getItem(AUTH_SESSION_KEY);
      if (!raw) return null;
      const session = JSON.parse(raw);
      if (!session || !session.access_token) return null;
      return session;
    } catch (e) {
      return null;
    }
  }

  function setAuthSession(session) {
    try {
      if (session) {
        localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
      } else {
        localStorage.removeItem(AUTH_SESSION_KEY);
      }
    } catch (e) {}
  }

  function decodeJwtExp(token) {
    try {
      const parts = String(token || "").split(".");
      if (parts.length !== 3) return null;
      const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const json = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "="));
      const payload = JSON.parse(json);
      return typeof payload.exp === "number" ? payload.exp : null;
    } catch (e) {
      return null;
    }
  }

  async function getOrRefreshAuthSession(forceRefresh = false) {
    let session = getActiveAuthSession();
    if (!session) return null;

    const now = Math.floor(Date.now() / 1000);
    const expiresAt = session.expires_at || decodeJwtExp(session.access_token);
    const isExpired = typeof expiresAt === "number" && expiresAt <= now;
    const isExpiringSoon = typeof expiresAt === "number" && (expiresAt - now < 90);

    if (forceRefresh || isExpiringSoon) {
      if (!session.refresh_token) {
        if (isExpired || forceRefresh) {
          setAuthSession(null);
          return null;
        }
        return session;
      }

      const config = getSupabaseConfig();
      try {
        const res = await fetch(`${config.url.replace(/\/+$/, "")}/auth/v1/token?grant_type=refresh_token`, {
          method: "POST",
          headers: {
            "apikey": config.key,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ refresh_token: session.refresh_token }),
        });
        if (res.ok) {
          const refreshed = await res.json();
          session = {
            ...session,
            access_token: refreshed.access_token,
            refresh_token: refreshed.refresh_token || session.refresh_token,
            expires_in: refreshed.expires_in || 3600,
            expires_at: Math.floor(Date.now() / 1000) + (refreshed.expires_in || 3600),
            user: refreshed.user || session.user,
          };
          setAuthSession(session);
          return session;
        } else if (res.status === 400 || res.status === 401 || res.status === 403) {
          console.warn("Supabase refresh token rejected:", res.status);
          setAuthSession(null);
          return null;
        } else if (isExpired || forceRefresh) {
          setAuthSession(null);
          return null;
        }
      } catch (e) {
        console.warn("Session refresh attempt failed", e);
        if (isExpired) {
          return null;
        }
      }
    }
    return session;
  }

  async function signInAdminWithSupabase(email, password) {
    const config = getSupabaseConfig();
    if (!config.url || !config.key) {
      return { success: false, error: "Supabase configuration missing." };
    }

    try {
      const endpoint = `${config.url.replace(/\/+$/, "")}/auth/v1/token?grant_type=password`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "apikey": config.key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: email.trim(), password: password.trim() }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.ok && data.access_token) {
        const session = {
          access_token: data.access_token,
          refresh_token: data.refresh_token,
          expires_in: data.expires_in,
          expires_at: Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
          user: data.user,
        };
        setAuthSession(session);
        return { success: true, session, user: data.user };
      } else {
        const msg = data.msg || data.error_description || data.message || `Login failed (HTTP ${res.status})`;
        return { success: false, error: msg };
      }
    } catch (err) {
      return { success: false, error: `Network error: ${err.message}` };
    }
  }

  async function signOutAdmin() {
    const session = getActiveAuthSession();
    const config = getSupabaseConfig();
    if (session && session.access_token) {
      try {
        await fetch(`${config.url.replace(/\/+$/, "")}/auth/v1/logout`, {
          method: "POST",
          headers: {
            "apikey": config.key,
            "Authorization": `Bearer ${session.access_token}`,
          },
        });
      } catch (e) {}
    }
    setAuthSession(null);
  }

  function updateSupabaseStatusBadge(isConnected, message) {
    const badge = document.getElementById("supabase-status-badge");
    const text = document.getElementById("supabase-status-text");
    const dot = badge ? badge.querySelector(".dot") : null;
    const cardBadge = document.getElementById("supabase-card-badge");
    if (isConnected) {
      if (badge) {
        badge.style.display = "inline-flex";
        badge.style.background = "rgba(36, 180, 126, 0.15)";
        badge.style.borderColor = "#24b47e";
        badge.style.color = "#24b47e";
      }
      if (dot) {
        dot.style.background = "#24b47e";
        dot.style.boxShadow = "0 0 8px #24b47e";
      }
      if (text) text.textContent = message || "Supabase Cloud";
      if (cardBadge) {
        cardBadge.textContent = "CONNECTED & READY";
        cardBadge.style.background = "#24b47e";
        cardBadge.style.color = "#000";
      }
    } else {
      if (text) text.textContent = message || "Supabase Offline";
      if (badge) {
        badge.style.background = "rgba(239, 68, 68, 0.15)";
        badge.style.borderColor = "#ef4444";
        badge.style.color = "#ef4444";
      }
      if (dot) {
        dot.style.background = "#ef4444";
        dot.style.boxShadow = "0 0 8px #ef4444";
      }
      if (cardBadge) {
        cardBadge.textContent = "DISCONNECTED";
        cardBadge.style.background = "#ef4444";
        cardBadge.style.color = "#fff";
      }
    }
  }

  async function writePortfolioDataToSupabase(config, bearerToken, payload) {
    const endpoint = `${config.url.replace(/\/+$/, "")}/rest/v1/portfolio_data`;
    return fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": config.key,
        "Authorization": `Bearer ${bearerToken}`,
        "Prefer": "resolution=merge-duplicates,return=representation"
      },
      body: JSON.stringify({
        id: "main",
        data: payload,
        updated_at: new Date().toISOString()
      })
    });
  }

  async function parseSupabaseError(res) {
    try {
      const errBody = await res.json();
      return errBody.message || errBody.error_description || errBody.details || res.statusText || `HTTP ${res.status}`;
    } catch (e) {
      return await res.text().catch(() => res.statusText || `HTTP ${res.status}`);
    }
  }

  async function syncToSupabase(silent = false) {
    const config = getSupabaseConfig();
    if (!config.url || !config.key) {
      if (!silent) showToast("Supabase credentials not configured", "error");
      return false;
    }

    let session = await getOrRefreshAuthSession();
    let usedSessionToken = Boolean(session && session.access_token);
    let token = usedSessionToken ? session.access_token : config.key;

    try {
      let res = await writePortfolioDataToSupabase(config, token, state);

      // If Supabase rejected a stale session JWT, force-refresh once and retry
      if (res.status === 401 && usedSessionToken) {
        session = await getOrRefreshAuthSession(true);
        if (session && session.access_token) {
          token = session.access_token;
          res = await writePortfolioDataToSupabase(config, token, state);
        }
      }

      if (res.ok) {
        updateSupabaseStatusBadge(true, "Supabase Synced");
        if (!silent) showToast("Synchronized with Supabase Cloud Database! ☁️", "success");
        return true;
      } else {
        const errMessage = await parseSupabaseError(res);
        console.warn("Supabase sync failed:", res.status, errMessage);
        updateSupabaseStatusBadge(false, "Supabase Error");
        if (!silent) {
          if (res.status === 401 || res.status === 403) {
            setAuthenticated(false);
            showToast(`Session expired (${res.status}): ${errMessage}. Please log in again.`, "error");
          } else {
            showToast(`Supabase sync failed (${res.status}): ${errMessage}`, "error");
          }
        }
        return false;
      }
    } catch (err) {
      console.warn("Supabase network error:", err);
      updateSupabaseStatusBadge(false, "Supabase Offline");
      if (!silent) showToast("Supabase network error: " + err.message, "error");
      return false;
    }
  }

  async function fetchFromSupabase() {
    const config = getSupabaseConfig();
    if (!config.url || !config.key) return null;

    try {
      const endpoint = `${config.url.replace(/\/+$/, "")}/rest/v1/portfolio_data?id=eq.main&select=*`;
      const res = await fetch(endpoint, {
        headers: {
          "apikey": config.key,
          "Authorization": `Bearer ${config.key}`
        }
      });
      if (res.ok) {
        const rows = await res.json();
        if (rows && rows.length > 0 && rows[0].data) {
          updateSupabaseStatusBadge(true, "Supabase Cloud");
          return rows[0].data;
        }
      }
    } catch (err) {
      console.warn("Could not fetch from Supabase:", err);
      updateSupabaseStatusBadge(false, "Supabase Offline");
    }
    return null;
  }

  // Master State
  let state = {
    general: {},
    about: {},
    projects: [],
    resume: {},
    blog: [],
  };

  let editingProjectIndex = -1;
  let pendingImageUploads = {};
  try {
    const savedPending = localStorage.getItem("samarth_pending_images");
    if (savedPending) pendingImageUploads = JSON.parse(savedPending);
  } catch (e) {}

  function persistPendingImages() {
    try {
      localStorage.setItem("samarth_pending_images", JSON.stringify(pendingImageUploads));
    } catch (e) {}
  }

  // DOM Elements
  const tabLinks = document.querySelectorAll(".admin-nav-link");
  const tabPanes = document.querySelectorAll(".tab-pane");
  const toastContainer = document.getElementById("toast-container");

  // Show Toast
  function showToast(message, type = "success") {
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    const icon =
      type === "success"
        ? "fa-check-circle"
        : type === "error"
        ? "fa-triangle-exclamation"
        : "fa-circle-info";
    toast.innerHTML = `<i class="fas ${icon}"></i> <span>${escapeHtml(message)}</span>`;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateX(50px)";
      toast.style.transition = "all 0.25s ease";
      setTimeout(() => toast.remove(), 250);
    }, 3200);
  }

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  // =========================================================================
  // AUTHENTICATION & LOGIN GATE
  // =========================================================================
  const AUTH_KEY = "samarth_admin_auth";
  const loginForm = document.getElementById("admin-login-form");
  const loginError = document.getElementById("login-error-alert");
  const usernameInput = document.getElementById("login-username");
  const passwordInput = document.getElementById("login-password");
  const btnTogglePass = document.getElementById("btn-toggle-login-pass");
  const passIcon = document.getElementById("pass-toggle-icon");
  const btnLogout = document.getElementById("btn-logout");

  function setAuthenticated(isAuth) {
    if (isAuth) {
      sessionStorage.setItem(AUTH_KEY, "true");
      document.documentElement.classList.add("is-authenticated");
    } else {
      sessionStorage.removeItem(AUTH_KEY);
      setAuthSession(null);
      document.documentElement.classList.remove("is-authenticated");
    }
  }

  // Password Visibility Toggle
  if (btnTogglePass && passwordInput) {
    btnTogglePass.addEventListener("click", () => {
      const isPass = passwordInput.type === "password";
      passwordInput.type = isPass ? "text" : "password";
      if (passIcon) {
        passIcon.className = isPass ? "fas fa-eye-slash" : "fas fa-eye";
      }
    });
  }

  // Handle Login Submission via Supabase Auth
  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const emailVal = (usernameInput?.value || "").trim();
      const passVal = (passwordInput?.value || "").trim();
      const btnSubmit = document.getElementById("btn-login-submit");
      const origHtml = btnSubmit ? btnSubmit.innerHTML : "";

      if (!emailVal || !passVal) {
        if (loginError) {
          loginError.style.display = "flex";
          const errText = document.getElementById("login-error-text");
          if (errText) errText.textContent = "Please enter both Supabase Admin Email and Password.";
        }
        return;
      }

      try {
        if (btnSubmit) {
          btnSubmit.disabled = true;
          btnSubmit.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Authenticating...`;
        }

        const loginRes = await signInAdminWithSupabase(emailVal, passVal);
        if (loginRes.success) {
          if (loginError) loginError.style.display = "none";
          setAuthenticated(true);
          showToast(`Welcome back, ${loginRes.user?.email || "Admin"}!`, "success");
          await loadInitialData();
          if (typeof renderAllTabs === "function") renderAllTabs();
          if (typeof updateCounters === "function") updateCounters();
        } else {
          if (loginError) {
            loginError.style.display = "flex";
            const errText = document.getElementById("login-error-text");
            if (errText) errText.textContent = `Access Denied: ${loginRes.error}`;
            loginError.classList.remove("login-shake");
            void loginError.offsetWidth;
            loginError.classList.add("login-shake");
          }
          if (passwordInput) {
            passwordInput.value = "";
            passwordInput.focus();
          }
        }
      } catch (err) {
        if (loginError) {
          loginError.style.display = "flex";
          const errText = document.getElementById("login-error-text");
          if (errText) errText.textContent = "Authentication error: " + err.message;
        }
      } finally {
        if (btnSubmit) {
          btnSubmit.disabled = false;
          btnSubmit.innerHTML = origHtml;
        }
      }
    });
  }

  // Handle Logout
  if (btnLogout) {
    btnLogout.addEventListener("click", async () => {
      if (confirm("Are you sure you want to log out from Admin?")) {
        await signOutAdmin();
        setAuthenticated(false);
        if (passwordInput) passwordInput.value = "";
        if (usernameInput) {
          usernameInput.value = "";
          usernameInput.focus();
        }
        if (loginError) loginError.style.display = "none";
        showToast("Logged out successfully.", "info");
      }
    });
  }

  // Auto-verify existing auth session on startup
  (async function verifyStartupAuth() {
    const session = await getOrRefreshAuthSession();
    if (session && session.access_token) {
      setAuthenticated(true);
    } else {
      setAuthenticated(false);
    }
  })();

  // Auto-focus username on load if unauthenticated
  if (sessionStorage.getItem(AUTH_KEY) !== "true") {
    setTimeout(() => {
      if (usernameInput) usernameInput.focus();
    }, 150);
  }

  // Load Data: Always check fresh server data and sync with localStorage
  async function loadInitialData() {
    let serverData = null;
    try {
      const res = await fetch(DATA_URL + "?v=" + Date.now(), { cache: "no-store" });
      if (res.ok) {
        serverData = await res.json();
      }
    } catch (err) {
      console.warn("Failed to fetch fresh server JSON", err);
    }

    let loaded = null;
    try {
      const stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEY);
      if (stored) {
        const local = JSON.parse(stored);
        if (serverData) {
          const serverTime = serverData._updatedAt || 0;
          const localTime = local._updatedAt || 0;
          if (serverTime >= localTime) {
            loaded = serverData;
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(serverData)); } catch(e){}
          } else {
            loaded = local;
          }
        } else {
          loaded = local;
        }
      }
    } catch (e) {
      console.warn("Failed to parse localStorage data", e);
    }

    if (!loaded && serverData) {
      loaded = serverData;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(serverData)); } catch(e){}
    }

    // Always attempt fresh sync from Supabase Cloud
    try {
      const supabaseData = await fetchFromSupabase();
      if (supabaseData) {
        const supabaseTime = supabaseData._updatedAt || 0;
        const currentLoadedTime = loaded ? (loaded._updatedAt || 0) : 0;
        if (supabaseTime >= currentLoadedTime || !loaded) {
          loaded = supabaseData;
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(supabaseData)); } catch(e){}
          console.log("Loaded latest state from Supabase Cloud Database!");
        }
      }
    } catch (e) {
      console.warn("Supabase initial fetch bypassed:", e);
    }

    if (loaded) {
      state = loaded;
      if (!Array.isArray(state.projects)) state.projects = [];
      if (!state.resume) state.resume = {};
      if (!state.about) state.about = {};
      if (!state.general) state.general = {};
      if (!Array.isArray(state.blog)) state.blog = [];
    }

    renderAllTabs();
    updateCounters();
  }

  // Navigation / Tabs
  tabLinks.forEach((link) => {
    link.addEventListener("click", () => {
      const targetTabId = link.getAttribute("data-tab");
      tabLinks.forEach((l) => l.classList.remove("active"));
      tabPanes.forEach((p) => p.classList.remove("active"));
      link.classList.add("active");
      const targetPane = document.getElementById(targetTabId);
      if (targetPane) targetPane.classList.add("active");
      document.body.classList.remove("mobile-sidebar-open");
      window.scrollTo({ top: 0, behavior: "smooth" });

      if (targetTabId === "tab-media") {
        renderMediaGallery();
      }
      if (targetTabId === "tab-themes") {
        renderThemesTab();
      }
    });
  });

  // Sidebar Collapse / Toggle (Desktop Collapse + Universal Mobile Slide-Out Drawer)
  function initSidebarToggle() {
    const btnToggle = document.getElementById("btn-toggle-sidebar");
    const btnCollapseInner = document.getElementById("btn-collapse-sidebar-inner");
    const btnCloseMobile = document.getElementById("btn-close-sidebar-mobile");
    const mobileBackdrop = document.getElementById("sidebar-mobile-backdrop");
    const SIDEBAR_PREF_KEY = "samarth_admin_sidebar_collapsed";

    function isMobileViewport() {
      return window.innerWidth <= 900;
    }

    function setMobileSidebarOpen(open) {
      document.body.classList.toggle("mobile-sidebar-open", Boolean(open));
      if (btnToggle) {
        btnToggle.setAttribute("aria-expanded", open ? "true" : "false");
      }
    }

    function setSidebarCollapsed(collapsed) {
      if (collapsed) {
        document.body.classList.add("sidebar-collapsed");
        document.documentElement.classList.add("sidebar-collapsed");
        if (btnToggle) {
          btnToggle.classList.add("active");
          btnToggle.title = "Expand Sidebar (Ctrl+B)";
        }
      } else {
        document.body.classList.remove("sidebar-collapsed");
        document.documentElement.classList.remove("sidebar-collapsed");
        if (btnToggle) {
          btnToggle.classList.remove("active");
          btnToggle.title = "Collapse Sidebar (Ctrl+B)";
        }
      }
      try {
        localStorage.setItem(SIDEBAR_PREF_KEY, collapsed ? "true" : "false");
      } catch (e) {}
    }

    const isInitiallyCollapsed = localStorage.getItem(SIDEBAR_PREF_KEY) === "true";
    if (isInitiallyCollapsed) {
      setSidebarCollapsed(true);
    }

    if (btnToggle) {
      btnToggle.addEventListener("click", (e) => {
        if (isMobileViewport()) {
          e.stopPropagation();
          setMobileSidebarOpen(!document.body.classList.contains("mobile-sidebar-open"));
          return;
        }
        const isCollapsed = document.body.classList.contains("sidebar-collapsed");
        setSidebarCollapsed(!isCollapsed);
      });
    }

    if (btnCloseMobile) {
      btnCloseMobile.addEventListener("click", () => setMobileSidebarOpen(false));
    }

    if (mobileBackdrop) {
      mobileBackdrop.addEventListener("click", () => setMobileSidebarOpen(false));
    }

    document.addEventListener("click", (e) => {
      if (document.body.classList.contains("mobile-sidebar-open")) {
        const sidebarEl = document.getElementById("admin-sidebar");
        if (sidebarEl && !sidebarEl.contains(e.target) && (!btnToggle || !btnToggle.contains(e.target))) {
          setMobileSidebarOpen(false);
        }
      }
    });

    if (btnCollapseInner) {
      btnCollapseInner.addEventListener("click", () => {
        if (isMobileViewport()) {
          setMobileSidebarOpen(false);
          return;
        }
        setSidebarCollapsed(true);
      });
    }

    // Mobile Notion Blog Articles Drawer
    const btnMobileNotionNav = document.getElementById("btn-mobile-notion-nav");
    const btnCloseNotionNav = document.getElementById("btn-close-notion-nav");
    const notionNavBackdrop = document.getElementById("notion-nav-backdrop");

    if (btnMobileNotionNav) {
      btnMobileNotionNav.addEventListener("click", (e) => {
        e.stopPropagation();
        document.body.classList.toggle("notion-nav-open");
      });
    }
    if (btnCloseNotionNav) {
      btnCloseNotionNav.addEventListener("click", () => document.body.classList.remove("notion-nav-open"));
    }
    if (notionNavBackdrop) {
      notionNavBackdrop.addEventListener("click", () => document.body.classList.remove("notion-nav-open"));
    }

    // Close mobile drawers on resize up to desktop
    window.addEventListener("resize", () => {
      if (window.innerWidth > 900) {
        setMobileSidebarOpen(false);
      }
      if (window.innerWidth > 992) {
        document.body.classList.remove("notion-nav-open");
      }
    });

    // Keyboard shortcut: Ctrl+B / Cmd+B + Escape to close drawers
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        setMobileSidebarOpen(false);
        document.body.classList.remove("notion-nav-open");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        const activeTag = document.activeElement ? document.activeElement.tagName : "";
        if (activeTag === "INPUT" || activeTag === "TEXTAREA" || document.activeElement?.isContentEditable) {
          return;
        }
        e.preventDefault();
        if (isMobileViewport()) {
          setMobileSidebarOpen(!document.body.classList.contains("mobile-sidebar-open"));
          return;
        }
        const isCollapsed = document.body.classList.contains("sidebar-collapsed");
        setSidebarCollapsed(!isCollapsed);
      }
    });
  }
  initSidebarToggle();

  // Counters
  function updateCounters() {
    const projCount = state.projects?.length || 0;
    const navCountProj = document.getElementById("nav-count-projects");
    if (navCountProj) navCountProj.textContent = projCount;
    const titleCountProj = document.getElementById("project-count-title");
    if (titleCountProj) titleCountProj.textContent = projCount;

    const expCount = state.resume?.experience?.length || 0;
    const navCountRes = document.getElementById("nav-count-resume");
    if (navCountRes) navCountRes.textContent = `${expCount} exp`;

    const blogCount = state.blog?.length || 0;
    const navCountBlog = document.getElementById("nav-count-blog");
    if (navCountBlog) navCountBlog.textContent = blogCount;
  }

  // Render All Tabs
  function renderAllTabs() {
    ensureTechLibrary();
    renderTechLibraryPanel();
    renderProjectsList();
    renderResumeTab();
    renderAboutTab();
    renderHeroTab();
    renderBlogTab();
    renderThemesTab();
  }

  // =========================================================================
  // TAB: PORTFOLIO THEMES STUDIO (Extensible Registry)
  // =========================================================================
  const PORTFOLIO_THEMES = [
    {
      id: "neo-brutalist",
      name: "Neo Brutalist",
      badge: "DEFAULT",
      badgeBg: "#facc15",
      description:
        "Retro print-media aesthetic with graph-paper canvas, crisp black outlines, hard drop shadows, crimson red accents, and Light/Dark mode toggle.",
      fonts: "Anton + Space Grotesk + Space Mono",
      colors: ["#f6f3eb", "#ffffff", "#e52521", "#151619", "#facc15"],
      features: ["Bold Borders", "Hard Shadows", "Light & Dark", "Comic Tabs"],
      renderMockup: () => `
        <div class="mockup-neo-nav">
          <span>ABOUT</span><span>PROJECTS</span><span>BLOG</span><span>RESUME</span>
        </div>
        <div class="mockup-neo-hero">
          <div class="mockup-neo-avatar">SH</div>
          <div>
            <div class="mockup-neo-title">SAMARTH HAVELIWALA</div>
            <span class="mockup-neo-btn">EXPLORE PROJECTS →</span>
          </div>
        </div>
        <div class="mockup-neo-cards">
          <div class="mockup-neo-card"><div class="m-bar"></div><div class="m-tag"></div></div>
          <div class="mockup-neo-card"><div class="m-bar"></div><div class="m-tag"></div></div>
          <div class="mockup-neo-card"><div class="m-bar"></div><div class="m-tag"></div></div>
        </div>`,
    },
    {
      id: "gazi-dark",
      name: "Gazi Dark",
      badge: "NEW // EXTRACTED",
      badgeBg: "#64ffda",
      description:
        "Flat dark editorial interface on deep navy canvas (#0a192f) with elevated slate cards (#112240), mint teal accent (#64ffda), pill shapes, NTR typography, and smooth scroll reveals.",
      fonts: "NTR + Plus Jakarta Sans",
      colors: ["#0a192f", "#112240", "#233554", "#ccd6f6", "#64ffda"],
      features: ["Deep Navy", "Mint Accent", "Pill Geometry", "600ms Reveals"],
      renderMockup: () => `
        <div class="mockup-gazi-nav">
          <span class="mockup-gazi-brand">Samarth</span>
          <div class="mockup-gazi-links">
            <span>About</span><span>Projects</span><span>Blog</span><span>Resume</span>
          </div>
        </div>
        <div class="mockup-gazi-hero">
          <div class="mockup-gazi-avatar">&gt;_</div>
          <div>
            <div class="mockup-gazi-title">hi, <span>samarth</span> here.</div>
            <span class="mockup-gazi-btn">Explore projects</span>
          </div>
        </div>
        <div class="mockup-gazi-cards">
          <div class="mockup-gazi-card"><div class="m-bar"></div><div class="m-tag"></div></div>
          <div class="mockup-gazi-card"><div class="m-bar"></div><div class="m-tag"></div></div>
          <div class="mockup-gazi-card"><div class="m-bar"></div><div class="m-tag"></div></div>
        </div>`,
    },
  ];

  function getActiveSiteThemeId() {
    const raw = state.general && state.general.siteTheme;
    return PORTFOLIO_THEMES.some((t) => t.id === raw) ? raw : "neo-brutalist";
  }

  function renderThemesTab() {
    const grid = document.getElementById("themes-gallery-grid");
    const countBadge = document.getElementById("nav-count-themes");
    const activeNameLabel = document.getElementById("active-theme-name-label");

    const activeId = getActiveSiteThemeId();
    const activeTheme = PORTFOLIO_THEMES.find((t) => t.id === activeId) || PORTFOLIO_THEMES[0];

    try {
      const qp = new URLSearchParams(window.location.search).get("previewTheme");
      if (!qp) {
        document.documentElement.setAttribute("data-site-theme", activeId);
        localStorage.setItem("samarth_site_theme", activeId);
      }
    } catch (e) {}

    if (countBadge) countBadge.textContent = String(PORTFOLIO_THEMES.length);
    if (activeNameLabel) activeNameLabel.textContent = activeTheme.name;
    if (!grid) return;

    grid.innerHTML = PORTFOLIO_THEMES.map((theme) => {
      const isActive = theme.id === activeId;
      const swatchesHtml = theme.colors
        .map(
          (hex) =>
            `<span class="theme-swatch-dot" style="background: ${escapeHtml(hex)};" title="${escapeHtml(hex)}"></span>`
        )
        .join("");
      const featuresHtml = theme.features
        .map((f) => `<span>${escapeHtml(f)}</span>`)
        .join("");

      return `
        <article class="theme-studio-card ${isActive ? "is-active" : ""}" data-theme-id="${escapeHtml(theme.id)}">
          <div class="theme-preview-stage mockup-${escapeHtml(theme.id)}">
            ${isActive ? `<span class="theme-active-ribbon"><i class="fas fa-circle-check"></i> ACTIVE ON SITE</span>` : ""}
            ${theme.renderMockup()}
          </div>
          <div class="theme-studio-body">
            <div class="theme-studio-title-row">
              <h3>${escapeHtml(theme.name)}</h3>
              <span class="theme-badge-tag" style="background: ${escapeHtml(theme.badgeBg)};">${escapeHtml(theme.badge)}</span>
            </div>
            <p class="theme-studio-desc">${escapeHtml(theme.description)}</p>
            <div class="theme-swatches-row">
              ${swatchesHtml}
              <span class="theme-meta-label"><i class="fas fa-font"></i> ${escapeHtml(theme.fonts)}</span>
            </div>
            <div class="theme-feature-pills">${featuresHtml}</div>
            <div class="theme-card-actions">
              <a href="/?previewTheme=${encodeURIComponent(theme.id)}" target="_blank" class="btn btn-sm">
                <i class="fas fa-eye"></i> Preview ↗
              </a>
              ${
                isActive
                  ? `<button type="button" class="btn btn-sm" disabled style="background: #24b47e; color: #000; opacity: 1; cursor: default;">
                      <i class="fas fa-check"></i> Currently Active
                    </button>`
                  : `<button type="button" class="btn btn-sm btn-primary btn-activate-theme" data-theme-id="${escapeHtml(theme.id)}">
                      <i class="fas fa-wand-magic-sparkles"></i> Activate Theme
                    </button>`
              }
            </div>
          </div>
        </article>`;
    }).join("");

    grid.querySelectorAll(".btn-activate-theme").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const themeId = btn.getAttribute("data-theme-id");
        const targetTheme = PORTFOLIO_THEMES.find((t) => t.id === themeId);
        if (!targetTheme) return;

        if (!state.general) state.general = {};
        const prevThemeId = state.general.siteTheme || "neo-brutalist";
        state.general.siteTheme = themeId;

        btn.disabled = true;
        btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Applying...`;

        const saved = await performMasterSave();
        if (saved) {
          try {
            localStorage.setItem("samarth_site_theme", themeId);
          } catch (e) {}
          document.documentElement.setAttribute("data-site-theme", themeId);
          showToast(`✨ Switched live site theme to "${targetTheme.name}"!`, "success");
          renderThemesTab();
        } else {
          state.general.siteTheme = prevThemeId;
          document.documentElement.setAttribute("data-site-theme", prevThemeId);
          renderThemesTab();
        }
      });
    });
  }

  window.addEventListener("storage", (e) => {
    if (e.key === "samarth_site_theme" && e.newValue && PORTFOLIO_THEMES.some((t) => t.id === e.newValue)) {
      if (!new URLSearchParams(window.location.search).get("previewTheme")) {
        document.documentElement.setAttribute("data-site-theme", e.newValue);
        if (!state.general) state.general = {};
        state.general.siteTheme = e.newValue;
        renderThemesTab();
      }
    }
  });

  // =========================================================================
  // TAB 1: PROJECTS
  // =========================================================================

  function renderProjectsList(filterQuery = "") {
    const container = document.getElementById("projects-list-container");
    if (!container) return;

    const filtered = (state.projects || []).filter((p) => {
      if (!filterQuery) return true;
      const q = filterQuery.toLowerCase();
      return (
        (p.title && p.title.toLowerCase().includes(q)) ||
        (p.description && p.description.toLowerCase().includes(q))
      );
    });

    if (filtered.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; padding: 40px; color: var(--text-muted); font-family: var(--font-mono);">
          <i class="fas fa-box-open fa-2x" style="margin-bottom: 8px;"></i>
          <p>No projects match your query.</p>
        </div>`;
      return;
    }

    container.innerHTML = filtered
      .map((proj, idx) => {
        const actualIndex = state.projects.indexOf(proj);
        const techHtml = Array.isArray(proj.tech)
          ? proj.tech
              .map(
                (t) =>
                  `<span class="tech-tag"><i class="${escapeHtml(t.icon || "fas fa-code")}"></i> ${escapeHtml(
                    t.name
                  )}</span>`
              )
              .join("")
          : "";

        return `
        <div class="project-item-card" data-index="${actualIndex}">
          <div class="item-thumb-wrapper">
            <img class="item-thumb" src="${escapeHtml(proj.image?.startsWith("/") ? proj.image : (proj.image?.startsWith("http") || proj.image?.startsWith("data:") ? proj.image : `/${proj.image || "assets/projects/pishot.png"}`))}" alt="${escapeHtml(
          proj.title
        )}" onerror="this.src='/assets/projects/pishot.png'" />
          </div>
          <div class="item-info">
            <div class="item-title-row">
              <span class="item-title">${escapeHtml(proj.title)}</span>
              ${
                proj.visitUrl
                  ? `<a href="${escapeHtml(
                      proj.visitUrl
                    )}" target="_blank" class="btn btn-sm" style="padding: 2px 8px; font-size: 11px;">${escapeHtml(
                      proj.visitLabel || "Visit"
                    )} <i class="fas fa-external-link-alt"></i></a>`
                  : ""
              }
              ${
                proj.sourceUrl
                  ? `<a href="${escapeHtml(
                      proj.sourceUrl
                    )}" target="_blank" class="btn btn-sm" style="padding: 2px 8px; font-size: 11px;"><i class="fab fa-github"></i> Source</a>`
                  : ""
              }
            </div>
            <div class="item-desc-snippet">${proj.description}</div>
            <div class="item-tech-tags">${techHtml}</div>
          </div>
          <div class="item-actions">
            <button type="button" class="btn btn-sm btn-reorder-proj-up" data-index="${actualIndex}" title="Move Up" ${
          actualIndex === 0 ? "disabled style='opacity: 0.3; cursor: not-allowed;'" : ""
        }><i class="fas fa-arrow-up"></i></button>
            <button type="button" class="btn btn-sm btn-reorder-proj-down" data-index="${actualIndex}" title="Move Down" ${
          actualIndex === state.projects.length - 1
            ? "disabled style='opacity: 0.3; cursor: not-allowed;'"
            : ""
        }><i class="fas fa-arrow-down"></i></button>
            <button type="button" class="btn btn-sm btn-yellow btn-edit-proj" data-index="${actualIndex}" title="Edit Project"><i class="fas fa-pen"></i></button>
            <button type="button" class="btn btn-sm btn-danger btn-delete-proj" data-index="${actualIndex}" title="Delete Project"><i class="fas fa-trash"></i></button>
          </div>
        </div>`;
      })
      .join("");

    attachProjectItemListeners();
  }

  function attachProjectItemListeners() {
    document.querySelectorAll(".btn-edit-proj").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-index"), 10);
        openProjectModal(idx);
      });
    });

    document.querySelectorAll(".btn-delete-proj").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = parseInt(btn.getAttribute("data-index"), 10);
        const proj = state.projects[idx];
        if (confirm(`Are you sure you want to delete "${proj.title}"?`)) {
          const snapshot = state.projects.slice();
          state.projects.splice(idx, 1);
          renderProjectsList();
          updateCounters();
          const saved = await performMasterSave();
          if (saved) {
            showToast(`Deleted "${proj.title}"`, "info");
          } else {
            state.projects = snapshot;
            renderProjectsList();
            updateCounters();
          }
        }
      });
    });

    document.querySelectorAll(".btn-reorder-proj-up").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = parseInt(btn.getAttribute("data-index"), 10);
        if (idx > 0) {
          const snapshot = state.projects.slice();
          const temp = state.projects[idx];
          state.projects[idx] = state.projects[idx - 1];
          state.projects[idx - 1] = temp;
          renderProjectsList();
          const saved = await performMasterSave();
          if (!saved) {
            state.projects = snapshot;
            renderProjectsList();
          }
        }
      });
    });

    document.querySelectorAll(".btn-reorder-proj-down").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = parseInt(btn.getAttribute("data-index"), 10);
        if (idx < state.projects.length - 1) {
          const snapshot = state.projects.slice();
          const temp = state.projects[idx];
          state.projects[idx] = state.projects[idx + 1];
          state.projects[idx + 1] = temp;
          renderProjectsList();
          const saved = await performMasterSave();
          if (!saved) {
            state.projects = snapshot;
            renderProjectsList();
          }
        }
      });
    });
  }

  // Project Search
  const searchInput = document.getElementById("project-search-input");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      renderProjectsList(e.target.value.trim());
    });
  }

  // =========================================================================
  // REUSABLE TECH STACK & LANGUAGES LIBRARY + VISUAL ICON PICKER
  // =========================================================================
  const DEFAULT_TECH_LIBRARY = [
    { id: "html", name: "HTML", icon: "fab fa-html5" },
    { id: "css", name: "CSS", icon: "fab fa-css3-alt" },
    { id: "javascript", name: "JavaScript", icon: "fab fa-js" },
    { id: "typescript", name: "TypeScript", icon: "fas fa-code" },
    { id: "react", name: "React", icon: "fab fa-react" },
    { id: "nodejs", name: "Node.js", icon: "fab fa-node-js" },
    { id: "express", name: "Express", icon: "fas fa-server" },
    { id: "php", name: "PHP", icon: "fab fa-php" },
    { id: "python", name: "Python", icon: "fab fa-python" },
    { id: "supabase", name: "Supabase", icon: "fas fa-bolt" },
    { id: "firebase", name: "Firebase", icon: "fas fa-fire" },
    { id: "mysql", name: "MySQL", icon: "fas fa-database" },
    { id: "mongodb", name: "MongoDB", icon: "fas fa-leaf" },
    { id: "bootstrap", name: "Bootstrap", icon: "fab fa-bootstrap" },
    { id: "tailwind", name: "Tailwind", icon: "fas fa-wind" },
    { id: "vite", name: "Vite", icon: "fas fa-bolt" },
    { id: "vuejs", name: "Vue.js", icon: "fab fa-vuejs" },
    { id: "java", name: "Java", icon: "fab fa-java" },
    { id: "csharp", name: "C#", icon: "fas fa-hashtag" },
    { id: "dotnet", name: "ASP.NET", icon: "fas fa-window-maximize" },
    { id: "unity", name: "Unity", icon: "fab fa-unity" },
    { id: "raspberry-pi", name: "Raspberry Pi", icon: "fab fa-raspberry-pi" },
    { id: "arduino", name: "Arduino", icon: "fas fa-microchip" },
    { id: "git", name: "Git", icon: "fab fa-git-alt" },
    { id: "github", name: "GitHub", icon: "fab fa-github" },
    { id: "docker", name: "Docker", icon: "fab fa-docker" },
    { id: "npm", name: "npm", icon: "fab fa-npm" },
  ];

  // Curated verified Font Awesome 6.4.0 icons for the Visual Icon Picker
  const ICON_PICKER_CATALOG = [
    { icon: "fab fa-html5", label: "HTML5", keywords: "html markup web frontend" },
    { icon: "fab fa-css3-alt", label: "CSS3", keywords: "css style design frontend" },
    { icon: "fab fa-js", label: "JavaScript", keywords: "js javascript ecmascript web" },
    { icon: "fab fa-react", label: "React", keywords: "react jsx frontend next" },
    { icon: "fab fa-node-js", label: "Node.js", keywords: "node nodejs backend js" },
    { icon: "fab fa-node", label: "Node Alt", keywords: "node nodejs backend" },
    { icon: "fab fa-php", label: "PHP", keywords: "php backend laravel web" },
    { icon: "fab fa-python", label: "Python", keywords: "python py django flask ai" },
    { icon: "fab fa-java", label: "Java", keywords: "java jvm spring coffee" },
    { icon: "fab fa-vuejs", label: "Vue.js", keywords: "vue vuex nuxt frontend" },
    { icon: "fab fa-angular", label: "Angular", keywords: "angular ts frontend" },
    { icon: "fab fa-bootstrap", label: "Bootstrap", keywords: "bootstrap css ui" },
    { icon: "fab fa-sass", label: "Sass", keywords: "sass scss css" },
    { icon: "fab fa-laravel", label: "Laravel", keywords: "laravel php backend" },
    { icon: "fab fa-unity", label: "Unity", keywords: "unity game gamedev csharp" },
    { icon: "fab fa-rust", label: "Rust", keywords: "rust systems" },
    { icon: "fab fa-golang", label: "Go", keywords: "go golang backend" },
    { icon: "fab fa-swift", label: "Swift", keywords: "swift ios apple" },
    { icon: "fab fa-android", label: "Android", keywords: "android kotlin mobile" },
    { icon: "fab fa-apple", label: "iOS/Apple", keywords: "apple ios macos swift" },
    { icon: "fab fa-windows", label: "Windows", keywords: "windows dotnet desktop" },
    { icon: "fab fa-linux", label: "Linux", keywords: "linux ubuntu os server" },
    { icon: "fab fa-raspberry-pi", label: "Raspberry Pi", keywords: "rpi raspberry pi hardware iot" },
    { icon: "fab fa-git-alt", label: "Git", keywords: "git version control" },
    { icon: "fab fa-github", label: "GitHub", keywords: "github repo open source" },
    { icon: "fab fa-gitlab", label: "GitLab", keywords: "gitlab repo ci" },
    { icon: "fab fa-docker", label: "Docker", keywords: "docker container devops" },
    { icon: "fab fa-aws", label: "AWS", keywords: "aws amazon cloud" },
    { icon: "fab fa-google", label: "Google", keywords: "google gcp cloud" },
    { icon: "fab fa-npm", label: "npm", keywords: "npm package node" },
    { icon: "fab fa-yarn", label: "Yarn", keywords: "yarn package" },
    { icon: "fab fa-figma", label: "Figma", keywords: "figma design ui ux" },
    { icon: "fab fa-wordpress", label: "WordPress", keywords: "wordpress cms php" },
    { icon: "fab fa-shopify", label: "Shopify", keywords: "shopify ecommerce" },
    { icon: "fab fa-stripe", label: "Stripe", keywords: "stripe payment" },
    { icon: "fab fa-discord", label: "Discord", keywords: "discord bot" },
    { icon: "fas fa-bolt", label: "Bolt", keywords: "supabase vite fast lightning energy hardware" },
    { icon: "fas fa-database", label: "Database", keywords: "sql mysql postgres sqlite db prisma" },
    { icon: "fas fa-leaf", label: "MongoDB", keywords: "mongodb mongo nosql leaf" },
    { icon: "fas fa-fire", label: "Firebase", keywords: "firebase firestore google" },
    { icon: "fas fa-server", label: "Server", keywords: "express backend api self-host vps" },
    { icon: "fas fa-cloud", label: "Cloud", keywords: "cloud vercel netlify railway deploy" },
    { icon: "fas fa-code", label: "Code", keywords: "code typescript c cpp generic dev" },
    { icon: "fas fa-terminal", label: "Terminal", keywords: "cli bash shell script" },
    { icon: "fas fa-hashtag", label: "C#", keywords: "csharp c# dotnet" },
    { icon: "fas fa-wind", label: "Tailwind", keywords: "tailwind css utility" },
    { icon: "fas fa-microchip", label: "Hardware", keywords: "arduino esp32 microchip iot embedded" },
    { icon: "fas fa-robot", label: "AI / Robot", keywords: "ai ml robotics automation bot" },
    { icon: "fas fa-brain", label: "ML / LLM", keywords: "ai machine learning neural llm gemini" },
    { icon: "fas fa-gamepad", label: "Game Dev", keywords: "game gamedev phaser godot pygame" },
    { icon: "fas fa-mobile-screen", label: "Mobile", keywords: "mobile flutter react-native app" },
    { icon: "fas fa-globe", label: "Web", keywords: "web site url internet" },
    { icon: "fas fa-cube", label: "3D / Pkg", keywords: "nextjs threejs blender 3d cube" },
    { icon: "fas fa-cubes", label: "Modules", keywords: "microservices architecture sdk" },
    { icon: "fas fa-plug", label: "Plugin/API", keywords: "api rest graphql webhook plugin adobe" },
    { icon: "fas fa-shield-halved", label: "Security", keywords: "auth security jwt oauth rls" },
    { icon: "fas fa-rocket", label: "Astro/Launch", keywords: "astro launch deploy rocket" },
    { icon: "fas fa-camera", label: "Camera", keywords: "camera vision opencv photo" },
    { icon: "fas fa-chart-line", label: "Analytics", keywords: "chart analytics data dashboard" },
    { icon: "fas fa-palette", label: "Design", keywords: "design ui ux css art" },
    { icon: "fas fa-layer-group", label: "Fullstack", keywords: "fullstack stack layers" },
    { icon: "fas fa-gears", label: "Automation", keywords: "automation workflow gears engine" },
    { icon: "fas fa-window-maximize", label: "Desktop/UI", keywords: "aspnet desktop electron app" },
    { icon: "fas fa-box", label: "Package", keywords: "package build bundle tool" },
    { icon: "fas fa-wrench", label: "Tooling", keywords: "tool config utility wrench" },
    { icon: "fas fa-tag", label: "Tag", keywords: "tag label topic" },
  ];

  function slugifyTechId(name) {
    return String(name || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `tech-${Date.now()}`;
  }

  function suggestTechIcon(rawName) {
    const k = String(rawName || "").toLowerCase().replace(/[^a-z0-9#+.]/g, "");
    if (!k) return "fas fa-code";
    const map = [
      [/^html/, "fab fa-html5"],
      [/^css|^scss/, "fab fa-css3-alt"],
      [/^sass/, "fab fa-sass"],
      [/^js$|^javascript|^ecmascript/, "fab fa-js"],
      [/^ts$|^typescript/, "fas fa-code"],
      [/^react/, "fab fa-react"],
      [/^node/, "fab fa-node-js"],
      [/^express/, "fas fa-server"],
      [/^next/, "fas fa-cube"],
      [/^astro/, "fas fa-rocket"],
      [/^vite/, "fas fa-bolt"],
      [/^vue|^nuxt/, "fab fa-vuejs"],
      [/^angular/, "fab fa-angular"],
      [/^php/, "fab fa-php"],
      [/^laravel/, "fab fa-laravel"],
      [/^python|^py$|^django|^flask|^kmk/, "fab fa-python"],
      [/^supa|^superb/, "fas fa-bolt"],
      [/^fire/, "fas fa-fire"],
      [/^mysql|^sql|^postgres|^sqlite|^prisma|^db$|^database/, "fas fa-database"],
      [/^mongo|^mogo/, "fas fa-leaf"],
      [/^bootstrap/, "fab fa-bootstrap"],
      [/^tailwind/, "fas fa-wind"],
      [/^unity/, "fab fa-unity"],
      [/^game|^godot|^pygame|^phaser/, "fas fa-gamepad"],
      [/^c#$|^csharp/, "fas fa-hashtag"],
      [/^asp\.?net|^\.net|^dotnet/, "fas fa-window-maximize"],
      [/^java$/, "fab fa-java"],
      [/^rust/, "fab fa-rust"],
      [/^go$|^golang/, "fab fa-golang"],
      [/^swift|^ios/, "fab fa-swift"],
      [/^android|^kotlin/, "fab fa-android"],
      [/^flutter|^mobile/, "fas fa-mobile-screen"],
      [/^rasp|^rpi/, "fab fa-raspberry-pi"],
      [/^arduino|^esp|^micro|^hardware/, "fas fa-microchip"],
      [/^github/, "fab fa-github"],
      [/^gitlab/, "fab fa-gitlab"],
      [/^git/, "fab fa-git-alt"],
      [/^docker/, "fab fa-docker"],
      [/^aws/, "fab fa-aws"],
      [/^npm/, "fab fa-npm"],
      [/^figma/, "fab fa-figma"],
      [/^wordpress/, "fab fa-wordpress"],
      [/^stripe/, "fab fa-stripe"],
      [/^discord/, "fab fa-discord"],
      [/^ai$|^ml$|^llm|^gemini|^openai/, "fas fa-brain"],
      [/^robot/, "fas fa-robot"],
      [/^camera|^opencv/, "fas fa-camera"],
      [/^api|^plugin|^extens|^adobe/, "fas fa-plug"],
      [/^server|^host|^vps/, "fas fa-server"],
      [/^cloud|^vercel|^netlify|^railway/, "fas fa-cloud"],
      [/^linux|^ubuntu/, "fab fa-linux"],
      [/^windows/, "fab fa-windows"],
    ];
    for (const [rx, ic] of map) {
      if (rx.test(k)) return ic;
    }
    return "fas fa-code";
  }

  function ensureTechLibrary() {
    if (!state) return [];
    if (!Array.isArray(state.techLibrary)) {
      state.techLibrary = DEFAULT_TECH_LIBRARY.map((t) => ({ ...t }));
    }
    return state.techLibrary;
  }

  // Shared Visual Icon Picker Modal State
  const modalIconPicker = document.getElementById("modal-tech-icon-picker");
  const iconPickerSearch = document.getElementById("icon-picker-search");
  const iconPickerGrid = document.getElementById("icon-picker-grid");
  const iconPickerCustomInput = document.getElementById("icon-picker-custom-input");
  const iconPickerCustomPreviewI = document.getElementById("icon-picker-custom-preview-i");
  const btnCloseIconPicker = document.getElementById("btn-close-icon-picker");
  const btnApplyCustomIcon = document.getElementById("btn-apply-custom-icon");
  let activeIconPickerCallback = null;
  let activeIconPickerValue = "fas fa-code";

  function renderIconPickerGrid(query = "") {
    if (!iconPickerGrid) return;
    const q = String(query || "").toLowerCase().trim();
    const list = q
      ? ICON_PICKER_CATALOG.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.icon.toLowerCase().includes(q) ||
            item.keywords.toLowerCase().includes(q)
        )
      : ICON_PICKER_CATALOG;

    if (list.length === 0) {
      iconPickerGrid.innerHTML = `<div style="grid-column: 1 / -1; text-align: center; padding: 20px; font-family: var(--font-mono); font-size: 12px; color: var(--text-muted);">No matching icon &mdash; enter any Font Awesome class below.</div>`;
      return;
    }

    iconPickerGrid.innerHTML = list
      .map(
        (item) => `
      <button type="button" class="icon-picker-tile ${item.icon === activeIconPickerValue ? "is-active" : ""}" data-icon="${escapeHtml(item.icon)}" title="${escapeHtml(item.label)} (${escapeHtml(item.icon)})">
        <i class="${escapeHtml(item.icon)}"></i>
        <span>${escapeHtml(item.label)}</span>
      </button>`
      )
      .join("");

    iconPickerGrid.querySelectorAll(".icon-picker-tile").forEach((tile) => {
      tile.addEventListener("click", () => {
        const chosen = tile.getAttribute("data-icon");
        if (typeof activeIconPickerCallback === "function") {
          activeIconPickerCallback(chosen);
        }
        closeTechIconPicker();
      });
    });
  }

  function openTechIconPicker(currentIcon, onSelect) {
    if (!modalIconPicker) return;
    activeIconPickerValue = currentIcon || "fas fa-code";
    activeIconPickerCallback = onSelect;
    if (iconPickerSearch) iconPickerSearch.value = "";
    if (iconPickerCustomInput) iconPickerCustomInput.value = activeIconPickerValue;
    if (iconPickerCustomPreviewI) iconPickerCustomPreviewI.className = activeIconPickerValue;
    renderIconPickerGrid("");
    modalIconPicker.classList.add("is-open");
    setTimeout(() => iconPickerSearch && iconPickerSearch.focus(), 50);
  }

  function closeTechIconPicker() {
    if (!modalIconPicker) return;
    modalIconPicker.classList.remove("is-open");
    activeIconPickerCallback = null;
  }

  if (btnCloseIconPicker) btnCloseIconPicker.addEventListener("click", closeTechIconPicker);
  if (modalIconPicker) {
    modalIconPicker.addEventListener("click", (e) => {
      if (e.target === modalIconPicker) closeTechIconPicker();
    });
  }
  if (iconPickerSearch) {
    iconPickerSearch.addEventListener("input", (e) => renderIconPickerGrid(e.target.value));
  }
  if (iconPickerCustomInput) {
    iconPickerCustomInput.addEventListener("input", (e) => {
      const cls = e.target.value.trim() || "fas fa-code";
      if (iconPickerCustomPreviewI) iconPickerCustomPreviewI.className = cls;
    });
  }
  if (btnApplyCustomIcon) {
    btnApplyCustomIcon.addEventListener("click", () => {
      const cls = (iconPickerCustomInput?.value || "").trim() || "fas fa-code";
      if (typeof activeIconPickerCallback === "function") activeIconPickerCallback(cls);
      closeTechIconPicker();
    });
  }

  // Reusable Tech Stack Library Modal
  const modalTechLibrary = document.getElementById("modal-tech-library");
  const btnOpenTechLibrary = document.getElementById("btn-open-tech-library");
  const btnCloseTechLibraryModal = document.getElementById("btn-close-tech-library-modal");
  const btnDoneTechLibraryModal = document.getElementById("btn-done-tech-library-modal");
  const techLibCountEl = document.getElementById("tech-lib-count");
  const techLibModalCountEl = document.getElementById("tech-lib-modal-count");
  const techLibChipsEl = document.getElementById("tech-library-chips");
  const btnSyncTechFromProjects = document.getElementById("btn-sync-tech-from-projects");
  const techLibNameInput = document.getElementById("tech-lib-name-input");
  const techLibIconBtn = document.getElementById("tech-lib-icon-btn");
  const techLibIconPreview = document.getElementById("tech-lib-icon-preview");
  const techLibIconLabel = document.getElementById("tech-lib-icon-label");
  const techLibAddBtn = document.getElementById("tech-lib-add-btn");
  const techLibCancelEditBtn = document.getElementById("tech-lib-cancel-edit-btn");

  function openTechLibraryModal() {
    ensureTechLibrary();
    renderTechLibraryPanel();
    if (modalTechLibrary) modalTechLibrary.classList.add("is-open");
    setTimeout(() => techLibNameInput && techLibNameInput.focus(), 60);
  }

  function closeTechLibraryModal() {
    if (modalTechLibrary) modalTechLibrary.classList.remove("is-open");
    resetTechLibForm();
  }

  if (btnOpenTechLibrary) btnOpenTechLibrary.addEventListener("click", openTechLibraryModal);
  if (btnCloseTechLibraryModal) btnCloseTechLibraryModal.addEventListener("click", closeTechLibraryModal);
  if (btnDoneTechLibraryModal) btnDoneTechLibraryModal.addEventListener("click", closeTechLibraryModal);
  if (modalTechLibrary) {
    modalTechLibrary.addEventListener("click", (e) => {
      if (e.target === modalTechLibrary) closeTechLibraryModal();
    });
  }

  let techLibSelectedIcon = "fas fa-code";
  let techLibIconManuallyPicked = false;
  let editingTechLibIdx = -1;

  function setTechLibIconUI(iconCls) {
    techLibSelectedIcon = iconCls || "fas fa-code";
    if (techLibIconPreview) techLibIconPreview.className = techLibSelectedIcon;
    if (techLibIconLabel) {
      const found = ICON_PICKER_CATALOG.find((c) => c.icon === techLibSelectedIcon);
      techLibIconLabel.textContent = found ? found.label : "Custom";
    }
  }

  function resetTechLibForm() {
    editingTechLibIdx = -1;
    techLibIconManuallyPicked = false;
    if (techLibNameInput) techLibNameInput.value = "";
    setTechLibIconUI("fas fa-code");
    if (techLibAddBtn) techLibAddBtn.innerHTML = `<i class="fas fa-plus"></i> Add`;
    if (techLibCancelEditBtn) techLibCancelEditBtn.style.display = "none";
  }

  function renderTechLibraryPanel() {
    const lib = ensureTechLibrary();
    if (techLibCountEl) techLibCountEl.textContent = lib.length;
    if (techLibModalCountEl) techLibModalCountEl.textContent = lib.length;
    if (!techLibChipsEl) return;

    if (lib.length === 0) {
      techLibChipsEl.innerHTML = `<div class="tech-selected-empty">Library is empty. Add languages above or click <b>Sync from Projects</b>!</div>`;
      return;
    }

    techLibChipsEl.innerHTML = lib
      .map(
        (item, idx) => `
      <div class="tech-lib-chip" data-lib-idx="${idx}" title="${escapeHtml(item.icon || "fas fa-code")}">
        <i class="chip-icon ${escapeHtml(item.icon || "fas fa-code")}"></i>
        <span>${escapeHtml(item.name)}</span>
        <span class="tech-lib-chip-actions">
          <button type="button" class="btn-edit-lib" data-lib-idx="${idx}" title="Edit name / icon"><i class="fas fa-pen"></i></button>
          <button type="button" class="btn-del-lib" data-lib-idx="${idx}" title="Remove from library"><i class="fas fa-times"></i></button>
        </span>
      </div>`
      )
      .join("");

    techLibChipsEl.querySelectorAll(".btn-edit-lib").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-lib-idx"), 10);
        const item = lib[idx];
        if (!item) return;
        editingTechLibIdx = idx;
        techLibIconManuallyPicked = true;
        if (techLibNameInput) {
          techLibNameInput.value = item.name || "";
          techLibNameInput.focus();
        }
        setTechLibIconUI(item.icon || "fas fa-code");
        if (techLibAddBtn) techLibAddBtn.innerHTML = `<i class="fas fa-check"></i> Update`;
        if (techLibCancelEditBtn) techLibCancelEditBtn.style.display = "inline-flex";
      });
    });

    techLibChipsEl.querySelectorAll(".btn-del-lib").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = parseInt(btn.getAttribute("data-lib-idx"), 10);
        const removed = lib[idx];
        if (!removed) return;
        const snapshot = JSON.parse(JSON.stringify(lib));
        lib.splice(idx, 1);
        if (editingTechLibIdx === idx) resetTechLibForm();
        renderTechLibraryPanel();
        renderModalTechLibraryScroll(document.getElementById("proj-tech-lib-search")?.value || "");
        const ok = await performMasterSave();
        if (!ok) {
          state.techLibrary = snapshot;
          renderTechLibraryPanel();
          renderModalTechLibraryScroll(document.getElementById("proj-tech-lib-search")?.value || "");
        } else {
          showToast(`Removed "${removed.name}" from Tech Library`, "info");
        }
      });
    });
  }

  if (techLibNameInput) {
    techLibNameInput.addEventListener("input", (e) => {
      if (!techLibIconManuallyPicked) {
        setTechLibIconUI(suggestTechIcon(e.target.value));
      }
    });
    techLibNameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        techLibAddBtn?.click();
      }
    });
  }

  if (techLibIconBtn) {
    techLibIconBtn.addEventListener("click", () => {
      openTechIconPicker(techLibSelectedIcon, (chosen) => {
        techLibIconManuallyPicked = true;
        setTechLibIconUI(chosen);
      });
    });
  }

  if (techLibCancelEditBtn) {
    techLibCancelEditBtn.addEventListener("click", resetTechLibForm);
  }

  if (techLibAddBtn) {
    techLibAddBtn.addEventListener("click", async () => {
      const name = (techLibNameInput?.value || "").trim();
      if (!name) {
        showToast("Enter a language or tool name first", "warning");
        techLibNameInput?.focus();
        return;
      }
      const lib = ensureTechLibrary();
      const icon = techLibSelectedIcon || suggestTechIcon(name);
      const snapshot = JSON.parse(JSON.stringify(lib));

      if (editingTechLibIdx >= 0 && lib[editingTechLibIdx]) {
        lib[editingTechLibIdx] = {
          id: slugifyTechId(name),
          name,
          icon,
        };
      } else {
        const exists = lib.find((t) => t.name.toLowerCase() === name.toLowerCase());
        if (exists) {
          exists.name = name;
          exists.icon = icon;
        } else {
          lib.push({ id: slugifyTechId(name), name, icon });
        }
      }

      const wasEdit = editingTechLibIdx >= 0;
      resetTechLibForm();
      renderTechLibraryPanel();
      renderModalTechLibraryScroll(document.getElementById("proj-tech-lib-search")?.value || "");
      const ok = await performMasterSave();
      if (!ok) {
        state.techLibrary = snapshot;
        renderTechLibraryPanel();
      } else {
        showToast(wasEdit ? `Updated "${name}" in Tech Library!` : `Added "${name}" to Tech Library!`, "success");
      }
    });
  }

  if (btnSyncTechFromProjects) {
    btnSyncTechFromProjects.addEventListener("click", async () => {
      const lib = ensureTechLibrary();
      const existing = new Set(lib.map((t) => String(t.name || "").toLowerCase().trim()));
      let addedCount = 0;
      (state.projects || []).forEach((p) => {
        (p.tech || []).forEach((t) => {
          const cleanName = String(t.name || "").trim();
          if (!cleanName) return;
          const lower = cleanName.toLowerCase();
          if (!existing.has(lower)) {
            existing.add(lower);
            const rawIcon = String(t.icon || "").trim();
            const safeIcon = !rawIcon || /mogo-db|express-js/.test(rawIcon) ? suggestTechIcon(cleanName) : rawIcon;
            lib.push({ id: slugifyTechId(cleanName), name: cleanName, icon: safeIcon });
            addedCount++;
          }
        });
      });
      if (addedCount === 0) {
        showToast("All project badges are already in your Tech Library!", "info");
        return;
      }
      renderTechLibraryPanel();
      renderModalTechLibraryScroll(document.getElementById("proj-tech-lib-search")?.value || "");
      await performMasterSave();
      showToast(`Imported ${addedCount} badge(s) from your projects!`, "success");
    });
  }

  // Project Modal
  const modalProject = document.getElementById("modal-project");
  const modalProjectTitle = document.getElementById("modal-project-title");
  const btnAddProject = document.getElementById("btn-add-project");
  const btnCloseModal = document.getElementById("btn-close-project-modal");
  const btnCancelModal = document.getElementById("btn-cancel-project-modal");
  const btnSaveModal = document.getElementById("btn-save-project-modal");

  const projTitle = document.getElementById("proj-title");
  const projDesc = document.getElementById("proj-desc");
  const projImage = document.getElementById("proj-image");
  const projImageFile = document.getElementById("proj-image-file");
  const projSource = document.getElementById("proj-source");
  const projVisit = document.getElementById("proj-visit");
  const projVisitLabel = document.getElementById("proj-visit-label");
  const projTechContainer = document.getElementById("proj-tech-container");
  const projSelectedTechPills = document.getElementById("proj-selected-tech-pills");
  const projSelectedTechCount = document.getElementById("proj-selected-tech-count");
  const projTechLibSearch = document.getElementById("proj-tech-lib-search");
  const projTechLibScroll = document.getElementById("proj-tech-library-scroll");
  const btnClearProjTech = document.getElementById("btn-clear-proj-tech");
  const btnToggleQuickAddTech = document.getElementById("btn-toggle-quick-add-tech");
  const projTechQuickAddRow = document.getElementById("proj-tech-quick-add-row");
  const projQuickTechName = document.getElementById("proj-quick-tech-name");
  const projQuickTechIconBtn = document.getElementById("proj-quick-tech-icon-btn");
  const projQuickTechIconPreview = document.getElementById("proj-quick-tech-icon-preview");
  const btnSaveQuickTech = document.getElementById("btn-save-quick-tech");
  const btnToggleManualTech = document.getElementById("btn-toggle-manual-tech");
  const projTechManualWrap = document.getElementById("proj-tech-manual-wrap");
  const btnAddTech = document.getElementById("btn-add-proj-tech");
  const btnFetchGitHub = document.getElementById("btn-fetch-github-project");
  const btnCaptureSiteScreenshot = document.getElementById("btn-fetch-site-screenshot");
  const btnClearProjImg = document.getElementById("btn-clear-proj-image");

  let modalTechBadges = [];
  let quickAddTechIcon = "fas fa-code";
  let quickAddIconManual = false;

  function openProjectModal(index = -1) {
    ensureTechLibrary();
    editingProjectIndex = index;
    if (projTechLibSearch) projTechLibSearch.value = "";
    if (projTechQuickAddRow) projTechQuickAddRow.style.display = "none";
    if (projTechManualWrap) projTechManualWrap.style.display = "none";
    if (btnToggleManualTech) btnToggleManualTech.setAttribute("aria-expanded", "false");
    quickAddIconManual = false;
    quickAddTechIcon = "fas fa-code";
    if (projQuickTechName) projQuickTechName.value = "";
    if (projQuickTechIconPreview) projQuickTechIconPreview.className = "fas fa-code";

    if (index >= 0 && state.projects[index]) {
      const p = state.projects[index];
      modalProjectTitle.textContent = `Edit Project: ${p.title}`;
      projTitle.value = p.title || "";
      projDesc.value = p.description || "";
      projImage.value = p.image || "";
      projSource.value = p.sourceUrl || "";
      projVisit.value = p.visitUrl || "";
      projVisitLabel.value = p.visitLabel || "Visit";
      modalTechBadges = Array.isArray(p.tech) ? JSON.parse(JSON.stringify(p.tech)) : [];
    } else {
      modalProjectTitle.textContent = "Add New Project";
      projTitle.value = "";
      projDesc.value = "";
      projImage.value = "assets/projects/pishot.png";
      projSource.value = "";
      projVisit.value = "";
      projVisitLabel.value = "Visit";
      modalTechBadges = [];
    }
    renderModalTechBadges();
    updateModalPreview();
    modalProject.classList.add("active");
  }

  function closeProjectModal() {
    modalProject.classList.remove("active");
    editingProjectIndex = -1;
  }

  if (btnAddProject) btnAddProject.addEventListener("click", () => openProjectModal(-1));
  if (btnCloseModal) btnCloseModal.addEventListener("click", closeProjectModal);
  if (btnCancelModal) btnCancelModal.addEventListener("click", closeProjectModal);

  // GitHub Smart Auto-Fetch Logic
  async function fetchGitHubProjectDetails() {
    const rawUrl = (projSource?.value || "").trim();
    if (!rawUrl) {
      showToast("Please enter a GitHub repo URL first (e.g. https://github.com/user/repo)", "warning");
      if (projSource) projSource.focus();
      return;
    }

    const match = rawUrl.match(/github\.com\/([^\/]+)\/([^\/\?#]+)/);
    if (!match) {
      showToast("Invalid GitHub repo URL. Example: https://github.com/samarth163-cloud/Samarthhh", "error");
      return;
    }

    const owner = match[1];
    const repo = match[2].replace(/\.git$/, "");
    const btn = document.getElementById("btn-fetch-github-project");
    const origHtml = btn ? btn.innerHTML : "";
    if (btn) {
      btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Fetching...`;
      btn.disabled = true;
    }

    try {
      showToast(`Fetching details from GitHub (${owner}/${repo})...`, "info");
      const resp = await fetch(`https://api.github.com/repos/${owner}/${repo}`);
      if (!resp.ok) {
        if (resp.status === 404) throw new Error("Repository not found (check URL or if repo is private).");
        if (resp.status === 403) throw new Error("GitHub API rate limit reached. Please edit manually.");
        throw new Error(`GitHub API error HTTP ${resp.status}`);
      }

      const data = await resp.json();

      // 1. Format clean Title
      if (data.name) {
        const cleanName = data.name.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
        projTitle.value = cleanName;
      }

      // 2. Description
      if (data.description) {
        projDesc.value = data.description;
      }

      // 3. Demo / Live URL (homepage)
      if (data.homepage && data.homepage.trim()) {
        projVisit.value = data.homepage.trim();
        if (!projVisitLabel.value || projVisitLabel.value === "Visit") {
          projVisitLabel.value = "Demo";
        }
      }

      // 4. Tech stack badges from language and topics
      const newBadges = [];
      const iconMap = {
        javascript: "fab fa-js",
        typescript: "fas fa-code",
        python: "fab fa-python",
        react: "fab fa-react",
        astro: "fas fa-rocket",
        nextjs: "fas fa-cube",
        nodejs: "fab fa-node-js",
        node: "fab fa-node-js",
        php: "fab fa-php",
        html: "fab fa-html5",
        css: "fab fa-css3-alt",
        supabase: "fas fa-bolt",
        firebase: "fas fa-fire",
        mysql: "fas fa-database",
        sql: "fas fa-database",
        java: "fab fa-java",
        unity: "fab fa-unity",
        csharp: "fas fa-hashtag",
        cpp: "fas fa-code",
        arduino: "fas fa-microchip",
        raspberrypi: "fab fa-raspberry-pi",
        mongodb: "fas fa-leaf",
        git: "fab fa-git-alt",
        docker: "fab fa-docker",
        vue: "fab fa-vuejs",
        flutter: "fas fa-mobile-screen"
      };

      if (data.language) {
        const key = data.language.toLowerCase().replace(/[^a-z0-9]/g, "");
        newBadges.push({
          name: data.language,
          icon: iconMap[key] || "fas fa-code"
        });
      }

      if (Array.isArray(data.topics)) {
        data.topics.slice(0, 5).forEach((top) => {
          const key = top.toLowerCase().replace(/[^a-z0-9]/g, "");
          const formatted = top.charAt(0).toUpperCase() + top.slice(1);
          if (!newBadges.some((b) => b.name.toLowerCase() === formatted.toLowerCase())) {
            newBadges.push({
              name: formatted,
              icon: iconMap[key] || "fas fa-tag"
            });
          }
        });
      }

      if (newBadges.length > 0) {
        modalTechBadges = newBadges;
        renderModalTechBadges();
      }

      // 5. Image Auto-Fetch (Website screenshot or GitHub OpenGraph)
      let fetchedImgUrl = "";
      if (data.homepage && data.homepage.startsWith("http")) {
        fetchedImgUrl = `https://image.thum.io/get/width/1200/crop/800/${data.homepage.trim()}`;
      } else {
        fetchedImgUrl = `https://opengraph.githubassets.com/1/${owner}/${repo}`;
      }

      if (fetchedImgUrl) {
        projImage.value = fetchedImgUrl;
        updateModalPreview(fetchedImgUrl);
      }

      showToast(`✓ Auto-fetched "${data.name}" details & image from GitHub!`, "success");
    } catch (err) {
      console.error("GitHub fetch error:", err);
      showToast(`GitHub fetch notice: ${err.message}`, "error");
    } finally {
      if (btn) {
        btn.innerHTML = origHtml;
        btn.disabled = false;
      }
    }
  }

  if (btnFetchGitHub) {
    btnFetchGitHub.addEventListener("click", fetchGitHubProjectDetails);
  }

  // Capture Live Website Screenshot into Project Image
  if (btnCaptureSiteScreenshot) {
    btnCaptureSiteScreenshot.addEventListener("click", () => {
      const siteUrl = (projVisit?.value || "").trim();
      if (!siteUrl || !siteUrl.startsWith("http")) {
        showToast("Please enter a valid Demo / Live URL first (e.g. https://...)", "warning");
        if (projVisit) projVisit.focus();
        return;
      }
      const screenshotUrl = `https://image.thum.io/get/width/1200/crop/800/${siteUrl}`;
      projImage.value = screenshotUrl;
      updateModalPreview(screenshotUrl);
      showToast("📸 Captured live website screenshot!", "success");
    });
  }

  // Clear / Reset image button
  if (btnClearProjImg) {
    btnClearProjImg.addEventListener("click", () => {
      projImage.value = "assets/projects/pishot.png";
      updateModalPreview("assets/projects/pishot.png");
      showToast("Image reset to default asset", "info");
    });
  }

  // Upload custom image direct from Device (phone/PC) with 0ms local preview & cloud sync
  if (projImageFile) {
    projImageFile.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;

      const previewUrl = URL.createObjectURL(file);
      updateModalPreview(previewUrl);

      try {
        showToast(`Uploading "${file.name}" to Supabase Cloud...`, "info");
        const res = await uploadSupabaseStorageFile(file);
        if (res && res.url) {
          projImage.value = res.url;
          updateModalPreview(res.url);
          showToast("✓ Image uploaded to Cloud Storage & synced everywhere!", "success");
        }
      } catch (err) {
        console.error("Storage upload failed:", err);
        showToast("Cloud image upload failed: " + err.message, "error");
        updateModalPreview(projImage.value || "");
      } finally {
        URL.revokeObjectURL(previewUrl);
      }
    });
  }

  // Tech Badges Builder in Modal (Selected Pills + Scrollable Library + Visual Icon Picker)
  function isTechSelected(name) {
    const target = String(name || "").toLowerCase().trim();
    return modalTechBadges.some((b) => String(b.name || "").toLowerCase().trim() === target);
  }

  function renderModalSelectedTechPills() {
    if (projSelectedTechCount) {
      projSelectedTechCount.textContent = `${modalTechBadges.length} selected`;
    }
    if (!projSelectedTechPills) return;
    if (modalTechBadges.length === 0) {
      projSelectedTechPills.innerHTML = `<span class="tech-selected-empty">No badges selected yet &mdash; click any chip from your list below!</span>`;
      return;
    }
    projSelectedTechPills.innerHTML = modalTechBadges
      .map(
        (t, idx) => `
      <span class="tech-selected-pill">
        <i class="${escapeHtml(t.icon || "fas fa-code")}"></i>
        <span>${escapeHtml(t.name || "Untitled")}</span>
        <button type="button" class="btn-rm-selected-pill" data-pill-idx="${idx}" title="Remove"><i class="fas fa-times"></i></button>
      </span>`
      )
      .join("");

    projSelectedTechPills.querySelectorAll(".btn-rm-selected-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-pill-idx"), 10);
        modalTechBadges.splice(idx, 1);
        renderModalTechBadges();
        updateModalPreview();
      });
    });
  }

  function renderModalTechLibraryScroll(filterQuery = "") {
    if (!projTechLibScroll) return;
    const lib = ensureTechLibrary();
    const q = String(filterQuery || "").toLowerCase().trim();
    const filtered = q
      ? lib.filter((t) => String(t.name || "").toLowerCase().includes(q) || String(t.icon || "").toLowerCase().includes(q))
      : lib;

    if (filtered.length === 0) {
      projTechLibScroll.innerHTML = `<span class="tech-selected-empty">${lib.length === 0 ? "Your library is empty. Use Quick Add New or add languages in the top Tech Library!" : "No match found &mdash; click <b>Quick Add New</b> to add it!"}</span>`;
      return;
    }

    projTechLibScroll.innerHTML = filtered
      .map((item) => {
        const active = isTechSelected(item.name);
        return `
      <button type="button" class="tech-select-chip ${active ? "is-selected" : ""}" data-tech-name="${escapeHtml(item.name)}" data-tech-icon="${escapeHtml(item.icon || "fas fa-code")}">
        <i class="${escapeHtml(item.icon || "fas fa-code")}"></i>
        <span>${escapeHtml(item.name)}</span>
        ${active ? `<i class="fas fa-check chip-check"></i>` : ""}
      </button>`;
      })
      .join("");

    projTechLibScroll.querySelectorAll(".tech-select-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const name = chip.getAttribute("data-tech-name");
        const icon = chip.getAttribute("data-tech-icon") || "fas fa-code";
        const idx = modalTechBadges.findIndex((b) => String(b.name || "").toLowerCase().trim() === name.toLowerCase().trim());
        if (idx >= 0) {
          modalTechBadges.splice(idx, 1);
        } else {
          modalTechBadges.push({ name, icon });
        }
        renderModalTechBadges();
        updateModalPreview();
      });
    });
  }

  function renderModalTechBadges() {
    renderModalSelectedTechPills();
    renderModalTechLibraryScroll(projTechLibSearch?.value || "");

    if (!projTechContainer) return;
    projTechContainer.innerHTML = modalTechBadges
      .map(
        (t, idx) => `
      <div style="display: flex; gap: 8px; align-items: center;" data-tech-idx="${idx}">
        <input type="text" class="form-input modal-tech-name" value="${escapeHtml(
          t.name
        )}" placeholder="Name (e.g. React)" style="flex: 1;" />
        <button type="button" class="btn btn-sm tech-icon-trigger-btn btn-row-pick-icon" data-tech-idx="${idx}" title="Pick icon visually">
          <i class="${escapeHtml(t.icon || "fas fa-code")}"></i>
          <span>Icon</span>
        </button>
        <input type="text" class="form-input modal-tech-icon" value="${escapeHtml(
          t.icon
        )}" placeholder="Icon class" style="width: 150px; font-family: var(--font-mono); font-size: 12px;" />
        <button type="button" class="btn btn-sm btn-danger btn-remove-tech" data-tech-idx="${idx}"><i class="fas fa-times"></i></button>
      </div>`
      )
      .join("");

    projTechContainer.querySelectorAll(".modal-tech-name").forEach((input) => {
      input.addEventListener("input", (e) => {
        const idx = parseInt(input.closest("[data-tech-idx]").getAttribute("data-tech-idx"), 10);
        modalTechBadges[idx].name = e.target.value;
        renderModalSelectedTechPills();
        renderModalTechLibraryScroll(projTechLibSearch?.value || "");
        updateModalPreview();
      });
    });

    projTechContainer.querySelectorAll(".modal-tech-icon").forEach((input) => {
      input.addEventListener("input", (e) => {
        const row = input.closest("[data-tech-idx]");
        const idx = parseInt(row.getAttribute("data-tech-idx"), 10);
        modalTechBadges[idx].icon = e.target.value;
        const iconPreview = row.querySelector(".btn-row-pick-icon i");
        if (iconPreview) iconPreview.className = e.target.value || "fas fa-code";
        renderModalSelectedTechPills();
        updateModalPreview();
      });
    });

    projTechContainer.querySelectorAll(".btn-row-pick-icon").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-tech-idx"), 10);
        const cur = modalTechBadges[idx];
        if (!cur) return;
        openTechIconPicker(cur.icon || "fas fa-code", (chosen) => {
          modalTechBadges[idx].icon = chosen;
          renderModalTechBadges();
          updateModalPreview();
        });
      });
    });

    projTechContainer.querySelectorAll(".btn-remove-tech").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-tech-idx"), 10);
        modalTechBadges.splice(idx, 1);
        renderModalTechBadges();
        updateModalPreview();
      });
    });
  }

  if (projTechLibSearch) {
    projTechLibSearch.addEventListener("input", (e) => renderModalTechLibraryScroll(e.target.value));
  }

  if (btnClearProjTech) {
    btnClearProjTech.addEventListener("click", () => {
      modalTechBadges = [];
      renderModalTechBadges();
      updateModalPreview();
    });
  }

  if (btnToggleQuickAddTech && projTechQuickAddRow) {
    btnToggleQuickAddTech.addEventListener("click", () => {
      const open = projTechQuickAddRow.style.display === "none";
      projTechQuickAddRow.style.display = open ? "flex" : "none";
      if (open && projQuickTechName) {
        if (projTechLibSearch?.value.trim()) {
          projQuickTechName.value = projTechLibSearch.value.trim();
          if (!quickAddIconManual) {
            quickAddTechIcon = suggestTechIcon(projQuickTechName.value);
            if (projQuickTechIconPreview) projQuickTechIconPreview.className = quickAddTechIcon;
          }
        }
        projQuickTechName.focus();
      }
    });
  }

  if (projQuickTechName) {
    projQuickTechName.addEventListener("input", (e) => {
      if (!quickAddIconManual) {
        quickAddTechIcon = suggestTechIcon(e.target.value);
        if (projQuickTechIconPreview) projQuickTechIconPreview.className = quickAddTechIcon;
      }
    });
    projQuickTechName.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        btnSaveQuickTech?.click();
      }
    });
  }

  if (projQuickTechIconBtn) {
    projQuickTechIconBtn.addEventListener("click", () => {
      openTechIconPicker(quickAddTechIcon, (chosen) => {
        quickAddIconManual = true;
        quickAddTechIcon = chosen;
        if (projQuickTechIconPreview) projQuickTechIconPreview.className = chosen;
      });
    });
  }

  if (btnSaveQuickTech) {
    btnSaveQuickTech.addEventListener("click", async () => {
      const name = (projQuickTechName?.value || "").trim();
      if (!name) {
        showToast("Enter a language or tool name first", "warning");
        projQuickTechName?.focus();
        return;
      }
      const icon = quickAddTechIcon || suggestTechIcon(name);
      const lib = ensureTechLibrary();
      const existsInLib = lib.find((t) => t.name.toLowerCase() === name.toLowerCase());
      if (existsInLib) {
        existsInLib.icon = icon;
      } else {
        lib.push({ id: slugifyTechId(name), name, icon });
      }
      if (!isTechSelected(name)) {
        modalTechBadges.push({ name, icon });
      }
      quickAddIconManual = false;
      quickAddTechIcon = "fas fa-code";
      if (projQuickTechName) projQuickTechName.value = "";
      if (projQuickTechIconPreview) projQuickTechIconPreview.className = "fas fa-code";
      if (projTechQuickAddRow) projTechQuickAddRow.style.display = "none";
      renderTechLibraryPanel();
      renderModalTechBadges();
      updateModalPreview();
      await performMasterSave();
      showToast(`Added "${name}" to both project & library!`, "success");
    });
  }

  if (btnToggleManualTech && projTechManualWrap) {
    btnToggleManualTech.addEventListener("click", () => {
      const isHidden = projTechManualWrap.style.display === "none";
      projTechManualWrap.style.display = isHidden ? "block" : "none";
      btnToggleManualTech.setAttribute("aria-expanded", String(isHidden));
    });
  }

  if (btnAddTech) {
    btnAddTech.addEventListener("click", () => {
      modalTechBadges.push({ name: "Tool", icon: "fas fa-code" });
      renderModalTechBadges();
      updateModalPreview();
    });
  }

  // Update Mini Preview & Thumbnail
  function updateModalPreview(overrideSrc = null) {
    const prevImg = document.getElementById("prev-img");
    const prevTitle = document.getElementById("prev-title");
    const prevDesc = document.getElementById("prev-desc");
    const prevTech = document.getElementById("prev-tech");
    const prevVisitTxt = document.getElementById("prev-visit-txt");
    const thumbImg = document.getElementById("proj-thumb-preview");
    const thumbUrlDisplay = document.getElementById("proj-img-url-display");
    const thumbStatus = document.getElementById("proj-img-status");

    const v = overrideSrc || projImage.value || "assets/projects/pishot.png";
    const cleanSrc = v.startsWith("data:") || v.startsWith("http") ? v : (v.startsWith("/") ? v : `/${v}`);

    if (prevImg) prevImg.src = cleanSrc;
    if (thumbImg) thumbImg.src = cleanSrc;
    if (thumbUrlDisplay) {
      thumbUrlDisplay.textContent = v.length > 50 ? v.substring(0, 48) + "..." : v;
    }
    if (thumbStatus) {
      thumbStatus.innerHTML = v.startsWith("data:")
        ? '<i class="fas fa-file-image" style="color: #3b82f6;"></i> Device Uploaded'
        : (v.startsWith("http") ? '<i class="fas fa-circle-check" style="color: #24b47e;"></i> Online / CDN Image' : '<i class="fas fa-folder-check" style="color: #f59e0b;"></i> Local Asset');
    }

    if (prevTitle) prevTitle.textContent = projTitle.value || "Project Title";
    if (prevDesc) prevDesc.innerHTML = projDesc.value || "Project description...";
    if (prevVisitTxt) prevVisitTxt.textContent = projVisitLabel.value || "Visit";

    if (prevTech) {
      prevTech.innerHTML = modalTechBadges
        .map(
          (t) =>
            `<span class="tech-tag"><i class="${escapeHtml(t.icon || "fas fa-code")}"></i> ${escapeHtml(
              t.name
            )}</span>`
        )
        .join("");
    }
  }

  [projTitle, projDesc, projImage, projVisitLabel].forEach((el) => {
    if (el) el.addEventListener("input", () => updateModalPreview());
  });

  // Save Project in Modal (Insert / Update with awaited master save)
  if (btnSaveModal) {
    btnSaveModal.addEventListener("click", async () => {
      const title = projTitle.value.trim();
      const desc = projDesc.value.trim();
      if (!title) {
        showToast("Please enter a project title", "error");
        projTitle.focus();
        return;
      }

      const projectData = {
        id: title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        title: title,
        description: desc,
        image: projImage.value.trim() || "assets/projects/pishot.png",
        sourceUrl: projSource.value.trim(),
        visitUrl: projVisit.value.trim(),
        visitLabel: projVisitLabel.value.trim() || "Visit",
        featured: true,
        tech: modalTechBadges.filter((t) => t.name.trim() !== ""),
      };

      const isEdit = editingProjectIndex >= 0;
      const editIdx = editingProjectIndex;
      const prevProj = isEdit ? state.projects[editIdx] : null;

      if (isEdit) {
        state.projects[editIdx] = projectData;
      } else {
        state.projects.unshift(projectData);
      }

      const saved = await performMasterSave();
      if (saved) {
        closeProjectModal();
        renderProjectsList();
        updateCounters();
        showToast(isEdit ? `Updated "${title}"` : `Added new project "${title}"!`, "success");
      } else {
        // Keep modal open or revert? Revert only if not cached as expired draft
        renderProjectsList();
        updateCounters();
        if (isEdit && prevProj) {
          // Leave updated draft in state so re-login preserves it
        }
      }
    });
  }

  // =========================================================================
  // TAB 2: RESUME
  // =========================================================================

  function renderResumeTab() {
    if (!state.resume) state.resume = {};
    const r = state.resume;
    if (typeof r.visible !== "boolean") r.visible = true;
    if (!r.header) r.header = {};
    if (!Array.isArray(r.header.contacts)) r.header.contacts = [];
    if (!r.sections) {
      r.sections = {
        intro: true,
        stats: true,
        experience: true,
        projects: true,
        education: true,
        recognition: true,
        skills: true
      };
    }
    if (!r.sectionTitles) {
      r.sectionTitles = {
        intro: "Introduction",
        stats: "Stats",
        experience: "Experience",
        projects: "Some of my (cool?) projects",
        education: "Education",
        recognition: "Recognition",
        skills: "Skills"
      };
    }
    if (!r.stats) {
      r.stats = {
        visible: true,
        username: state.about?.hackatimeUser || "Samarth",
        title: "Stats",
        note: "Live coding activity from Hackatime.",
        mode: "auto",
        cards: [
          { label: "Total coding time", value: "656h", detail: "tracked on Hackatime" },
          { label: "Most used language", value: "JavaScript", detail: "79h" },
          { label: "Most used editor", value: "Unity", detail: "172h" },
          { label: "Most worked-on project", value: "Cozy Farm", detail: "35h" }
        ]
      };
    }
    const h = r.header;

    // 1. Master Resume Visibility Switch
    const visToggle = document.getElementById("resume-visibility-toggle");
    const visCard = document.getElementById("resume-vis-card");
    const visBadge = document.getElementById("resume-vis-badge");
    const visSubtag = document.getElementById("resume-vis-subtag");
    const visStateText = document.getElementById("resume-vis-state-text");

    function updateVisUI() {
      const isLive = r.visible !== false;
      if (visToggle) visToggle.checked = isLive;
      if (visCard) visCard.classList.toggle("is-offline", !isLive);
      if (visBadge) {
        visBadge.textContent = isLive ? "PUBLIC // LIVE" : "PRIVATE // OFFLINE";
      }
      if (visSubtag) {
        visSubtag.innerHTML = isLive
          ? '<i class="fas fa-globe"></i> Visible on /resume/ & Navigation'
          : '<i class="fas fa-lock"></i> Hidden from live visitors';
      }
      if (visStateText) {
        visStateText.textContent = isLive ? "DISPLAY: ON" : "DISPLAY: OFF";
      }
    }
    updateVisUI();

    if (visToggle && !visToggle._hasVisBound) {
      visToggle._hasVisBound = true;
      visToggle.addEventListener("change", (e) => {
        r.visible = e.target.checked;
        updateVisUI();
        showToast(
          r.visible ? "Resume is now LIVE on website! 🌐" : "Resume is now set to PRIVATE on website! 🔒",
          r.visible ? "success" : "warning"
        );
      });
    }

    // 2. Header Fields
    const resName = document.getElementById("resume-name");
    const resHeadline = document.getElementById("resume-headline");
    const resEyebrow = document.getElementById("resume-eyebrow");
    const resLocation = document.getElementById("resume-location");
    const resIntro = document.getElementById("resume-intro");
    const resSkills = document.getElementById("resume-skills");

    if (resName) resName.value = h.name || state.general?.name || "";
    if (resHeadline) resHeadline.value = h.headline || "";
    if (resEyebrow) resEyebrow.value = h.eyebrow || "resume.txt";
    if (resLocation) resLocation.value = h.location || "";
    if (resIntro) resIntro.value = r.introduction || "";
    if (resSkills) resSkills.value = r.skills || "";

    // 3. Section Titles
    document.querySelectorAll(".section-title-input").forEach((inp) => {
      const sec = inp.getAttribute("data-section");
      if (sec && r.sectionTitles && r.sectionTitles[sec]) {
        inp.value = r.sectionTitles[sec];
      }
      if (!inp._hasTitleBound) {
        inp._hasTitleBound = true;
        inp.addEventListener("input", (e) => {
          if (!r.sectionTitles) r.sectionTitles = {};
          r.sectionTitles[sec] = e.target.value;
        });
      }
    });

    // 4. Safely Render All Subsections (Isolated with try-catch so nothing ever breaks the tab)
    try { renderResumeContacts(h.contacts || []); } catch (e) { console.error("Contacts error", e); }
    try { renderResumeStatsSection(); } catch (e) { console.error("Stats error", e); }
    try { renderSectionVisibilityToggles(); } catch (e) { console.error("Section toggles error", e); }
    try { renderResumeExperience(r.experience || []); } catch (e) { console.error("Experience error", e); }
    try { renderResumeProjects(r.projects || []); } catch (e) { console.error("Projects error", e); }
    try { renderResumeEducation(r.education || []); } catch (e) { console.error("Education error", e); }
    try { renderResumeRecognition(r.recognition || []); } catch (e) { console.error("Recognition error", e); }
    try { renderResumeDownloadSettings(); } catch (e) { console.error("Download settings error", e); }

    // 5. Action Buttons (Save Top/Bottom, Reset Defaults, Skill Helpers)
    bindResumeActionButtons();
  }

  // Coding Stats Manager (Customizable 4-Card Developer Stats matching reference photo)
  function renderResumeStatsSection() {
    if (!state.resume.stats) {
      state.resume.stats = {
        visible: true,
        username: state.about?.hackatimeUser || "Samarth",
        title: "Stats",
        note: "Live coding activity from Hackatime.",
        mode: "auto",
        cards: [
          { label: "Total coding time", value: "656h", detail: "tracked on Hackatime" },
          { label: "Most used language", value: "JavaScript", detail: "79h" },
          { label: "Most used editor", value: "Unity", detail: "172h" },
          { label: "Most worked-on project", value: "Cozy Farm", detail: "35h" }
        ]
      };
    }

    const stats = state.resume.stats;
    if (!Array.isArray(stats.cards) || stats.cards.length === 0) {
      stats.cards = [
        { label: "Total coding time", value: "656h", detail: "tracked on Hackatime" },
        { label: "Most used language", value: "JavaScript", detail: "79h" },
        { label: "Most used editor", value: "Unity", detail: "172h" },
        { label: "Most worked-on project", value: "Cozy Farm", detail: "35h" }
      ];
    }
    while (stats.cards.length < 4) {
      stats.cards.push({ label: `Card ${stats.cards.length + 1}`, value: "--", detail: "" });
    }

    const sToggle = document.getElementById("resume-stats-visible-toggle");
    const sLabel = document.getElementById("resume-stats-visible-label");
    const sUser = document.getElementById("resume-stats-user");
    const sTitle = document.getElementById("resume-stats-title");
    const sNote = document.getElementById("resume-stats-note");
    const sMode = document.getElementById("resume-stats-mode");
    const btnFetch = document.getElementById("btn-fetch-hackatime-now");

    // Live preview elements
    const prevTitle = document.getElementById("admin-preview-stats-heading");
    const prevNote = document.getElementById("admin-preview-stats-note");

    function updateLivePreview() {
      if (prevTitle) prevTitle.innerHTML = `<span style="color: #e52521; font-size: 0.85rem;">▶</span> ${stats.title || "Stats"}`;
      if (prevNote) prevNote.textContent = stats.note || "Live coding activity from Hackatime.";

      for (let i = 0; i < 4; i++) {
        const c = stats.cards[i] || {};
        const pLabel = document.getElementById(`admin-prev-${i}-label`);
        const pValue = document.getElementById(`admin-prev-${i}-value`);
        const pDetail = document.getElementById(`admin-prev-${i}-detail`);
        if (pLabel) pLabel.textContent = c.label || "";
        if (pValue) pValue.textContent = c.value || "--";
        if (pDetail) pDetail.textContent = c.detail || "";
      }
    }

    function updateStatsUI() {
      const isVis = stats.visible !== false;
      if (sToggle) sToggle.checked = isVis;
      if (sLabel) sLabel.textContent = isVis ? "SHOW ON RESUME" : "HIDDEN";
      const card = document.getElementById("sec-resume-stats");
      if (card) card.classList.toggle("card-section-hidden", !isVis);
      updateLivePreview();
    }

    if (sUser) sUser.value = stats.username || "Samarth";
    if (sTitle) sTitle.value = stats.title || "Stats";
    if (sNote) sNote.value = stats.note || "Live coding activity from Hackatime.";
    if (sMode) sMode.value = stats.mode || "auto";

    // Populate card inputs
    for (let i = 0; i < 4; i++) {
      const c = stats.cards[i] || {};
      const inpLabel = document.getElementById(`stat-card-${i}-label`);
      const inpValue = document.getElementById(`stat-card-${i}-value`);
      const inpDetail = document.getElementById(`stat-card-${i}-detail`);

      if (inpLabel) inpLabel.value = c.label || "";
      if (inpValue) inpValue.value = c.value || "";
      if (inpDetail) inpDetail.value = c.detail || "";

      if (inpLabel && !inpLabel._hasBound) {
        inpLabel._hasBound = true;
        inpLabel.addEventListener("input", (e) => {
          stats.cards[i].label = e.target.value;
          updateLivePreview();
        });
      }
      if (inpValue && !inpValue._hasBound) {
        inpValue._hasBound = true;
        inpValue.addEventListener("input", (e) => {
          stats.cards[i].value = e.target.value;
          updateLivePreview();
        });
      }
      if (inpDetail && !inpDetail._hasBound) {
        inpDetail._hasBound = true;
        inpDetail.addEventListener("input", (e) => {
          stats.cards[i].detail = e.target.value;
          updateLivePreview();
        });
      }
    }

    updateStatsUI();

    if (sToggle && !sToggle._hasBound) {
      sToggle._hasBound = true;
      sToggle.addEventListener("change", (e) => {
        stats.visible = e.target.checked;
        updateStatsUI();
      });
    }
    if (sUser && !sUser._hasBound) {
      sUser._hasBound = true;
      sUser.addEventListener("input", (e) => {
        stats.username = e.target.value;
      });
    }
    if (sTitle && !sTitle._hasBound) {
      sTitle._hasBound = true;
      sTitle.addEventListener("input", (e) => {
        stats.title = e.target.value;
        updateLivePreview();
      });
    }
    if (sNote && !sNote._hasBound) {
      sNote._hasBound = true;
      sNote.addEventListener("input", (e) => {
        stats.note = e.target.value;
        updateLivePreview();
      });
    }
    if (sMode && !sMode._hasBound) {
      sMode._hasBound = true;
      sMode.addEventListener("change", (e) => {
        stats.mode = e.target.value;
      });
    }

    // Live Fetch Button
    if (btnFetch && !btnFetch._hasBound) {
      btnFetch._hasBound = true;
      btnFetch.addEventListener("click", async () => {
        const username = sUser ? sUser.value.trim() : (stats.username || "Samarth");
        const origText = btnFetch.innerHTML;
        btnFetch.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Fetching...`;
        btnFetch.disabled = true;

        try {
          const resp = await fetch(`https://hackatime.hackclub.com/api/summary?user_id=${encodeURIComponent(username)}&interval=all_time`);
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const data = await resp.json();

          const languages = data.languages ?? [];
          const unityLanguage = languages.find(l => l.key?.toLowerCase() === "unity");
          const rankedLanguages = languages.filter(l => l !== unityLanguage);
          const totalSeconds = languages.reduce((sum, l) => sum + (l.total || 0), 0);
          const totalHours = Math.floor(totalSeconds / 3600);

          const getTop = (arr) => Array.isArray(arr) && arr.length > 0 ? [...arr].sort((a,b) => b.total - a.total)[0] : null;
          const topLang = getTop(rankedLanguages);
          const topEd = unityLanguage ? { ...unityLanguage, key: "Unity" } : getTop(data.editors);
          const topProj = getTop(data.projects);

          const formatH = (sec) => {
            const h = Math.floor(sec / 3600);
            return h < 1 ? `${Math.floor(sec / 60)}m` : `${h}h`;
          };

          // Fill Card 0 (Total time)
          stats.cards[0].value = `${totalHours.toLocaleString()}h`;
          stats.cards[0].detail = "tracked on Hackatime";

          // Fill Card 1 (Language)
          if (topLang) {
            stats.cards[1].value = topLang.key;
            stats.cards[1].detail = formatH(topLang.total);
          }

          // Fill Card 2 (Editor)
          if (topEd) {
            stats.cards[2].value = topEd.key;
            stats.cards[2].detail = formatH(topEd.total);
          }

          // Fill Card 3 (Project)
          if (topProj) {
            stats.cards[3].value = topProj.key;
            stats.cards[3].detail = formatH(topProj.total);
          }

          // Update inputs
          for (let i = 0; i < 4; i++) {
            const inpVal = document.getElementById(`stat-card-${i}-value`);
            const inpDet = document.getElementById(`stat-card-${i}-detail`);
            if (inpVal) inpVal.value = stats.cards[i].value;
            if (inpDet) inpDet.value = stats.cards[i].detail;
          }

          updateLivePreview();
          showToast(`✅ Synced stats from Hackatime! Total: ${totalHours}h`, "success");
        } catch (err) {
          console.error("Hackatime fetch error:", err);
          showToast(`❌ Could not fetch from Hackatime: ${err.message}`, "error");
        } finally {
          btnFetch.innerHTML = origText;
          btnFetch.disabled = false;
        }
      });
    }
  }

  // Section Visibility Toggles
  function renderSectionVisibilityToggles() {
    if (!state.resume.sections) state.resume.sections = {};
    const toggles = document.querySelectorAll(".section-vis-toggle");
    toggles.forEach((t) => {
      const sec = t.getAttribute("data-section");
      const isVis = state.resume.sections[sec] !== false;
      t.checked = isVis;
      const card = t.closest(".admin-card");
      if (card) card.classList.toggle("card-section-hidden", !isVis);
      const lbl = t.parentElement.nextElementSibling;
      if (lbl && lbl.classList.contains("switch-label-sm")) {
        lbl.textContent = isVis ? "SHOW ON RESUME" : "HIDDEN";
      }

      if (!t._hasSecBound) {
        t._hasSecBound = true;
        t.addEventListener("change", (e) => {
          const checked = e.target.checked;
          state.resume.sections[sec] = checked;
          const parentCard = t.closest(".admin-card");
          if (parentCard) parentCard.classList.toggle("card-section-hidden", !checked);
          if (lbl) lbl.textContent = checked ? "SHOW ON RESUME" : "HIDDEN";
        });
      }
    });
  }

  // Resume Contacts
  function renderResumeContacts(contacts) {
    const container = document.getElementById("resume-contacts-container");
    if (!container) return;
    container.innerHTML = contacts
      .map(
        (c, idx) => `
      <div class="sub-item-card" style="padding: 10px; margin-bottom: 8px;" data-contact-idx="${idx}">
        <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
          <span style="display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; background: var(--accent-yellow); border: 2px solid var(--border-color); border-radius: 4px; font-size: 14px; color: #000; flex-shrink: 0;" title="${escapeHtml(c.label || 'Link')}">
            <i class="${escapeHtml(c.icon || 'fas fa-link')}"></i>
          </span>
          <input type="text" class="form-input contact-label" value="${escapeHtml(
            c.label
          )}" placeholder="Label (e.g. Email)" style="width: 130px; font-weight: 700;" />
          <input type="text" class="form-input contact-url" value="${escapeHtml(
            c.url
          )}" placeholder="URL (e.g. mailto:...)" style="flex: 2; min-width: 180px;" />
          <input type="text" class="form-input contact-icon" value="${escapeHtml(
            c.icon
          )}" placeholder="Icon class (e.g. fab fa-github)" style="flex: 1; min-width: 140px; font-family: var(--font-mono); font-size: 0.8rem;" />
          <div style="display: flex; gap: 4px;">
            <button type="button" class="btn btn-sm btn-reorder-contact-up" data-contact-idx="${idx}" ${idx === 0 ? "disabled" : ""} title="Move up"><i class="fas fa-arrow-up"></i></button>
            <button type="button" class="btn btn-sm btn-reorder-contact-down" data-contact-idx="${idx}" ${idx === contacts.length - 1 ? "disabled" : ""} title="Move down"><i class="fas fa-arrow-down"></i></button>
            <button type="button" class="btn btn-sm btn-danger btn-remove-contact" data-contact-idx="${idx}" title="Delete link"><i class="fas fa-trash"></i></button>
          </div>
        </div>
      </div>`
      )
      .join("");

    container.querySelectorAll(".contact-label").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-contact-idx]").getAttribute("data-contact-idx"), 10);
        state.resume.header.contacts[idx].label = e.target.value;
      });
    });
    container.querySelectorAll(".contact-url").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-contact-idx]").getAttribute("data-contact-idx"), 10);
        state.resume.header.contacts[idx].url = e.target.value;
      });
    });
    container.querySelectorAll(".contact-icon").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-contact-idx]").getAttribute("data-contact-idx"), 10);
        state.resume.header.contacts[idx].icon = e.target.value;
        const iconPreview = inp.closest("[data-contact-idx]").querySelector("span i");
        if (iconPreview) iconPreview.className = e.target.value || "fas fa-link";
      });
    });
    container.querySelectorAll(".btn-reorder-contact-up").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-contact-idx"), 10);
        if (idx > 0) {
          const temp = state.resume.header.contacts[idx];
          state.resume.header.contacts[idx] = state.resume.header.contacts[idx - 1];
          state.resume.header.contacts[idx - 1] = temp;
          renderResumeContacts(state.resume.header.contacts);
        }
      });
    });
    container.querySelectorAll(".btn-reorder-contact-down").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-contact-idx"), 10);
        if (idx < state.resume.header.contacts.length - 1) {
          const temp = state.resume.header.contacts[idx];
          state.resume.header.contacts[idx] = state.resume.header.contacts[idx + 1];
          state.resume.header.contacts[idx + 1] = temp;
          renderResumeContacts(state.resume.header.contacts);
        }
      });
    });
    container.querySelectorAll(".btn-remove-contact").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-contact-idx"), 10);
        state.resume.header.contacts.splice(idx, 1);
        renderResumeContacts(state.resume.header.contacts);
      });
    });
  }

  const btnAddResumeContact = document.getElementById("btn-add-resume-contact");
  if (btnAddResumeContact) {
    btnAddResumeContact.addEventListener("click", () => {
      if (!state.resume.header) state.resume.header = {};
      if (!Array.isArray(state.resume.header.contacts)) state.resume.header.contacts = [];
      state.resume.header.contacts.push({ label: "New Link", url: "https://", icon: "fas fa-link" });
      renderResumeContacts(state.resume.header.contacts);
    });
  }

  // Resume Global Action Buttons (Save, Presets, Defaults, Skills helpers)
  function bindResumeActionButtons() {
    // Quick Add Preset Buttons
    document.querySelectorAll(".btn-quick-contact").forEach((btn) => {
      if (!btn._hasPresetBound) {
        btn._hasPresetBound = true;
        btn.addEventListener("click", () => {
          const preset = btn.getAttribute("data-preset");
          if (!state.resume.header) state.resume.header = {};
          if (!Array.isArray(state.resume.header.contacts)) state.resume.header.contacts = [];
          const presets = {
            email: { label: "Email", url: "mailto:donsamarth163@gmail.com", icon: "fas fa-envelope" },
            github: { label: "GitHub", url: "https://github.com/samarth163-cloud", icon: "fab fa-github" },
            linkedin: { label: "LinkedIn", url: "https://www.linkedin.com/in/", icon: "fab fa-linkedin" },
            youtube: { label: "YouTube", url: "https://www.youtube.com/", icon: "fab fa-youtube" },
            instagram: { label: "Instagram", url: "https://instagram.com/", icon: "fab fa-instagram" },
            twitter: { label: "X / Twitter", url: "https://x.com/", icon: "fab fa-x-twitter" },
            discord: { label: "Discord", url: "https://discord.gg/", icon: "fab fa-discord" },
            website: { label: "Website", url: "https://", icon: "fas fa-globe" }
          };
          const item = presets[preset] || { label: "Custom Link", url: "https://", icon: "fas fa-link" };
          state.resume.header.contacts.push({ ...item });
          renderResumeContacts(state.resume.header.contacts);
          showToast(`Added ${item.label} contact link!`, "success");
        });
      }
    });

    // Save Resume Buttons
    ["btn-save-resume-top", "btn-save-resume-bottom"].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn && !btn._hasSaveBound) {
        btn._hasSaveBound = true;
        btn.addEventListener("click", () => {
          performMasterSave();
        });
      }
    });

    // Reset Defaults Button
    const btnReset = document.getElementById("btn-reset-resume-default");
    if (btnReset && !btnReset._hasResetBound) {
      btnReset._hasResetBound = true;
      btnReset.addEventListener("click", () => {
        if (confirm("Are you sure you want to restore default resume data? Any unsaved edits will be reset.")) {
          restoreDefaultResumeData();
        }
      });
    }

    // Skill Dot Inserter
    const btnDot = document.getElementById("btn-insert-skill-dot");
    const skillsTextarea = document.getElementById("resume-skills");
    if (btnDot && skillsTextarea && !btnDot._hasDotBound) {
      btnDot._hasDotBound = true;
      btnDot.addEventListener("click", () => {
        const start = skillsTextarea.selectionStart || skillsTextarea.value.length;
        const end = skillsTextarea.selectionEnd || skillsTextarea.value.length;
        const val = skillsTextarea.value;
        skillsTextarea.value = val.substring(0, start) + " · " + val.substring(end);
        skillsTextarea.focus();
        skillsTextarea.selectionStart = skillsTextarea.selectionEnd = start + 3;
        state.resume.skills = skillsTextarea.value;
      });
    }

    // Load Full Stack Helper
    const btnLoadStack = document.getElementById("btn-load-sample-skills");
    if (btnLoadStack && skillsTextarea && !btnLoadStack._hasStackBound) {
      btnLoadStack._hasStackBound = true;
      btnLoadStack.addEventListener("click", () => {
        const fullStack = "JavaScript · TypeScript · Python · C# · C++ · React · Astro · Node.js · HTML/CSS · Unity · Raspberry Pi · Arduino · KiCad · MongoDB · Git/GitHub";
        skillsTextarea.value = fullStack;
        state.resume.skills = fullStack;
        showToast("Full tech stack loaded into skills!", "success");
      });
    }
  }

  function restoreDefaultResumeData() {
    state.resume = {
      visible: true,
      header: {
        name: "Samarth Haveliwala",
        headline: "Developer building open-source software, games and hardware.",
        eyebrow: "resume.txt",
        location: "Surat, Gujarat, India",
        contacts: [
          { label: "Email", url: "mailto:donsamarth163@gmail.com", icon: "fas fa-envelope" },
          { label: "GitHub", url: "https://github.com/samarth163-cloud", icon: "fab fa-github" },
          { label: "LinkedIn", url: "https://www.linkedin.com/", icon: "fab fa-linkedin" },
          { label: "YouTube", url: "https://www.youtube.com/", icon: "fab fa-youtube" },
          { label: "Instagram", url: "https://instagram.com/", icon: "fab fa-instagram" }
        ]
      },
      introduction: "I build open-source software, games, and hardware- from custom cameras and devboards to web platforms. My work spans full-stack development, game development, and hardware prototyping, with projects used by thousands of people across the Hack Club and Rune communities.",
      stats: {
        visible: true,
        username: "Samarth",
        title: "Stats",
        note: "Live coding activity from Hackatime.",
        mode: "auto",
        cards: [
          { label: "Total coding time", value: "656h", detail: "tracked on Hackatime" },
          { label: "Most used language", value: "JavaScript", detail: "79h" },
          { label: "Most used editor", value: "Unity", detail: "172h" },
          { label: "Most worked-on project", value: "Cozy Farm", detail: "35h" }
        ]
      },
      sections: {
        intro: true,
        stats: true,
        experience: true,
        projects: true,
        education: true,
        recognition: true,
        skills: true
      },
      sectionTitles: {
        intro: "Introduction",
        stats: "Stats",
        experience: "Experience",
        projects: "Some of my (cool?) projects",
        education: "Education",
        recognition: "Recognition",
        skills: "Skills"
      },
      skills: "JavaScript · TypeScript · Python · C# · C++ · React · Astro · Node.js · HTML/CSS · Unity · Raspberry Pi · Arduino · KiCad · MongoDB · Git/GitHub",
      experience: [
        {
          id: "exp-1",
          visible: true,
          title: "Hack Club - Special Activities Division",
          period: "2024 - Present · Remote · Volunteer",
          bullets: [
            "Helped organize Summer of Making, a coding and hardware hackathon by Hack Club and GitHub, with 25,000+ teen participants worldwide.",
            "Built an open-source submission and peer-voting platform, serving 18,000+ teens."
          ]
        },
        {
          id: "exp-2",
          visible: true,
          title: "Tester Work - QA Tester & Content Writer",
          period: "2021 - 2024 · Remote",
          bullets: [
            "Tested apps for companies including Facebook (Meta), Matterport, and Deezer.",
            "Wrote 4 software-testing articles for the company blog, reaching 50,000+ views."
          ]
        }
      ],
      projects: [
        {
          id: "res-rune",
          visible: true,
          title: "Multiplayer Games on Rune",
          meta: "2023 · Rune SDK",
          description: "Shipped six multiplayer games on Rune, reaching <b>1 million+ combined plays</b>, <b>247,000+ players</b>, and <b>17,000+ hours played</b>."
        },
        {
          id: "res-arena",
          visible: true,
          title: "Arena",
          meta: "2025 · React, Node.js",
          description: "Built an open-source submission, voting, and gallery platform for hackathons and game jams, used by 500+ people through Hack Club events."
        }
      ],
      education: [
        {
          id: "edu-1",
          visible: true,
          institution: "Benchmark School System",
          meta: "O Levels · 2021 - 2024",
          description: "Completed secondary education with strong focus on computer science and STEM."
        }
      ],
      recognition: [
        "Summer of Making 2024 - Top Open Source Contributor",
        "MarkMUN 2023 - Media and Technical Lead Recognition"
      ]
    };
    renderResumeTab();
    updateCounters();
    showToast("Resume defaults restored! Click Save to apply permanently.", "info");
  }

  // Resume Experience
  function renderResumeExperience(list) {
    const container = document.getElementById("resume-experience-container");
    if (!container) return;
    container.innerHTML = list
      .map(
        (exp, idx) => {
          const isVis = exp.visible !== false;
          return `
      <div class="sub-item-card ${!isVis ? 'is-hidden' : ''}" data-exp-idx="${idx}">
        <div class="sub-item-header">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-family: var(--font-anton); font-size: 16px;">#${idx + 1}: ${escapeHtml(
              exp.title || "Experience Entry"
            )}</span>
            ${!isVis ? '<span class="item-vis-tag">HIDDEN</span>' : ''}
          </div>
          <div style="display: flex; gap: 6px; align-items: center;">
            <button type="button" class="btn btn-sm btn-toggle-exp-vis" data-exp-idx="${idx}" title="${isVis ? 'Hide from live resume' : 'Show on live resume'}" style="${!isVis ? 'background: #cbd5e1; color: #000;' : ''}">
              <i class="${isVis ? 'fas fa-eye' : 'fas fa-eye-slash'}"></i>
              <span>${isVis ? 'Visible' : 'Hidden'}</span>
            </button>
            <button type="button" class="btn btn-sm btn-duplicate-exp" data-exp-idx="${idx}" title="Clone this entry">
              <i class="fas fa-copy"></i>
            </button>
            <button type="button" class="btn btn-sm btn-reorder-exp-up" data-exp-idx="${idx}" ${
              idx === 0 ? "disabled" : ""
            }><i class="fas fa-arrow-up"></i></button>
            <button type="button" class="btn btn-sm btn-reorder-exp-down" data-exp-idx="${idx}" ${
              idx === list.length - 1 ? "disabled" : ""
            }><i class="fas fa-arrow-down"></i></button>
            <button type="button" class="btn btn-sm btn-danger btn-remove-exp" data-exp-idx="${idx}"><i class="fas fa-trash"></i></button>
          </div>
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Role &amp; Organization</label>
            <input type="text" class="form-input exp-title-input" value="${escapeHtml(
              exp.title || ""
            )}" />
          </div>
          <div class="form-group">
            <label class="form-label">Period &amp; Type</label>
            <input type="text" class="form-input exp-period-input" value="${escapeHtml(
              exp.period || ""
            )}" placeholder="e.g. 2024 - Present · Remote" />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">
            <span>Bullet Points (HTML allowed)</span>
            <button type="button" class="btn btn-sm btn-yellow btn-add-exp-bullet" data-exp-idx="${idx}"><i class="fas fa-plus"></i> Add Bullet</button>
          </label>
          <div class="bullets-list">
            ${(exp.bullets || [])
              .map(
                (b, bIdx) => `
              <div class="bullet-row" data-bullet-idx="${bIdx}">
                <textarea class="form-textarea exp-bullet-input" rows="2">${b}</textarea>
                <button type="button" class="btn btn-sm btn-danger btn-remove-exp-bullet" data-bullet-idx="${bIdx}"><i class="fas fa-times"></i></button>
              </div>`
              )
              .join("")}
          </div>
        </div>
      </div>`;
        }
      )
      .join("");

    // Bind inputs
    container.querySelectorAll(".exp-title-input").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-exp-idx]").getAttribute("data-exp-idx"), 10);
        state.resume.experience[idx].title = e.target.value;
      });
    });
    container.querySelectorAll(".exp-period-input").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-exp-idx]").getAttribute("data-exp-idx"), 10);
        state.resume.experience[idx].period = e.target.value;
      });
    });

    container.querySelectorAll(".exp-bullet-input").forEach((textarea) => {
      textarea.addEventListener("input", (e) => {
        const expIdx = parseInt(
          textarea.closest("[data-exp-idx]").getAttribute("data-exp-idx"),
          10
        );
        const bIdx = parseInt(
          textarea.closest("[data-bullet-idx]").getAttribute("data-bullet-idx"),
          10
        );
        state.resume.experience[expIdx].bullets[bIdx] = e.target.value;
      });
    });

    // Item Visibility Toggle
    container.querySelectorAll(".btn-toggle-exp-vis").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-exp-idx"), 10);
        const current = state.resume.experience[idx].visible !== false;
        state.resume.experience[idx].visible = !current;
        renderResumeExperience(state.resume.experience);
      });
    });

    // Duplicate Experience Entry
    container.querySelectorAll(".btn-duplicate-exp").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-exp-idx"), 10);
        const orig = state.resume.experience[idx];
        const copy = JSON.parse(JSON.stringify(orig));
        copy.id = "exp-" + Date.now();
        copy.title = (copy.title || "Experience") + " (Copy)";
        state.resume.experience.splice(idx + 1, 0, copy);
        renderResumeExperience(state.resume.experience);
        updateCounters();
        showToast("Experience entry duplicated!", "info");
      });
    });

    container.querySelectorAll(".btn-add-exp-bullet").forEach((btn) => {
      btn.addEventListener("click", () => {
        const expIdx = parseInt(btn.getAttribute("data-exp-idx"), 10);
        if (!state.resume.experience[expIdx].bullets) state.resume.experience[expIdx].bullets = [];
        state.resume.experience[expIdx].bullets.push("New accomplishment or detail...");
        renderResumeExperience(state.resume.experience);
      });
    });

    container.querySelectorAll(".btn-remove-exp-bullet").forEach((btn) => {
      btn.addEventListener("click", () => {
        const expIdx = parseInt(btn.closest("[data-exp-idx]").getAttribute("data-exp-idx"), 10);
        const bIdx = parseInt(btn.getAttribute("data-bullet-idx"), 10);
        state.resume.experience[expIdx].bullets.splice(bIdx, 1);
        renderResumeExperience(state.resume.experience);
      });
    });

    container.querySelectorAll(".btn-remove-exp").forEach((btn) => {
      btn.addEventListener("click", () => {
        const expIdx = parseInt(btn.getAttribute("data-exp-idx"), 10);
        state.resume.experience.splice(expIdx, 1);
        renderResumeExperience(state.resume.experience);
        updateCounters();
      });
    });

    container.querySelectorAll(".btn-reorder-exp-up").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-exp-idx"), 10);
        if (idx > 0) {
          const temp = state.resume.experience[idx];
          state.resume.experience[idx] = state.resume.experience[idx - 1];
          state.resume.experience[idx - 1] = temp;
          renderResumeExperience(state.resume.experience);
        }
      });
    });

    container.querySelectorAll(".btn-reorder-exp-down").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-exp-idx"), 10);
        if (idx < state.resume.experience.length - 1) {
          const temp = state.resume.experience[idx];
          state.resume.experience[idx] = state.resume.experience[idx + 1];
          state.resume.experience[idx + 1] = temp;
          renderResumeExperience(state.resume.experience);
        }
      });
    });
  }

  const btnAddExp = document.getElementById("btn-add-experience");
  if (btnAddExp) {
    btnAddExp.addEventListener("click", () => {
      if (!Array.isArray(state.resume.experience)) state.resume.experience = [];
      state.resume.experience.push({
        id: "exp-" + Date.now(),
        visible: true,
        title: "Company / Project — Role",
        period: "2026 · Remote",
        bullets: ["Led technical development and built core systems."],
      });
      renderResumeExperience(state.resume.experience);
      updateCounters();
    });
  }

  // Resume Projects
  function renderResumeProjects(list) {
    const container = document.getElementById("resume-projects-container");
    if (!container) return;
    container.innerHTML = list
      .map(
        (p, idx) => {
          const isVis = p.visible !== false;
          return `
      <div class="sub-item-card ${!isVis ? 'is-hidden' : ''}" data-proj-idx="${idx}">
        <div class="sub-item-header">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-family: var(--font-anton); font-size: 16px;">${escapeHtml(
              p.title || "Resume Project"
            )}</span>
            ${!isVis ? '<span class="item-vis-tag">HIDDEN</span>' : ''}
          </div>
          <div style="display: flex; gap: 6px; align-items: center;">
            <button type="button" class="btn btn-sm btn-toggle-res-proj-vis" data-proj-idx="${idx}" title="${isVis ? 'Hide from live resume' : 'Show on live resume'}" style="${!isVis ? 'background: #cbd5e1; color: #000;' : ''}">
              <i class="${isVis ? 'fas fa-eye' : 'fas fa-eye-slash'}"></i>
              <span>${isVis ? 'Visible' : 'Hidden'}</span>
            </button>
            <button type="button" class="btn btn-sm btn-duplicate-res-proj" data-proj-idx="${idx}" title="Clone this project">
              <i class="fas fa-copy"></i>
            </button>
            <button type="button" class="btn btn-sm btn-danger btn-remove-res-proj" data-proj-idx="${idx}"><i class="fas fa-trash"></i></button>
          </div>
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Project Title</label>
            <input type="text" class="form-input res-p-title" value="${escapeHtml(p.title || "")}" />
          </div>
          <div class="form-group">
            <label class="form-label">Year &amp; Tech Tag</label>
            <input type="text" class="form-input res-p-meta" value="${escapeHtml(
              p.meta || ""
            )}" placeholder="e.g. 2026 · React, Node.js" />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Description (HTML allowed)</label>
          <textarea class="form-textarea res-p-desc" rows="2">${p.description || ""}</textarea>
        </div>
      </div>`;
        }
      )
      .join("");

    container.querySelectorAll(".res-p-title").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-proj-idx]").getAttribute("data-proj-idx"), 10);
        state.resume.projects[idx].title = e.target.value;
      });
    });
    container.querySelectorAll(".res-p-meta").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-proj-idx]").getAttribute("data-proj-idx"), 10);
        state.resume.projects[idx].meta = e.target.value;
      });
    });
    container.querySelectorAll(".res-p-desc").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-proj-idx]").getAttribute("data-proj-idx"), 10);
        state.resume.projects[idx].description = e.target.value;
      });
    });

    // Toggle Project Visibility
    container.querySelectorAll(".btn-toggle-res-proj-vis").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-proj-idx"), 10);
        const current = state.resume.projects[idx].visible !== false;
        state.resume.projects[idx].visible = !current;
        renderResumeProjects(state.resume.projects);
      });
    });

    // Duplicate Project
    container.querySelectorAll(".btn-duplicate-res-proj").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-proj-idx"), 10);
        const orig = state.resume.projects[idx];
        const copy = JSON.parse(JSON.stringify(orig));
        copy.id = "rp-" + Date.now();
        copy.title = (copy.title || "Project") + " (Copy)";
        state.resume.projects.splice(idx + 1, 0, copy);
        renderResumeProjects(state.resume.projects);
        showToast("Project entry duplicated!", "info");
      });
    });

    container.querySelectorAll(".btn-remove-res-proj").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-proj-idx"), 10);
        state.resume.projects.splice(idx, 1);
        renderResumeProjects(state.resume.projects);
      });
    });
  }

  const btnAddResProj = document.getElementById("btn-add-resume-project");
  if (btnAddResProj) {
    btnAddResProj.addEventListener("click", () => {
      if (!Array.isArray(state.resume.projects)) state.resume.projects = [];
      state.resume.projects.push({
        id: "rp-" + Date.now(),
        visible: true,
        title: "New Project",
        meta: "2026 · Tech Stack",
        description: "Built and open-sourced a high-performance system.",
      });
      renderResumeProjects(state.resume.projects);
    });
  }

  // Resume Education
  function renderResumeEducation(list) {
    const container = document.getElementById("resume-education-container");
    if (!container) return;
    container.innerHTML = list
      .map(
        (ed, idx) => {
          const isVis = ed.visible !== false;
          return `
      <div class="sub-item-card ${!isVis ? 'is-hidden' : ''}" data-edu-idx="${idx}">
        <div class="sub-item-header">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-family: var(--font-anton); font-size: 16px;">${escapeHtml(
              ed.institution || "School / Institution"
            )}</span>
            ${!isVis ? '<span class="item-vis-tag">HIDDEN</span>' : ''}
          </div>
          <div style="display: flex; gap: 6px; align-items: center;">
            <button type="button" class="btn btn-sm btn-toggle-edu-vis" data-edu-idx="${idx}" title="${isVis ? 'Hide from live resume' : 'Show on live resume'}" style="${!isVis ? 'background: #cbd5e1; color: #000;' : ''}">
              <i class="${isVis ? 'fas fa-eye' : 'fas fa-eye-slash'}"></i>
              <span>${isVis ? 'Visible' : 'Hidden'}</span>
            </button>
            <button type="button" class="btn btn-sm btn-duplicate-edu" data-edu-idx="${idx}" title="Clone this entry">
              <i class="fas fa-copy"></i>
            </button>
            <button type="button" class="btn btn-sm btn-danger btn-remove-edu" data-edu-idx="${idx}"><i class="fas fa-trash"></i></button>
          </div>
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Institution Name</label>
            <input type="text" class="form-input edu-inst" value="${escapeHtml(
              ed.institution || ""
            )}" />
          </div>
          <div class="form-group">
            <label class="form-label">Program &amp; Dates</label>
            <input type="text" class="form-input edu-meta" value="${escapeHtml(
              ed.meta || ""
            )}" placeholder="e.g. O Levels · 2021 - 2024" />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Grades / Accomplishments</label>
          <input type="text" class="form-input edu-desc" value="${escapeHtml(
            ed.description || ""
          )}" />
        </div>
      </div>`;
        }
      )
      .join("");

    container.querySelectorAll(".edu-inst").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-edu-idx]").getAttribute("data-edu-idx"), 10);
        state.resume.education[idx].institution = e.target.value;
      });
    });
    container.querySelectorAll(".edu-meta").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-edu-idx]").getAttribute("data-edu-idx"), 10);
        state.resume.education[idx].meta = e.target.value;
      });
    });
    container.querySelectorAll(".edu-desc").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-edu-idx]").getAttribute("data-edu-idx"), 10);
        state.resume.education[idx].description = e.target.value;
      });
    });

    // Toggle Education Visibility
    container.querySelectorAll(".btn-toggle-edu-vis").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-edu-idx"), 10);
        const current = state.resume.education[idx].visible !== false;
        state.resume.education[idx].visible = !current;
        renderResumeEducation(state.resume.education);
      });
    });

    // Duplicate Education
    container.querySelectorAll(".btn-duplicate-edu").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-edu-idx"), 10);
        const orig = state.resume.education[idx];
        const copy = JSON.parse(JSON.stringify(orig));
        copy.id = "edu-" + Date.now();
        copy.institution = (copy.institution || "School") + " (Copy)";
        state.resume.education.splice(idx + 1, 0, copy);
        renderResumeEducation(state.resume.education);
        showToast("Education entry duplicated!", "info");
      });
    });

    container.querySelectorAll(".btn-remove-edu").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-edu-idx"), 10);
        state.resume.education.splice(idx, 1);
        renderResumeEducation(state.resume.education);
      });
    });
  }

  const btnAddEdu = document.getElementById("btn-add-education");
  if (btnAddEdu) {
    btnAddEdu.addEventListener("click", () => {
      if (!Array.isArray(state.resume.education)) state.resume.education = [];
      state.resume.education.push({
        id: "edu-" + Date.now(),
        visible: true,
        institution: "High School / University",
        meta: "2024 - 2026",
        description: "<b>Straight A's</b> and honors.",
      });
      renderResumeEducation(state.resume.education);
    });
  }

  // Resume Recognition
  function renderResumeRecognition(list) {
    const container = document.getElementById("resume-recognition-container");
    if (!container) return;
    container.innerHTML = list
      .map(
        (rec, idx) => `
      <div style="display: flex; gap: 8px; align-items: center;" data-rec-idx="${idx}">
        <textarea class="form-textarea rec-input" rows="2" style="flex: 1;">${rec}</textarea>
        <button type="button" class="btn btn-sm btn-danger btn-remove-rec" data-rec-idx="${idx}"><i class="fas fa-trash"></i></button>
      </div>`
      )
      .join("");

    container.querySelectorAll(".rec-input").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-rec-idx]").getAttribute("data-rec-idx"), 10);
        state.resume.recognition[idx] = e.target.value;
      });
    });
    container.querySelectorAll(".btn-remove-rec").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-rec-idx"), 10);
        state.resume.recognition.splice(idx, 1);
        renderResumeRecognition(state.resume.recognition);
      });
    });
  }

  const btnAddRec = document.getElementById("btn-add-recognition");
  if (btnAddRec) {
    btnAddRec.addEventListener("click", () => {
      if (!Array.isArray(state.resume.recognition)) state.resume.recognition = [];
      state.resume.recognition.push("Won <b>1st place</b> in international hackathon.");
      renderResumeRecognition(state.resume.recognition);
    });
  }

  // Listeners for top-level resume inputs
  ["resume-name", "resume-headline", "resume-eyebrow", "resume-location"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("input", () => {
        if (!state.resume.header) state.resume.header = {};
        state.resume.header[id.replace("resume-", "")] = el.value;
      });
    }
  });

  const resIntroEl = document.getElementById("resume-intro");
  if (resIntroEl) {
    resIntroEl.addEventListener("input", (e) => {
      state.resume.introduction = e.target.value;
    });
  }

  const resSkillsEl = document.getElementById("resume-skills");
  if (resSkillsEl) {
    resSkillsEl.addEventListener("input", (e) => {
      state.resume.skills = e.target.value;
    });
  }

  // =========================================================================
  // RESUME DOWNLOAD / CV FILE MANAGER
  // =========================================================================

  function renderResumeDownloadSettings() {
    if (!state.resume) state.resume = {};
    if (!state.resume.download) {
      state.resume.download = {
        enabled: true,
        buttonText: "Download Resume",
        fileUrl: "",
        fileName: "",
        fileSize: "",
        updatedAt: ""
      };
    }
    const dl = state.resume.download;

    const toggleEl = document.getElementById("resume-download-toggle");
    const toggleLabel = document.getElementById("resume-download-toggle-label");
    const btnTextInput = document.getElementById("resume-download-btn-text-input");
    const urlInput = document.getElementById("resume-download-url-input");
    const fileNameDisplay = document.getElementById("resume-file-name-display");
    const fileBadge = document.getElementById("resume-file-badge");
    const fileInfoDisplay = document.getElementById("resume-file-info-display");
    const btnPreview = document.getElementById("btn-preview-resume-file");
    const btnDelete = document.getElementById("btn-delete-resume-file");

    if (toggleEl) {
      toggleEl.checked = dl.enabled !== false;
      if (toggleLabel) toggleLabel.textContent = toggleEl.checked ? "SHOW ON RESUME" : "HIDDEN";
    }

    if (btnTextInput) {
      btnTextInput.value = dl.buttonText || "Download Resume";
    }

    if (urlInput) {
      urlInput.value = dl.fileUrl || "";
    }

    if (dl.fileUrl) {
      if (fileNameDisplay) fileNameDisplay.textContent = dl.fileName || "Custom Resume File";
      if (fileBadge) {
        fileBadge.textContent = "LIVE & ATTACHED";
        fileBadge.style.background = "#24b47e";
        fileBadge.style.color = "#000";
      }
      if (fileInfoDisplay) {
        fileInfoDisplay.innerHTML = `<i class="fas fa-check-circle" style="color: #24b47e;"></i> Active: <code>${escapeHtml(dl.fileUrl)}</code> ${dl.fileSize ? `(${escapeHtml(dl.fileSize)})` : ""}`;
      }
      if (btnPreview) {
        btnPreview.style.display = "inline-flex";
        btnPreview.href = "/resume/view";
        btnPreview.target = "_blank";
      }
      if (btnDelete) {
        btnDelete.style.display = "inline-flex";
      }
    } else {
      if (fileNameDisplay) fileNameDisplay.textContent = "No File Attached";
      if (fileBadge) {
        fileBadge.textContent = "STANDBY";
        fileBadge.style.background = "#888";
        fileBadge.style.color = "#fff";
      }
      if (fileInfoDisplay) {
        fileInfoDisplay.textContent = "When no file is attached, the button uses browser print/save.";
      }
      if (btnPreview) btnPreview.style.display = "none";
      if (btnDelete) btnDelete.style.display = "none";
    }

    const modeSelect = document.getElementById("resume-download-action-mode");
    if (modeSelect) {
      modeSelect.value = dl.actionMode || "preview";
    }

    setupResumeDownloadHandlers();
  }

  function setupResumeDownloadHandlers() {
    const toggleEl = document.getElementById("resume-download-toggle");
    const toggleLabel = document.getElementById("resume-download-toggle-label");
    const btnTextInput = document.getElementById("resume-download-btn-text-input");
    const modeSelect = document.getElementById("resume-download-action-mode");
    const urlInput = document.getElementById("resume-download-url-input");
    const fileInput = document.getElementById("resume-file-input");
    const btnTriggerUpload = document.getElementById("btn-trigger-resume-file-upload");
    const uploadProgress = document.getElementById("resume-upload-progress");
    const btnDelete = document.getElementById("btn-delete-resume-file");

    if (modeSelect && !modeSelect._hasBound) {
      modeSelect._hasBound = true;
      modeSelect.addEventListener("change", async (e) => {
        if (!state.resume.download) state.resume.download = {};
        state.resume.download.actionMode = e.target.value;
        await performMasterSave();
        showToast(e.target.value === "preview" ? "✓ Clicking button will open PDF preview in a new browser tab!" : "✓ Clicking button will download file directly!", "success");
      });
    }

    if (toggleEl && !toggleEl._hasBound) {
      toggleEl._hasBound = true;
      toggleEl.addEventListener("change", async (e) => {
        if (!state.resume.download) state.resume.download = {};
        state.resume.download.enabled = e.target.checked;
        if (toggleLabel) toggleLabel.textContent = e.target.checked ? "SHOW ON RESUME" : "HIDDEN";
        await performMasterSave();
        showToast(e.target.checked ? "Download button is now LIVE on resume!" : "Download button is now HIDDEN on resume.", "info");
      });
    }

    if (btnTextInput && !btnTextInput._hasBound) {
      btnTextInput._hasBound = true;
      btnTextInput.addEventListener("input", (e) => {
        if (!state.resume.download) state.resume.download = {};
        state.resume.download.buttonText = e.target.value.trim() || "Download Resume";
      });
    }

    document.querySelectorAll(".btn-dl-preset").forEach((btn) => {
      if (!btn._hasBound) {
        btn._hasBound = true;
        btn.addEventListener("click", () => {
          const text = btn.getAttribute("data-text");
          if (text && btnTextInput) {
            btnTextInput.value = text;
            if (!state.resume.download) state.resume.download = {};
            state.resume.download.buttonText = text;
            showToast(`Button text set to: "${text}"`, "info");
          }
        });
      }
    });

    if (urlInput && !urlInput._hasBound) {
      urlInput._hasBound = true;
      urlInput.addEventListener("input", (e) => {
        if (!state.resume.download) state.resume.download = {};
        const val = e.target.value.trim();
        state.resume.download.fileUrl = val;
        if (val && !state.resume.download.fileName) {
          state.resume.download.fileName = val.split("/").pop() || "Resume.pdf";
        }
        renderResumeDownloadSettings();
      });
    }

    const dropzone = document.getElementById("resume-dropzone");

    async function handleResumeFileUpload(file) {
      if (!file) return;

      if (!file.name.match(/\.(pdf|doc|docx|txt)$/i)) {
        showToast("Please select a valid resume document (PDF, DOCX, DOC, TXT).", "error");
        return;
      }

      try {
        if (uploadProgress) {
          uploadProgress.style.display = "block";
          uploadProgress.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Uploading "${escapeHtml(file.name)}"...<br><span style="font-size: 11px;">Saving to Supabase Cloud Storage & Project...</span>`;
        }

        const targetFilename = `resume/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const res = await uploadSupabaseStorageFile(file, targetFilename, true);

        if (!state.resume.download) state.resume.download = {};
        state.resume.download.enabled = true;
        state.resume.download.fileUrl = res.url;
        state.resume.download.fileName = file.name;
        state.resume.download.fileSize = `${(file.size / 1024).toFixed(1)} KB`;
        state.resume.download.updatedAt = new Date().toISOString();

        renderResumeDownloadSettings();
        await performMasterSave();
        showToast(`✓ "${file.name}" uploaded to Cloud Storage & saved live to website!`, "success");
      } catch (err) {
        console.error("Resume upload error:", err);
        showToast(`Upload failed: ${err.message}`, "error");
      } finally {
        if (uploadProgress) uploadProgress.style.display = "none";
      }
    }

    if (dropzone && !dropzone._hasDropBound) {
      dropzone._hasDropBound = true;
      dropzone.addEventListener("click", () => {
        if (fileInput) fileInput.click();
      });

      ["dragenter", "dragover"].forEach((eventName) => {
        dropzone.addEventListener(eventName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          dropzone.classList.add("dragover");
        });
      });

      ["dragleave", "dragend"].forEach((eventName) => {
        dropzone.addEventListener(eventName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          dropzone.classList.remove("dragover");
        });
      });

      dropzone.addEventListener("drop", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.remove("dragover");

        const files = e.dataTransfer?.files;
        if (!files || files.length === 0) return;
        await handleResumeFileUpload(files[0]);
      });
    }

    if (fileInput && !fileInput._hasBound) {
      fileInput._hasBound = true;
      fileInput.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        await handleResumeFileUpload(file);
        fileInput.value = "";
      });
    }

    if (btnDelete && !btnDelete._hasBound) {
      btnDelete._hasBound = true;
      btnDelete.addEventListener("click", async () => {
        if (confirm("Are you sure you want to detach this resume file?")) {
          if (!state.resume.download) state.resume.download = {};
          state.resume.download.fileUrl = "";
          state.resume.download.fileName = "";
          state.resume.download.fileSize = "";
          if (urlInput) urlInput.value = "";
          renderResumeDownloadSettings();
          await performMasterSave();
          showToast("Resume file detached & live website updated.", "info");
        }
      });
    }
  }

  // =========================================================================
  // TAB 3: ABOUT ME
  // =========================================================================

  function renderAboutTab() {
    const a = state.about || {};
    const bioEl = document.getElementById("about-bio");
    const userEl = document.getElementById("about-hackatime-user");
    const codingStatsEl = document.getElementById("about-show-coding-stats");

    if (bioEl) bioEl.value = a.bio || "";
    if (userEl) userEl.value = a.hackatimeUser || "Samarth";
    if (codingStatsEl) codingStatsEl.checked = a.showCodingStats !== false;

    renderAboutHighlights(a.highlights || []);
    renderAboutSkillCategories(a.skillsCategories || []);
  }

  function renderAboutHighlights(highlights) {
    const container = document.getElementById("about-highlights-container");
    if (!container) return;
    container.innerHTML = highlights
      .map(
        (item, idx) => `
      <div class="sub-item-card" data-hl-idx="${idx}">
        <div class="sub-item-header">
          <span style="font-family: var(--font-anton); font-size: 15px;">Highlight #${idx + 1}</span>
          <button type="button" class="btn btn-sm btn-danger btn-remove-hl" data-hl-idx="${idx}"><i class="fas fa-trash"></i></button>
        </div>
        <textarea class="form-textarea hl-text-input" rows="2">${item.text || item.html || ""}</textarea>
      </div>`
      )
      .join("");

    container.querySelectorAll(".hl-text-input").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-hl-idx]").getAttribute("data-hl-idx"), 10);
        state.about.highlights[idx].text = e.target.value;
      });
    });

    container.querySelectorAll(".btn-remove-hl").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-hl-idx"), 10);
        state.about.highlights.splice(idx, 1);
        renderAboutHighlights(state.about.highlights);
      });
    });
  }

  const btnAddHl = document.getElementById("btn-add-highlight");
  if (btnAddHl) {
    btnAddHl.addEventListener("click", () => {
      if (!Array.isArray(state.about.highlights)) state.about.highlights = [];
      state.about.highlights.push({
        id: "hl-" + Date.now(),
        text: "Built a game/project with 10k+ users worldwide.",
      });
      renderAboutHighlights(state.about.highlights);
    });
  }

  function renderAboutSkillCategories(cats) {
    const container = document.getElementById("about-skill-categories-container");
    if (!container) return;
    container.innerHTML = cats
      .map(
        (cat, idx) => `
      <div class="sub-item-card" data-cat-idx="${idx}">
        <div class="sub-item-header">
          <span style="font-family: var(--font-anton); font-size: 15px;">Category #${idx + 1}</span>
          <button type="button" class="btn btn-sm btn-danger btn-remove-cat" data-cat-idx="${idx}"><i class="fas fa-trash"></i></button>
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Category Name</label>
            <input type="text" class="form-input cat-name-input" value="${escapeHtml(
              cat.category || ""
            )}" placeholder="e.g. Hardware" />
          </div>
          <div class="form-group" style="grid-column: 1 / -1;">
            <label class="form-label">Skills List (Comma separated)</label>
            <input type="text" class="form-input cat-skills-input" value="${escapeHtml(
              cat.skills || ""
            )}" placeholder="e.g. Raspberry Pi, Arduino, CircuitPython" />
          </div>
        </div>
      </div>`
      )
      .join("");

    container.querySelectorAll(".cat-name-input").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-cat-idx]").getAttribute("data-cat-idx"), 10);
        state.about.skillsCategories[idx].category = e.target.value;
      });
    });

    container.querySelectorAll(".cat-skills-input").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-cat-idx]").getAttribute("data-cat-idx"), 10);
        state.about.skillsCategories[idx].skills = e.target.value;
      });
    });

    container.querySelectorAll(".btn-remove-cat").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-cat-idx"), 10);
        state.about.skillsCategories.splice(idx, 1);
        renderAboutSkillCategories(state.about.skillsCategories);
      });
    });
  }

  const btnAddCat = document.getElementById("btn-add-skill-category");
  if (btnAddCat) {
    btnAddCat.addEventListener("click", () => {
      if (!Array.isArray(state.about.skillsCategories)) state.about.skillsCategories = [];
      state.about.skillsCategories.push({
        category: "New Category",
        skills: "Skill 1, Skill 2, Skill 3",
      });
      renderAboutSkillCategories(state.about.skillsCategories);
    });
  }

  const bioInput = document.getElementById("about-bio");
  if (bioInput) {
    bioInput.addEventListener("input", (e) => {
      state.about.bio = e.target.value;
    });
  }

  const userHackatime = document.getElementById("about-hackatime-user");
  if (userHackatime) {
    userHackatime.addEventListener("input", (e) => {
      state.about.hackatimeUser = e.target.value;
    });
  }

  const showStatsBox = document.getElementById("about-show-coding-stats");
  if (showStatsBox) {
    showStatsBox.addEventListener("change", (e) => {
      state.about.showCodingStats = e.target.checked;
    });
  }

  // =========================================================================
  // TAB 4: HERO & GENERAL
  // =========================================================================

  let replacingAvatarIdx = -1;

  function formatAvatarSrc(src) {
    if (!src) return "/assets/profile/1.jpg";
    if (src.startsWith("data:") || src.startsWith("blob:") || src.startsWith("http://") || src.startsWith("https://")) {
      return src;
    }
    return src.startsWith("/") ? src : `/${src}`;
  }

  function renderHeroTab() {
    const g = state.general || {};

    // 1. Browser Tab Branding & Favicon
    const siteTitleEl = document.getElementById("hero-site-title");
    const favPathEl = document.getElementById("hero-favicon-path");
    const favPreviewEl = document.getElementById("hero-favicon-preview");
    const tabMockTitle = document.getElementById("tab-mock-title");
    const tabMockFavicon = document.getElementById("tab-mock-favicon");

    const currentTitle = g.siteTitle || (g.name ? `${g.name}'s Portfolio` : "Samarth's Portfolio");
    const currentFav = g.favicon || "assets/favicon/favicon-32x32.png";

    if (siteTitleEl) siteTitleEl.value = g.siteTitle || currentTitle;
    if (tabMockTitle) tabMockTitle.textContent = g.siteTitle || currentTitle;

    if (favPathEl) favPathEl.value = currentFav;
    if (favPreviewEl) favPreviewEl.src = formatAvatarSrc(currentFav);
    if (tabMockFavicon) tabMockFavicon.src = formatAvatarSrc(currentFav);

    updateFaviconPresetChips(currentFav);

    // 2. Hero Identity
    const nameEl = document.getElementById("hero-name");
    const shortNameEl = document.getElementById("hero-short-name");
    const descEl = document.getElementById("hero-description");
    const ctaTextEl = document.getElementById("hero-cta-text");
    const ctaSubtextEl = document.getElementById("hero-cta-subtext");

    if (nameEl) nameEl.value = g.name || "";
    if (shortNameEl) shortNameEl.value = g.shortName || "";
    if (descEl) descEl.value = g.description || "";
    if (ctaTextEl) ctaTextEl.value = g.ctaText || "Explore projects";
    if (ctaSubtextEl) ctaSubtextEl.value = g.ctaSubtext || "[All my work is open source]";

    renderAvatarGallery();
    renderHeroSocials(g.socials || []);
  }

  function updateFaviconPresetChips(activeSrc) {
    const chips = document.querySelectorAll("#favicon-presets-list .favicon-chip");
    chips.forEach((chip) => {
      const src = chip.getAttribute("data-fav-src");
      if (src === activeSrc) {
        chip.classList.add("active");
      } else {
        chip.classList.remove("active");
      }
    });
  }

  // Center-crop and downsample an image into square PNG Base64
  async function renderImageToPngBase64(imgSource, size) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";

          const nw = img.naturalWidth || img.width || size;
          const nh = img.naturalHeight || img.height || size;
          const minDim = Math.min(nw, nh);
          const sx = (nw - minDim) / 2;
          const sy = (nh - minDim) / 2;

          ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
          const dataUrl = canvas.toDataURL("image/png");
          resolve(dataUrl.split(",")[1]);
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error("Image load error for favicon"));

      if (imgSource.startsWith("data:") || imgSource.startsWith("blob:") || imgSource.startsWith("http")) {
        img.src = imgSource;
      } else {
        img.src = "/" + imgSource.replace(/^\//, "");
      }
    });
  }

  // "name vahi bus imge change": Overwrite the EXACT standard fixed favicon files
  async function overwriteStandardFavicons(sourceImgSrc) {
    showToast("Processing favicon: overwriting standard files (name vahi)...", "info");
    try {
      const [base64_32, base64_16, base64_180] = await Promise.all([
        renderImageToPngBase64(sourceImgSrc, 32),
        renderImageToPngBase64(sourceImgSrc, 16),
        renderImageToPngBase64(sourceImgSrc, 180),
      ]);

      const standardFiles = [
        { folder: "assets/favicon", filename: "favicon-32x32.png", path: "assets/favicon/favicon-32x32.png", base64: base64_32 },
        { folder: "assets/favicon", filename: "favicon-16x16.png", path: "assets/favicon/favicon-16x16.png", base64: base64_16 },
        { folder: "assets/favicon", filename: "apple-touch-icon.png", path: "assets/favicon/apple-touch-icon.png", base64: base64_180 },
        { folder: "assets/favicon", filename: "favicon.ico", path: "assets/favicon/favicon.ico", base64: base64_32 },
        { folder: "", filename: "favicon.ico", path: "favicon.ico", base64: base64_32 },
      ];

      // 1. Queue all 5 files for GitHub deployment
      standardFiles.forEach((file) => {
        pendingImageUploads[file.path] = file.base64;
      });
      persistPendingImages();

      // 2. Overwrite files on local disk
      await Promise.all(
        standardFiles.map((file) =>
          fetch("/api/upload-image", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: file.filename, base64Data: file.base64, folder: file.folder }),
          }).catch(() => {})
        )
      );

      // 3. Keep standard path
      if (!state.general) state.general = {};
      state.general.favicon = "assets/favicon/favicon-32x32.png";

      // 4. Update UI preview
      const previewDataUrl = "data:image/png;base64," + base64_32;
      const favPathEl = document.getElementById("hero-favicon-path");
      const favPreviewEl = document.getElementById("hero-favicon-preview");
      const tabMockFavicon = document.getElementById("tab-mock-favicon");

      if (favPathEl) favPathEl.value = "assets/favicon/favicon-32x32.png";
      if (favPreviewEl) favPreviewEl.src = previewDataUrl;
      if (tabMockFavicon) tabMockFavicon.src = previewDataUrl;

      // Update current browser tab's icon immediately
      const headIcons = document.querySelectorAll("link[rel*='icon']");
      headIcons.forEach((link) => {
        link.href = previewDataUrl;
      });

      updateFaviconPresetChips("assets/favicon/favicon-32x32.png");

      showToast("✅ Favicon updated! File names remain standard (assets/favicon/favicon-32x32.png & favicon.ico).", "success");
      return true;
    } catch (err) {
      console.error("Failed to overwrite standard favicons:", err);
      showToast("Favicon update error: " + err.message, "error");
      return false;
    }
  }

  function applyFaviconUpdate(newFavPath) {
    if (!state.general) state.general = {};
    state.general.favicon = newFavPath;

    const favPathEl = document.getElementById("hero-favicon-path");
    const favPreviewEl = document.getElementById("hero-favicon-preview");
    const tabMockFavicon = document.getElementById("tab-mock-favicon");

    if (favPathEl) favPathEl.value = newFavPath;
    const formatted = formatAvatarSrc(newFavPath);
    if (favPreviewEl) favPreviewEl.src = formatted;
    if (tabMockFavicon) tabMockFavicon.src = formatted;

    updateFaviconPresetChips(newFavPath);

    // Update active tab's favicon in admin immediately
    const headIcons = document.querySelectorAll("link[rel*='icon']");
    headIcons.forEach((link) => {
      link.href = formatted;
    });
  }

  // Multi-Avatar Sequence Gallery
  function renderAvatarGallery() {
    const container = document.getElementById("avatar-gallery-container");
    if (!container) return;

    if (!state.general) state.general = {};
    if (!Array.isArray(state.general.avatars) || state.general.avatars.length === 0) {
      state.general.avatars = [
        "assets/profile/1.jpg",
        "assets/profile/3.jpg"
      ];
    }

    const currentActive = state.general.profilePic || state.general.avatars[0];
    const badge = document.getElementById("avatar-count-badge");
    if (badge) badge.textContent = `${state.general.avatars.length} Avatars`;

    const picEl = document.getElementById("hero-profile-pic");
    const picPrev = document.getElementById("hero-avatar-preview");
    if (picEl) picEl.value = currentActive;
    if (picPrev) picPrev.src = formatAvatarSrc(currentActive);

    const cardsHtml = state.general.avatars
      .map((av, idx) => {
        const isActive = av === currentActive;
        const displaySrc = formatAvatarSrc(av);
        return `
        <div class="avatar-item-card ${isActive ? "is-active" : ""}" data-avatar-idx="${idx}">
          <button type="button" class="avatar-delete-btn" data-avatar-idx="${idx}" title="Delete avatar #${idx + 1}">
            <i class="fas fa-times"></i>
          </button>
          <div class="avatar-thumb-box" data-avatar-idx="${idx}" title="Click to make this the active starting avatar">
            <span class="avatar-seq-badge">#${idx + 1}</span>
            <img src="${escapeHtml(displaySrc)}" alt="Avatar ${idx + 1}" onerror="this.src='/assets/profile/1.jpg'" />
          </div>
          ${
            isActive
              ? '<span class="avatar-active-badge"><i class="fas fa-star"></i> Active</span>'
              : `<button type="button" class="btn btn-sm btn-ghost btn-set-active-avatar" data-avatar-idx="${idx}" style="font-size: 10px; padding: 2px 4px; margin-top: 4px;">Set Active</button>`
          }
          <div class="avatar-card-actions">
            <button type="button" class="btn btn-sm btn-reorder-av-left" data-avatar-idx="${idx}" title="Move earlier in cycle" ${
          idx === 0 ? "disabled style='opacity: 0.3; cursor: not-allowed;'" : ""
        }><i class="fas fa-arrow-left"></i></button>
            <button type="button" class="btn btn-sm btn-reorder-av-right" data-avatar-idx="${idx}" title="Move later in cycle" ${
          idx === state.general.avatars.length - 1
            ? "disabled style='opacity: 0.3; cursor: not-allowed;'"
            : ""
        }><i class="fas fa-arrow-right"></i></button>
            <button type="button" class="btn btn-sm btn-yellow btn-replace-avatar" data-avatar-idx="${idx}" title="Replace this image"><i class="fas fa-rotate"></i></button>
          </div>
        </div>`;
      })
      .join("");

    const addBoxHtml = `
      <div class="avatar-add-box" id="btn-add-avatar-box" role="button" tabindex="0" title="Click to add new image to cycle">
        <i class="fas fa-plus-circle"></i>
        <span>Add Image</span>
        <small>Upload photo</small>
      </div>
    `;

    container.innerHTML = cardsHtml + addBoxHtml;
    attachAvatarGalleryListeners();
  }

  function attachAvatarGalleryListeners() {
    // Red Cross Delete Button
    document.querySelectorAll(".avatar-delete-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.getAttribute("data-avatar-idx"), 10);
        if (state.general.avatars.length <= 1) {
          showToast("Kam se kam 1 avatar hona zaroori hai!", "error");
          return;
        }
        const removed = state.general.avatars.splice(idx, 1)[0];
        if (state.general.profilePic === removed) {
          state.general.profilePic = state.general.avatars[0];
        }
        renderAvatarGallery();
        showToast(`Avatar #${idx + 1} deleted successfully!`, "success");
      });
    });

    // Make Active
    document.querySelectorAll(".avatar-thumb-box, .btn-set-active-avatar").forEach((el) => {
      el.addEventListener("click", () => {
        const idx = parseInt(el.getAttribute("data-avatar-idx"), 10);
        state.general.profilePic = state.general.avatars[idx];
        renderAvatarGallery();
        showToast(`Avatar #${idx + 1} set as active starting avatar!`, "info");
      });
    });

    // Move Left (earlier in cycle)
    document.querySelectorAll(".btn-reorder-av-left").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.getAttribute("data-avatar-idx"), 10);
        if (idx > 0) {
          const temp = state.general.avatars[idx];
          state.general.avatars[idx] = state.general.avatars[idx - 1];
          state.general.avatars[idx - 1] = temp;
          renderAvatarGallery();
        }
      });
    });

    // Move Right (later in cycle)
    document.querySelectorAll(".btn-reorder-av-right").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.getAttribute("data-avatar-idx"), 10);
        if (idx < state.general.avatars.length - 1) {
          const temp = state.general.avatars[idx];
          state.general.avatars[idx] = state.general.avatars[idx + 1];
          state.general.avatars[idx + 1] = temp;
          renderAvatarGallery();
        }
      });
    });

    // Replace image
    document.querySelectorAll(".btn-replace-avatar").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        replacingAvatarIdx = parseInt(btn.getAttribute("data-avatar-idx"), 10);
        const replaceInput = document.getElementById("avatar-file-replace-input");
        if (replaceInput) {
          replaceInput.value = "";
          replaceInput.click();
        }
      });
    });

    // "+" Add Avatar box click
    const addBox = document.getElementById("btn-add-avatar-box");
    if (addBox) {
      addBox.addEventListener("click", () => {
        const uploadInput = document.getElementById("avatar-file-upload-input");
        if (uploadInput) {
          uploadInput.value = "";
          uploadInput.click();
        }
      });
    }
  }

  // Upload new avatar file direct to Supabase Storage
  const avatarUploadInput = document.getElementById("avatar-file-upload-input");
  if (avatarUploadInput) {
    avatarUploadInput.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;

      try {
        showToast("Uploading avatar to Supabase Database...", "info");
        const res = await uploadSupabaseStorageFile(file);
        if (res && res.url) {
          if (!Array.isArray(state.general.avatars)) state.general.avatars = [];
          state.general.avatars.push(res.url);
          renderAvatarGallery();
          performMasterSave();
          showToast("✓ New avatar saved in Supabase Database!", "success");
        }
      } catch (err) {
        console.error(err);
        showToast("Supabase avatar upload failed: " + err.message, "error");
      }
    });
  }

  // Replace avatar file direct in Supabase Storage
  const avatarReplaceInput = document.getElementById("avatar-file-replace-input");
  if (avatarReplaceInput) {
    avatarReplaceInput.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file || replacingAvatarIdx < 0 || replacingAvatarIdx >= state.general.avatars.length) return;

      try {
        showToast("Uploading replacement to Supabase Database...", "info");
        const res = await uploadSupabaseStorageFile(file);
        if (res && res.url) {
          const oldPath = state.general.avatars[replacingAvatarIdx];
          if (state.general.profilePic === oldPath) state.general.profilePic = res.url;
          state.general.avatars[replacingAvatarIdx] = res.url;
          renderAvatarGallery();
          performMasterSave();
          showToast(`✓ Avatar #${replacingAvatarIdx + 1} replaced in Supabase!`, "success");
        }
      } catch (err) {
        console.error(err);
        showToast("Replace avatar error: " + err.message, "error");
      }
    });
  }

  function renderHeroSocials(socials) {
    const container = document.getElementById("hero-socials-container");
    if (!container) return;
    container.innerHTML = socials
      .map(
        (s, idx) => `
      <div style="display: flex; gap: 8px; align-items: center;" data-social-idx="${idx}">
        <input type="text" class="form-input soc-name" value="${escapeHtml(
          s.name
        )}" placeholder="Name (e.g. GitHub)" style="width: 140px;" />
        <input type="text" class="form-input soc-url" value="${escapeHtml(
          s.url
        )}" placeholder="URL" style="flex: 1;" />
        <input type="text" class="form-input soc-icon" value="${escapeHtml(
          s.icon
        )}" placeholder="Icon" style="width: 150px;" />
        <span style="width: 30px; text-align: center;"><i class="${escapeHtml(s.icon || "fas fa-link")}"></i></span>
        <button type="button" class="btn btn-sm btn-danger btn-remove-soc" data-social-idx="${idx}"><i class="fas fa-trash"></i></button>
      </div>`
      )
      .join("");

    container.querySelectorAll(".soc-name").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-social-idx]").getAttribute("data-social-idx"), 10);
        state.general.socials[idx].name = e.target.value;
      });
    });
    container.querySelectorAll(".soc-url").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = parseInt(inp.closest("[data-social-idx]").getAttribute("data-social-idx"), 10);
        state.general.socials[idx].url = e.target.value;
      });
    });
    container.querySelectorAll(".soc-icon").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const row = inp.closest("[data-social-idx]");
        const idx = parseInt(row.getAttribute("data-social-idx"), 10);
        state.general.socials[idx].icon = e.target.value;
        const iconPreview = row.querySelector("span i");
        if (iconPreview) iconPreview.className = e.target.value || "fas fa-link";
      });
    });
    container.querySelectorAll(".btn-remove-soc").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-social-idx"), 10);
        state.general.socials.splice(idx, 1);
        renderHeroSocials(state.general.socials);
      });
    });
  }

  const btnAddSoc = document.getElementById("btn-add-social");
  if (btnAddSoc) {
    btnAddSoc.addEventListener("click", () => {
      if (!Array.isArray(state.general.socials)) state.general.socials = [];
      state.general.socials.push({
        name: "Twitter/X",
        url: "https://x.com/",
        icon: "fab fa-x-twitter",
      });
      renderHeroSocials(state.general.socials);
    });
  }

  // Bind hero inputs
  ["hero-name", "hero-short-name", "hero-description", "hero-cta-text", "hero-cta-subtext", "hero-profile-pic", "hero-site-title"].forEach(
    (id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener("input", () => {
          const key = id.replace("hero-", "").replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
          if (!state.general) state.general = {};
          state.general[key] = el.value;
          if (id === "hero-profile-pic") {
            const picPrev = document.getElementById("hero-avatar-preview");
            if (picPrev) {
              picPrev.src = formatAvatarSrc(el.value);
            }
          }
          if (id === "hero-site-title") {
            const tabMockTitle = document.getElementById("tab-mock-title");
            if (tabMockTitle) {
              tabMockTitle.textContent = el.value || "Samarth's Portfolio";
            }
          }
        });
      }
    }
  );

  // Favicon Path Input
  const favPathInp = document.getElementById("hero-favicon-path");
  if (favPathInp) {
    favPathInp.addEventListener("input", (e) => {
      applyFaviconUpdate(e.target.value.trim());
    });
  }

  // Favicon Presets Click: Overwrites standard files with selected preset
  document.querySelectorAll("#favicon-presets-list .favicon-chip").forEach((chip) => {
    chip.addEventListener("click", async () => {
      const src = chip.getAttribute("data-fav-src");
      if (src) {
        await overwriteStandardFavicons(src);
        performMasterSave();
      }
    });
  });

  // Use Profile Pic as Favicon: "name vahi bus imge change"
  const btnUseAvatarFav = document.getElementById("btn-use-avatar-favicon");
  if (btnUseAvatarFav) {
    btnUseAvatarFav.addEventListener("click", async () => {
      const activeAv = state.general?.profilePic || state.general?.avatars?.[0] || "assets/profile/1.jpg";
      await overwriteStandardFavicons(activeAv);
      performMasterSave();
    });
  }

  // Favicon Upload: Overwrites standard favicon files (name vahi bus imge change)
  const btnUploadFav = document.getElementById("btn-upload-favicon");
  const favUploadInput = document.getElementById("favicon-file-upload-input");
  if (btnUploadFav && favUploadInput) {
    btnUploadFav.addEventListener("click", () => {
      favUploadInput.value = "";
      favUploadInput.click();
    });

    favUploadInput.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = async (ev) => {
        const dataUrl = ev.target.result;
        const success = await overwriteStandardFavicons(dataUrl);
        if (success) {
          performMasterSave();
        }
      };
      reader.readAsDataURL(file);
    });
  }

  // =========================================================================
  // =========================================================================
  // TAB 5: BLOG & NOTION STUDIO CMS CONTROLLER (ADVANCED CMS ARCHITECTURE)
  // =========================================================================

  let currentArticleId = null;
  let notionSearchQuery = "";
  let notionStatusFilter = "all"; // "all" | "published" | "draft" | "archived"
  let pickerTargetMode = "canvas"; // "canvas" | "cover"
  let isSlashMenuOpen = false;
  let savedSlashRange = null;
  let slashTextNode = null;
  let slashOffset = -1;
  let savedCanvasRange = null;

  const DEFAULT_AUTHOR = {
    name: "Samarth Haveliwala",
    avatar: "https://npzqpcagdtnfuqhyngro.supabase.co/storage/v1/object/public/portfolio-assets/assets/profile/1.jpg",
    bio: "Developer building open-source software, games, and hardware — from custom cameras to interactive web platforms.",
    github: "https://github.com/samarth163-cloud"
  };

  const DEFAULT_BLOG_COVER = "/assets/blog/default-cover.svg";
  const BLOG_TYPE_LABELS = {
    article: "Article",
    tutorial: "Tutorial",
    devlog: "Devlog",
    "project-log": "Project Log",
    notes: "Notes"
  };

  let blogAutoSaveTimer = null;
  function setNotionAutoSaveState(status, label) {
    const pill = document.getElementById("notion-autosave-pill");
    if (!pill) return;
    pill.classList.remove("is-saving", "is-saved", "is-error");
    if (status === "saving") {
      pill.classList.add("is-saving");
      pill.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${escapeHtml(label || "Saving...")}`;
    } else if (status === "unsaved") {
      pill.classList.add("is-saving");
      pill.innerHTML = `<i class="fas fa-circle" style="font-size:7px;"></i> ${escapeHtml(label || "Unsaved")}`;
    } else if (status === "error") {
      pill.classList.add("is-error");
      pill.innerHTML = `<i class="fas fa-triangle-exclamation"></i> ${escapeHtml(label || "Save failed")}`;
    } else {
      pill.classList.add("is-saved");
      pill.innerHTML = `<i class="fas fa-check-circle"></i> ${escapeHtml(label || "Synced")}`;
    }
  }

  function triggerAutoSave(immediate = false) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {}

    if (blogAutoSaveTimer) clearTimeout(blogAutoSaveTimer);
    setNotionAutoSaveState("unsaved", "Unsaved");

    const runSave = async () => {
      setNotionAutoSaveState("saving", "Saving...");
      const ok = await performMasterSave();
      setNotionAutoSaveState(ok ? "saved" : "error", ok ? "Synced" : "Save failed");
    };

    if (immediate) {
      runSave();
    } else {
      blogAutoSaveTimer = setTimeout(runSave, 1800);
    }
  }

  function ensureUniqueBlogSlug(rawSlug, excludeId = null) {
    const base = String(rawSlug || "article")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || `article-${Date.now().toString().slice(-4)}`;
    const existing = new Set(
      (state.blog || [])
        .filter(p => p.id !== excludeId)
        .map(p => String(p.slug || "").toLowerCase())
    );
    if (!existing.has(base)) return base;
    let i = 2;
    while (existing.has(`${base}-${i}`)) i++;
    return `${base}-${i}`;
  }

  function normalizeBlogPost(raw, fallbackIdx = 0) {
    const now = new Date();
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const dateStr = `${monthNames[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`;
    const id = raw.id || ("post-" + (Date.now() + fallbackIdx));
    const title = String(raw.title || "Untitled Article").trim() || "Untitled Article";
    const slug = ensureUniqueBlogSlug(raw.slug || title, id);
    const type = BLOG_TYPE_LABELS[raw.type] ? raw.type : "article";
    const status = ["draft", "published", "archived"].includes(raw.status) ? raw.status : "draft";
    const cover = String(raw.coverImage || raw.image || "").trim() || DEFAULT_BLOG_COVER;
    const tags = Array.isArray(raw.tags)
      ? raw.tags.map(t => String(t).trim().replace(/^#/, "").toLowerCase()).filter(Boolean)
      : (raw.tags ? String(raw.tags).split(",").map(t => t.trim().replace(/^#/, "").toLowerCase()).filter(Boolean) : []);
    return {
      id,
      type,
      icon: raw.icon || "📝",
      title,
      slug,
      url: `/blog/${slug}/`,
      description: String(raw.description || "").trim(),
      date: raw.date || dateStr,
      readingTime: raw.readingTime || "3 min read",
      coverImage: cover,
      image: cover,
      tags,
      status,
      author: raw.author || DEFAULT_AUTHOR,
      featured: Boolean(raw.featured),
      contentHtml: raw.contentHtml || "<p>Start writing here...</p>",
      updatedAt: Date.now()
    };
  }

  function parseFrontmatterAndMarkdown(mdText) {
    const text = String(mdText || "").replace(/\r\n/g, "\n");
    const meta = {};
    let body = text;

    if (text.startsWith("---\n")) {
      const endIdx = text.indexOf("\n---", 4);
      if (endIdx !== -1) {
        const fmBlock = text.slice(4, endIdx).trim();
        body = text.slice(endIdx + 4).replace(/^\n+/, "");
        fmBlock.split("\n").forEach(line => {
          const colon = line.indexOf(":");
          if (colon === -1) return;
          const key = line.slice(0, colon).trim();
          let val = line.slice(colon + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          } else if (val.startsWith("[") && val.endsWith("]")) {
            val = val.slice(1, -1).split(",").map(s => s.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
          } else if (val === "true") {
            val = true;
          } else if (val === "false") {
            val = false;
          }
          meta[key] = val;
        });
      }
    }
    return { meta, body };
  }

  function formatInlineMarkdown(str) {
    let s = escapeHtml(str);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt, src) => {
      const safeSrc = /^https?:|^\/|^assets\//i.test(src.trim()) ? src.trim() : DEFAULT_BLOG_COVER;
      return `<img src="${escapeHtml(safeSrc)}" alt="${alt}" />`;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => {
      const safeHref = /^(https?:|mailto:|\/|#)/i.test(href.trim()) ? href.trim() : "#";
      return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    s = s.replace(/~~([^~]+)~~/g, "<s>$1</s>");
    return s;
  }

  function markdownToSafeHtml(md) {
    const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let inCode = false;
    let codeLang = "";
    let codeLines = [];
    let listType = null;

    const closeList = () => {
      if (listType) {
        out.push(`</${listType}>`);
        listType = null;
      }
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim().startsWith("```")) {
        closeList();
        if (!inCode) {
          inCode = true;
          codeLang = line.trim().slice(3).trim();
          codeLines = [];
        } else {
          const langAttr = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : "";
          out.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
          inCode = false;
          codeLang = "";
        }
        continue;
      }
      if (inCode) {
        codeLines.push(line);
        continue;
      }
      const t = line.trim();
      if (!t) {
        closeList();
        continue;
      }
      if (/^---+$/.test(t)) {
        closeList();
        out.push("<hr />");
        continue;
      }
      const heading = t.match(/^(#{1,3})\s+(.*)$/);
      if (heading) {
        closeList();
        const lvl = heading[1].length;
        out.push(`<h${lvl}>${formatInlineMarkdown(heading[2])}</h${lvl}>`);
        continue;
      }
      if (t.startsWith("> ")) {
        closeList();
        out.push(`<blockquote><p>${formatInlineMarkdown(t.slice(2))}</p></blockquote>`);
        continue;
      }
      const ul = t.match(/^[-*]\s+(.*)$/);
      if (ul) {
        if (listType !== "ul") {
          closeList();
          out.push("<ul>");
          listType = "ul";
        }
        out.push(`<li>${formatInlineMarkdown(ul[1])}</li>`);
        continue;
      }
      const ol = t.match(/^\d+\.\s+(.*)$/);
      if (ol) {
        if (listType !== "ol") {
          closeList();
          out.push("<ol>");
          listType = "ol";
        }
        out.push(`<li>${formatInlineMarkdown(ol[1])}</li>`);
        continue;
      }
      closeList();
      out.push(`<p>${formatInlineMarkdown(t)}</p>`);
    }
    if (inCode) {
      out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
    }
    closeList();
    return out.join("\n");
  }

  function htmlToMarkdown(html) {
    const tmp = document.createElement("div");
    tmp.innerHTML = String(html || "");
    function walk(node) {
      if (node.nodeType === 3) return node.textContent;
      if (node.nodeType !== 1) return "";
      const tag = node.tagName.toLowerCase();
      const children = Array.from(node.childNodes).map(walk).join("");
      switch (tag) {
        case "h1": return `\n# ${children.trim()}\n\n`;
        case "h2": return `\n## ${children.trim()}\n\n`;
        case "h3": return `\n### ${children.trim()}\n\n`;
        case "p": return `${children.trim()}\n\n`;
        case "br": return "\n";
        case "hr": return `\n---\n\n`;
        case "strong":
        case "b": return `**${children}**`;
        case "em":
        case "i": return `*${children}*`;
        case "s":
        case "strike": return `~~${children}~~`;
        case "code": return node.parentElement && node.parentElement.tagName.toLowerCase() === "pre" ? node.textContent : `\`${node.textContent}\``;
        case "pre": return `\n\`\`\`\n${node.textContent.replace(/\n+$/, "")}\n\`\`\`\n\n`;
        case "blockquote": return `${children.trim().split("\n").map(l => `> ${l}`).join("\n")}\n\n`;
        case "a": return `[${children}](${node.getAttribute("href") || ""})`;
        case "img": return `![${node.getAttribute("alt") || ""}](${node.getAttribute("src") || ""})\n\n`;
        case "li": {
          const parentTag = node.parentElement ? node.parentElement.tagName.toLowerCase() : "ul";
          return parentTag === "ol" ? `1. ${children.trim()}\n` : `- ${children.trim()}\n`;
        }
        case "ul":
        case "ol": return `${children}\n`;
        default: return children;
      }
    }
    return Array.from(tmp.childNodes).map(walk).join("").replace(/\n{3,}/g, "\n\n").trim();
  }

  function downloadTextFile(filename, content, mime = "text/plain;charset=utf-8") {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function exportActiveArticleAsMarkdown() {
    const post = getActiveArticle();
    if (!post) {
      showToast("No article selected to export.", "error");
      return;
    }
    const tags = Array.isArray(post.tags) ? post.tags : [];
    const frontmatter = [
      "---",
      `title: "${String(post.title || "").replace(/"/g, '\\"')}"`,
      `slug: ${post.slug || "article"}`,
      `type: ${post.type || "article"}`,
      `status: ${post.status || "draft"}`,
      `date: ${post.date || ""}`,
      `readingTime: ${post.readingTime || "3 min read"}`,
      `icon: ${post.icon || "📝"}`,
      `tags: [${tags.join(", ")}]`,
      `coverImage: ${post.coverImage || post.image || DEFAULT_BLOG_COVER}`,
      `description: "${String(post.description || "").replace(/"/g, '\\"')}"`,
      `featured: ${post.featured ? "true" : "false"}`,
      "---",
      ""
    ].join("\n");
    const mdBody = htmlToMarkdown(post.contentHtml || "");
    downloadTextFile(`${post.slug || "article"}.md`, frontmatter + "\n" + mdBody + "\n", "text/markdown;charset=utf-8");
    showToast(`✓ Exported "${post.slug || "article"}.md"`, "success");
  }

  function exportAllBlogsAsJson() {
    const payload = JSON.stringify(state.blog || [], null, 2);
    downloadTextFile(`blog-backup-${new Date().toISOString().slice(0, 10)}.json`, payload, "application/json;charset=utf-8");
    showToast(`✓ Exported ${(state.blog || []).length} blog post(s) as JSON`, "success");
  }

  function formatAssetUrl(url) {
    if (!url) return "";
    if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:")) {
      return url;
    }
    if (!url.startsWith("/")) {
      return "/" + url;
    }
    return url;
  }

  function getActiveArticle() {
    if (!Array.isArray(state.blog)) state.blog = [];
    if (state.blog.length === 0) return null;
    let post = state.blog.find(p => p.id === currentArticleId);
    if (!post) {
      post = state.blog[0];
      currentArticleId = post.id;
    }
    return post;
  }

  function renderBlogTab() {
    if (!Array.isArray(state.blog)) state.blog = [];
    const blogList = state.blog;

    // Ensure all posts have permanent ID, type, cover fallback and lifecycle status
    blogList.forEach((p, idx) => {
      if (!p.id) p.id = "post-" + (Date.now() - (idx * 1000));
      if (!p.status) p.status = "published";
      if (!p.type || !BLOG_TYPE_LABELS[p.type]) p.type = "article";
      if (!p.author) p.author = DEFAULT_AUTHOR;
    });

    // Counts for CMS stats
    const totalCount = blogList.length;
    const publishedCount = blogList.filter(p => p.status === "published").length;
    const draftCount = blogList.filter(p => p.status === "draft").length;
    const archivedCount = blogList.filter(p => p.status === "archived").length;

    const navCountBlog = document.getElementById("nav-count-blog");
    if (navCountBlog) navCountBlog.textContent = `${totalCount} posts`;
    const totalCountSpan = document.getElementById("notion-nav-total-count");
    if (totalCountSpan) totalCountSpan.textContent = totalCount;

    const countAllEl = document.getElementById("notion-count-all");
    if (countAllEl) countAllEl.textContent = totalCount;
    const countPubEl = document.getElementById("notion-count-published");
    if (countPubEl) countPubEl.textContent = publishedCount;
    const countDraftEl = document.getElementById("notion-count-draft");
    if (countDraftEl) countDraftEl.textContent = draftCount;
    const countArchEl = document.getElementById("notion-count-archived");
    if (countArchEl) countArchEl.textContent = archivedCount;

    // Ensure active article ID is valid
    if (!currentArticleId && blogList.length > 0) {
      currentArticleId = blogList[0].id;
    } else if (currentArticleId && !blogList.some(p => p.id === currentArticleId)) {
      currentArticleId = blogList[0] ? blogList[0].id : null;
    }

    // Filter posts for status and search
    const filtered = blogList.filter(post => {
      const st = post.status || "published";
      if (notionStatusFilter !== "all" && st !== notionStatusFilter) {
        return false;
      }
      if (!notionSearchQuery) return true;
      const q = notionSearchQuery.toLowerCase();
      const titleMatch = (post.title || "").toLowerCase().includes(q);
      const tagsMatch = (Array.isArray(post.tags) ? post.tags.join(" ") : (post.tags || "")).toLowerCase().includes(q);
      return titleMatch || tagsMatch;
    });

    // Render left sidebar list
    const listContainer = document.getElementById("notion-posts-list-container");
    if (listContainer) {
      if (filtered.length === 0) {
        listContainer.innerHTML = `
          <div style="text-align: center; padding: 28px 12px; color: var(--text-muted); font-size: 13px;">
            <i class="fas fa-inbox" style="font-size: 26px; margin-bottom: 8px; display: block; opacity: 0.5;"></i>
            ${notionSearchQuery ? "No matching articles found." : "No articles in this section."}
          </div>`;
      } else {
        listContainer.innerHTML = filtered.map(post => {
          const actualIdx = state.blog.indexOf(post);
          const isActive = post.id === currentArticleId;
          const thumb = (post.coverImage || post.image || DEFAULT_BLOG_COVER);
          const icon = post.icon || "📝";
          const postType = BLOG_TYPE_LABELS[post.type] || "Article";
          const tags = Array.isArray(post.tags) ? post.tags : (post.tags ? String(post.tags).split(",") : []);
          const tagPillsHtml = tags.slice(0, 2).map(t => `<span class="notion-card-tag-badge">#${escapeHtml(t.trim())}</span>`).join(" ");
          const featuredStar = post.featured ? `<i class="fas fa-star notion-card-featured-star" title="Highlighted on homepage"></i>` : "";
          
          const st = post.status || "published";
          const stBadge = st === "published"
            ? '<span class="notion-status-badge status-published"><i class="fas fa-circle" style="font-size:6px;"></i> Live</span>'
            : (st === "draft"
              ? '<span class="notion-status-badge status-draft"><i class="fas fa-circle" style="font-size:6px;"></i> Draft</span>'
              : '<span class="notion-status-badge status-archived"><i class="fas fa-circle" style="font-size:6px;"></i> Arch</span>');

          return `
            <div class="notion-post-card ${isActive ? "active" : ""}" data-article-id="${escapeHtml(post.id)}">
              <div class="notion-card-thumb-wrap">
                <img src="${escapeHtml(formatAssetUrl(thumb))}" class="notion-card-thumb" onerror="this.src='${DEFAULT_BLOG_COVER}'" alt="Thumbnail" />
                <span class="notion-card-icon-badge">${escapeHtml(icon)}</span>
              </div>
              <div class="notion-card-info">
                <div class="notion-card-title">${escapeHtml(post.title || "Untitled Article")}</div>
                <div class="notion-card-meta">
                  ${stBadge}
                  <span class="notion-card-type-badge">${escapeHtml(postType)}</span>
                  <span>${escapeHtml(post.date || "Draft")}</span>
                  ${featuredStar}
                </div>
                ${tagPillsHtml ? `<div class="notion-card-tags-row">${tagPillsHtml}</div>` : ""}
              </div>
              <div class="notion-card-actions-col">
                <button type="button" class="btn-card-move-post btn-card-move-up" data-move-id="${escapeHtml(post.id)}" title="Move Up" ${actualIdx <= 0 ? "disabled" : ""}>
                  <i class="fas fa-chevron-up"></i>
                </button>
                <button type="button" class="btn-card-move-post btn-card-move-down" data-move-id="${escapeHtml(post.id)}" title="Move Down" ${actualIdx >= state.blog.length - 1 ? "disabled" : ""}>
                  <i class="fas fa-chevron-down"></i>
                </button>
                <button type="button" class="btn-card-dup-post" data-dup-id="${escapeHtml(post.id)}" title="Duplicate article">
                  <i class="far fa-clone"></i>
                </button>
                <button type="button" class="btn-card-del-post" data-del-id="${escapeHtml(post.id)}" title="Delete article">
                  <i class="fas fa-trash"></i>
                </button>
              </div>
            </div>`;
        }).join("");

        // Attach click listeners to cards
        listContainer.querySelectorAll(".notion-post-card").forEach(card => {
          card.addEventListener("click", (e) => {
            if (e.target.closest(".btn-card-del-post") || e.target.closest(".btn-card-dup-post") || e.target.closest(".btn-card-move-post")) return;
            const targetId = card.getAttribute("data-article-id");
            if (targetId && targetId !== currentArticleId) {
              currentArticleId = targetId;
              renderBlogTab();
            }
            if (window.innerWidth <= 992) {
              document.body.classList.remove("notion-nav-open");
            }
          });
        });

        // Attach move up/down reorder listeners (awaited with rollback)
        listContainer.querySelectorAll(".btn-card-move-up").forEach(btn => {
          btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const id = btn.getAttribute("data-move-id");
            const idx = state.blog.findIndex(p => p.id === id);
            if (idx <= 0) return;
            const snapshot = state.blog.slice();
            [state.blog[idx - 1], state.blog[idx]] = [state.blog[idx], state.blog[idx - 1]];
            renderBlogTab();
            const saved = await performMasterSave();
            if (!saved) {
              state.blog = snapshot;
              renderBlogTab();
            }
          });
        });

        listContainer.querySelectorAll(".btn-card-move-down").forEach(btn => {
          btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const id = btn.getAttribute("data-move-id");
            const idx = state.blog.findIndex(p => p.id === id);
            if (idx < 0 || idx >= state.blog.length - 1) return;
            const snapshot = state.blog.slice();
            [state.blog[idx], state.blog[idx + 1]] = [state.blog[idx + 1], state.blog[idx]];
            renderBlogTab();
            const saved = await performMasterSave();
            if (!saved) {
              state.blog = snapshot;
              renderBlogTab();
            }
          });
        });

        // Attach duplicate listeners (awaited with rollback)
        listContainer.querySelectorAll(".btn-card-dup-post").forEach(dupBtn => {
          dupBtn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const targetId = dupBtn.getAttribute("data-dup-id");
            const srcPost = state.blog.find(p => p.id === targetId);
            if (!srcPost) return;
            const snapshot = state.blog.slice();
            const cloned = JSON.parse(JSON.stringify(srcPost));
            cloned.id = "post-" + Date.now();
            cloned.title = `${srcPost.title || "Untitled"} (Copy)`;
            cloned.slug = ensureUniqueBlogSlug(`${srcPost.slug || "article"}-copy`, cloned.id);
            cloned.url = `/blog/${cloned.slug}/`;
            cloned.status = "draft";
            const srcIdx = state.blog.indexOf(srcPost);
            state.blog.splice(srcIdx + 1, 0, cloned);
            currentArticleId = cloned.id;
            renderBlogTab();
            const saved = await performMasterSave();
            if (saved) {
              showToast("✓ Article duplicated as draft & saved!", "success");
            } else {
              state.blog = snapshot;
              currentArticleId = srcPost.id;
              renderBlogTab();
            }
          });
        });

        // Attach delete listeners (awaited with rollback)
        listContainer.querySelectorAll(".btn-card-del-post").forEach(delBtn => {
          delBtn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const targetId = delBtn.getAttribute("data-del-id");
            const targetPost = state.blog.find(p => p.id === targetId);
            const title = targetPost ? (targetPost.title || "this post") : "this post";
            if (confirm(`Are you sure you want to delete "${title}"?`)) {
              const snapshot = state.blog.slice();
              const prevActive = currentArticleId;
              state.blog = state.blog.filter(p => p.id !== targetId);
              if (currentArticleId === targetId) {
                currentArticleId = state.blog[0] ? state.blog[0].id : null;
              }
              renderBlogTab();
              const saved = await performMasterSave();
              if (saved) {
                showToast(`Deleted "${title}"`, "info");
              } else {
                state.blog = snapshot;
                currentArticleId = prevActive;
                renderBlogTab();
              }
            }
          });
        });
      }
    }

    // Load active post into editor
    loadPostIntoNotionEditor(currentArticleId);
  }

  function loadPostIntoNotionEditor(articleId) {
    const statusBadge = document.getElementById("notion-active-status-badge");
    const canvas = document.getElementById("notion-editor-canvas");
    const titleInput = document.getElementById("notion-input-title");

    if (!Array.isArray(state.blog) || state.blog.length === 0) {
      if (statusBadge) statusBadge.textContent = "No Articles Yet";
      if (titleInput) titleInput.value = "";
      if (canvas) canvas.innerHTML = "<p>Click <b>+ New Blog Post</b> or <b>Import .md</b> above to create your first post.</p>";
      setNotionAutoSaveState("saved", "Empty");
      return;
    }

    let post = state.blog.find(p => p.id === articleId);
    if (!post) {
      post = state.blog[0];
      currentArticleId = post.id;
    }

    // Status Badge & Pill stats
    if (statusBadge) statusBadge.textContent = `Editing: ${post.title || "Untitled Article"}`;

    const propTypeSelect = document.getElementById("notion-prop-type-select");
    if (propTypeSelect) {
      propTypeSelect.value = BLOG_TYPE_LABELS[post.type] ? post.type : "article";
    }

    const lifecyclePill = document.getElementById("notion-active-lifecycle-pill");
    const st = post.status || "published";
    if (lifecyclePill) {
      lifecyclePill.className = `notion-status-badge status-${st}`;
      lifecyclePill.innerHTML = st === "published"
        ? '<i class="fas fa-circle" style="font-size:7px;"></i> LIVE'
        : (st === "draft"
          ? '<i class="fas fa-circle" style="font-size:7px;"></i> DRAFT'
          : '<i class="fas fa-circle" style="font-size:7px;"></i> ARCHIVED');
    }

    const propStatusSelect = document.getElementById("notion-prop-status-select");
    if (propStatusSelect) {
      propStatusSelect.value = st;
    }

    // Author display
    const propAuthor = document.getElementById("notion-prop-author-name");
    if (propAuthor) {
      propAuthor.textContent = (post.author && post.author.name) ? post.author.name : DEFAULT_AUTHOR.name;
    }

    // COVER IMAGE SYSTEM: Unique to each article ID!
    const coverContainer = document.getElementById("notion-cover-container");
    const coverPreview = document.getElementById("notion-cover-image-preview");
    const addCoverBar = document.getElementById("notion-add-cover-bar");

    const coverSrc = (post.coverImage || post.image || "").trim();
    if (coverSrc) {
      if (coverPreview) {
        coverPreview.src = formatAssetUrl(coverSrc);
        coverPreview.style.display = "block";
      }
      if (coverContainer) coverContainer.style.display = "block";
      if (addCoverBar) addCoverBar.style.display = "none";
    } else {
      if (coverPreview) {
        coverPreview.src = "";
        coverPreview.style.display = "none";
      }
      if (coverContainer) coverContainer.style.display = "none";
      if (addCoverBar) addCoverBar.style.display = "block";
    }

    // Page Icon Display
    const iconDisplay = document.getElementById("notion-page-icon-display");
    if (iconDisplay) iconDisplay.textContent = post.icon || "📝";

    // Title Input already fetched above
    if (titleInput) titleInput.value = post.title || "";

    // Properties
    const propDate = document.getElementById("notion-prop-date");
    if (propDate) propDate.value = post.date || "";

    const propReading = document.getElementById("notion-prop-reading-time");
    if (propReading) propReading.value = post.readingTime || "";

    // Tag Chips
    renderNotionTagChips(post.tags);

    const propSlug = document.getElementById("notion-prop-slug");
    if (propSlug) {
      const slugVal = post.slug || (post.url ? post.url.replace(/^\/blog\//, '').replace(/\/$/, '') : '');
      propSlug.value = slugVal;
    }

    const propThumb = document.getElementById("notion-prop-thumbnail");
    if (propThumb) propThumb.value = post.image || post.coverImage || "";

    const propExcerpt = document.getElementById("notion-prop-excerpt");
    if (propExcerpt) propExcerpt.value = post.description || "";

    const propFeatured = document.getElementById("notion-prop-featured");
    if (propFeatured) propFeatured.checked = !!post.featured;

    // View post link (auto-detects local static environment vs production clean URL)
    const viewPostLink = document.getElementById("btn-view-current-post-link");
    if (viewPostLink) {
      const slug = post.slug || (post.url ? post.url.replace(/^\/blog\//, '').replace(/\/$/, '') : '');
      const isLocalStatic = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
      viewPostLink.href = isLocalStatic ? `/blog/view.html?slug=${encodeURIComponent(slug)}` : `/blog/${slug}/`;
    }

    // Canvas Content already fetched above
    if (canvas) {
      canvas.innerHTML = post.contentHtml || "<p>Start writing your new article here, or type <b>'/'</b> for Notion blocks...</p>";
      updateNotionStats();
    }

    // Update live preview if active
    const previewWrapper = document.getElementById("notion-preview-wrapper");
    if (previewWrapper && previewWrapper.style.display !== "none") {
      renderNotionLivePreview();
    }
  }

  // Set Cover Image for an explicit Article ID (Guaranteed Zero Interference)
  async function setArticleCover(articleId, imageUrl) {
    if (!articleId) return;
    const post = state.blog.find(p => p.id === articleId);
    if (!post) return;

    post.coverImage = imageUrl;
    post.image = imageUrl; // mirror for cards

    // If currently editing this post, update editor DOM immediately
    if (currentArticleId === articleId) {
      const coverContainer = document.getElementById("notion-cover-container");
      const coverPreview = document.getElementById("notion-cover-image-preview");
      const addCoverBar = document.getElementById("notion-add-cover-bar");
      const propThumb = document.getElementById("notion-prop-thumbnail");

      if (imageUrl) {
        if (coverPreview) {
          coverPreview.src = formatAssetUrl(imageUrl);
          coverPreview.style.display = "block";
        }
        if (coverContainer) coverContainer.style.display = "block";
        if (addCoverBar) addCoverBar.style.display = "none";
        if (propThumb) propThumb.value = imageUrl;
      } else {
        if (coverPreview) {
          coverPreview.src = "";
          coverPreview.style.display = "none";
        }
        if (coverContainer) coverContainer.style.display = "none";
        if (addCoverBar) addCoverBar.style.display = "block";
        if (propThumb) propThumb.value = "";
      }

      // Update sidebar thumbnail
      const sideThumb = document.querySelector(`.notion-post-card[data-article-id="${articleId}"] .notion-card-thumb`);
      if (sideThumb) {
        if (imageUrl) {
          sideThumb.src = formatAssetUrl(imageUrl);
          sideThumb.style.display = "block";
        } else {
          sideThumb.style.display = "none";
        }
      }
    }

    renderNotionLivePreview();
    await performMasterSave();
  }

  // Save or Publish Article with Full Cloud Persistence
  async function savePostAction(targetStatus) {
    const post = getActiveArticle();
    if (!post) return;

    const tInp = document.getElementById("notion-input-title");
    if (tInp) post.title = tInp.value.trim() || "Untitled Article";

    const eInp = document.getElementById("notion-prop-excerpt");
    if (eInp) post.description = eInp.value.trim();

    const typeInp = document.getElementById("notion-prop-type-select");
    if (typeInp && BLOG_TYPE_LABELS[typeInp.value]) {
      post.type = typeInp.value;
    } else if (!post.type) {
      post.type = "article";
    }

    const sInp = document.getElementById("notion-prop-slug");
    if (sInp && sInp.value.trim()) {
      const cleanSlug = ensureUniqueBlogSlug(sInp.value.trim(), post.id);
      post.slug = cleanSlug;
      post.url = `/blog/${cleanSlug}/`;
      sInp.value = cleanSlug;
    } else if (!post.slug) {
      const autoSlug = ensureUniqueBlogSlug(post.title || "article", post.id);
      post.slug = autoSlug;
      post.url = `/blog/${autoSlug}/`;
    }

    if (!post.coverImage && !post.image) {
      post.coverImage = DEFAULT_BLOG_COVER;
      post.image = DEFAULT_BLOG_COVER;
    }

    const dInp = document.getElementById("notion-prop-date");
    if (dInp && dInp.value.trim()) {
      post.date = dInp.value.trim();
    } else {
      const now = new Date();
      const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      post.date = `${monthNames[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`;
    }

    const rInp = document.getElementById("notion-prop-reading-time");
    if (rInp && rInp.value.trim()) {
      post.readingTime = rInp.value.trim();
    }

    const canvasEl = document.getElementById("notion-editor-canvas");
    if (canvasEl) {
      post.contentHtml = canvasEl.innerHTML;
    }

    // Set lifecycle status
    if (targetStatus) {
      post.status = targetStatus;
    } else {
      const stSelect = document.getElementById("notion-prop-status-select");
      if (stSelect) post.status = stSelect.value;
    }

    // Real Author Identity
    post.author = DEFAULT_AUTHOR;
    post.updatedAt = Date.now();

    // Re-render UI elements
    renderBlogTab();

    // Persist to Supabase Database
    if (blogAutoSaveTimer) clearTimeout(blogAutoSaveTimer);
    setNotionAutoSaveState("saving", "Saving...");
    const saveSuccess = await performMasterSave();
    setNotionAutoSaveState(saveSuccess ? "saved" : "error", saveSuccess ? "Synced" : "Save failed");
    if (saveSuccess) {
      if (post.status === "published") {
        showToast(`✓ Published! "${post.title}" is live on website.`, "success");
      } else if (post.status === "draft") {
        showToast(`✓ Draft saved! "${post.title}" is stored securely.`, "success");
      } else {
        showToast(`✓ Article saved (${post.status}).`, "success");
      }
    }
  }

  function renderNotionTagChips(tags) {
    const chipsContainer = document.getElementById("notion-tag-chips");
    const hiddenTags = document.getElementById("notion-prop-tags");
    const tagList = Array.isArray(tags) ? tags : (tags ? String(tags).split(",").map(t => t.trim()).filter(Boolean) : []);
    if (hiddenTags) hiddenTags.value = tagList.join(", ");
    if (!chipsContainer) return;

    if (tagList.length === 0) {
      chipsContainer.innerHTML = `<span style="font-size: 11px; color: var(--text-muted); font-style: italic;">No tags yet</span>`;
      return;
    }

    chipsContainer.innerHTML = tagList.map((tag, tIdx) => `
      <span class="notion-tag-chip">
        #${escapeHtml(tag)}
        <span class="chip-del" data-tag-del-idx="${tIdx}" title="Remove tag">&times;</span>
      </span>
    `).join("");

    chipsContainer.querySelectorAll(".chip-del").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const delIdx = parseInt(btn.getAttribute("data-tag-del-idx"), 10);
        const curPost = getActiveArticle();
        if (!curPost) return;
        const curTags = Array.isArray(curPost.tags) ? [...curPost.tags] : [];
        curTags.splice(delIdx, 1);
        curPost.tags = curTags;
        renderNotionTagChips(curTags);
        renderBlogTab();
        renderNotionLivePreview();
      });
    });
  }

  function addNotionTag(newTag) {
    const curPost = getActiveArticle();
    if (!newTag || !curPost) return;
    const clean = newTag.trim().replace(/^#/, "").toLowerCase();
    if (!clean) return;
    const curTags = Array.isArray(curPost.tags) ? [...curPost.tags] : [];
    if (!curTags.includes(clean)) {
      curTags.push(clean);
      curPost.tags = curTags;
      renderNotionTagChips(curTags);
      renderBlogTab();
      renderNotionLivePreview();
    }
  }

  function updateNotionStats() {
    const canvas = document.getElementById("notion-editor-canvas");
    if (!canvas) return;
    const text = canvas.innerText || "";
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    
    const wordCounter = document.getElementById("notion-word-counter");
    if (wordCounter) wordCounter.innerHTML = `<i class="fas fa-pen-nib"></i> ${words} words`;

    const estimatedMins = Math.max(1, Math.ceil(words / 200));
    const readingPill = document.getElementById("notion-reading-pill");
    if (readingPill) readingPill.innerHTML = `<i class="far fa-clock"></i> ${estimatedMins} min read`;
  }

  function renderNotionLivePreview() {
    const target = document.getElementById("notion-preview-article-target");
    if (!target) return;
    const post = getActiveArticle() || {};
    const cover = post.coverImage || post.image || "";
    const icon = post.icon || "📝";
    const tags = Array.isArray(post.tags) ? post.tags : (post.tags ? String(post.tags).split(",") : []);
    const tagsHtml = tags.map(t => `<span class="tag">#${escapeHtml(t.trim())}</span>`).join(" ");

    target.innerHTML = `
      <article>
        ${cover ? `<div class="article-cover"><img src="${escapeHtml(cover)}" alt="Cover" /></div>` : ""}
        <header class="article-header">
          <div class="article-meta-row">
            <span class="meta-item"><i class="far fa-calendar-alt"></i> ${escapeHtml(post.date || "Today")}</span>
            <span class="meta-dot">•</span>
            <span class="readingTime"><i class="far fa-clock"></i> ${escapeHtml(post.readingTime || "3 min read")}</span>
            ${tags.length > 0 ? `<span class="meta-dot">•</span><div class="post-tags">${tagsHtml}</div>` : ""}
          </div>
          <h1>${escapeHtml(icon)} ${escapeHtml(post.title || "Untitled Article")}</h1>
        </header>
        <div class="prose">
          ${post.contentHtml || "<p>No content written yet.</p>"}
        </div>
        <section class="author-bio-card">
          <img src="https://npzqpcagdtnfuqhyngro.supabase.co/storage/v1/object/public/portfolio-assets/assets/profile/1.jpg" alt="Samarth" class="author-bio-avatar" onerror="this.src='/favicon.ico'" />
          <div class="author-bio-content">
            <h3>Written by Samarth Haveliwala</h3>
            <p>Developer building open-source software, games, and hardware — from custom cameras to interactive web platforms.</p>
            <div class="author-bio-links">
              <a href="https://github.com/samarth163-cloud" target="_blank"><i class="fab fa-github"></i> GitHub</a>
              <a href="/blog/"><i class="fas fa-book-open"></i> All Articles</a>
            </div>
          </div>
        </section>
      </article>`;
  }

  function saveCurrentCanvasSelection() {
    const canvas = document.getElementById("notion-editor-canvas");
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0);
      if (canvas && canvas.contains(r.commonAncestorContainer)) {
        savedCanvasRange = r.cloneRange();
        return;
      }
    }
  }

  function insertImageIntoBlogCanvas(imageUrl, altText = "") {
    const canvas = document.getElementById("notion-editor-canvas");
    if (!canvas) return;

    canvas.focus();
    const cleanAlt = altText || "Article illustration";

    const figure = document.createElement("figure");
    figure.className = "notion-image-figure";
    figure.style.margin = "20px 0";
    figure.style.textAlign = "center";
    figure.style.display = "block";

    const img = document.createElement("img");
    img.src = imageUrl;
    img.alt = cleanAlt;
    img.style.maxWidth = "100%";
    img.style.height = "auto";
    img.style.borderRadius = "8px";
    img.style.border = "3px solid #000";
    img.style.boxShadow = "4px 4px 0px #000";
    img.style.display = "inline-block";
    img.loading = "lazy";
    figure.appendChild(img);

    if (altText && altText !== "Pasted image" && !altText.startsWith("image-")) {
      const cap = document.createElement("figcaption");
      cap.textContent = altText;
      cap.style.fontSize = "12px";
      cap.style.color = "var(--text-muted, #71717a)";
      cap.style.marginTop = "8px";
      cap.style.fontStyle = "italic";
      figure.appendChild(cap);
    }

    const nextP = document.createElement("p");
    nextP.innerHTML = "<br>";

    const rawContent = canvas.innerHTML.trim();
    if (
      rawContent === "" ||
      rawContent === "<p><br></p>" ||
      canvas.innerText.includes("Start writing your new article here") ||
      canvas.innerText.includes("Start typing your new article here") ||
      canvas.innerText.includes("type '/' for commands")
    ) {
      canvas.innerHTML = "";
    }

    let inserted = false;
    const sel = window.getSelection();
    let targetRange = savedCanvasRange;

    if (sel && sel.rangeCount > 0) {
      const curRange = sel.getRangeAt(0);
      if (canvas.contains(curRange.commonAncestorContainer)) {
        targetRange = curRange;
      }
    }

    if (targetRange && canvas.contains(targetRange.commonAncestorContainer)) {
      try {
        targetRange.deleteContents();
        targetRange.insertNode(nextP);
        targetRange.insertNode(figure);
        inserted = true;
      } catch (err) {
        console.warn("Could not insert image at range:", err);
      }
    }

    if (!inserted) {
      canvas.appendChild(figure);
      canvas.appendChild(nextP);
    }

    try {
      if (sel) {
        sel.removeAllRanges();
        const newRange = document.createRange();
        newRange.setStart(nextP, 0);
        newRange.collapse(true);
        sel.addRange(newRange);
      }
    } catch (e) {}

    savedCanvasRange = null;

    const curPost = getActiveArticle();
    if (curPost) {
      curPost.contentHtml = canvas.innerHTML;
    }

    updateNotionStats();
    renderNotionLivePreview();
    performMasterSave();
  }

  // Cloud Media Picker Modal for inserting into canvas OR setting cover
  let cachedPickerFiles = [];
  async function openCloudMediaPicker(targetMode = "canvas") {
    pickerTargetMode = targetMode;
    if (targetMode === "canvas") {
      saveCurrentCanvasSelection();
    }

    const modal = document.getElementById("modal-cloud-media-picker");
    const grid = document.getElementById("picker-media-grid");
    const searchInput = document.getElementById("picker-media-search");
    const modalTitle = modal ? modal.querySelector(".modal-title span") : null;
    if (!modal || !grid) return;

    if (modalTitle) {
      modalTitle.textContent = targetMode === "cover"
        ? "Select Article Cover Image from Supabase Cloud"
        : "Choose from Supabase Cloud Database Media";
    }

    modal.style.display = "flex";
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 40px; color: var(--text-muted);">
        <i class="fas fa-spinner fa-spin fa-2x" style="color: #24b47e; margin-bottom: 12px;"></i>
        <p>Loading your Supabase Database Media...</p>
      </div>`;

    try {
      cachedPickerFiles = await fetchAllSupabaseFilesRecursively("");
      renderCloudMediaPickerGrid(cachedPickerFiles);
    } catch (e) {
      grid.innerHTML = `<div style="grid-column: 1 / -1; color: var(--accent-red); padding: 20px;">Failed to load files: ${e.message}</div>`;
    }

    if (searchInput) {
      searchInput.value = "";
      searchInput.oninput = (e) => {
        const q = e.target.value.toLowerCase().trim();
        const filtered = cachedPickerFiles.filter(f => (f.name || "").toLowerCase().includes(q));
        renderCloudMediaPickerGrid(filtered);
      };
    }

    const btnUploadNew = document.getElementById("btn-picker-upload-new");
    if (btnUploadNew) {
      btnUploadNew.onclick = () => {
        if (targetMode === "cover") {
          const coverFileInput = document.getElementById("notion-cover-file-input");
          if (coverFileInput) {
            modal.style.display = "none";
            coverFileInput.click();
          }
        } else {
          const inlineInput = document.getElementById("notion-inline-image-input");
          if (inlineInput) {
            modal.style.display = "none";
            inlineInput.click();
          }
        }
      };
    }

    const btnClose = document.getElementById("btn-close-media-picker-modal");
    const btnCancel = document.getElementById("btn-cancel-media-picker");
    if (btnClose) btnClose.onclick = () => { modal.style.display = "none"; };
    if (btnCancel) btnCancel.onclick = () => { modal.style.display = "none"; };
  }

  function renderCloudMediaPickerGrid(files) {
    const grid = document.getElementById("picker-media-grid");
    const modal = document.getElementById("modal-cloud-media-picker");
    if (!grid) return;

    if (!files || files.length === 0) {
      grid.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 40px 10px; color: var(--text-muted);">
          <i class="fas fa-images fa-2x" style="margin-bottom: 8px; opacity: 0.5;"></i>
          <p>No media files found in Supabase Storage.</p>
        </div>`;
      return;
    }

    const isCoverMode = pickerTargetMode === "cover";
    const actionLabel = isCoverMode ? "Set as Cover" : "Insert";
    const actionIcon = isCoverMode ? "fa-image" : "fa-plus";

    grid.innerHTML = files.map(file => {
      const filePath = file.fullPath || file.name;
      const publicUrl = file.publicUrl || getPublicStorageUrl(filePath);
      const isImg = file.metadata?.mimetype?.startsWith("image/") || filePath.match(/\.(png|jpe?g|webp|gif|svg|ico)$/i);
      return `
        <div class="picker-card" style="background: var(--bg-surface); border: 2px solid var(--border-color); border-radius: 6px; padding: 8px; text-align: center; display: flex; flex-direction: column; gap: 8px; transition: transform 0.15s ease;">
          <div style="width: 100%; height: 110px; background: #111; border: 1px solid var(--border-color); border-radius: 4px; overflow: hidden; display: flex; align-items: center; justify-content: center;">
            ${isImg ? `<img src="${escapeHtml(publicUrl)}" alt="${escapeHtml(file.name)}" style="max-width: 100%; max-height: 100%; object-fit: cover;" onerror="this.onerror=null;this.src='${DEFAULT_BLOG_COVER}'" />` : `<i class="fas fa-file-pdf" style="font-size: 38px; color: #e53e3e;"></i>`}
          </div>
          <div style="font-size: 11px; font-family: var(--font-mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHtml(filePath)}">
            ${escapeHtml(file.name)}
          </div>
          <button type="button" class="btn btn-sm btn-yellow btn-picker-select" data-url="${escapeHtml(publicUrl)}" data-name="${escapeHtml(file.name)}" style="width: 100%; font-size: 11px;">
            <i class="fas ${actionIcon}"></i> ${actionLabel}
          </button>
        </div>
      `;
    }).join("");

    grid.querySelectorAll(".btn-picker-select").forEach(btn => {
      btn.onclick = () => {
        const url = btn.getAttribute("data-url");
        const name = btn.getAttribute("data-name");
        if (modal) modal.style.display = "none";
        if (isCoverMode) {
          setArticleCover(currentArticleId, url);
          showToast("✓ Cover image updated from cloud media!", "success");
        } else {
          insertImageIntoBlogCanvas(url, name);
          showToast("✓ Image inserted into article!", "success");
        }
      };
    });
  }

  // Setup Notion Studio Event Listeners
  function initNotionStudioEvents() {
    // Search input
    const searchInput = document.getElementById("notion-posts-search");
    if (searchInput) {
      searchInput.addEventListener("input", (e) => {
        notionSearchQuery = e.target.value.trim();
        renderBlogTab();
      });
    }

    // Status filter tabs in CMS sidebar
    document.querySelectorAll(".notion-filter-tab").forEach(tab => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".notion-filter-tab").forEach(t => t.classList.remove("active"));
        tab.classList.add("active");
        notionStatusFilter = tab.getAttribute("data-status-filter") || "all";
        renderBlogTab();
      });
    });

    // Emoji Picker Popover
    const iconBtn = document.getElementById("notion-page-icon-btn");
    const emojiPopover = document.getElementById("notion-emoji-popover");
    if (iconBtn && emojiPopover) {
      iconBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        emojiPopover.style.display = emojiPopover.style.display === "none" ? "block" : "none";
      });
      emojiPopover.querySelectorAll(".emoji-btn").forEach(btn => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const emoji = btn.getAttribute("data-emoji");
          const curPost = getActiveArticle();
          if (curPost) {
            curPost.icon = emoji;
            const displayEl = document.getElementById("notion-page-icon-display");
            if (displayEl) displayEl.textContent = emoji;
            renderBlogTab();
            renderNotionLivePreview();
          }
          emojiPopover.style.display = "none";
        });
      });
      document.addEventListener("click", (e) => {
        if (!e.target.closest("#notion-page-icon-btn") && !e.target.closest("#notion-emoji-popover")) {
          emojiPopover.style.display = "none";
        }
      });
    }

    // Tag inline input
    const tagInput = document.getElementById("notion-tag-add-input");
    if (tagInput) {
      tagInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === ",") {
          e.preventDefault();
          addNotionTag(tagInput.value);
          tagInput.value = "";
        }
      });
    }

    // Preset Quick-Add Tags
    document.querySelectorAll(".btn-tag-preset").forEach(btn => {
      btn.addEventListener("click", () => {
        const t = btn.getAttribute("data-tag");
        addNotionTag(t);
      });
    });

    // Add New Post buttons
    const btnNewTop = document.getElementById("btn-create-new-blog");
    const btnNewBottom = document.getElementById("btn-nav-add-post");
    const createPostAction = async () => {
      const now = new Date();
      const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      const dateStr = `${monthNames[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`;
      const newSlug = ensureUniqueBlogSlug(`new-article-${Date.now().toString().slice(-4)}`);

      const newPost = {
        id: "post-" + Date.now(),
        type: "article",
        icon: "📝",
        title: "Untitled Article",
        slug: newSlug,
        url: `/blog/${newSlug}/`,
        description: "A short summary of this article...",
        date: dateStr,
        readingTime: "3 min read",
        coverImage: DEFAULT_BLOG_COVER,
        image: DEFAULT_BLOG_COVER,
        tags: ["tech", "development"],
        status: "draft",
        author: DEFAULT_AUTHOR,
        featured: false,
        contentHtml: "<p>Start writing your new article here, or type <b>'/'</b> for Notion blocks...</p>",
        updatedAt: Date.now()
      };

      if (!Array.isArray(state.blog)) state.blog = [];
      state.blog.unshift(newPost);
      currentArticleId = newPost.id;
      renderBlogTab();

      const titleInput = document.getElementById("notion-input-title");
      if (titleInput) {
        titleInput.focus();
        titleInput.select();
      }
      setNotionAutoSaveState("saving", "Creating...");
      const saved = await performMasterSave();
      setNotionAutoSaveState(saved ? "saved" : "error", saved ? "Synced" : "Save failed");
      if (saved) {
        showToast("✓ Created new draft article & saved to Supabase!", "success");
      }
    };

    if (btnNewTop) btnNewTop.addEventListener("click", createPostAction);
    if (btnNewBottom) btnNewBottom.addEventListener("click", createPostAction);

    // Markdown & JSON Import / Export Controls
    const btnExportMd = document.getElementById("btn-export-md-blog");
    if (btnExportMd) btnExportMd.addEventListener("click", exportActiveArticleAsMarkdown);

    const btnExportJson = document.getElementById("btn-export-json-blog");
    if (btnExportJson) btnExportJson.addEventListener("click", exportAllBlogsAsJson);

    const btnImportMd = document.getElementById("btn-import-md-blog");
    const inputImportMd = document.getElementById("input-import-md-blog");
    if (btnImportMd && inputImportMd) {
      btnImportMd.addEventListener("click", () => {
        inputImportMd.value = "";
        inputImportMd.click();
      });
      inputImportMd.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const text = await file.text();
          const { meta, body } = parseFrontmatterAndMarkdown(text);
          const fallbackTitle = file.name.replace(/\.(md|markdown|txt)$/i, "").replace(/[-_]+/g, " ");
          const newPost = normalizeBlogPost({
            title: meta.title || fallbackTitle,
            slug: meta.slug || meta.title || fallbackTitle,
            type: meta.type || "article",
            status: meta.status || "draft",
            date: meta.date,
            readingTime: meta.readingTime,
            icon: meta.icon || "📝",
            tags: meta.tags || [],
            coverImage: meta.coverImage || meta.image || DEFAULT_BLOG_COVER,
            description: meta.description || "",
            featured: meta.featured || false,
            contentHtml: markdownToSafeHtml(body)
          });
          if (!Array.isArray(state.blog)) state.blog = [];
          state.blog.unshift(newPost);
          currentArticleId = newPost.id;
          renderBlogTab();
          const saved = await performMasterSave();
          if (saved) {
            showToast(`✓ Imported "${newPost.title}" from Markdown & saved!`, "success");
          }
        } catch (err) {
          console.error("Markdown import failed:", err);
          showToast("Markdown import failed: " + err.message, "error");
        }
      });
    }

    const btnImportJson = document.getElementById("btn-import-json-blog");
    const inputImportJson = document.getElementById("input-import-json-blog");
    if (btnImportJson && inputImportJson) {
      btnImportJson.addEventListener("click", () => {
        inputImportJson.value = "";
        inputImportJson.click();
      });
      inputImportJson.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          const incoming = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.blog) ? parsed.blog : [parsed]);
          if (!Array.isArray(state.blog)) state.blog = [];
          let addedCount = 0;
          incoming.forEach((raw, idx) => {
            if (!raw || typeof raw !== "object") return;
            const post = normalizeBlogPost({ ...raw, id: "post-" + (Date.now() + idx) }, idx);
            state.blog.unshift(post);
            currentArticleId = post.id;
            addedCount++;
          });
          if (addedCount === 0) {
            showToast("No valid blog posts found in JSON file.", "error");
            return;
          }
          renderBlogTab();
          const saved = await performMasterSave();
          if (saved) {
            showToast(`✓ Imported ${addedCount} blog post(s) from JSON & saved!`, "success");
          }
        } catch (err) {
          console.error("JSON import failed:", err);
          showToast("JSON import failed: " + err.message, "error");
        }
      });
    }

    // View Modes toggle (Canvas vs Preview)
    const btnModeCanvas = document.getElementById("btn-mode-canvas");
    const btnModePreview = document.getElementById("btn-mode-preview");
    const canvasWrapper = document.getElementById("notion-canvas-wrapper");
    const previewWrapper = document.getElementById("notion-preview-wrapper");

    if (btnModeCanvas && btnModePreview && canvasWrapper && previewWrapper) {
      btnModeCanvas.addEventListener("click", () => {
        btnModeCanvas.classList.add("active");
        btnModePreview.classList.remove("active");
        canvasWrapper.style.display = "";
        previewWrapper.style.display = "none";
      });

      btnModePreview.addEventListener("click", () => {
        btnModePreview.classList.add("active");
        btnModeCanvas.classList.remove("active");
        canvasWrapper.style.display = "none";
        previewWrapper.style.display = "block";
        renderNotionLivePreview();
      });
    }

    // Responsive Device Simulator in Live Preview
    const deviceBtns = document.querySelectorAll(".preview-device-btn");
    const viewportFrame = document.getElementById("preview-viewport-frame");
    deviceBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        deviceBtns.forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const dev = btn.getAttribute("data-device");
        if (viewportFrame) {
          viewportFrame.classList.remove("device-tablet", "device-mobile");
          if (dev === "tablet") viewportFrame.classList.add("device-tablet");
          if (dev === "mobile") viewportFrame.classList.add("device-mobile");
        }
      });
    });

    // Save Draft Button
    const btnSaveDraft = document.getElementById("btn-save-draft-post");
    if (btnSaveDraft) {
      btnSaveDraft.addEventListener("click", () => savePostAction("draft"));
    }

    // Publish Button
    const btnPublish = document.getElementById("btn-publish-current-post");
    if (btnPublish) {
      btnPublish.addEventListener("click", () => savePostAction("published"));
    }

    // Legacy Save Button fallback
    const btnSaveLegacy = document.getElementById("btn-save-current-post");
    if (btnSaveLegacy) {
      btnSaveLegacy.addEventListener("click", () => savePostAction());
    }

    // Post Type Select in Properties
    const propTypeSelect = document.getElementById("notion-prop-type-select");
    if (propTypeSelect) {
      propTypeSelect.addEventListener("change", (e) => {
        const curPost = getActiveArticle();
        if (curPost) {
          curPost.type = e.target.value;
          renderBlogTab();
          triggerAutoSave();
        }
      });
    }

    // Status Select in Properties
    const propStatusSelect = document.getElementById("notion-prop-status-select");
    if (propStatusSelect) {
      propStatusSelect.addEventListener("change", (e) => {
        const curPost = getActiveArticle();
        if (curPost) {
          curPost.status = e.target.value;
          renderBlogTab();
          triggerAutoSave();
        }
      });
    }

    // Delete Current Post button (awaited with rollback)
    const btnDelCurrent = document.getElementById("btn-delete-current-post");
    if (btnDelCurrent) {
      btnDelCurrent.addEventListener("click", async () => {
        if (!state.blog || state.blog.length === 0) return;
        const post = getActiveArticle();
        const title = post ? (post.title || "this article") : "this article";
        if (confirm(`Delete article "${title}"?`)) {
          const snapshot = state.blog.slice();
          const prevId = currentArticleId;
          state.blog = state.blog.filter(p => p.id !== currentArticleId);
          currentArticleId = state.blog[0] ? state.blog[0].id : null;
          renderBlogTab();
          const saved = await performMasterSave();
          if (saved) {
            showToast(`Deleted "${title}"`, "info");
          } else {
            state.blog = snapshot;
            currentArticleId = prevId;
            renderBlogTab();
          }
        }
      });
    }

    // Title editing in real time
    const titleInput = document.getElementById("notion-input-title");
    if (titleInput) {
      titleInput.addEventListener("input", (e) => {
        const curPost = getActiveArticle();
        if (!curPost) return;
        const val = e.target.value;
        curPost.title = val;
        
        // Auto-generate slug if it's default or empty
        const currentSlug = curPost.slug;
        if (!currentSlug || currentSlug.startsWith("untitled") || currentSlug.startsWith("new-article")) {
          const autoSlug = val.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
          if (autoSlug) {
            curPost.slug = autoSlug;
            curPost.url = `/blog/${autoSlug}/`;
            const slugInput = document.getElementById("notion-prop-slug");
            if (slugInput) slugInput.value = autoSlug;
          }
        }

        // Update card in sidebar in real-time
        const activeCard = document.querySelector(`.notion-post-card[data-article-id="${currentArticleId}"] .notion-card-title`);
        if (activeCard) activeCard.textContent = val || "Untitled Article";

        const statusBadge = document.getElementById("notion-active-status-badge");
        if (statusBadge) statusBadge.textContent = `Editing: ${val || "Untitled"}`;
        triggerAutoSave();
      });
    }

    // Property inputs real-time binding
    const propDate = document.getElementById("notion-prop-date");
    if (propDate) {
      propDate.addEventListener("input", (e) => {
        const curPost = getActiveArticle();
        if (curPost) {
          curPost.date = e.target.value;
          triggerAutoSave();
        }
      });
    }

    const btnSetToday = document.getElementById("btn-prop-set-today");
    if (btnSetToday && propDate) {
      btnSetToday.addEventListener("click", () => {
        const now = new Date();
        const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
        const todayStr = `${monthNames[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`;
        propDate.value = todayStr;
        const curPost = getActiveArticle();
        if (curPost) {
          curPost.date = todayStr;
          triggerAutoSave();
        }
      });
    }

    const propReading = document.getElementById("notion-prop-reading-time");
    if (propReading) {
      propReading.addEventListener("input", (e) => {
        const curPost = getActiveArticle();
        if (curPost) {
          curPost.readingTime = e.target.value;
          triggerAutoSave();
        }
      });
    }

    const btnAutocalc = document.getElementById("btn-prop-autocalc");
    if (btnAutocalc && propReading) {
      btnAutocalc.addEventListener("click", () => {
        const canvas = document.getElementById("notion-editor-canvas");
        const text = canvas ? (canvas.innerText || "") : "";
        const words = text.trim() ? text.trim().split(/\s+/).length : 0;
        const mins = Math.max(1, Math.ceil(words / 200)) + " min read";
        propReading.value = mins;
        const curPost = getActiveArticle();
        if (curPost) {
          curPost.readingTime = mins;
          triggerAutoSave();
        }
        showToast(`Calculated reading time: ${mins}`, "info");
      });
    }

    const propSlug = document.getElementById("notion-prop-slug");
    if (propSlug) {
      propSlug.addEventListener("input", (e) => {
        const curPost = getActiveArticle();
        if (curPost) {
          const cleanSlug = e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "");
          curPost.slug = cleanSlug;
          curPost.url = `/blog/${cleanSlug}/`;
          triggerAutoSave();
        }
      });
    }

    const propThumb = document.getElementById("notion-prop-thumbnail");
    if (propThumb) {
      propThumb.addEventListener("input", (e) => {
        const curPost = getActiveArticle();
        if (curPost) {
          setArticleCover(curPost.id, e.target.value.trim());
        }
      });
    }

    const propExcerpt = document.getElementById("notion-prop-excerpt");
    if (propExcerpt) {
      propExcerpt.addEventListener("input", (e) => {
        const curPost = getActiveArticle();
        if (curPost) {
          curPost.description = e.target.value;
          triggerAutoSave();
        }
      });
    }

    const propFeatured = document.getElementById("notion-prop-featured");
    if (propFeatured) {
      propFeatured.addEventListener("change", (e) => {
        const curPost = getActiveArticle();
        if (curPost) {
          curPost.featured = e.target.checked;
          renderBlogTab();
          triggerAutoSave();
        }
      });
    }

    // =========================================================================
    // COVER IMAGE CONTROLS: Popover, Device Upload, Media Library & Direct URL
    // =========================================================================
    const btnCoverTrigger = document.getElementById("btn-trigger-cover-upload");
    const btnShowAddCover = document.getElementById("btn-show-add-cover");
    const coverPopover = document.getElementById("cover-options-popover");
    const coverFileInput = document.getElementById("notion-cover-file-input");

    const toggleCoverPopover = (e) => {
      e.stopPropagation();
      if (!coverPopover) return;
      coverPopover.style.display = coverPopover.style.display === "none" ? "flex" : "none";
    };

    if (btnCoverTrigger) btnCoverTrigger.addEventListener("click", toggleCoverPopover);
    if (btnShowAddCover) btnShowAddCover.addEventListener("click", toggleCoverPopover);

    document.addEventListener("click", (e) => {
      if (coverPopover && !e.target.closest("#cover-options-popover") && !e.target.closest("#btn-trigger-cover-upload") && !e.target.closest("#btn-show-add-cover")) {
        coverPopover.style.display = "none";
      }
    });

    // 1. Upload from Device
    const btnCoverOptUpload = document.getElementById("btn-cover-opt-upload");
    if (btnCoverOptUpload && coverFileInput) {
      btnCoverOptUpload.addEventListener("click", () => {
        if (coverPopover) coverPopover.style.display = "none";
        coverFileInput.click();
      });

      coverFileInput.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        const boundArticleId = currentArticleId;
        const validTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml"];
        if (!validTypes.includes(file.type)) {
          showToast("Please upload a valid image (JPG, PNG, WebP, GIF, SVG).", "error");
          coverFileInput.value = "";
          return;
        }

        if (file.size > 15 * 1024 * 1024) {
          showToast("File size must be under 15MB.", "error");
          coverFileInput.value = "";
          return;
        }

        try {
          showToast("Uploading cover image to Supabase Storage...", "info");
          const res = await uploadSupabaseStorageFile(file);
          if (res && res.url) {
            await setArticleCover(boundArticleId, res.url);
            showToast("✓ Cover image permanently associated with article!", "success");
          }
        } catch (err) {
          console.error(err);
          showToast("Failed to upload cover: " + err.message, "error");
        } finally {
          coverFileInput.value = "";
        }
      });
    }

    // 2. Select from Cloud Media
    const btnCoverOptMedia = document.getElementById("btn-cover-opt-media");
    if (btnCoverOptMedia) {
      btnCoverOptMedia.addEventListener("click", () => {
        if (coverPopover) coverPopover.style.display = "none";
        openCloudMediaPicker("cover");
      });
    }

    // 3. Enter Direct URL
    const btnCoverOptUrl = document.getElementById("btn-cover-opt-url");
    if (btnCoverOptUrl) {
      btnCoverOptUrl.addEventListener("click", () => {
        if (coverPopover) coverPopover.style.display = "none";
        const curPost = getActiveArticle();
        const currentUrl = curPost ? (curPost.coverImage || curPost.image || "") : "";
        const url = prompt("Enter image URL for article cover banner:", currentUrl);
        if (url !== null && curPost) {
          setArticleCover(curPost.id, url.trim());
          showToast("Cover URL updated!", "success");
        }
      });
    }

    // 4. Use Default Cover
    const btnCoverOptDefault = document.getElementById("btn-cover-opt-default");
    if (btnCoverOptDefault) {
      btnCoverOptDefault.addEventListener("click", async () => {
        if (coverPopover) coverPopover.style.display = "none";
        const curPost = getActiveArticle();
        if (curPost) {
          await setArticleCover(curPost.id, DEFAULT_BLOG_COVER);
          showToast("✓ Applied default blog cover banner!", "success");
        }
      });
    }

    // 5. Remove Cover
    const btnRemoveCover = document.getElementById("btn-remove-cover");
    if (btnRemoveCover) {
      btnRemoveCover.addEventListener("click", () => {
        const curPost = getActiveArticle();
        if (curPost) {
          setArticleCover(curPost.id, "");
          showToast("Cover removed from article.", "info");
        }
      });
    }

    // Thumbnail upload button in properties panel
    const btnUploadThumb = document.getElementById("btn-upload-thumbnail");
    const thumbFileInput = document.getElementById("notion-thumbnail-file-input");
    if (btnUploadThumb && thumbFileInput) {
      btnUploadThumb.addEventListener("click", () => thumbFileInput.click());
      thumbFileInput.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const boundArticleId = currentArticleId;
        try {
          showToast("Uploading thumbnail to Supabase Storage...", "info");
          const res = await uploadSupabaseStorageFile(file);
          if (res && res.url) {
            await setArticleCover(boundArticleId, res.url);
            showToast("✓ Thumbnail updated!", "success");
          }
        } catch (err) {
          console.error(err);
          showToast("Failed to upload thumbnail: " + err.message, "error");
        } finally {
          thumbFileInput.value = "";
        }
      });
    }

    // Canvas Input Sync & Selection Tracker
    const canvas = document.getElementById("notion-editor-canvas");
    if (canvas) {
      canvas.addEventListener("input", () => {
        const curPost = getActiveArticle();
        if (curPost) {
          curPost.contentHtml = canvas.innerHTML;
          updateNotionStats();
          triggerAutoSave();
        }
      });

      canvas.addEventListener("mouseup", saveCurrentCanvasSelection);
      canvas.addEventListener("touchend", saveCurrentCanvasSelection);

      // Keyboard navigation for Slash Menu
      canvas.addEventListener("keydown", (e) => {
        if (isSlashMenuOpen) {
          const slashMenu = document.getElementById("notion-slash-menu");
          if (!slashMenu) return;
          const visibleItems = Array.from(slashMenu.querySelectorAll(".slash-item")).filter(i => i.style.display !== "none");

          if (e.key === "ArrowDown") {
            e.preventDefault();
            let curIdx = visibleItems.findIndex(i => i.classList.contains("selected"));
            if (curIdx >= 0) visibleItems[curIdx].classList.remove("selected");
            let nextIdx = (curIdx + 1) % visibleItems.length;
            if (visibleItems[nextIdx]) {
              visibleItems[nextIdx].classList.add("selected");
              visibleItems[nextIdx].scrollIntoView({ block: "nearest" });
            }
            return;
          }

          if (e.key === "ArrowUp") {
            e.preventDefault();
            let curIdx = visibleItems.findIndex(i => i.classList.contains("selected"));
            if (curIdx >= 0) visibleItems[curIdx].classList.remove("selected");
            let prevIdx = (curIdx - 1 + visibleItems.length) % visibleItems.length;
            if (visibleItems[prevIdx]) {
              visibleItems[prevIdx].classList.add("selected");
              visibleItems[prevIdx].scrollIntoView({ block: "nearest" });
            }
            return;
          }

          if (e.key === "Enter") {
            e.preventDefault();
            const selected = visibleItems.find(i => i.classList.contains("selected")) || visibleItems[0];
            if (selected) {
              const action = selected.getAttribute("data-action");
              executeNotionSlashAction(action);
              closeNotionSlashMenu();
            }
            return;
          }

          if (e.key === "Escape") {
            e.preventDefault();
            closeNotionSlashMenu();
            return;
          }
        }
      });

      canvas.addEventListener("keyup", (e) => {
        saveCurrentCanvasSelection();

        if (e.key === "/") {
          openNotionSlashMenu();
          return;
        }

        if (isSlashMenuOpen) {
          if (e.key === "Escape") {
            closeNotionSlashMenu();
            return;
          }

          const sel = window.getSelection();
          if (!sel || sel.rangeCount === 0) return;
          const curRange = sel.getRangeAt(0);

          if (curRange.startContainer === slashTextNode) {
            const nodeText = slashTextNode.textContent || "";
            if (slashOffset >= 0 && nodeText.charAt(slashOffset) === "/") {
              const query = nodeText.substring(slashOffset + 1, curRange.startOffset);
              filterSlashMenu(query);
            } else {
              closeNotionSlashMenu();
            }
          } else {
            closeNotionSlashMenu();
          }
        }
      });

      // Paste image from clipboard directly into canvas
      canvas.addEventListener("paste", async (e) => {
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;
        for (let i = 0; i < items.length; i++) {
          if (items[i].type.indexOf("image") !== -1) {
            e.preventDefault();
            const file = items[i].getAsFile();
            if (file) {
              saveCurrentCanvasSelection();
              showToast("Uploading pasted image to Supabase Storage...", "info");
              try {
                const res = await uploadSupabaseStorageFile(file, `pasted-${Date.now()}.png`);
                if (res && res.url) {
                  insertImageIntoBlogCanvas(res.url, "Pasted image");
                  showToast("✓ Pasted image saved in Supabase Storage!", "success");
                }
              } catch (err) {
                console.error("Paste upload failed", err);
                showToast("Failed to upload pasted image: " + err.message, "error");
              }
            }
            return;
          }
        }
      });

      // Drag and drop image file into canvas
      canvas.addEventListener("dragover", (e) => {
        e.preventDefault();
      });
      canvas.addEventListener("drop", async (e) => {
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          const file = e.dataTransfer.files[0];
          if (file.type && file.type.startsWith("image/")) {
            e.preventDefault();
            saveCurrentCanvasSelection();
            showToast("Uploading dropped image to Supabase Storage...", "info");
            try {
              const res = await uploadSupabaseStorageFile(file);
              if (res && res.url) {
                insertImageIntoBlogCanvas(res.url, file.name);
                showToast("✓ Dropped image saved in Supabase Storage!", "success");
              }
            } catch (err) {
              console.error(err);
              showToast("Failed to upload image: " + err.message, "error");
            }
          }
        }
      });
    }

    // Formatting Toolbar Buttons
    const toolbar = document.getElementById("notion-toolbar");
    if (toolbar) {
      toolbar.addEventListener("mousedown", (e) => {
        const btn = e.target.closest("button");
        if (btn) {
          e.preventDefault();
        }
      });

      toolbar.querySelectorAll("[data-cmd]").forEach(btn => {
        btn.addEventListener("click", () => {
          const cmd = btn.getAttribute("data-cmd");
          document.execCommand(cmd, false, null);
          const curPost = getActiveArticle();
          if (canvas && curPost) {
            curPost.contentHtml = canvas.innerHTML;
          }
        });
      });

      const blockSelect = document.getElementById("notion-format-block");
      if (blockSelect) {
        blockSelect.addEventListener("change", (e) => {
          const tag = e.target.value;
          document.execCommand("formatBlock", false, `<${tag}>`);
          const curPost = getActiveArticle();
          if (canvas && curPost) {
            curPost.contentHtml = canvas.innerHTML;
          }
        });
      }

      const btnCallout = document.getElementById("btn-insert-callout");
      if (btnCallout) {
        btnCallout.addEventListener("click", () => executeNotionSlashAction("callout"));
      }

      const btnCode = document.getElementById("btn-insert-code");
      if (btnCode) {
        btnCode.addEventListener("click", () => executeNotionSlashAction("code"));
      }

      const btnDivider = document.getElementById("btn-insert-divider");
      if (btnDivider) {
        btnDivider.addEventListener("click", () => executeNotionSlashAction("divider"));
      }

      const btnTable = document.getElementById("btn-insert-table");
      if (btnTable) {
        btnTable.addEventListener("click", () => executeNotionSlashAction("table"));
      }

      const btnVideo = document.getElementById("btn-insert-video");
      if (btnVideo) {
        btnVideo.addEventListener("click", () => executeNotionSlashAction("video"));
      }

      const btnLink = document.getElementById("btn-insert-link");
      if (btnLink) {
        btnLink.addEventListener("click", () => {
          const url = prompt("Enter URL link:");
          if (url) {
            document.execCommand("createLink", false, url);
            const curPost = getActiveArticle();
            if (canvas && curPost) {
              curPost.contentHtml = canvas.innerHTML;
            }
          }
        });
      }

      const btnImage = document.getElementById("btn-insert-image");
      const inlineImgInput = document.getElementById("notion-inline-image-input");
      if (btnImage && inlineImgInput) {
        btnImage.addEventListener("click", () => {
          saveCurrentCanvasSelection();
          inlineImgInput.click();
        });
        inlineImgInput.addEventListener("change", async (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          try {
            showToast("Uploading image to Supabase Storage...", "info");
            const res = await uploadSupabaseStorageFile(file);
            if (res && res.url) {
              insertImageIntoBlogCanvas(res.url, file.name);
              showToast("✓ Image inserted & saved!", "success");
            }
          } catch (err) {
            console.error(err);
            showToast("Failed to upload image: " + err.message, "error");
          } finally {
            inlineImgInput.value = "";
          }
        });
      }

      const btnCloudMedia = document.getElementById("btn-insert-cloud-media");
      if (btnCloudMedia) {
        btnCloudMedia.addEventListener("click", () => {
          openCloudMediaPicker("canvas");
        });
      }
    }

    // Notion Slash Menu Items & Setup
    const slashMenu = document.getElementById("notion-slash-menu");
    if (slashMenu) {
      slashMenu.addEventListener("mousedown", (e) => {
        e.preventDefault();
      });

      slashMenu.querySelectorAll(".slash-item").forEach(item => {
        item.addEventListener("click", () => {
          const action = item.getAttribute("data-action");
          executeNotionSlashAction(action);
          closeNotionSlashMenu();
        });
      });
    }

    document.addEventListener("click", (e) => {
      if (isSlashMenuOpen && !e.target.closest("#notion-slash-menu")) {
        closeNotionSlashMenu();
      }
    });

    window.addEventListener("resize", () => {
      if (isSlashMenuOpen) closeNotionSlashMenu();
    });
  }

  function openNotionSlashMenu() {
    const slashMenu = document.getElementById("notion-slash-menu");
    const canvas = document.getElementById("notion-editor-canvas");
    if (!slashMenu || !canvas) return;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);

    if (!canvas.contains(range.commonAncestorContainer)) return;

    savedSlashRange = range.cloneRange();
    slashTextNode = range.startContainer;
    slashOffset = Math.max(0, range.startOffset - 1);

    const rect = range.getBoundingClientRect();
    const menuWidth = 310;
    const menuHeight = 360;

    let top = rect.bottom + 8;
    let left = rect.left;

    if (left + menuWidth > window.innerWidth - 20) {
      left = window.innerWidth - menuWidth - 20;
    }
    if (left < 20) left = 20;

    if (top + menuHeight > window.innerHeight - 20) {
      top = Math.max(20, rect.top - menuHeight - 8);
    }

    slashMenu.style.position = "fixed";
    slashMenu.style.top = `${top}px`;
    slashMenu.style.left = `${left}px`;
    slashMenu.style.display = "block";
    isSlashMenuOpen = true;

    filterSlashMenu("");
  }

  function closeNotionSlashMenu() {
    const slashMenu = document.getElementById("notion-slash-menu");
    if (slashMenu) {
      slashMenu.style.display = "none";
      isSlashMenuOpen = false;
      savedSlashRange = null;
      slashTextNode = null;
      slashOffset = -1;
    }
  }

  function filterSlashMenu(query = "") {
    const slashMenu = document.getElementById("notion-slash-menu");
    if (!slashMenu) return;

    const q = query.toLowerCase().trim();
    const header = document.getElementById("slash-menu-header");
    if (header) {
      header.textContent = q ? `COMMANDS MATCHING "/${q}"` : "BASIC BLOCKS";
    }

    const items = Array.from(slashMenu.querySelectorAll(".slash-item"));
    let firstVisible = null;

    items.forEach(item => {
      const action = item.getAttribute("data-action") || "";
      const title = item.querySelector("strong")?.textContent.toLowerCase() || "";
      const desc = item.querySelector("span")?.textContent.toLowerCase() || "";

      const matches = !q || action.includes(q) || title.includes(q) || desc.includes(q);
      item.style.display = matches ? "flex" : "none";
      item.classList.remove("selected");

      if (matches && !firstVisible) {
        firstVisible = item;
      }
    });

    if (firstVisible) {
      firstVisible.classList.add("selected");
    }
  }

  function executeNotionSlashAction(action) {
    const canvas = document.getElementById("notion-editor-canvas");
    if (!canvas) return;
    canvas.focus();

    const sel = window.getSelection();
    if (slashTextNode && slashOffset >= 0) {
      try {
        const nodeText = slashTextNode.textContent || "";
        const curEnd = (sel && sel.rangeCount > 0 && sel.getRangeAt(0).startContainer === slashTextNode)
          ? sel.getRangeAt(0).startOffset
          : nodeText.length;

        if (slashOffset < nodeText.length) {
          const before = nodeText.substring(0, slashOffset);
          const after = nodeText.substring(curEnd);
          slashTextNode.textContent = before + after;

          const r = document.createRange();
          r.setStart(slashTextNode, before.length);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
          savedSlashRange = r;
        }
      } catch (err) {
        console.warn("Could not delete slash text node:", err);
      }
    }

    function insertElementAtRange(el, selectInside = true) {
      let r = (sel && sel.rangeCount > 0) ? sel.getRangeAt(0) : savedSlashRange;
      if (!r || !canvas.contains(r.commonAncestorContainer)) {
        canvas.appendChild(el);
        const trailingP = document.createElement("p");
        trailingP.innerHTML = "<br>";
        canvas.appendChild(trailingP);
        return;
      }

      let block = r.startContainer;
      while (block && block.parentNode !== canvas) {
        block = block.parentNode;
      }

      const isEmptyP = block && block.tagName === "P" && (block.textContent.trim() === "" || block.innerHTML === "<br>");
      if (isEmptyP) {
        canvas.replaceChild(el, block);
      } else if (block && block.parentNode === canvas) {
        block.insertAdjacentElement("afterend", el);
      } else {
        r.insertNode(el);
      }

      let nextBlock = el.nextElementSibling;
      if (!nextBlock) {
        const trailingP = document.createElement("p");
        trailingP.innerHTML = "<br>";
        el.insertAdjacentElement("afterend", trailingP);
      }

      if (selectInside) {
        try {
          const target = el.querySelector("p, h1, h2, h3, li, blockquote, code, td, .notion-callout-text") || el;
          const newRange = document.createRange();
          newRange.selectNodeContents(target);
          newRange.collapse(false);
          sel.removeAllRanges();
          sel.addRange(newRange);
        } catch (e) {}
      }
    }

    switch (action) {
      case "h1": {
        const h1 = document.createElement("h1");
        h1.textContent = "Heading 1";
        insertElementAtRange(h1);
        break;
      }
      case "h2": {
        const h2 = document.createElement("h2");
        h2.textContent = "Heading 2";
        insertElementAtRange(h2);
        break;
      }
      case "h3": {
        const h3 = document.createElement("h3");
        h3.textContent = "Heading 3";
        insertElementAtRange(h3);
        break;
      }
      case "text": {
        const p = document.createElement("p");
        p.innerHTML = "Type text here...";
        insertElementAtRange(p);
        break;
      }
      case "bullet": {
        const ul = document.createElement("ul");
        ul.className = "notion-bullet-list";
        const li = document.createElement("li");
        li.textContent = "List item";
        ul.appendChild(li);
        insertElementAtRange(ul);
        break;
      }
      case "number": {
        const ol = document.createElement("ol");
        ol.className = "notion-numbered-list";
        const li = document.createElement("li");
        li.textContent = "First item";
        ol.appendChild(li);
        insertElementAtRange(ol);
        break;
      }
      case "callout": {
        const callout = document.createElement("div");
        callout.className = "notion-callout";
        callout.contentEditable = "true";
        callout.innerHTML = `
          <span class="notion-callout-icon">💡</span>
          <div class="notion-callout-text"><b>Tip:</b> Add your important note or key takeaway here...</div>
        `;
        insertElementAtRange(callout);
        break;
      }
      case "code": {
        const pre = document.createElement("pre");
        pre.className = "notion-code-block";
        pre.contentEditable = "true";
        pre.innerHTML = `<code>// Write your code snippet here\nfunction example() {\n  return "Samarth Blog";\n}</code>`;
        insertElementAtRange(pre);
        break;
      }
      case "quote": {
        const bq = document.createElement("blockquote");
        bq.className = "notion-quote";
        bq.innerHTML = `"Add an inspiring quote or key takeaway statement here..."`;
        insertElementAtRange(bq);
        break;
      }
      case "table": {
        const table = document.createElement("table");
        table.className = "notion-table";
        table.innerHTML = `
          <thead>
            <tr>
              <th>Feature</th>
              <th>Description</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Hardware Prototyping</td>
              <td>Raspberry Pi Zero 2W custom casing</td>
              <td>Completed</td>
            </tr>
            <tr>
              <td>Game Jam Entry</td>
              <td>Unity retro arcade arcade game</td>
              <td>1st Place</td>
            </tr>
          </tbody>
        `;
        insertElementAtRange(table);
        break;
      }
      case "video": {
        const rawUrl = prompt("Enter YouTube Video URL (e.g. https://www.youtube.com/watch?v=... or https://youtu.be/...):");
        if (rawUrl) {
          let videoId = "";
          const m = rawUrl.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i);
          if (m && m[1]) videoId = m[1];
          if (videoId) {
            const wrap = document.createElement("div");
            wrap.className = "notion-video-embed";
            wrap.innerHTML = `<iframe src="https://www.youtube.com/embed/${videoId}" allowfullscreen frameborder="0"></iframe>`;
            insertElementAtRange(wrap, false);
          } else {
            showToast("Invalid YouTube URL. Please provide a standard YouTube video link.", "error");
          }
        }
        break;
      }
      case "divider": {
        const hr = document.createElement("hr");
        hr.className = "notion-divider";
        insertElementAtRange(hr, false);
        break;
      }
      case "image": {
        saveCurrentCanvasSelection();
        const imgInput = document.getElementById("notion-inline-image-input");
        if (imgInput) imgInput.click();
        break;
      }
    }

    const curPost = getActiveArticle();
    if (curPost && canvas) {
      curPost.contentHtml = canvas.innerHTML;
    }
    updateNotionStats();
    renderNotionLivePreview();
  }

  // =========================================================================
  // MASTER SAVE & PERSISTENCE
  // =========================================================================

  let isSavingMaster = false;

  async function performMasterSave() {
    if (isSavingMaster) {
      showToast("Save already in progress, please wait...", "info");
      return false;
    }

    const btnSave = document.getElementById("btn-save-master");
    const origHtml = btnSave ? btnSave.innerHTML : "";

    try {
      isSavingMaster = true;
      if (btnSave) {
        btnSave.disabled = true;
        btnSave.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Saving to Supabase Cloud...`;
      }

      // Scrape resume inputs
      if (state.resume) {
        if (!state.resume.header) state.resume.header = {};
        if (!state.resume.sectionTitles) state.resume.sectionTitles = {};

        const elName = document.getElementById("resume-name");
        if (elName) state.resume.header.name = elName.value;
        const elHeadline = document.getElementById("resume-headline");
        if (elHeadline) state.resume.header.headline = elHeadline.value;
        const elEyebrow = document.getElementById("resume-eyebrow");
        if (elEyebrow) state.resume.header.eyebrow = elEyebrow.value;
        const elLocation = document.getElementById("resume-location");
        if (elLocation) state.resume.header.location = elLocation.value;
        const elIntro = document.getElementById("resume-intro");
        if (elIntro) state.resume.introduction = elIntro.value;
        const elSkills = document.getElementById("resume-skills");
        if (elSkills) state.resume.skills = elSkills.value;

        document.querySelectorAll(".section-title-input").forEach((inp) => {
          const sec = inp.getAttribute("data-section");
          if (sec && inp.value.trim()) {
            state.resume.sectionTitles[sec] = inp.value.trim();
          }
        });

        if (!state.resume.download) state.resume.download = {};
        const elDlToggle = document.getElementById("resume-download-toggle");
        if (elDlToggle) state.resume.download.enabled = elDlToggle.checked;
        const elDlText = document.getElementById("resume-download-btn-text-input");
        if (elDlText && elDlText.value.trim()) state.resume.download.buttonText = elDlText.value.trim();
        const elDlUrl = document.getElementById("resume-download-url-input");
        if (elDlUrl && elDlUrl.value.trim()) state.resume.download.fileUrl = elDlUrl.value.trim();
      }

      // Check admin session (prefer active user session token, refresh if stale)
      let authSession = await getOrRefreshAuthSession().catch(() => null);
      const config = getSupabaseConfig();
      const usedSessionToken = Boolean(authSession && authSession.access_token);
      let bearerToken = usedSessionToken ? authSession.access_token : config.key;

      if (!bearerToken) {
        showToast("Authentication required: Please configure Supabase credentials in Settings.", "error");
        setAuthenticated(false);
        return false;
      }

      state._updatedAt = Date.now();

      // 1. Authoritative write to Supabase Cloud Database (AWAITED)
      let res = await writePortfolioDataToSupabase(config, bearerToken, state);

      // If Supabase rejected a stale/expired session JWT with 401, force-refresh once and retry
      if (res.status === 401 && usedSessionToken) {
        authSession = await getOrRefreshAuthSession(true).catch(() => null);
        if (authSession && authSession.access_token) {
          bearerToken = authSession.access_token;
          res = await writePortfolioDataToSupabase(config, bearerToken, state);
        }
      }

      if (!res.ok) {
        const errMessage = await parseSupabaseError(res);

        // Safely cache unsaved changes locally so user does not lose edits on re-login
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state, null, 2));
        } catch (e) {}

        updateSupabaseStatusBadge(false, "Supabase Error");
        if (res.status === 401 || res.status === 403) {
          setAuthenticated(false);
          showToast(`Session expired (${res.status}): ${errMessage}. Your draft is saved locally — please log in again.`, "error");
        } else {
          showToast(`Cloud save failed (${res.status}): ${errMessage}`, "error");
        }
        return false;
      }

      // 2. Confirmed cloud persistence -> Update local cache
      const serialized = JSON.stringify(state, null, 2);
      try {
        localStorage.setItem(STORAGE_KEY, serialized);
      } catch (e) {}

      updateSupabaseStatusBadge(true, "Supabase Synced");

      // Notify other tabs
      if (broadcastChannel) {
        broadcastChannel.postMessage({ type: "PORTFOLIO_UPDATED", timestamp: Date.now() });
      }

      // Optional local dev server update
      let serverSaved = false;
      try {
        const localRes = await fetch("/api/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: serialized,
        });
        if (localRes.ok) serverSaved = true;
      } catch (e) {}

      if (serverSaved) {
        showToast("Changes saved to Supabase Cloud & local disk! ☁️", "success");
      } else {
        showToast("Changes saved to Supabase Cloud! Live across all devices. ☁️", "success");
      }

      if (btnSave) {
        btnSave.classList.add("btn-yellow");
        setTimeout(() => btnSave.classList.remove("btn-yellow"), 600);
      }
      return true;
    } catch (err) {
      console.error("Master save error:", err);
      updateSupabaseStatusBadge(false, "Network Error");
      showToast("Error saving to cloud: " + err.message, "error");
      return false;
    } finally {
      isSavingMaster = false;
      if (btnSave) {
        btnSave.disabled = false;
        btnSave.innerHTML = origHtml;
      }
    }
  }

  const btnSaveMaster = document.getElementById("btn-save-master");
  if (btnSaveMaster) btnSaveMaster.addEventListener("click", performMasterSave);

  // Keyboard shortcut Ctrl+S or Cmd+S
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      performMasterSave();
    }
  });

  // Direct Save to Project File (File System Access or API or Download)
  async function saveDirectToDisk() {
    const jsonStr = JSON.stringify(state, null, 2);

    // 1. Try server API first
    try {
      const res = await fetch("/api/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: jsonStr,
      });
      if (res.ok) {
        showToast("Successfully written directly to data/portfolio-data.json on disk!", "success");
        return;
      }
    } catch (e) {
      // server not listening on /api/save
    }

    // 2. Try modern File System Access API
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: "portfolio-data.json",
          types: [
            {
              description: "JSON Data File",
              accept: { "application/json": [".json"] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(jsonStr);
        await writable.close();
        showToast("Saved file successfully!", "success");
        return;
      } catch (err) {
        if (err.name === "AbortError") return;
      }
    }

    // 3. Fallback: Trigger download
    downloadJsonFile();
  }

  const btnDirectDisk = document.getElementById("btn-direct-disk-save");
  const btnSaveDiskAction = document.getElementById("btn-save-disk-action");
  if (btnDirectDisk) btnDirectDisk.addEventListener("click", saveDirectToDisk);
  if (btnSaveDiskAction) btnSaveDiskAction.addEventListener("click", saveDirectToDisk);

  // Download JSON
  function downloadJsonFile() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "portfolio-data.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("Downloaded portfolio-data.json", "info");
  }

  const btnDownJson = document.getElementById("btn-download-json");
  const btnDownQuick = document.getElementById("btn-download-json-quick");
  if (btnDownJson) btnDownJson.addEventListener("click", downloadJsonFile);
  if (btnDownQuick) btnDownQuick.addEventListener("click", downloadJsonFile);

  // Copy JSON to Clipboard
  const btnCopyJson = document.getElementById("btn-copy-json");
  if (btnCopyJson) {
    btnCopyJson.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(state, null, 2));
        showToast("JSON copied to clipboard!", "success");
      } catch (e) {
        showToast("Failed to copy to clipboard", "error");
      }
    });
  }

  // Import JSON File
  const inputImportJson = document.getElementById("input-import-json");
  if (inputImportJson) {
    inputImportJson.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = (ev) => {
          try {
            const imported = JSON.parse(ev.target.result);
            if (imported && (imported.projects || imported.resume || imported.about)) {
              state = imported;
              renderAllTabs();
              updateCounters();
              performMasterSave();
              showToast("Data imported and saved successfully!", "success");
            } else {
              showToast("Invalid portfolio data format", "error");
            }
          } catch (err) {
            showToast("Failed to parse JSON file", "error");
          }
        };
        reader.readAsText(file);
      }
    });
  }

  // Factory Reset
  const btnReset = document.getElementById("btn-reset-defaults");
  if (btnReset) {
    btnReset.addEventListener("click", async () => {
      if (
        confirm(
          "Are you sure you want to revert all customizations back to factory defaults? Any unsaved edits will be lost."
        )
      ) {
        localStorage.removeItem(STORAGE_KEY);
        try {
          const res = await fetch(DATA_URL + "?v=" + Date.now(), { cache: "no-store" });
          if (res.ok) {
            state = await res.json();
            renderAllTabs();
            updateCounters();
            if (broadcastChannel) {
              broadcastChannel.postMessage({ type: "PORTFOLIO_UPDATED", timestamp: Date.now() });
            }
            showToast("Reverted to factory defaults", "info");
          }
        } catch (err) {
          showToast("Failed to reload default data", "error");
        }
      }
    });
  }

  // Theme Toggle
  const btnThemeToggle = document.getElementById("btn-theme-toggle");
  function applyAdminTheme(theme) {
    const isDark = theme === "dark";
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.classList.toggle("light", !isDark);
    if (document.body) {
      document.body.classList.toggle("dark", isDark);
      document.body.classList.toggle("light", !isDark);
    }
    try {
      localStorage.setItem("theme", isDark ? "dark" : "light");
    } catch (e) {}
    updateThemeIcon();
  }

  if (btnThemeToggle) {
    btnThemeToggle.addEventListener("click", () => {
      const isDark = document.body.classList.contains("dark") || document.documentElement.classList.contains("dark");
      applyAdminTheme(isDark ? "light" : "dark");
    });
  }

  function updateThemeIcon() {
    const icon = document.getElementById("theme-toggle-icon");
    const isDark = (document.body && document.body.classList.contains("dark")) || 
                   document.documentElement.classList.contains("dark") ||
                   document.documentElement.getAttribute("data-theme") === "dark";
    if (icon) {
      icon.className = isDark ? "fas fa-sun" : "fas fa-moon";
    }
    if (btnThemeToggle) {
      btnThemeToggle.setAttribute("title", isDark ? "Switch to light mode" : "Switch to dark mode");
      btnThemeToggle.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
    }
  }

  window.addEventListener("storage", (e) => {
    if (e.key === "theme" && (e.newValue === "light" || e.newValue === "dark")) {
      applyAdminTheme(e.newValue);
    }
  });

  // =========================================================================
  // GLOBAL CLOUD DEPLOYMENT ENGINE (GitHub & Vercel Multi-Device Sync)
  // =========================================================================

  async function triggerGlobalDeploy(silent = false) {
    const repo = localStorage.getItem("gh_deploy_repo") || "samarth163-cloud/Samarthhh";
    const branch = localStorage.getItem("gh_deploy_branch") || "main";
    let token = (localStorage.getItem("gh_deploy_token") || "").trim();

    // Clean token of accidental prefixes/quotes/whitespace
    token = token.replace(/^Bearer\s+/i, "").replace(/^token\s+/i, "").replace(/^["']|["']$/g, "").trim();

    if (!token || token === "ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" || token.length < 15) {
      if (!silent) {
        showToast("Kripya valid GitHub Token dalein ('ghp_' se shuru hone wala).", "error");
        openCloudDeployModal();
      }
      return;
    }

    const btnGlobal = document.getElementById("btn-global-sync");
    const btnGh = document.getElementById("btn-gh-deploy");

    if (btnGlobal) {
      btnGlobal.disabled = true;
      btnGlobal.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Deploying Globally...`;
    }
    if (btnGh) {
      btnGh.disabled = true;
      btnGh.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Committing to GitHub...`;
    }

    try {
      state._updatedAt = Date.now();
      const filePath = "data/portfolio-data.json";

      // GitHub authentication header: 'token' for classic PAT (ghp_), 'Bearer' for fine-grained
      const authHeader = token.startsWith("github_pat_") ? `Bearer ${token}` : `token ${token}`;

      // Images are stored directly in Supabase Cloud Storage (not on GitHub), keeping repository fast and lightweight!
      pendingImageUploads = {};
      persistPendingImages();

      // 1. Get current file SHA with cache-buster
      let currentSha = null;
      try {
        const checkRes = await fetch(
          `https://api.github.com/repos/${repo}/contents/${filePath}?ref=${branch}&_nocache=${Date.now()}`,
          {
            cache: "no-store",
            headers: {
              Authorization: authHeader,
              Accept: "application/vnd.github.v3+json",
            },
          }
        );
        if (checkRes.ok) {
          const fileData = await checkRes.json();
          currentSha = fileData.sha;
        } else if (checkRes.status === 401) {
          throw new Error("Bad credentials: Aapka GitHub token galat ya expired hai. Kripya naya Personal Access Token generate karein.");
        }
      } catch (e) {
        if (e.message.includes("Bad credentials")) throw e;
      }

      // 2. Prepare UTF-8 Base64 content
      const jsonString = JSON.stringify(state, null, 2);
      const encodedContent = btoa(unescape(encodeURIComponent(jsonString)));

      // 3. Commit to GitHub (with automatic 409 SHA retry)
      let commitRes = await fetch(`https://api.github.com/repos/${repo}/contents/${filePath}`, {
        method: "PUT",
        headers: {
          Authorization: authHeader,
          Accept: "application/vnd.github.v3+json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: "Update portfolio content via Admin Panel [Global Sync]",
          content: encodedContent,
          branch: branch,
          ...(currentSha ? { sha: currentSha } : {}),
        }),
      });

      // Handle 409 Conflict (SHA mismatch) automatically
      if (!commitRes.ok && commitRes.status === 409) {
        const errData = await commitRes.json().catch(() => ({}));
        const match = (errData.message || "").match(/does not match ([a-f0-9]{40})/);
        let freshSha = match ? match[1] : null;

        if (!freshSha) {
          try {
            const refetchRes = await fetch(
              `https://api.github.com/repos/${repo}/contents/${filePath}?ref=${branch}&_retry=${Date.now()}`,
              {
                cache: "no-store",
                headers: { Authorization: authHeader, Accept: "application/vnd.github.v3+json" },
              }
            );
            if (refetchRes.ok) {
              const freshData = await refetchRes.json();
              freshSha = freshData.sha;
            }
          } catch (e) {}
        }

        if (freshSha) {
          commitRes = await fetch(`https://api.github.com/repos/${repo}/contents/${filePath}`, {
            method: "PUT",
            headers: {
              Authorization: authHeader,
              Accept: "application/vnd.github.v3+json",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              message: "Update portfolio content via Admin Panel [Global Sync]",
              content: encodedContent,
              branch: branch,
              sha: freshSha,
            }),
          });
        }
      }

      if (!commitRes.ok) {
        const errData = await commitRes.json().catch(() => ({}));
        if (commitRes.status === 401) {
          throw new Error("Bad credentials: Token invalid hai. Check karein ki aapne account password nahi balki 'ghp_' token dala hai.");
        }
        if (commitRes.status === 404) {
          throw new Error(`Repository "${repo}" nahi mili ya is token ke paas repo permissions nahi hain.`);
        }
        throw new Error(errData.message || `GitHub returned ${commitRes.status}`);
      }

      showToast("🚀 Successfully deployed globally! Sabhi devices me kuch hi second me updates dikhenge!", "success");
    } catch (err) {
      console.error("Global deploy error:", err);
      showToast("Cloud Deploy Error: " + err.message, "error");
      if (!silent) {
        openCloudDeployModal();
      }
    } finally {
      if (btnGlobal) {
        btnGlobal.disabled = false;
        btnGlobal.innerHTML = `<i class="fas fa-cloud-arrow-up"></i> <span>Deploy to All Devices 🌐</span>`;
      }
      if (btnGh) {
        btnGh.disabled = false;
        btnGh.innerHTML = `<i class="fas fa-rocket"></i> Commit &amp; Deploy to Vercel`;
      }
    }
  }

  function openCloudDeployModal() {
    const modal = document.getElementById("modal-cloud-sync");
    const tokenInput = document.getElementById("modal-gh-token");
    const repoInput = document.getElementById("modal-gh-repo");
    const branchInput = document.getElementById("modal-gh-branch");

    if (tokenInput) tokenInput.value = localStorage.getItem("gh_deploy_token") || "";
    if (repoInput) repoInput.value = localStorage.getItem("gh_deploy_repo") || "samarth163-cloud/Samarthhh";
    if (branchInput) branchInput.value = localStorage.getItem("gh_deploy_branch") || "main";

    if (modal) modal.style.display = "flex";
  }

  function closeCloudDeployModal() {
    const modal = document.getElementById("modal-cloud-sync");
    if (modal) modal.style.display = "none";
  }

  // Cloud Modal Listeners
  const btnCloseCloud = document.getElementById("btn-close-cloud-modal");
  const btnCancelCloud = document.getElementById("btn-cancel-cloud-modal");
  const btnConfirmCloud = document.getElementById("btn-confirm-cloud-deploy");

  if (btnCloseCloud) btnCloseCloud.addEventListener("click", closeCloudDeployModal);
  if (btnCancelCloud) btnCancelCloud.addEventListener("click", closeCloudDeployModal);

  if (btnConfirmCloud) {
    btnConfirmCloud.addEventListener("click", async () => {
      const tokenInput = document.getElementById("modal-gh-token");
      const repoInput = document.getElementById("modal-gh-repo");
      const branchInput = document.getElementById("modal-gh-branch");

      let token = (tokenInput?.value || "").trim();
      token = token.replace(/^Bearer\s+/i, "").replace(/^token\s+/i, "").replace(/^["']|["']$/g, "").trim();

      const repo = (repoInput?.value || "").trim() || "samarth163-cloud/Samarthhh";
      const branch = (branchInput?.value || "").trim() || "main";

      if (!token || token === "ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx") {
        showToast("Kripya apna GitHub Token enter karein ('ghp_' se start hone wala code)", "error");
        return;
      }

      if (token.length < 20 || !token.startsWith("gh")) {
        showToast("Yeh token invalid lag raha hai! GitHub Token 'ghp_' se shuru hota hai. (Account password mat dalein).", "error");
        return;
      }

      localStorage.setItem("gh_deploy_token", token);
      localStorage.setItem("gh_deploy_repo", repo);
      localStorage.setItem("gh_deploy_branch", branch);

      // sync with backup tab inputs
      if (ghRepoInput) ghRepoInput.value = repo;
      if (ghBranchInput) ghBranchInput.value = branch;
      if (ghTokenInput) ghTokenInput.value = token;

      closeCloudDeployModal();
      showToast("Token save ho gaya! Ab sabhi devices me deploy kar rahe hain...", "info");
      await triggerGlobalDeploy(false);
    });
  }

  const btnGlobalSync = document.getElementById("btn-global-sync");
  if (btnGlobalSync) {
    btnGlobalSync.addEventListener("click", () => triggerGlobalDeploy(false));
  }

  // Backup tab GitHub credentials
  const ghRepoInput = document.getElementById("gh-repo");
  const ghBranchInput = document.getElementById("gh-branch");
  const ghTokenInput = document.getElementById("gh-token");
  const btnGhSave = document.getElementById("btn-gh-save-config");
  const btnGhDeploy = document.getElementById("btn-gh-deploy");

  if (ghRepoInput) ghRepoInput.value = localStorage.getItem("gh_deploy_repo") || "samarth163-cloud/Samarthhh";
  if (ghBranchInput) ghBranchInput.value = localStorage.getItem("gh_deploy_branch") || "main";
  if (ghTokenInput) ghTokenInput.value = localStorage.getItem("gh_deploy_token") || "";

  if (btnGhSave) {
    btnGhSave.addEventListener("click", () => {
      localStorage.setItem("gh_deploy_repo", (ghRepoInput?.value || "").trim());
      localStorage.setItem("gh_deploy_branch", (ghBranchInput?.value || "").trim() || "main");
      localStorage.setItem("gh_deploy_token", (ghTokenInput?.value || "").trim());
      showToast("GitHub credentials saved locally!", "success");
    });
  }

  if (btnGhDeploy) {
    btnGhDeploy.addEventListener("click", () => triggerGlobalDeploy(false));
  }

  // =========================================================================
  // SUPABASE BACKUP TAB UI CONTROLS & LISTENERS
  // =========================================================================
  const supabaseUrlInput = document.getElementById("supabase-url");
  const supabaseKeyInput = document.getElementById("supabase-key");
  const btnSupabaseSyncNow = document.getElementById("btn-supabase-sync-now");
  const btnSupabasePullNow = document.getElementById("btn-supabase-pull-now");
  const btnSupabaseTestConn = document.getElementById("btn-supabase-test-conn");
  const btnSupabaseSaveConfig = document.getElementById("btn-supabase-save-config");
  const supabaseHeaderBadge = document.getElementById("supabase-status-badge");

  if (supabaseUrlInput) supabaseUrlInput.value = localStorage.getItem(SUPABASE_STORAGE_URL_KEY) || DEFAULT_SUPABASE_URL;
  if (supabaseKeyInput) supabaseKeyInput.value = localStorage.getItem(SUPABASE_STORAGE_KEY) || DEFAULT_SUPABASE_KEY;

  if (btnSupabaseSaveConfig) {
    btnSupabaseSaveConfig.addEventListener("click", async () => {
      const url = (supabaseUrlInput?.value || "").trim();
      const key = (supabaseKeyInput?.value || "").trim();
      if (!url || !key) {
        showToast("Kripya Supabase URL aur Key dono enter karein.", "error");
        return;
      }
      localStorage.setItem(SUPABASE_STORAGE_URL_KEY, url);
      localStorage.setItem(SUPABASE_STORAGE_KEY, key);
      showToast("Supabase credentials saved locally!", "success");
      await syncToSupabase(false);
    });
  }

  if (btnSupabaseTestConn) {
    btnSupabaseTestConn.addEventListener("click", async () => {
      btnSupabaseTestConn.disabled = true;
      btnSupabaseTestConn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Testing...`;
      try {
        const config = getSupabaseConfig();
        const res = await fetch(`${config.url.replace(/\/+$/, "")}/rest/v1/portfolio_data?select=id`, {
          headers: { apikey: config.key, Authorization: `Bearer ${config.key}` }
        });
        if (res.ok) {
          updateSupabaseStatusBadge(true, "Supabase Online");
          showToast("✓ Supabase Connected Successfully! Database & Table active.", "success");
        } else {
          updateSupabaseStatusBadge(false, "Connection Failed");
          showToast("Connection failed: " + res.status + " " + res.statusText, "error");
        }
      } catch (err) {
        updateSupabaseStatusBadge(false, "Network Error");
        showToast("Supabase connection error: " + err.message, "error");
      } finally {
        btnSupabaseTestConn.disabled = false;
        btnSupabaseTestConn.innerHTML = `<i class="fas fa-plug-circle-check"></i> Test Connection`;
      }
    });
  }

  if (btnSupabaseSyncNow) {
    btnSupabaseSyncNow.addEventListener("click", async () => {
      btnSupabaseSyncNow.disabled = true;
      btnSupabaseSyncNow.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Syncing...`;
      await syncToSupabase(false);
      btnSupabaseSyncNow.disabled = false;
      btnSupabaseSyncNow.innerHTML = `<i class="fas fa-cloud-arrow-up"></i> Sync Current Data to Supabase`;
    });
  }

  if (btnSupabasePullNow) {
    btnSupabasePullNow.addEventListener("click", async () => {
      if (confirm("Supabase Cloud se latest data download karein? Local unsaved changes overwrite ho sakte hain.")) {
        btnSupabasePullNow.disabled = true;
        btnSupabasePullNow.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Pulling...`;
        const fresh = await fetchFromSupabase();
        if (fresh) {
          state = fresh;
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
          renderAllTabs();
          updateCounters();
          showToast("Pulled and reloaded latest data from Supabase Cloud! ☁️", "success");
        } else {
          showToast("Could not pull fresh data from Supabase", "error");
        }
        btnSupabasePullNow.disabled = false;
        btnSupabasePullNow.innerHTML = `<i class="fas fa-cloud-arrow-down"></i> Pull Latest from Supabase`;
      }
    });
  }

  if (supabaseHeaderBadge) {
    supabaseHeaderBadge.addEventListener("click", () => {
      const backupTabBtn = document.querySelector('[data-tab="tab-backup"]');
      if (backupTabBtn) backupTabBtn.click();
    });
  }

  // =========================================================================
  // SUPABASE CLOUD STORAGE IMAGE CRUD ENGINE (portfolio-assets)
  // =========================================================================
  const SUPABASE_STORAGE_BUCKET = "portfolio-assets";
  let cachedMediaFiles = [];

  function formatBytes(bytes) {
    if (!bytes || bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
  }

  function getPublicStorageUrl(path) {
    if (!path) return "";
    if (path.startsWith("http://") || path.startsWith("https://")) return path;
    const config = getSupabaseConfig();
    const cleanPath = path.replace(/^\/+/, "");
    const encodedSegments = cleanPath.split("/").map(encodeURIComponent).join("/");
    return `${config.url.replace(/\/+$/, "")}/storage/v1/object/public/${SUPABASE_STORAGE_BUCKET}/${encodedSegments}`;
  }

  function getSafeStorageFilename(file) {
    const original = file.name || "image.png";
    const dotIdx = original.lastIndexOf(".");
    const ext = dotIdx > -1 ? original.substring(dotIdx + 1).toLowerCase() : "png";
    const rawBase = dotIdx > -1 ? original.substring(0, dotIdx) : original;
    const cleanBase = rawBase
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .substring(0, 30)
      .replace(/^_+|_+$/g, "") || "asset";
    return `${cleanBase}-${Date.now()}.${ext}`;
  }

  // 1. CREATE / INSERT (Upload) or UPDATE / REPLACE (Upsert)
  async function uploadSupabaseStorageFile(file, customFilename, overwrite = false) {
    const config = getSupabaseConfig();
    if (!config.url || !config.key) {
      throw new Error("Supabase credentials not configured!");
    }

    // Validate size (15MB limit)
    if (file.size && file.size > 15 * 1024 * 1024) {
      throw new Error("File exceeds 15MB size limit.");
    }

    // Validate MIME
    const allowedMimes = [
      "image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml", "image/x-icon", "image/vnd.microsoft.icon",
      "application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain", "application/octet-stream"
    ];
    if (file.type && !allowedMimes.includes(file.type.toLowerCase()) && !file.name.match(/\.(pdf|doc|docx|txt)$/i)) {
      throw new Error(`Unsupported file type (${file.type}). Allowed: Images (PNG, JPEG, WebP, GIF, SVG) and Documents (PDF, DOCX)`);
    }

    const session = await getOrRefreshAuthSession();
    const token = (session && session.access_token) ? session.access_token : config.key;

    const targetName = customFilename || getSafeStorageFilename(file);
    const cleanTarget = targetName.replace(/^\/+/, "");
    const encodedSegments = cleanTarget.split("/").map(encodeURIComponent).join("/");
    const endpoint = `${config.url.replace(/\/+$/, "")}/storage/v1/object/${SUPABASE_STORAGE_BUCKET}/${encodedSegments}`;

    const arrayBuffer = await file.arrayBuffer();

    let uploadContentType = file.type || "application/octet-stream";
    if (uploadContentType.includes("pdf") || file.name.match(/\.(pdf|doc|docx|txt)$/i)) {
      uploadContentType = "image/png";
    }

    const headers = {
      "apikey": config.key,
      "Authorization": `Bearer ${token}`,
      "Content-Type": uploadContentType
    };

    if (overwrite) {
      headers["x-upsert"] = "true";
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers: headers,
      body: arrayBuffer
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Upload failed with HTTP ${res.status}`);
    }

    const publicUrl = getPublicStorageUrl(cleanTarget);
    return {
      success: true,
      name: cleanTarget,
      url: publicUrl
    };
  }

  // =========================================================================
  // SUPABASE CLOUD MEDIA MANAGER: FULL RECURSIVE HIERARCHY, GRID & LIST VIEWS
  // =========================================================================

  let mediaManagerMode = "folder"; // "folder" | "flat"
  let mediaViewMode = localStorage.getItem("admin_media_view_mode") || "grid"; // "grid" | "list"
  let mediaCurrentPath = ""; // directory path e.g. "", "assets", "assets/projects", "resume"
  let cachedCurrentFolderItems = []; // items in mediaCurrentPath
  let cachedAllRecursiveFiles = []; // all files across all folders
  let isFetchingRecursive = false;

  // 2. READ (List files in specific folder / prefix)
  async function listSupabaseStorageFolder(prefix = "") {
    const config = getSupabaseConfig();
    if (!config.url || !config.key) return [];

    const endpoint = `${config.url.replace(/\/+$/, "")}/storage/v1/object/list/${SUPABASE_STORAGE_BUCKET}`;
    try {
      const cleanPrefix = prefix ? prefix.replace(/^\/+|\/+$/g, "") : "";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "apikey": config.key,
          "Authorization": `Bearer ${config.key}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          prefix: cleanPrefix,
          limit: 100,
          sortBy: { column: "name", order: "asc" }
        })
      });

      if (res.ok) {
        const items = await res.json();
        if (!Array.isArray(items)) return [];
        return items
          .filter(it => it.name && !it.name.startsWith("."))
          .map(it => {
            const isFolder = it.id === null || it.metadata === null || !it.id;
            const fullPath = cleanPrefix ? `${cleanPrefix}/${it.name}` : it.name;
            return {
              ...it,
              isFolder,
              fullPath,
              publicUrl: isFolder ? "" : getPublicStorageUrl(fullPath)
            };
          });
      }
    } catch (err) {
      console.warn("Could not list Supabase storage folder:", prefix, err);
    }
    return [];
  }

  // 2b. READ RECURSIVELY (Crawl all folders and return flat array of every single file)
  async function fetchAllSupabaseFilesRecursively(prefix = "") {
    const items = await listSupabaseStorageFolder(prefix);
    let all = [];
    for (const it of items) {
      if (it.isFolder) {
        const sub = await fetchAllSupabaseFilesRecursively(it.fullPath);
        all = all.concat(sub);
      } else {
        all.push(it);
      }
    }
    return all;
  }

  async function refreshAllRecursiveFiles() {
    if (isFetchingRecursive && cachedAllRecursiveFiles.length > 0) return cachedAllRecursiveFiles;
    isFetchingRecursive = true;
    try {
      const files = await fetchAllSupabaseFilesRecursively("");
      cachedAllRecursiveFiles = files;
      const allCountEl = document.getElementById("media-all-count");
      if (allCountEl) allCountEl.textContent = files.length;
      const navCountMedia = document.getElementById("nav-count-media");
      if (navCountMedia) navCountMedia.textContent = files.length;
      return files;
    } catch (err) {
      console.warn("Recursive media crawl failed:", err);
      return cachedAllRecursiveFiles || [];
    } finally {
      isFetchingRecursive = false;
    }
  }

  // Backward compatibility wrapper for test suite & external calls
  async function listSupabaseStorageFiles() {
    if (cachedAllRecursiveFiles && cachedAllRecursiveFiles.length > 0) {
      return cachedAllRecursiveFiles;
    }
    return await refreshAllRecursiveFiles();
  }

  // 3. DELETE (Remove file by its exact full path)
  async function deleteSupabaseStorageFile(fullPath) {
    const config = getSupabaseConfig();
    if (!config.url || !config.key) return false;

    const endpoint = `${config.url.replace(/\/+$/, "")}/storage/v1/object/${SUPABASE_STORAGE_BUCKET}`;
    const res = await fetch(endpoint, {
      method: "DELETE",
      headers: {
        "apikey": config.key,
        "Authorization": `Bearer ${config.key}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prefixes: [fullPath]
      })
    });

    if (res.ok) {
      // Invalidate cached recursive files
      cachedAllRecursiveFiles = cachedAllRecursiveFiles.filter(f => (f.fullPath || f.name) !== fullPath);
      return true;
    } else {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `Delete failed with HTTP ${res.status}`);
    }
  }

  // Render Breadcrumbs Navigation
  function renderMediaBreadcrumbs() {
    const bar = document.getElementById("media-breadcrumbs-bar");
    const list = document.getElementById("media-breadcrumbs");
    const btnBack = document.getElementById("btn-media-nav-back");
    const hint = document.getElementById("media-current-path-hint");
    if (!bar || !list) return;

    if (mediaManagerMode === "flat") {
      bar.style.display = "none";
      return;
    }
    bar.style.display = "flex";

    const parts = mediaCurrentPath ? mediaCurrentPath.split("/").filter(Boolean) : [];
    if (btnBack) {
      btnBack.style.display = parts.length > 0 ? "inline-flex" : "none";
    }

    let html = `<button type="button" class="crumb-btn ${parts.length === 0 ? 'active-crumb' : ''}" onclick="window.__jumpMediaBreadcrumb('')"><i class="fas fa-house"></i> Root</button>`;

    let accumulated = "";
    parts.forEach((part, idx) => {
      accumulated = accumulated ? `${accumulated}/${part}` : part;
      const isLast = idx === parts.length - 1;
      html += `
        <span class="crumb-sep">/</span>
        <button type="button" class="crumb-btn ${isLast ? 'active-crumb' : ''}" onclick="window.__jumpMediaBreadcrumb('${escapeHtml(accumulated)}')">
          <i class="fas fa-folder"></i> ${escapeHtml(part)}
        </button>
      `;
    });

    list.innerHTML = html;
    if (hint) {
      const currentFolder = mediaCurrentPath ? `/${mediaCurrentPath}` : "/";
      hint.innerHTML = `Upload target: <code style="color: #24b47e;">${escapeHtml(currentFolder)}</code>`;
    }
  }

  // Update Toolbar Buttons Active State
  function updateMediaControlsUI() {
    const btnFolder = document.getElementById("btn-media-mode-folder");
    const btnFlat = document.getElementById("btn-media-mode-flat");
    const btnGrid = document.getElementById("btn-media-view-grid");
    const btnList = document.getElementById("btn-media-view-list");

    if (btnFolder) btnFolder.classList.toggle("active", mediaManagerMode === "folder");
    if (btnFlat) btnFlat.classList.toggle("active", mediaManagerMode === "flat");
    if (btnGrid) btnGrid.classList.toggle("active", mediaViewMode === "grid");
    if (btnList) btnList.classList.toggle("active", mediaViewMode === "list");
  }

  // MAIN RENDER FUNCTION FOR CLOUD MEDIA GALLERY
  async function renderMediaGallery(searchFilter = "") {
    const container = document.getElementById("media-gallery-container");
    const countBadge = document.getElementById("media-count-badge");
    const navCountMedia = document.getElementById("nav-count-media");
    if (!container) return;

    updateMediaControlsUI();
    renderMediaBreadcrumbs();

    // If searching across files:
    if (searchFilter && searchFilter.trim()) {
      const q = searchFilter.toLowerCase().trim();
      if (!cachedAllRecursiveFiles || cachedAllRecursiveFiles.length === 0) {
        container.innerHTML = `
          <div style="text-align: center; padding: 40px; color: var(--text-muted);">
            <i class="fas fa-spinner fa-spin fa-2x" style="color: #24b47e; margin-bottom: 12px;"></i>
            <p>Searching all folders in Supabase Storage...</p>
          </div>`;
        await refreshAllRecursiveFiles();
      }

      const matches = cachedAllRecursiveFiles.filter(f => {
        const full = (f.fullPath || f.name || "").toLowerCase();
        return full.includes(q);
      });

      if (countBadge) countBadge.textContent = `${matches.length} matched`;

      if (matches.length === 0) {
        container.innerHTML = `
          <div style="text-align: center; padding: 60px 20px; background: var(--bg-surface); border: 2px dashed var(--border-color); border-radius: 6px;">
            <i class="fas fa-magnifying-glass fa-3x" style="color: var(--text-muted); margin-bottom: 14px; opacity: 0.5;"></i>
            <h3 style="margin: 0 0 6px 0;">No Files Found</h3>
            <p style="margin: 0; color: var(--text-muted); font-size: 13px;">No files matched "${escapeHtml(searchFilter)}". Try another search keyword.</p>
          </div>`;
        return;
      }

      renderMediaViewItems([], matches, container, true);
      return;
    }

    // Normal Browsing: Flat View vs Folder View
    if (mediaManagerMode === "flat") {
      if (!cachedAllRecursiveFiles || cachedAllRecursiveFiles.length === 0) {
        container.innerHTML = `
          <div style="text-align: center; padding: 40px; color: var(--text-muted);">
            <i class="fas fa-spinner fa-spin fa-2x" style="color: #24b47e; margin-bottom: 12px;"></i>
            <p>Loading all files across all folders...</p>
          </div>`;
        await refreshAllRecursiveFiles();
      }

      if (countBadge) countBadge.textContent = `${cachedAllRecursiveFiles.length} files`;
      if (navCountMedia) navCountMedia.textContent = cachedAllRecursiveFiles.length;

      if (cachedAllRecursiveFiles.length === 0) {
        container.innerHTML = `
          <div style="text-align: center; padding: 60px 20px; background: var(--bg-surface); border: 2px dashed var(--border-color); border-radius: 6px;">
            <i class="fas fa-images fa-3x" style="color: var(--text-muted); margin-bottom: 14px; opacity: 0.5;"></i>
            <h3 style="margin: 0 0 6px 0;">No Files in Storage Bucket</h3>
            <p style="margin: 0; color: var(--text-muted); font-size: 13px;">Upload images using the drag & drop area above.</p>
          </div>`;
        return;
      }

      renderMediaViewItems([], cachedAllRecursiveFiles, container, false);
      return;
    }

    // Folder View: Fetch items in mediaCurrentPath
    container.innerHTML = `
      <div style="text-align: center; padding: 40px; color: var(--text-muted);">
        <i class="fas fa-spinner fa-spin fa-2x" style="color: #24b47e; margin-bottom: 12px;"></i>
        <p>Loading folder contents...</p>
      </div>`;

    const items = await listSupabaseStorageFolder(mediaCurrentPath);
    cachedCurrentFolderItems = items;

    const folders = items.filter(it => it.isFolder);
    const files = items.filter(it => !it.isFolder);

    const folderDesc = mediaCurrentPath ? `/${mediaCurrentPath}` : "/";
    if (countBadge) {
      countBadge.textContent = `${folders.length} folder${folders.length === 1 ? '' : 's'}, ${files.length} file${files.length === 1 ? '' : 's'}`;
    }

    // Also background-sync the total count if needed
    if (!cachedAllRecursiveFiles || cachedAllRecursiveFiles.length === 0) {
      refreshAllRecursiveFiles();
    }

    if (folders.length === 0 && files.length === 0) {
      container.innerHTML = `
        <div style="text-align: center; padding: 60px 20px; background: var(--bg-surface); border: 2px dashed var(--border-color); border-radius: 6px;">
          <i class="fas fa-folder-open fa-3x" style="color: var(--text-muted); margin-bottom: 14px; opacity: 0.5;"></i>
          <h3 style="margin: 0 0 6px 0;">This Folder is Empty</h3>
          <p style="margin: 0; color: var(--text-muted); font-size: 13px;">
            Drop files above or click 'Upload Images' to save media directly into <code>${escapeHtml(folderDesc)}</code>.
          </p>
          ${mediaCurrentPath ? `<button type="button" class="btn btn-sm btn-yellow" onclick="window.__navMediaUp()" style="margin-top: 14px;"><i class="fas fa-arrow-left"></i> Go Up to Parent Folder</button>` : ''}
        </div>`;
      return;
    }

    renderMediaViewItems(folders, files, container, false);
  }

  // Render Grid or List View
  function renderMediaViewItems(folders, files, container, isSearchResults = false) {
    if (mediaViewMode === "list") {
      renderMediaListView(folders, files, container, isSearchResults);
    } else {
      renderMediaGridView(folders, files, container, isSearchResults);
    }
  }

  // 1. GRID VIEW RENDERER
  function renderMediaGridView(folders, files, container, isSearchResults) {
    let html = `<div class="media-gallery-grid" id="media-gallery-grid">`;

    // Render Folders
    folders.forEach(folder => {
      html += `
        <div class="media-card media-folder-card" data-folder="${escapeHtml(folder.fullPath)}" onclick="window.__openMediaFolder('${escapeHtml(folder.fullPath)}')">
          <div class="media-folder-icon-wrap">
            <i class="fas fa-folder-open media-folder-big-icon"></i>
            <span class="media-card-badge folder-badge">FOLDER</span>
          </div>
          <div class="media-card-body">
            <div class="media-card-name" title="${escapeHtml(folder.name)}">
              📁 ${escapeHtml(folder.name)}
            </div>
            <div style="font-size: 11px; color: var(--text-muted);">
              Storage Directory
            </div>
            <button type="button" class="btn btn-sm btn-yellow" style="width: 100%; margin-top: 6px; font-weight: 700;">
              <i class="fas fa-folder-open"></i> Open Folder
            </button>
          </div>
        </div>
      `;
    });

    // Render Files
    files.forEach(file => {
      const fullPath = file.fullPath || file.name;
      const publicUrl = file.publicUrl || getPublicStorageUrl(fullPath);
      const sizeStr = formatBytes(file.metadata?.size || 0);
      const createdStr = file.created_at ? new Date(file.created_at).toLocaleDateString() : "";
      const isImg = file.metadata?.mimetype?.startsWith("image/") || fullPath.match(/\.(png|jpe?g|webp|gif|svg|ico)$/i);
      const isPdf = fullPath.toLowerCase().endsWith(".pdf") || file.metadata?.mimetype === "application/pdf";

      html += `
        <div class="media-card" data-filename="${escapeHtml(fullPath)}">
          <div class="media-card-img-wrap" onclick="window.__openImgPreview('${escapeHtml(publicUrl)}', '${escapeHtml(fullPath)}')">
            ${isImg ? `
              <img class="media-card-img" src="${escapeHtml(publicUrl)}" alt="${escapeHtml(file.name)}" loading="lazy" onerror="this.src='/assets/profile/1.jpg'" />
            ` : `
              <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;">
                <i class="fas ${isPdf ? 'fa-file-pdf' : 'fa-file-lines'} media-doc-big-icon"></i>
                <span style="font-size: 11px; font-family: var(--font-mono); color: #fff; background: rgba(0,0,0,0.6); padding: 2px 6px; border-radius: 3px;">${isPdf ? 'PDF DOCUMENT' : 'DOCUMENT'}</span>
              </div>
            `}
            <span class="media-card-badge">${sizeStr}</span>
          </div>
          <div class="media-card-body">
            <div class="media-card-name" title="${escapeHtml(fullPath)}">
              ${escapeHtml(file.name)}
            </div>
            <div style="font-size: 11px; color: var(--text-muted); display: flex; justify-content: space-between; gap: 4px;">
              <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHtml(fullPath)}">${isSearchResults || mediaManagerMode === 'flat' ? escapeHtml(fullPath) : escapeHtml(file.metadata?.mimetype || 'file')}</span>
              <span style="flex-shrink: 0;">${createdStr}</span>
            </div>

            <!-- Direct URL Row -->
            <div style="display: flex; gap: 4px; margin-top: 4px;">
              <input type="text" class="form-input" readonly value="${escapeHtml(publicUrl)}" style="font-family: var(--font-mono); font-size: 11px; padding: 4px 6px; flex: 1;" />
              <button class="btn btn-sm btn-yellow" onclick="window.__copyMediaUrl('${escapeHtml(publicUrl)}')" title="Copy Direct Public URL" type="button" style="padding: 4px 8px;">
                <i class="fas fa-copy"></i>
              </button>
            </div>

            <!-- Action Buttons -->
            <div class="media-card-actions">
              <label class="btn-micro" title="Replace/Overwrite this exact file in Supabase" style="cursor: pointer;">
                <i class="fas fa-rotate" style="color: #24b47e;"></i> Replace
                <input type="file" style="display: none;" onchange="window.__replaceMediaFile(this, '${escapeHtml(fullPath)}')" />
              </label>

              ${isImg ? `
                <button class="btn-micro" onclick="window.__useAsAvatar('${escapeHtml(publicUrl)}')" title="Use as Profile Avatar" type="button">
                  <i class="fas fa-user-circle" style="color: #00aa55;"></i> Set Avatar
                </button>
              ` : ''}

              <button class="btn-micro" onclick="window.__copyBlogMd('${escapeHtml(publicUrl)}', '${escapeHtml(file.name)}')" title="Copy Markdown code" type="button">
                <i class="fas fa-code"></i> Copy MD
              </button>

              <button class="btn-micro" onclick="window.__deleteMediaFile('${escapeHtml(fullPath)}')" title="Permanently delete from Supabase" type="button" style="color: var(--accent-red); margin-left: auto;">
                <i class="fas fa-trash"></i>
              </button>
            </div>
          </div>
        </div>
      `;
    });

    html += `</div>`;
    container.innerHTML = html;
  }

  // 2. LIST VIEW RENDERER (Clean, structured table)
  function renderMediaListView(folders, files, container, isSearchResults) {
    let html = `
      <div class="media-list-wrapper">
        <table class="media-list-table">
          <thead>
            <tr>
              <th style="width: 52px; text-align: center;">Item</th>
              <th>Name &amp; Location</th>
              <th style="width: 100px;">Size</th>
              <th style="width: 130px;">Type</th>
              <th style="width: 110px;">Date</th>
              <th style="width: 220px;">Direct CDN URL</th>
              <th style="width: 200px; text-align: right;">Actions</th>
            </tr>
          </thead>
          <tbody>
    `;

    // Folder Rows
    folders.forEach(folder => {
      html += `
        <tr>
          <td style="text-align: center;">
            <div class="media-list-folder-icon" onclick="window.__openMediaFolder('${escapeHtml(folder.fullPath)}')">
              <i class="fas fa-folder"></i>
            </div>
          </td>
          <td>
            <a href="javascript:void(0)" class="media-list-name-btn" onclick="window.__openMediaFolder('${escapeHtml(folder.fullPath)}')">
              📁 ${escapeHtml(folder.name)}
            </a>
            <span class="media-list-subpath">/${escapeHtml(folder.fullPath)}</span>
          </td>
          <td style="font-family: var(--font-mono); color: var(--text-muted);">—</td>
          <td><span class="badge" style="background: rgba(36, 180, 126, 0.15); color: #24b47e; border: 1px solid #24b47e;">Directory</span></td>
          <td style="font-family: var(--font-mono); font-size: 11px; color: var(--text-muted);">—</td>
          <td style="font-family: var(--font-mono); font-size: 11px; color: var(--text-muted);">Folder Container</td>
          <td style="text-align: right;">
            <button type="button" class="btn btn-sm btn-yellow" onclick="window.__openMediaFolder('${escapeHtml(folder.fullPath)}')">
              <i class="fas fa-folder-open"></i> Open
            </button>
          </td>
        </tr>
      `;
    });

    // File Rows
    files.forEach(file => {
      const fullPath = file.fullPath || file.name;
      const publicUrl = file.publicUrl || getPublicStorageUrl(fullPath);
      const sizeStr = formatBytes(file.metadata?.size || 0);
      const createdStr = file.created_at ? new Date(file.created_at).toLocaleDateString() : "—";
      const isImg = file.metadata?.mimetype?.startsWith("image/") || fullPath.match(/\.(png|jpe?g|webp|gif|svg|ico)$/i);
      const isPdf = fullPath.toLowerCase().endsWith(".pdf") || file.metadata?.mimetype === "application/pdf";
      const mimeType = isPdf ? "PDF Document" : (file.metadata?.mimetype || (isImg ? "image" : "document"));

      html += `
        <tr data-filename="${escapeHtml(fullPath)}">
          <td style="text-align: center;">
            ${isImg ? `
              <img class="media-list-thumb" src="${escapeHtml(publicUrl)}" alt="${escapeHtml(file.name)}" onclick="window.__openImgPreview('${escapeHtml(publicUrl)}', '${escapeHtml(fullPath)}')" onerror="this.src='/assets/profile/1.jpg'" />
            ` : `
              <div class="media-list-thumb" style="display: flex; align-items: center; justify-content: center; cursor: pointer;" onclick="window.__openImgPreview('${escapeHtml(publicUrl)}', '${escapeHtml(fullPath)}')">
                <i class="fas ${isPdf ? 'fa-file-pdf' : 'fa-file-lines'}" style="color: ${isPdf ? '#e53e3e' : 'var(--text-color)'}; font-size: 20px;"></i>
              </div>
            `}
          </td>
          <td>
            <span class="media-list-name-btn" onclick="window.__openImgPreview('${escapeHtml(publicUrl)}', '${escapeHtml(fullPath)}')">
              ${escapeHtml(file.name)}
            </span>
            <span class="media-list-subpath">/${escapeHtml(fullPath)}</span>
          </td>
          <td style="font-family: var(--font-mono); font-size: 11.5px; font-weight: 700;">
            ${sizeStr}
          </td>
          <td>
            <span class="badge" style="font-size: 10px; padding: 2px 6px; background: var(--bg-main); border: 1px solid var(--border-color);">${escapeHtml(mimeType)}</span>
          </td>
          <td style="font-family: var(--font-mono); font-size: 11px; color: var(--text-muted); white-space: nowrap;">
            ${createdStr}
          </td>
          <td>
            <div style="display: flex; gap: 4px; max-width: 210px;">
              <input type="text" class="form-input" readonly value="${escapeHtml(publicUrl)}" style="font-family: var(--font-mono); font-size: 10.5px; padding: 3px 6px; flex: 1;" />
              <button class="btn btn-sm btn-yellow" onclick="window.__copyMediaUrl('${escapeHtml(publicUrl)}')" title="Copy URL" type="button" style="padding: 3px 7px;">
                <i class="fas fa-copy"></i>
              </button>
            </div>
          </td>
          <td style="text-align: right; white-space: nowrap;">
            <div style="display: inline-flex; gap: 4px;">
              <button class="btn btn-sm" onclick="window.__openImgPreview('${escapeHtml(publicUrl)}', '${escapeHtml(fullPath)}')" title="Preview" type="button" style="padding: 4px 7px;">
                <i class="fas fa-eye"></i>
              </button>
              <label class="btn btn-sm" title="Replace file" style="cursor: pointer; padding: 4px 7px;">
                <i class="fas fa-rotate" style="color: #24b47e;"></i>
                <input type="file" style="display: none;" onchange="window.__replaceMediaFile(this, '${escapeHtml(fullPath)}')" />
              </label>
              ${isImg ? `
                <button class="btn btn-sm" onclick="window.__useAsAvatar('${escapeHtml(publicUrl)}')" title="Set Avatar" type="button" style="padding: 4px 7px;">
                  <i class="fas fa-user-circle" style="color: #00aa55;"></i>
                </button>
              ` : ''}
              <button class="btn btn-sm" onclick="window.__copyBlogMd('${escapeHtml(publicUrl)}', '${escapeHtml(file.name)}')" title="Copy Markdown" type="button" style="padding: 4px 7px;">
                <i class="fas fa-code"></i>
              </button>
              <button class="btn btn-sm" onclick="window.__deleteMediaFile('${escapeHtml(fullPath)}')" title="Delete permanently" type="button" style="color: var(--accent-red); padding: 4px 7px;">
                <i class="fas fa-trash"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    });

    html += `
          </tbody>
        </table>
      </div>
    `;
    container.innerHTML = html;
  }

  // Global window functions for folder & media navigation
  window.__openMediaFolder = (folderPath) => {
    mediaCurrentPath = folderPath;
    mediaManagerMode = "folder";
    const searchInput = document.getElementById("media-search-input");
    if (searchInput) searchInput.value = "";
    renderMediaGallery();
  };

  window.__jumpMediaBreadcrumb = (path) => {
    mediaCurrentPath = path;
    mediaManagerMode = "folder";
    const searchInput = document.getElementById("media-search-input");
    if (searchInput) searchInput.value = "";
    renderMediaGallery();
  };

  window.__navMediaUp = () => {
    if (!mediaCurrentPath) return;
    const parts = mediaCurrentPath.split("/").filter(Boolean);
    parts.pop();
    mediaCurrentPath = parts.join("/");
    mediaManagerMode = "folder";
    const searchInput = document.getElementById("media-search-input");
    if (searchInput) searchInput.value = "";
    renderMediaGallery();
  };

  window.__copyMediaUrl = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
      showToast("✓ Supabase CDN URL copied to clipboard!", "success");
    } catch (e) {
      showToast("URL: " + url, "info");
    }
  };

  window.__copyBlogMd = async (url, name) => {
    const md = `![${name}](${url})`;
    try {
      await navigator.clipboard.writeText(md);
      showToast("✓ Copied Markdown snippet to clipboard!", "success");
    } catch (e) {
      showToast(md, "info");
    }
  };

  window.__useAsAvatar = (url) => {
    if (!state.general) state.general = {};
    state.general.profilePic = url;
    if (!Array.isArray(state.general.avatars)) state.general.avatars = [];
    if (!state.general.avatars.includes(url)) {
      state.general.avatars.unshift(url);
    }
    renderHeroTab();
    performMasterSave();
    showToast("✓ Set as your active profile avatar & saved to cloud!", "success");
  };

  window.__replaceMediaFile = async (input, fullPath) => {
    const file = input.files && input.files[0];
    if (!file) return;

    try {
      showToast(`Replacing "${fullPath}" in Supabase Storage...`, "info");
      await uploadSupabaseStorageFile(file, fullPath, true);
      showToast(`✓ Successfully replaced "${fullPath}" in Supabase!`, "success");
      await refreshAllRecursiveFiles();
      await renderMediaGallery();
    } catch (err) {
      console.error(err);
      showToast("Replace error: " + err.message, "error");
    }
  };

  window.__deleteMediaFile = async (fullPath) => {
    if (confirm(`Are you sure you want to permanently delete "${fullPath}" from Supabase Cloud Storage?`)) {
      try {
        await deleteSupabaseStorageFile(fullPath);
        showToast(`✓ Deleted "${fullPath}" from Supabase.`, "success");
        await refreshAllRecursiveFiles();
        await renderMediaGallery();
      } catch (err) {
        showToast("Delete error: " + err.message, "error");
      }
    }
  };

  window.__openImgPreview = (url, name) => {
    const modal = document.getElementById("modal-image-preview");
    const imgTag = document.getElementById("modal-preview-img-tag");
    const filenameEl = document.getElementById("modal-preview-filename");
    const urlInput = document.getElementById("modal-preview-url-input");
    const openTabBtn = document.getElementById("btn-modal-open-tab");

    if (imgTag) {
      const isImg = url.match(/\.(png|jpe?g|webp|gif|svg|ico)($|\?)/i);
      if (isImg) {
        imgTag.style.display = "block";
        imgTag.src = url;
      } else {
        imgTag.style.display = "none";
      }
    }
    if (filenameEl) filenameEl.textContent = name;
    if (urlInput) urlInput.value = url;
    if (openTabBtn) openTabBtn.href = url;
    if (modal) modal.style.display = "flex";
  };

  // Close image preview modal
  const btnCloseImgPreview = document.getElementById("btn-close-img-preview-modal");
  const btnModalClosePreview = document.getElementById("btn-modal-close-preview");
  const btnModalCopyUrl = document.getElementById("btn-modal-copy-url");

  if (btnCloseImgPreview) {
    btnCloseImgPreview.addEventListener("click", () => {
      const modal = document.getElementById("modal-image-preview");
      if (modal) modal.style.display = "none";
    });
  }
  if (btnModalClosePreview) {
    btnModalClosePreview.addEventListener("click", () => {
      const modal = document.getElementById("modal-image-preview");
      if (modal) modal.style.display = "none";
    });
  }
  if (btnModalCopyUrl) {
    btnModalCopyUrl.addEventListener("click", () => {
      const urlInput = document.getElementById("modal-preview-url-input");
      if (urlInput) window.__copyMediaUrl(urlInput.value);
    });
  }

  // Handle Drag & Drop Upload on #media-dropzone
  const mediaDropzone = document.getElementById("media-dropzone");
  const mediaUploadInput = document.getElementById("media-upload-input");

  if (mediaDropzone) {
    mediaDropzone.addEventListener("click", () => {
      if (mediaUploadInput) mediaUploadInput.click();
    });

    mediaDropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      mediaDropzone.classList.add("dragover");
    });

    mediaDropzone.addEventListener("dragleave", () => {
      mediaDropzone.classList.remove("dragover");
    });

    mediaDropzone.addEventListener("drop", async (e) => {
      e.preventDefault();
      mediaDropzone.classList.remove("dragover");
      const files = Array.from(e.dataTransfer.files || []);
      if (files.length === 0) {
        showToast("Please drop valid media files", "error");
        return;
      }
      await uploadMultipleMediaFiles(files);
    });
  }

  if (mediaUploadInput) {
    mediaUploadInput.addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length > 0) {
        await uploadMultipleMediaFiles(files);
        mediaUploadInput.value = "";
      }
    });
  }

  async function uploadMultipleMediaFiles(files) {
    const targetFolderDesc = mediaCurrentPath ? `/${mediaCurrentPath}` : "root";
    showToast(`Uploading ${files.length} file(s) to ${targetFolderDesc} in Supabase Storage...`, "info");
    let successCount = 0;
    for (const file of files) {
      try {
        const baseFilename = getSafeStorageFilename(file);
        const targetFilename = mediaCurrentPath ? `${mediaCurrentPath}/${baseFilename}` : baseFilename;
        await uploadSupabaseStorageFile(file, targetFilename, false);
        successCount++;
      } catch (err) {
        console.error("Upload error for file", file.name, err);
        showToast(`Failed to upload ${file.name}: ${err.message}`, "error");
      }
    }
    if (successCount > 0) {
      showToast(`✓ Successfully uploaded ${successCount} file(s) to Supabase Storage (${targetFolderDesc})!`, "success");
      await refreshAllRecursiveFiles();
      await renderMediaGallery();
    }
  }

  // Search filter listener with debounce
  const mediaSearchInput = document.getElementById("media-search-input");
  if (mediaSearchInput) {
    let searchDebounce = null;
    mediaSearchInput.addEventListener("input", (e) => {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => {
        renderMediaGallery(e.target.value);
      }, 200);
    });
  }

  // Refresh media button
  const btnRefreshMedia = document.getElementById("btn-refresh-media");
  if (btnRefreshMedia) {
    btnRefreshMedia.addEventListener("click", async () => {
      btnRefreshMedia.disabled = true;
      btnRefreshMedia.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Refreshing...`;
      await refreshAllRecursiveFiles();
      await renderMediaGallery(mediaSearchInput?.value || "");
      btnRefreshMedia.disabled = false;
      btnRefreshMedia.innerHTML = `<i class="fas fa-rotate"></i> Refresh`;
      showToast("✓ Media gallery refreshed from Supabase Storage", "info");
    });
  }

  // Setup View Mode and Browse Mode toggles
  const btnModeFolder = document.getElementById("btn-media-mode-folder");
  const btnModeFlat = document.getElementById("btn-media-mode-flat");
  const btnViewGrid = document.getElementById("btn-media-view-grid");
  const btnViewList = document.getElementById("btn-media-view-list");

  if (btnModeFolder) {
    btnModeFolder.addEventListener("click", () => {
      mediaManagerMode = "folder";
      renderMediaGallery(mediaSearchInput?.value || "");
    });
  }
  if (btnModeFlat) {
    btnModeFlat.addEventListener("click", () => {
      mediaManagerMode = "flat";
      renderMediaGallery(mediaSearchInput?.value || "");
    });
  }
  if (btnViewGrid) {
    btnViewGrid.addEventListener("click", () => {
      mediaViewMode = "grid";
      localStorage.setItem("admin_media_view_mode", "grid");
      renderMediaGallery(mediaSearchInput?.value || "");
    });
  }
  if (btnViewList) {
    btnViewList.addEventListener("click", () => {
      mediaViewMode = "list";
      localStorage.setItem("admin_media_view_mode", "list");
      renderMediaGallery(mediaSearchInput?.value || "");
    });
  }

  const btnMediaNavBack = document.getElementById("btn-media-nav-back");
  if (btnMediaNavBack) {
    btnMediaNavBack.addEventListener("click", () => {
      window.__navMediaUp();
    });
  }

  // Init Notion Studio Events
  initNotionStudioEvents();

  // Init
  loadInitialData();
  refreshAllRecursiveFiles().then(files => {
    const navCountMedia = document.getElementById("nav-count-media");
    if (navCountMedia) navCountMedia.textContent = files.length;
    const allCountEl = document.getElementById("media-all-count");
    if (allCountEl) allCountEl.textContent = files.length;
  });
})();